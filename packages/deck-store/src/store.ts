import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import {
	DECK_MODEL_SCHEMA_VERSION,
	type DeckDocument,
	type Element,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	type Slide,
	THEME_PRESETS,
	defaultTheme,
	emptyDeck,
	emptySlide,
	isValidAssetId,
	parseDeckDocument,
	parseSlideHtml,
	serializeSlide,
	slideAssetRefs,
} from "@slides/deck-model";
import { StoreError } from "./errors";
import {
	type CommentAnchor,
	type CommentThread,
	type DeckListEntry,
	type DeckManifest,
	type LoadedDeck,
	type LocalAssetInfo,
	SLUG_RE,
	commentsFile,
	deckManifest,
} from "./types";

const ASSET_MIMES: Record<string, { mime: string; kind: "image" | "svg" | "video" }> = {
	".png": { mime: "image/png", kind: "image" },
	".jpg": { mime: "image/jpeg", kind: "image" },
	".jpeg": { mime: "image/jpeg", kind: "image" },
	".webp": { mime: "image/webp", kind: "image" },
	".gif": { mime: "image/gif", kind: "image" },
	".svg": { mime: "image/svg+xml", kind: "svg" },
	".mp4": { mime: "video/mp4", kind: "video" },
	".webm": { mime: "video/webm", kind: "video" },
	".mov": { mime: "video/quicktime", kind: "video" },
};

export function mimeForFile(filename: string): { mime: string; kind: "image" | "svg" | "video" } | null {
	return ASSET_MIMES[extname(filename).toLowerCase()] ?? null;
}

export function slugify(input: string): string {
	const s = input
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48);
	return s || "deck";
}

function slideFilename(index: number, title: string, id: string): string {
	const num = String(index + 1).padStart(2, "0");
	const base = slugify(title || "slide").slice(0, 32);
	return `${num}-${base || id.slice(0, 8)}.html`;
}

function computeRev(manifestJson: string, slideHtmls: string[]): string {
	const h = createHash("sha256");
	h.update(manifestJson);
	for (const s of slideHtmls) {
		h.update("\0");
		h.update(s);
	}
	return h.digest("hex").slice(0, 16);
}

function readPngDimensions(buf: Buffer): { width: number; height: number } | undefined {
	if (buf.length < 24 || buf.toString("hex", 0, 8) !== "89504e470d0a1a0a") return undefined;
	return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function readSvgViewBox(text: string): [number, number, number, number] | undefined {
	const m = /viewBox="([^"]+)"/.exec(text);
	if (!m) return undefined;
	const parts = m[1]!.trim().split(/[\s,]+/).map(Number);
	if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2]! > 0 && parts[3]! > 0)
		return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
	return undefined;
}

/**
 * Local filesystem deck store: every deck lives under `<decksDir>/<slug>/` with
 * `deck.json`, human-readable `slides/*.html`, local `assets/*`, and `comments.json`.
 */
export class DeckStore {
	readonly decksDir: string;

	constructor(public readonly workspaceRoot: string) {
		this.decksDir = resolve(workspaceRoot, "decks");
	}

	assertSlug(slug: string): string {
		if (!SLUG_RE.test(slug))
			throw new StoreError("VALIDATION", `Invalid deck slug "${slug}"`);
		return slug;
	}

	deckDir(slug: string): string {
		return resolve(this.decksDir, this.assertSlug(slug));
	}

	async listDecks(): Promise<DeckListEntry[]> {
		await mkdir(this.decksDir, { recursive: true });
		const entries = await readdir(this.decksDir, { withFileTypes: true });
		const results: DeckListEntry[] = [];
		for (const entry of entries) {
			if (!entry.isDirectory() || !SLUG_RE.test(entry.name)) continue;
			const manifestPath = join(this.decksDir, entry.name, "deck.json");
			try {
				const raw = await readFile(manifestPath, "utf8");
				const parsed = deckManifest.parse(JSON.parse(raw));
				const info = await stat(manifestPath);
				const comments = await this.loadComments(entry.name);
				results.push({
					slug: entry.name,
					id: parsed.id,
					title: parsed.title,
					slideCount: parsed.slides.length,
					themeName: parsed.theme.name,
					colors: parsed.theme.colors,
					openCommentCount: comments.filter((c) => c.state === "open").length,
					updatedAt: info.mtime.toISOString(),
				});
			} catch {
				// Skip incomplete or non-deck folders
			}
		}
		return results.sort((a, b) => a.slug.localeCompare(b.slug));
	}

