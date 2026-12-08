import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { createFileRoute } from "@tanstack/react-router";
import { getSlidesRuntime } from "~/server/runtime";

async function serveAsset(request: Request, deck: string, splat: string): Promise<Response> {
	const { store } = getSlidesRuntime();
	let filePath: string;
	let mime: string;
	try {
		const resolved = await store.resolveAsset(deck, splat);
		filePath = resolved.fullPath;
		mime = resolved.mimeType;
	} catch {
		return new Response("Asset not found", { status: 404 });
	}

	let size: number;
	try {
		const info = await stat(filePath);
		if (!info.isFile()) return new Response("Asset not found", { status: 404 });
		size = info.size;
	} catch {
		return new Response("Asset not found", { status: 404 });
	}

	const isHead = request.method === "HEAD";
	const rangeHeader = request.headers.get("range");

	if (rangeHeader) {
		const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
		if (!match) {
			return new Response("Invalid Range", {
				status: 416,
				headers: { "content-range": `bytes */${size}` },
			});
		}
		let start = match[1] ? Number(match[1]) : 0;
		let end = match[2] ? Number(match[2]) : size - 1;
		if (!match[1] && match[2]) {
			const suffix = Number(match[2]);
			start = Math.max(0, size - suffix);
			end = size - 1;
		}
		if (
			!Number.isFinite(start) ||
			!Number.isFinite(end) ||
			start < 0 ||
			end >= size ||
			start > end
		) {
			return new Response("Range Not Satisfiable", {
				status: 416,
				headers: { "content-range": `bytes */${size}` },
			});
		}
		const headers = {
			"content-type": mime,
			"accept-ranges": "bytes",
			"content-range": `bytes ${start}-${end}/${size}`,
			"content-length": String(end - start + 1),
			"cache-control": "no-cache",
		};
		if (isHead) return new Response(null, { status: 206, headers });
		const nodeStream = createReadStream(filePath, { start, end });
		return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
			status: 206,
			headers,
		});
	}

	const headers = {
		"content-type": mime,
		"accept-ranges": "bytes",
		"content-length": String(size),
		"cache-control": "no-cache",
	};
	if (isHead) return new Response(null, { status: 200, headers });
	const nodeStream = createReadStream(filePath);
	return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
		status: 200,
		headers,
	});
}

/**
 * Upload allowlist: MIME type -> stored extension, byte cap, and a magic-byte check so the body
 * really is what its content-type claims. SVG is sanitized by the same code as the MCP svg tool.
 */
const MIB = 1024 * 1024;
const UPLOAD_TYPES: Record<
	string,
	{ ext: string; maxBytes: number; sniff?: (b: Uint8Array) => boolean }
> = {
	"image/png": {
		ext: "png",
		maxBytes: 20 * MIB,
		sniff: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
	},
	"image/jpeg": {
		ext: "jpg",
		maxBytes: 20 * MIB,
		sniff: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
	},
	"image/gif": {
		ext: "gif",
		maxBytes: 20 * MIB,
		sniff: (b) => ascii(b, 0, 4) === "GIF8",
	},
	"image/webp": {
		ext: "webp",
		maxBytes: 20 * MIB,
		sniff: (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP",
	},
	"image/svg+xml": { ext: "svg", maxBytes: 52 * 1024 },
	"video/mp4": { ext: "mp4", maxBytes: 100 * MIB, sniff: (b) => ascii(b, 4, 8) === "ftyp" },
	"video/webm": {
		ext: "webm",
		maxBytes: 100 * MIB,
		sniff: (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
	},
};

const ascii = (b: Uint8Array, from: number, to: number) =>
	String.fromCharCode(...b.subarray(from, to));

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json", "cache-control": "no-store" },
	});

/** `My Photo (1).PNG` -> `my-photo-1`: lowercase `[a-z0-9-]`, at most 60 characters. */
function sanitizeBaseName(raw: string): string {
	let name = raw;
	try {
		name = decodeURIComponent(raw);
	} catch {
		// keep the raw value
	}
	name = name.split(/[\\/]/).pop() ?? "";
	name = name.replace(/\.[^.]*$/, "");
	const clean = name
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 60)
		.replace(/-+$/g, "");
	return clean || "upload";
}

/** Reads the body, refusing as soon as it passes `maxBytes` (Content-Length is only a hint). */
async function readCapped(request: Request, maxBytes: number): Promise<Uint8Array | null> {
	const declared = Number(request.headers.get("content-length") ?? "0");
	if (declared > maxBytes) return null;
	if (!request.body) return new Uint8Array();
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel().catch(() => {});
			return null;
		}
		chunks.push(value);
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const c of chunks) {
		out.set(c, offset);
		offset += c.byteLength;
	}
	return out;
}

/**
 * POST /api/decks/<slug>/assets/<original file name>: stores the body under
 * `decks/<slug>/assets/uploads/<sanitized>-<random>.<ext>` and answers the path-form asset ref
 * (`asset:uploads/…`) that slide HTML uses. Behind the Host/Origin middleware like every route.
 */
async function uploadAsset(request: Request, deck: string, splat: string): Promise<Response> {
	const { store } = getSlidesRuntime();
	const mime = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
	const spec = UPLOAD_TYPES[mime];
	if (!spec)
		return json(415, {
			code: "VALIDATION",
			message: "Upload PNG, JPEG, WebP, GIF or SVG images, or MP4/WebM videos",
		});
	let slug: string;
	try {
		slug = await store.resolveDeckSlug(deck);
	} catch {
		return json(404, { code: "NOT_FOUND", message: "Deck not found" });
	}
	const bytes = await readCapped(request, spec.maxBytes);
	if (!bytes)
		return json(413, {
			code: "LIMIT",
			message: `File is larger than ${spec.maxBytes >= MIB ? `${spec.maxBytes / MIB} MiB` : `${spec.maxBytes / 1024} KiB`}`,
		});
	if (bytes.byteLength === 0) return json(400, { code: "VALIDATION", message: "Empty upload" });
	if (spec.sniff && !spec.sniff(bytes))
		return json(415, { code: "VALIDATION", message: `File content is not ${mime}` });
	let payload: Uint8Array | string = bytes;
	if (mime === "image/svg+xml") {
		const { sanitizeSvg } = await import("@slides/deck-store");
		try {
			payload = sanitizeSvg(new TextDecoder().decode(bytes)).svg;
		} catch (err) {
			return json(400, {
				code: "VALIDATION",
				message: err instanceof Error ? err.message : "SVG rejected",
			});
		}
	}
	const filename = `uploads/${sanitizeBaseName(splat || "upload")}-${randomBytes(4).toString("hex")}.${spec.ext}`;
	try {
		const assetId = await store.writeAsset(slug, filename, payload);
		return json(201, {
			assetId,
			src: `asset:${assetId}`,
			mimeType: mime,
			sizeBytes: typeof payload === "string" ? Buffer.byteLength(payload) : payload.byteLength,
		});
	} catch (err) {
		return json(400, {
			code: "VALIDATION",
			message: err instanceof Error ? err.message : "Could not store the file",
		});
	}
}

export const Route = createFileRoute("/api/decks/$deck/assets/$")({
	server: {
		handlers: {
			POST: ({ request, params }) => uploadAsset(request, params.deck, params._splat ?? ""),
			GET: ({ request, params }) => serveAsset(request, params.deck, params._splat ?? ""),
			HEAD: ({ request, params }) => serveAsset(request, params.deck, params._splat ?? ""),
		},
	},
});
