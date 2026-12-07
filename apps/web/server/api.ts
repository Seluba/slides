import { createReadStream, existsSync, mkdirSync, watch } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname } from "node:path";
import { applyOps, serializeSlide } from "@slides/deck-model";
import {
	DeckStore,
	StoreError,
	commentAnchor,
	exportPdf,
	exportSlidePng,
	exportStandaloneHtml,
	formatCommentsForClipboard,
	getSharedRenderer,
	slugify,
} from "@slides/deck-store";
import { z } from "zod";

type NextFn = (err?: unknown) => void;

function sendJson(res: ServerResponse, status: number, payload: unknown) {
	const body = JSON.stringify(payload);
	res.statusCode = status;
	res.setHeader("Content-Type", "application/json; charset=utf-8");
	res.setHeader("Cache-Control", "no-store");
	res.end(body);
}

function sendError(res: ServerResponse, err: unknown) {
	if (err instanceof StoreError) {
		const status =
			err.code === "NOT_FOUND"
				? 404
				: err.code === "CONFLICT"
					? 409
					: err.code === "UNAVAILABLE"
						? 503
						: 400;
		return sendJson(res, status, { error: err.code, message: err.message, details: err.details });
	}
	if (err instanceof z.ZodError) {
		return sendJson(res, 400, {
			error: "VALIDATION",
			message: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
		});
	}
	const message = err instanceof Error ? err.message : String(err);
	return sendJson(res, 500, { error: "INTERNAL", message });
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of req) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		total += buf.length;
		if (total > 2 * 1024 * 1024) throw new StoreError("LIMIT", "Request body too large");
		chunks.push(buf);
	}
	const raw = Buffer.concat(chunks).toString("utf8").trim();
	return raw ? JSON.parse(raw) : {};
}

async function serveFileWithRanges(
	req: IncomingMessage,
	res: ServerResponse,
	fullPath: string,
	mimeType: string,
) {
	const info = await stat(fullPath);
	const size = info.size;
	const range = req.headers.range;
	const isHead = req.method === "HEAD";
	res.setHeader("Accept-Ranges", "bytes");
	res.setHeader("Content-Type", mimeType);
	res.setHeader("Cache-Control", "no-cache");

	if (range && range.startsWith("bytes=")) {
		const [startStr, endStr] = range.slice(6).split("-");
		const start = startStr ? Number.parseInt(startStr, 10) : 0;
		const end = endStr ? Math.min(Number.parseInt(endStr, 10), size - 1) : size - 1;
		if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start < 0 || start >= size) {
			res.statusCode = 416;
			res.setHeader("Content-Range", `bytes */${size}`);
			res.end();
			return;
		}
		res.statusCode = 206;
		res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
		res.setHeader("Content-Length", String(end - start + 1));
		if (isHead) {
			res.end();
			return;
		}
		createReadStream(fullPath, { start, end }).pipe(res);
		return;
	}

	res.statusCode = 200;
	res.setHeader("Content-Length", String(size));
	if (isHead) {
		res.end();
		return;
	}
	createReadStream(fullPath).pipe(res);
}

const createDeckBody = z.object({
	title: z.string().min(1).max(300),
	slug: z.string().min(1).max(64).optional(),
	preset: z.enum(["paper", "ink", "ocean", "sand"]).optional(),
});

const createCommentBody = z.object({
	anchor: commentAnchor,
	body: z.string().min(1).max(8000),
});

const updateCommentBody = z.object({
	body: z.string().min(1).max(8000).optional(),
	state: z.enum(["open", "resolved"]).optional(),
	anchor: commentAnchor.optional(),
});

const replyCommentBody = z.object({
	body: z.string().min(1).max(8000),
});

const formatCommentsBody = z.object({
	commentIds: z.array(z.string()).optional(),
	slideId: z.string().optional(),
	includeResolved: z.boolean().optional(),
});

const updateNotesBody = z.object({
	notes: z.string().max(10_000),
});