	async createDeck(input: {
		slug?: string;
		title: string;
		preset?: string;
		empty?: boolean;
	}): Promise<LoadedDeck> {
		const slug = this.assertSlug(input.slug ? slugify(input.slug) : slugify(input.title));
		const dir = this.deckDir(slug);
		try {
			await stat(join(dir, "deck.json"));
			throw new StoreError("CONFLICT", `Deck "${slug}" already exists`);
		} catch (e) {
			if (e instanceof StoreError) throw e;
		}
		const theme =
			input.preset && THEME_PRESETS[input.preset]
				? structuredClone(THEME_PRESETS[input.preset]!)
				: structuredClone(defaultTheme);
		const deckId = randomUUID();
		const doc = emptyDeck(deckId, input.title);
		doc.theme = theme;
		if (!input.empty) {
			const slideId = randomUUID();
			const slide = emptySlide(slideId, input.title, "ready");
			slide.background = structuredClone(theme.background);
			doc.slideOrder.push(slideId);
			doc.slides[slideId] = slide;
		}
		await mkdir(join(dir, "slides"), { recursive: true });
		await mkdir(join(dir, "assets"), { recursive: true });
		return this.saveDeck(slug, doc);
	}

	async loadDeck(slug: string): Promise<LoadedDeck> {
		const dir = this.deckDir(slug);
		const manifestPath = join(dir, "deck.json");
		let rawManifest: string;
		try {
			rawManifest = await readFile(manifestPath, "utf8");
		} catch {
			throw new StoreError("NOT_FOUND", `Deck "${slug}" not found at ${manifestPath}`);
		}
		const manifest = deckManifest.parse(JSON.parse(rawManifest));
		const baseDoc: DeckDocument = {
			schemaVersion: DECK_MODEL_SCHEMA_VERSION,
			id: manifest.id,
			title: manifest.title,
			width: SLIDE_WIDTH,
			height: SLIDE_HEIGHT,
			theme: manifest.theme,
			faces: manifest.faces,
			thumbnailSlideId: manifest.slides[0]?.id ?? null,
			slideOrder: manifest.slides.map((s) => s.id),
			slides: {},
			sections: manifest.sections,
		};
		const slideFiles: Record<string, string> = {};
		const rawHtmls: string[] = [];
		for (const entry of manifest.slides) {
			const slidePath = resolve(dir, "slides", entry.file);
			if (!slidePath.startsWith(resolve(dir, "slides") + sep))
				throw new StoreError("VALIDATION", `Invalid slide file path "${entry.file}"`);
			let html: string;
			try {
				html = await readFile(slidePath, "utf8");
			} catch {
				throw new StoreError(
					"NOT_FOUND",
					`Slide file "${entry.file}" missing for slide ${entry.id}`,
				);
			}
			rawHtmls.push(html);
			const parsed = parseSlideHtml(html, {
				doc: baseDoc,
				slideId: entry.id,
				newId: () => randomUUID(),
			});
			if (!parsed.ok) {
				throw new StoreError(
					"VALIDATION",
					`Failed to parse ${entry.file}: ${parsed.diagnostics.map((d) => d.message).join("; ")}`,
					{ file: entry.file, diagnostics: parsed.diagnostics },
				);
			}
			const slide: Slide = {
				...parsed.slide,
				title: entry.title,
				status: entry.status,
				skipped: entry.skipped,
			};
			baseDoc.slides[entry.id] = slide;
			slideFiles[entry.id] = entry.file;
		}
		const validated = parseDeckDocument(baseDoc);
		return {
			slug,
			dir,
			rev: computeRev(rawManifest, rawHtmls),
			doc: validated,
			slideFiles,
		};
	}