export function createApiMiddleware(workspaceRoot: string) {
	const store = new DeckStore(workspaceRoot);
	const sseClients = new Set<ServerResponse>();
	let debounceTimer: ReturnType<typeof setTimeout> | undefined;

	mkdirSync(store.decksDir, { recursive: true });
	const broadcast = (reason: string) => {
		const payload = `event: change\ndata: ${JSON.stringify({ reason, ts: Date.now() })}\n\n`;
		for (const client of sseClients) {
			try {
				client.write(payload);
			} catch {
				sseClients.delete(client);
			}
		}
	};

	let watcher: ReturnType<typeof watch> | undefined;
	try {
		watcher = watch(store.decksDir, { recursive: true }, (_event, filename) => {
			if (debounceTimer) clearTimeout(debounceTimer);
			debounceTimer = setTimeout(() => {
				broadcast(filename ? String(filename) : "decks");
			}, 120);
		});
	} catch {
		// Recursive fs.watch may be unavailable on some filesystems; polling/manual refresh still works.
	}

	const heartbeat = setInterval(() => {
		for (const client of sseClients) {
			try {
				client.write(": ping\n\n");
			} catch {
				sseClients.delete(client);
			}
		}
	}, 25_000);

	const middleware = async (req: IncomingMessage, res: ServerResponse, next: NextFn) => {
		const rawUrl = req.url ?? "/";
		if (!rawUrl.startsWith("/api/")) return next();
		const url = new URL(rawUrl, "http://localhost");
		const pathname = url.pathname;
		const method = req.method ?? "GET";

		try {
			// SSE live-reload stream
			if (method === "GET" && pathname === "/api/events") {
				res.statusCode = 200;
				res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
				res.setHeader("Cache-Control", "no-cache");
				res.setHeader("Connection", "keep-alive");
				res.write(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`);
				sseClients.add(res);
				req.on("close", () => sseClients.delete(res));
				return;
			}

			// List / create decks
			if (pathname === "/api/decks") {
				if (method === "GET") {
					const decks = await store.listDecks();
					return sendJson(res, 200, { decks });
				}
				if (method === "POST") {
					const parsed = createDeckBody.parse(await readJsonBody(req));
					const loaded = await store.createDeck(parsed);
					broadcast(`create:${loaded.slug}`);
					return sendJson(res, 201, { slug: loaded.slug, title: loaded.doc.title });
				}
			}

			// Deck-scoped routes: /api/decks/:slug/...
			const deckMatch = /^\/api\/decks\/([^/]+)(?:\/(.*))?$/.exec(pathname);
			if (!deckMatch) return sendJson(res, 404, { error: "NOT_FOUND", message: "Unknown API route" });
			const slug = decodeURIComponent(deckMatch[1]!);
			const rest = deckMatch[2] ?? "";

			// GET /api/decks/:slug
			if (method === "GET" && rest === "") {
				const loaded = await store.loadDeck(slug);
				const comments = await store.loadComments(slug);
				const assets = await store.listAssets(slug);
				const slideHtml: Record<string, string> = {};
				for (const id of loaded.doc.slideOrder) {
					slideHtml[id] = serializeSlide(loaded.doc.slides[id]!, { doc: loaded.doc });
				}
				return sendJson(res, 200, {
					slug: loaded.slug,
					rev: loaded.rev,
					doc: loaded.doc,
					slideFiles: loaded.slideFiles,
					slideHtml,
					comments,
					assets,
				});
			}

			// GET / HEAD /api/decks/:slug/assets/* (images, GIFs, SVGs, Range-capable MP4/WebM videos)
			if ((method === "GET" || method === "HEAD") && rest.startsWith("assets/")) {
				const assetId = decodeURIComponent(rest.slice("assets/".length));
				const resolved = await store.resolveAsset(slug, assetId);
				await serveFileWithRanges(req, res, resolved.fullPath, resolved.mimeType);
				return;
			}

			// PATCH /api/decks/:slug/slides/:slideId/notes
			const notesMatch = /^slides\/([^/]+)\/notes$/.exec(rest);
			if (method === "PATCH" && notesMatch) {
				const slideId = decodeURIComponent(notesMatch[1]!);
				const body = updateNotesBody.parse(await readJsonBody(req));
				const loaded = await store.loadDeck(slug);
				if (!loaded.doc.slides[slideId])
					throw new StoreError("NOT_FOUND", `Slide ${slideId} not found`);
				const applied = applyOps(loaded.doc, [
					{ type: "slide.set", slideId, changes: { notes: body.notes } },
				]);
				const saved = await store.saveDeck(slug, applied.doc, { preserveFiles: loaded.slideFiles });
				return sendJson(res, 200, { ok: true, rev: saved.rev });
			}

			// Comments endpoints
			if (rest === "comments") {
				if (method === "GET") {
					const threads = await store.loadComments(slug);
					return sendJson(res, 200, { threads });
				}
				if (method === "POST") {
					const body = createCommentBody.parse(await readJsonBody(req));
					const thread = await store.addComment(slug, body);
					return sendJson(res, 201, { thread });
				}
			}

			if (method === "POST" && rest === "comments/format") {
				const body = formatCommentsBody.parse(await readJsonBody(req));
				const loaded = await store.loadDeck(slug);
				let threads = await store.loadComments(slug);
				if (body.commentIds?.length) {
					const wanted = new Set(body.commentIds);
					threads = threads.filter((t) => wanted.has(t.id));
				} else {
					if (!body.includeResolved) threads = threads.filter((t) => t.state === "open");
					if (body.slideId) threads = threads.filter((t) => t.anchor.slideId === body.slideId);
				}
				const markdown = formatCommentsForClipboard(loaded, threads);
				return sendJson(res, 200, { count: threads.length, markdown });
			}

			const replyMatch = /^comments\/([^/]+)\/replies$/.exec(rest);
			if (method === "POST" && replyMatch) {
				const id = decodeURIComponent(replyMatch[1]!);
				const body = replyCommentBody.parse(await readJsonBody(req));
				const thread = await store.replyComment(slug, id, { author: "user", body: body.body });
				return sendJson(res, 201, { thread });
			}

			const commentMatch = /^comments\/([^/]+)$/.exec(rest);
			if (commentMatch) {
				const id = decodeURIComponent(commentMatch[1]!);
				if (method === "PATCH") {
					const body = updateCommentBody.parse(await readJsonBody(req));
					const thread = await store.updateComment(slug, id, body);
					return sendJson(res, 200, { thread });
				}
				if (method === "DELETE") {
					await store.deleteComment(slug, id);
					return sendJson(res, 200, { ok: true });
				}
			}

			// GET /api/decks/:slug/export?format=pdf|png|html&slideId=...
			if (method === "GET" && rest === "export") {
				const format = url.searchParams.get("format") ?? "pdf";
				const slideId = url.searchParams.get("slideId") ?? undefined;
				const includeSkipped = url.searchParams.get("includeSkipped") === "1";
				const loaded = await store.loadDeck(slug);
				const assetUrl = await store.embeddedAssetUrls(
					slug,
					Object.values(loaded.doc.slides),
				);
				if (format === "html") {
					const { html } = await exportStandaloneHtml(loaded.doc, {
						assetUrl,
						includeSkipped,
					});
					res.statusCode = 200;
					res.setHeader("Content-Type", "text/html; charset=utf-8");
					res.setHeader(
						"Content-Disposition",
						`attachment; filename="${slugify(loaded.slug)}.html"`,
					);
					res.end(html);
					return;
				}
				const renderer = getSharedRenderer();
				if (format === "pdf") {
					const { pdf } = await exportPdf(renderer, loaded.doc, {
						assetUrl,
						includeSkipped,
					});
					res.statusCode = 200;
					res.setHeader("Content-Type", "application/pdf");
					res.setHeader(
						"Content-Disposition",
						`attachment; filename="${slugify(loaded.slug)}.pdf"`,
					);
					res.end(Buffer.from(pdf));
					return;
				}
				if (format === "png") {
					const target = slideId ?? loaded.doc.slideOrder[0];
					if (!target) throw new StoreError("VALIDATION", "Deck has no slides");
					const { png } = await exportSlidePng(renderer, loaded.doc, target, { assetUrl });
					const idx = loaded.doc.slideOrder.indexOf(target) + 1;
					res.statusCode = 200;
					res.setHeader("Content-Type", "image/png");
					res.setHeader(
						"Content-Disposition",
						`attachment; filename="${slugify(loaded.slug)}-slide-${String(idx).padStart(2, "0")}.png"`,
					);
					res.end(Buffer.from(png));
					return;
				}
				throw new StoreError("VALIDATION", `Unsupported export format "${format}"`);
			}

			return sendJson(res, 404, { error: "NOT_FOUND", message: "Unknown API endpoint" });
		} catch (err) {
			return sendError(res, err);
		}
	};

	const close = () => {
		clearInterval(heartbeat);
		if (debounceTimer) clearTimeout(debounceTimer);
		watcher?.close();
		for (const client of sseClients) client.end();
		sseClients.clear();
	};

	return { middleware, close };
}

const STATIC_MIMES: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".woff2": "font/woff2",
	".woff": "font/woff",
	".ttf": "font/ttf",
	".json": "application/json",
};

export function staticMime(filePath: string): string {
	return STATIC_MIMES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

export function fileExists(p: string): boolean {
	return existsSync(p);
}