	async saveDeck(
		slug: string,
		doc: DeckDocument,
		opts?: { preserveFiles?: Record<string, string> },
	): Promise<LoadedDeck> {
		const validated = parseDeckDocument(doc);
		const dir = this.deckDir(slug);
		const slidesDir = join(dir, "slides");
		await mkdir(slidesDir, { recursive: true });
		await mkdir(join(dir, "assets"), { recursive: true });

		const usedNames = new Set<string>();
		const manifestSlides: DeckManifest["slides"] = [];
		const slideFiles: Record<string, string> = {};
		const htmls: string[] = [];

		for (const [index, slideId] of validated.slideOrder.entries()) {
			const slide = validated.slides[slideId]!;
			let file = slideFilename(index, slide.title, slideId);
			if (opts?.preserveFiles?.[slideId]) {
				const prev = opts.preserveFiles[slideId]!;
				const prefix = `${String(index + 1).padStart(2, "0")}-`;
				if (prev.startsWith(prefix)) file = prev;
			}
			while (usedNames.has(file)) {
				file = `${file.replace(/\.html$/, "")}-${slideId.slice(0, 6)}.html`;
			}
			usedNames.add(file);
			const html = `${serializeSlide(slide, { doc: validated })}\n`;
			await writeFile(join(slidesDir, file), html, "utf8");
			htmls.push(html);
			slideFiles[slideId] = file;
			manifestSlides.push({
				id: slideId,
				file,
				title: slide.title,
				status: slide.status,
				skipped: slide.skipped,
			});
		}

		// Clean up stale slide HTML files
		const existing = await readdir(slidesDir);
		for (const f of existing) {
			if (f.endsWith(".html") && !usedNames.has(f)) {
				await rm(join(slidesDir, f), { force: true });
			}
		}

		const manifest: DeckManifest = {
			schemaVersion: DECK_MODEL_SCHEMA_VERSION,
			id: validated.id,
			title: validated.title,
			theme: validated.theme,
			faces: validated.faces,
			sections: validated.sections,
			slides: manifestSlides,
		};
		const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
		await writeFile(join(dir, "deck.json"), manifestJson, "utf8");

		return {
			slug,
			dir,
			rev: computeRev(manifestJson, htmls),
			doc: validated,
			slideFiles,
		};
	}

	async listAssets(slug: string): Promise<LocalAssetInfo[]> {
		const assetsDir = join(this.deckDir(slug), "assets");
		await mkdir(assetsDir, { recursive: true });
		const out: LocalAssetInfo[] = [];
		const walk = async (dir: string) => {
			const entries = await readdir(dir, { withFileTypes: true });
			for (const entry of entries) {
				if (entry.name.startsWith(".")) continue;
				const full = join(dir, entry.name);
				if (entry.isDirectory()) {
					await walk(full);
					continue;
				}
				const info = mimeForFile(entry.name);
				if (!info) continue;
				const rel = relative(assetsDir, full).split(sep).join("/");
				if (!isValidAssetId(rel)) continue;
				const st = await stat(full);
				const item: LocalAssetInfo = {
					assetId: rel,
					kind: info.kind,
					mimeType: info.mime,
					sizeBytes: st.size,
				};
				if (info.mime === "image/png") {
					const buf = await readFile(full);
					const dims = readPngDimensions(buf);
					if (dims) {
						item.width = dims.width;
						item.height = dims.height;
					}
				} else if (info.kind === "svg") {
					const text = await readFile(full, "utf8");
					const vb = readSvgViewBox(text);
					if (vb) item.viewBox = vb;
				}
				out.push(item);
			}
		};
		await walk(assetsDir);
		return out.sort((a, b) => a.assetId.localeCompare(b.assetId));
	}

	async resolveAsset(
		slug: string,
		assetId: string,
	): Promise<{ fullPath: string; mimeType: string; kind: "image" | "svg" | "video" }> {
		if (!isValidAssetId(assetId))
			throw new StoreError("VALIDATION", `Invalid asset id "${assetId}"`);
		const assetsDir = resolve(this.deckDir(slug), "assets");
		const fullPath = resolve(assetsDir, assetId);
		if (!fullPath.startsWith(assetsDir + sep))
			throw new StoreError("VALIDATION", `Asset path escapes deck assets directory`);
		const info = mimeForFile(fullPath);
		if (!info)
			throw new StoreError("VALIDATION", `Unsupported asset file type for "${assetId}"`);
		try {
			await stat(fullPath);
		} catch {
			throw new StoreError("NOT_FOUND", `Local asset "${assetId}" not found in ${assetsDir}`);
		}
		return { fullPath, mimeType: info.mime, kind: info.kind };
	}

	async writeAsset(slug: string, filename: string, bytes: Uint8Array | string): Promise<string> {
		const clean = filename
			.replace(/^\/+/, "")
			.replace(/[^a-zA-Z0-9._/-]/g, "-");
		if (!isValidAssetId(clean))
			throw new StoreError("VALIDATION", `Invalid asset filename "${filename}"`);
		const assetsDir = resolve(this.deckDir(slug), "assets");
		const fullPath = resolve(assetsDir, clean);
		if (!fullPath.startsWith(assetsDir + sep))
			throw new StoreError("VALIDATION", `Asset path escapes deck assets directory`);
		await mkdir(resolve(fullPath, ".."), { recursive: true });
		await writeFile(fullPath, bytes);
		return clean;
	}

	async embeddedAssetUrls(
		slug: string,
		slides: Iterable<Slide>,
		opts: { strict?: boolean } = {},
	): Promise<(assetId: string) => string | null> {
		const urls = new Map<string, string | null>();
		const ids = new Set<string>();
		const failed: string[] = [];
		for (const slide of slides)
			for (const ref of slideAssetRefs(slide)) if (!("kind" in ref)) ids.add(ref.assetId);
		await Promise.all(
			[...ids].map(async (id) => {
				try {
					const resolved = await this.resolveAsset(slug, id);
					if (resolved.kind === "video") {
						urls.set(id, null);
						return;
					}
					const bytes = await readFile(resolved.fullPath);
					urls.set(id, `data:${resolved.mimeType};base64,${bytes.toString("base64")}`);
				} catch {
					urls.set(id, null);
					failed.push(id);
				}
			}),
		);
		if (opts.strict && failed.length) {
			throw new StoreError(
				"NOT_FOUND",
				`Could not load local slide asset(s): ${failed.join(", ")}`,
				{ assets: failed },
			);
		}
		return (id) => urls.get(id) ?? null;
	}

	// --- Comments persistence ---

	private commentsPath(slug: string): string {
		return join(this.deckDir(slug), "comments.json");
	}

	async loadComments(slug: string): Promise<CommentThread[]> {
		try {
			const raw = await readFile(this.commentsPath(slug), "utf8");
			return commentsFile.parse(JSON.parse(raw)).threads;
		} catch {
			return [];
		}
	}

	async saveComments(slug: string, threads: CommentThread[]): Promise<CommentThread[]> {
		const payload = commentsFile.parse({ version: 1, threads });
		await writeFile(this.commentsPath(slug), `${JSON.stringify(payload, null, 2)}\n`, "utf8");
		return payload.threads;
	}

	async addComment(
		slug: string,
		input: { anchor: CommentAnchor; body: string },
	): Promise<CommentThread> {
		const threads = await this.loadComments(slug);
		const now = new Date().toISOString();
		const thread: CommentThread = {
			id: randomUUID(),
			state: "open",
			anchor: input.anchor,
			body: input.body.trim(),
			replies: [],
			createdAt: now,
			updatedAt: now,
		};
		threads.push(thread);
		await this.saveComments(slug, threads);
		return thread;
	}

	async updateComment(
		slug: string,
		id: string,
		patch: { body?: string; state?: "open" | "resolved"; anchor?: CommentAnchor },
	): Promise<CommentThread> {
		const threads = await this.loadComments(slug);
		const idx = threads.findIndex((t) => t.id === id);
		if (idx < 0) throw new StoreError("NOT_FOUND", `Comment ${id} not found`);
		const prev = threads[idx]!;
		const next: CommentThread = {
			...prev,
			...(patch.body !== undefined ? { body: patch.body.trim() } : {}),
			...(patch.state !== undefined ? { state: patch.state } : {}),
			...(patch.anchor !== undefined ? { anchor: patch.anchor } : {}),
			updatedAt: new Date().toISOString(),
		};
		threads[idx] = next;
		await this.saveComments(slug, threads);
		return next;
	}

	async replyComment(
		slug: string,
		id: string,
		input: { author: "user" | "agent"; body: string },
	): Promise<CommentThread> {
		const threads = await this.loadComments(slug);
		const idx = threads.findIndex((t) => t.id === id);
		if (idx < 0) throw new StoreError("NOT_FOUND", `Comment ${id} not found`);
		const now = new Date().toISOString();
		const prev = threads[idx]!;
		const next: CommentThread = {
			...prev,
			replies: [
				...prev.replies,
				{ id: randomUUID(), author: input.author, body: input.body.trim(), createdAt: now },
			],
			updatedAt: now,
		};
		threads[idx] = next;
		await this.saveComments(slug, threads);
		return next;
	}

	async deleteComment(slug: string, id: string): Promise<void> {
		const threads = await this.loadComments(slug);
		const next = threads.filter((t) => t.id !== id);
		if (next.length === threads.length)
			throw new StoreError("NOT_FOUND", `Comment ${id} not found`);
		await this.saveComments(slug, next);
	}
}

function summarizeElement(el: Element): string {
	if (el.type === "text") {
		const text = el.text.paragraphs
			.map((p) => p.runs.map((r) => r.text).join(""))
			.join(" ")
			.trim();
		const snippet = text.length > 48 ? `${text.slice(0, 48)}…` : text;
		const tag = el.text.paragraphs[0]?.tag ?? "p";
		return snippet ? `${tag} "${snippet}"` : `${tag} (${el.name || "text"})`;
	}
	return el.name ? `${el.type} "${el.name}"` : el.type;
}

/**
 * Formats one or more comment threads as clean, agent-ready Markdown for copying to clipboard.
 */
export function formatCommentsForClipboard(
	loaded: LoadedDeck,
	threads: readonly CommentThread[],
): string {
	if (threads.length === 0) return "";
	const bySlide = new Map<string, CommentThread[]>();
	for (const t of threads) {
		const list = bySlide.get(t.anchor.slideId) ?? [];
		list.push(t);
		bySlide.set(t.anchor.slideId, list);
	}
	const lines: string[] = [
		`## Slide Comments — ${loaded.doc.title} (\`decks/${loaded.slug}\`)`,
		"",
	];
	const orderedSlideIds = [
		...loaded.doc.slideOrder.filter((id) => bySlide.has(id)),
		...[...bySlide.keys()].filter((id) => !loaded.doc.slideOrder.includes(id)),
	];
	for (const slideId of orderedSlideIds) {
		const slideThreads = bySlide.get(slideId)!;
		const slideIndex = loaded.doc.slideOrder.indexOf(slideId);
		const slide = loaded.doc.slides[slideId];
		const file = loaded.slideFiles[slideId];
		const label =
			slideIndex >= 0
				? `Slide ${slideIndex + 1}${slide?.title ? `: ${slide.title}` : ""}`
				: `Slide (${slideId})`;
		const fileNote = file ? ` — \`decks/${loaded.slug}/slides/${file}\`` : "";
		lines.push(`### ${label}${fileNote} (slideId: \`${slideId}\`)`);
		slideThreads.forEach((t, i) => {
			const parts: string[] = [];
			if (t.anchor.kind === "element") {
				const el = slide?.elements[t.anchor.elementId];
				const desc = el ? summarizeElement(el) : `element (missing)`;
				parts.push(`Element: ${desc} (\`data-id="${t.anchor.elementId}"\`)`);
			} else if (t.anchor.kind === "region") {
				const r = t.anchor.rect;
				const x1 = Math.round(r.x * SLIDE_WIDTH);
				const y1 = Math.round(r.y * SLIDE_HEIGHT);
				if (r.width > 0 && r.height > 0) {
					const x2 = Math.round((r.x + r.width) * SLIDE_WIDTH);
					const y2 = Math.round((r.y + r.height) * SLIDE_HEIGHT);
					parts.push(`Region: x=${x1}..${x2}, y=${y1}..${y2} (${x2 - x1}×${y2 - y1}px)`);
				} else {
					parts.push(`Point: (${x1}, ${y1}) on 1920×1080 canvas`);
				}
			} else {
				parts.push("Whole slide");
			}
			if (t.anchor.animation) {
				parts.push(
					`Animation step ${t.anchor.animation.step}/${t.anchor.animation.totalSteps}`,
				);
			}
			lines.push(`${i + 1}. **[${parts.join(" | ")}]**`);
			for (const bodyLine of t.body.split("\n")) {
				lines.push(`   ${bodyLine}`);
			}
			for (const reply of t.replies) {
				const who = reply.author === "agent" ? "Agent" : "Follow-up";
				lines.push(`   - *${who}:* ${reply.body.replace(/\n/g, " ")}`);
			}
		});
		lines.push("");
	}
	return lines.join("\n").trimEnd();
}
