import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import {
	DECK_MODEL_SCHEMA_VERSION,
	type DeckDocument,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	type Slide,
	THEME_PRESETS,
	defaultTheme,
	emptyDeck,
	emptySlide,
	isAssetPath,
	isAssetUuid,
	parseDeckDocument,
	parseSlideHtml,
	serializeSlide,
	slideAssetRefs,
} from "@slides/deck-model";
import { StoreError } from "./errors";
import {
	type CustomFontEntry,
	discoverCustomFonts,
	fontFormatForExt,
	mergeCustomFaces,
} from "./fonts";
import { atomicWriteFile, withDeckLock } from "./lock";
import {
	type CommentThread,
	type DeckListEntry,
	type DeckManifest,
	type LoadedDeck,
	type LocalAssetInfo,
	SLUG_RE,
	commentsFileV2,
	deckManifest,
	parseCommentsFile,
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

export function mimeForExt(filePath: string): string {
	const ext = extname(filePath).toLowerCase();
	return ASSET_MIMES[ext]?.mime ?? "application/octet-stream";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function mimeForFile(
	filename: string,
): { mime: string; kind: "image" | "svg" | "video" } | null {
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

function sha16(parts: readonly string[]): string {
	const h = createHash("sha256");
	for (const p of parts) {
		h.update(p);
		h.update("\0");
	}
	return h.digest("hex").slice(0, 16);
}

function computeMetaHash(manifest: DeckManifest): string {
	return sha16([
		JSON.stringify({
			id: manifest.id,
			title: manifest.title,
			theme: manifest.theme,
			faces: manifest.faces,
			sections: manifest.sections,
			thumbnailSlideId: manifest.thumbnailSlideId ?? null,
			slideOrder: manifest.slides.map((s) => s.id),
		}),
	]);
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
 * Local filesystem deck store (BASE_LAYER §3, R23, N3, N4):
 * - Every deck lives under `decks/<slug>/` with `deck.json`, `slides/NN-*.html`, `assets/`,
 *   `comments.json` (v2, auto-migrating v1), gitignored `exports/`, `.history/`, `.lock`.
 * - Deck argument accepts either folder slug OR deck UUID.
 * - Writes use atomic temp-file+rename under exclusive-create `.lock`.
 * - Unlisted `.html` files in `slides/` are never deleted and are reported as warnings.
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

	exportsDir(slug: string): string {
		return join(this.deckDir(slug), "exports");
	}

	historyDir(slug: string): string {
		return join(this.deckDir(slug), ".history");
	}

	fontsDir(): string {
		return resolve(this.workspaceRoot, "fonts");
	}

	deckFontsDir(slug: string): string {
		return join(this.deckDir(slug), "fonts");
	}

	listCustomFonts(slug?: string): CustomFontEntry[] {
		return discoverCustomFonts(this.workspaceRoot, slug ? this.deckDir(slug) : undefined);
	}

	resolveCustomFontFile(
		slug: string | undefined,
		scope: "workspace" | "deck",
		filename: string,
	): CustomFontEntry | undefined {
		const safeName = basename(filename);
		if (safeName !== filename || safeName.startsWith(".")) return undefined;
		return this.listCustomFonts(slug).find(
			(f) => f.scope === scope && f.filename === safeName,
		);
	}

	async importFont(input: {
		path: string;
		deck?: string;
		name?: string;
		family?: string;
		fontId?: string;
		weight?: string;
		style?: "normal" | "italic";
	}): Promise<CustomFontEntry> {
		const sourcePath = resolve(this.workspaceRoot, input.path);
		let bytes: Buffer;
		try {
			bytes = await readFile(sourcePath);
		} catch (e) {
			const code = (e as NodeJS.ErrnoException | undefined)?.code;
			throw new StoreError(
				code === "ENOENT" ? "NOT_FOUND" : "UNAVAILABLE",
				`Could not read local font at "${input.path}"`,
			);
		}
		const srcExt = extname(sourcePath).toLowerCase();
		const targetBase = input.name
			? input.name.includes(".")
				? basename(input.name)
				: `${basename(input.name)}${srcExt}`
			: basename(sourcePath);
		const fmt = fontFormatForExt(targetBase);
		if (!fmt) {
			throw new StoreError(
				"VALIDATION",
				`Unsupported font extension for "${targetBase}" (allowed: .woff2, .woff, .ttf, .otf)`,
			);
		}
		const slug = input.deck ? await this.resolveDeckSlug(input.deck) : undefined;
		const targetDir = slug ? this.deckFontsDir(slug) : this.fontsDir();
		await mkdir(targetDir, { recursive: true });
		const targetPath = resolve(targetDir, targetBase);
		if (!targetPath.startsWith(targetDir + sep)) {
			throw new StoreError("VALIDATION", `Invalid font filename "${targetBase}"`);
		}
		await atomicWriteFile(targetPath, bytes);

		// If explicit metadata was provided, merge it into fonts.json
		if (input.family || input.fontId || input.weight || input.style) {
			const manifestPath = join(targetDir, "fonts.json");
			let list: Array<Record<string, unknown>> = [];
			try {
				const raw = JSON.parse(await readFile(manifestPath, "utf8")) as unknown;
				if (Array.isArray(raw)) list = raw as Array<Record<string, unknown>>;
				else if (raw && typeof raw === "object" && Array.isArray((raw as { fonts?: unknown }).fonts))
					list = (raw as { fonts: Array<Record<string, unknown>> }).fonts;
			} catch {
				// new manifest
			}
			const nextEntry: Record<string, unknown> = {
				file: targetBase,
				family: input.family ?? targetBase.slice(0, -extname(targetBase).length),
			};
			if (input.fontId) nextEntry.fontId = input.fontId;
			if (input.weight) nextEntry.weight = input.weight;
			if (input.style) nextEntry.style = input.style;
			const idx = list.findIndex((e) => e.file === targetBase);
			if (idx >= 0) list[idx] = nextEntry;
			else list.push(nextEntry);
			await atomicWriteFile(manifestPath, `${JSON.stringify(list, null, 2)}\n`, "utf8");
		}

		const scope: "workspace" | "deck" = slug ? "deck" : "workspace";
		const found = this.resolveCustomFontFile(slug, scope, targetBase);
		if (!found) {
			throw new StoreError("UNAVAILABLE", `Imported font "${targetBase}" could not be loaded`);
		}
		return found;
	}

	/**
	 * Resolves a deck UUID, folder slug, or `decks/<slug>` locator (with optional trailing `/`)
	 * to its folder slug (BASE_LAYER §2).
	 */
	async resolveDeckSlug(idOrSlug: string): Promise<string> {
		let candidate = idOrSlug.trim();
		if (candidate.startsWith("decks/")) candidate = candidate.slice("decks/".length);
		if (candidate.endsWith("/")) candidate = candidate.slice(0, -1);

		if (SLUG_RE.test(candidate)) {
			const manifestPath = join(this.decksDir, candidate, "deck.json");
			try {
				await stat(manifestPath);
				return candidate;
			} catch {
				// Might be a UUID whose lowercase string also matched SLUG_RE; fall through to scan
			}
		}
		if (UUID_RE.test(candidate)) {
			const target = candidate.toLowerCase();
			try {
				const entries = await readdir(this.decksDir, { withFileTypes: true });
				for (const entry of entries) {
					if (!entry.isDirectory() || !SLUG_RE.test(entry.name)) continue;
					try {
						const raw = await readFile(join(this.decksDir, entry.name, "deck.json"), "utf8");
						const parsed = JSON.parse(raw) as { id?: string };
						if (parsed.id?.toLowerCase() === target) return entry.name;
					} catch {
						// ignore invalid folder
					}
				}
			} catch {
				// decksDir missing
			}
		}
		throw new StoreError("NOT_FOUND", `Deck "${idOrSlug}" not found`);
	}

	async withLock<T>(idOrSlug: string, fn: (slug: string) => Promise<T>): Promise<T> {
		const slug = await this.resolveDeckSlug(idOrSlug);
		return withDeckLock(this.deckDir(slug), () => fn(slug));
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
				// Skip incomplete folders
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
		return withDeckLock(dir, () => this.saveDeckUnlocked(slug, doc));
	}

	async loadDeck(idOrSlug: string): Promise<LoadedDeck> {
		const slug = await this.resolveDeckSlug(idOrSlug);
		return this.loadDeckBySlug(slug);
	}

	async loadDeckBySlug(slug: string): Promise<LoadedDeck> {
		const dir = this.deckDir(slug);
		const manifestPath = join(dir, "deck.json");
		let rawManifest: string;
		try {
			rawManifest = await readFile(manifestPath, "utf8");
		} catch {
			throw new StoreError("NOT_FOUND", `Deck "${slug}" not found at ${manifestPath}`);
		}
		const manifest = deckManifest.parse(JSON.parse(rawManifest));
		const customFonts = this.listCustomFonts(slug);
		const baseDoc: DeckDocument = {
			schemaVersion: DECK_MODEL_SCHEMA_VERSION,
			id: manifest.id,
			title: manifest.title,
			width: SLIDE_WIDTH,
			height: SLIDE_HEIGHT,
			theme: manifest.theme,
			faces: mergeCustomFaces(manifest.faces, customFonts),
			thumbnailSlideId: manifest.thumbnailSlideId ?? null,
			slideOrder: manifest.slides.map((s) => s.id),
			slides: {},
			sections: manifest.sections,
		};
		const slidesDir = resolve(dir, "slides");
		const slideFiles: Record<string, string> = {};
		const slideHashes: Record<string, string> = {};
		const rawHtmls: string[] = [];
		const listedFiles = new Set<string>();

		for (const entry of manifest.slides) {
			const slidePath = resolve(slidesDir, entry.file);
			if (!slidePath.startsWith(slidesDir + sep))
				throw new StoreError("VALIDATION", `Invalid slide file path "${entry.file}"`);
			listedFiles.add(entry.file);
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
			slideHashes[entry.id] = sha16([
				entry.title,
				entry.status,
				String(entry.skipped),
				html,
			]);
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
					{
						errors: parsed.diagnostics.map((d) => ({
							message: d.message,
							path: d.path,
							code: d.code,
							slideId: entry.id,
						})),
					},
				);
			}
			const slide: Slide = {
				...parsed.slide,
				title: entry.title,
				status: entry.status,
				skipped: entry.skipped,
				sources: [],
			};
			baseDoc.slides[entry.id] = slide;
			slideFiles[entry.id] = entry.file;
		}

		// BASE_LAYER §3: report unlisted .html files in slides/ as warnings, never delete them.
		const warnings: string[] = [];
		try {
			const diskFiles = await readdir(slidesDir);
			for (const f of diskFiles.sort()) {
				if (f.endsWith(".html") && !listedFiles.has(f)) {
					warnings.push(`Unlisted slide HTML file in slides/: ${f} (left untouched)`);
				}
			}
		} catch {
			// slidesDir missing
		}

		const validated = parseDeckDocument(baseDoc);
		return {
			slug,
			dir,
			rev: sha16([rawManifest, ...rawHtmls]),
			doc: validated,
			slideFiles,
			slideHashes,
			metaHash: computeMetaHash(manifest),
			warnings,
		};
	}

	async saveDeck(
		idOrSlug: string,
		doc: DeckDocument,
		opts?: { preserveFiles?: Record<string, string>; ownedFiles?: Iterable<string> },
	): Promise<LoadedDeck> {
		const slug = await this.resolveDeckSlug(idOrSlug);
		return withDeckLock(this.deckDir(slug), () => this.saveDeckUnlocked(slug, doc, opts));
	}

	/** Internal unlocked save (caller MUST hold `.lock` on `decks/<slug>`). */
	async saveDeckUnlocked(
		slug: string,
		doc: DeckDocument,
		opts?: { preserveFiles?: Record<string, string>; ownedFiles?: Iterable<string> },
	): Promise<LoadedDeck> {
		const validated = parseDeckDocument(doc);
		const dir = this.deckDir(slug);
		const slidesDir = join(dir, "slides");
		await mkdir(slidesDir, { recursive: true });
		await mkdir(join(dir, "assets"), { recursive: true });

		// Determine files previously owned by the manifest so we ONLY remove old files we owned
		// (when a slide is renamed or removed) and NEVER touch unlisted hand-made .html files.
		const previouslyOwned = new Set<string>(opts?.ownedFiles ?? []);
		if (previouslyOwned.size === 0) {
			try {
				const rawPrev = await readFile(join(dir, "deck.json"), "utf8");
				const prev = deckManifest.safeParse(JSON.parse(rawPrev));
				if (prev.success) {
					for (const s of prev.data.slides) previouslyOwned.add(s.file);
				}
			} catch {
				// New deck
			}
		}

		const usedNames = new Set<string>();
		const manifestSlides: DeckManifest["slides"] = [];
		const slideFiles: Record<string, string> = {};
		const slideHashes: Record<string, string> = {};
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
			await atomicWriteFile(join(slidesDir, file), html, "utf8");
			htmls.push(html);
			slideFiles[slideId] = file;
			slideHashes[slideId] = sha16([
				slide.title,
				slide.status,
				String(slide.skipped),
				html,
			]);
			manifestSlides.push({
				id: slideId,
				file,
				title: slide.title,
				status: slide.status,
				skipped: slide.skipped,
			});
		}

		// Delete ONLY old files previously owned by the manifest that are no longer referenced
		for (const owned of previouslyOwned) {
			if (!usedNames.has(owned)) {
				await rm(join(slidesDir, owned), { force: true });
			}
		}

		// Collect warnings for unlisted .html files still present
		const warnings: string[] = [];
		try {
			const diskFiles = await readdir(slidesDir);
			for (const f of diskFiles.sort()) {
				if (f.endsWith(".html") && !usedNames.has(f)) {
					warnings.push(`Unlisted slide HTML file in slides/: ${f} (left untouched)`);
				}
			}
		} catch {
			// ignore
		}

		const manifest: DeckManifest = {
			schemaVersion: DECK_MODEL_SCHEMA_VERSION,
			id: validated.id,
			title: validated.title,
			theme: validated.theme,
			faces: validated.faces,
			sections: validated.sections,
			thumbnailSlideId: validated.thumbnailSlideId ?? null,
			slides: manifestSlides,
		};
		const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
		await atomicWriteFile(join(dir, "deck.json"), manifestJson, "utf8");

		return {
			slug,
			dir,
			rev: sha16([manifestJson, ...htmls]),
			doc: validated,
			slideFiles,
			slideHashes,
			metaHash: computeMetaHash(manifest),
			warnings,
		};
	}

	async listAssets(idOrSlug: string): Promise<LocalAssetInfo[]> {
		const slug = await this.resolveDeckSlug(idOrSlug);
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
				if (!isAssetPath(rel) && !isAssetUuid(rel)) continue;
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
		idOrSlug: string,
		assetId: string,
	): Promise<{ fullPath: string; mimeType: string; kind: "image" | "svg" | "video" }> {
		const slug = await this.resolveDeckSlug(idOrSlug);
		if (!isAssetPath(assetId) && !isAssetUuid(assetId))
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

	async writeAsset(
		idOrSlug: string,
		filename: string,
		bytes: Uint8Array | string,
	): Promise<string> {
		const slug = await this.resolveDeckSlug(idOrSlug);
		const clean = filename.replace(/^\/+/, "").replace(/[^a-zA-Z0-9._/-]/g, "-");
		if (!isAssetPath(clean) && !isAssetUuid(clean))
			throw new StoreError("VALIDATION", `Invalid asset filename "${filename}"`);
		const assetsDir = resolve(this.deckDir(slug), "assets");
		const fullPath = resolve(assetsDir, clean);
		if (!fullPath.startsWith(assetsDir + sep))
			throw new StoreError("VALIDATION", `Asset path escapes deck assets directory`);
		await atomicWriteFile(fullPath, bytes);
		return clean;
	}

	/**
	 * BASE_LAYER §6 & §17.10 `asset_import`: copies a local file into `decks/<slug>/assets/`.
	 * Remote `url` is explicitly rejected with `UNAVAILABLE` in local-only `slides`.
	 */
	async importAsset(
		idOrSlug: string,
		input: { path?: string; url?: string; name?: string },
	): Promise<LocalAssetInfo & { src: string }> {
		if (input.url) {
			throw new StoreError(
				"UNAVAILABLE",
				"Remote URL asset import is disabled in local-only slides; pass a local file path instead",
			);
		}
		if (!input.path) {
			throw new StoreError("VALIDATION", "Provide a local file path to import");
		}
		const slug = await this.resolveDeckSlug(idOrSlug);
		const sourcePath = resolve(this.workspaceRoot, input.path);
		let bytes: Buffer;
		try {
			bytes = await readFile(sourcePath);
		} catch (e) {
			const code = (e as NodeJS.ErrnoException | undefined)?.code;
			throw new StoreError(
				code === "ENOENT" ? "NOT_FOUND" : "UNAVAILABLE",
				`Could not read local asset at "${input.path}"`,
			);
		}
		const srcExt = extname(sourcePath).toLowerCase();
		const targetBase = input.name
			? input.name.includes(".")
				? input.name
				: `${input.name}${srcExt}`
			: basename(sourcePath);
		const info = mimeForFile(targetBase);
		if (!info) {
			throw new StoreError(
				"VALIDATION",
				`Unsupported media extension for "${targetBase}" (allowed: png, jpg, jpeg, webp, gif, svg, mp4, webm, mov)`,
			);
		}
		const assetId = await this.writeAsset(slug, targetBase, bytes);
		const out: LocalAssetInfo & { src: string } = {
			assetId,
			src: `asset:${assetId}`,
			kind: info.kind,
			mimeType: info.mime,
			sizeBytes: bytes.byteLength,
		};
		if (info.mime === "image/png") {
			const dims = readPngDimensions(bytes);
			if (dims) {
				out.width = dims.width;
				out.height = dims.height;
			}
		} else if (info.kind === "svg") {
			const vb = readSvgViewBox(bytes.toString("utf8"));
			if (vb) out.viewBox = vb;
		}
		return out;
	}

	async embeddedAssetUrls(
		idOrSlug: string,
		slides: Iterable<Slide>,
		opts: { strict?: boolean } = {},
	): Promise<(assetId: string) => string | null> {
		const slug = await this.resolveDeckSlug(idOrSlug);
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

	// --- Comments v2 persistence (with transparent v1 read migration) ---

	commentsPath(slug: string): string {
		return join(this.deckDir(slug), "comments.json");
	}

	async loadComments(idOrSlug: string): Promise<CommentThread[]> {
		const slug = await this.resolveDeckSlug(idOrSlug);
		return this.loadCommentsBySlug(slug);
	}

	async loadCommentsBySlug(slug: string): Promise<CommentThread[]> {
		try {
			const raw = await readFile(this.commentsPath(slug), "utf8");
			const { threads } = parseCommentsFile(JSON.parse(raw));
			return threads;
		} catch {
			return [];
		}
	}

	async saveCommentsUnlocked(slug: string, threads: CommentThread[]): Promise<CommentThread[]> {
		const payload = commentsFileV2.parse({ version: 2, threads });
		await atomicWriteFile(
			this.commentsPath(slug),
			`${JSON.stringify(payload, null, 2)}\n`,
			"utf8",
		);
		return payload.threads;
	}

	async saveComments(idOrSlug: string, threads: CommentThread[]): Promise<CommentThread[]> {
		const slug = await this.resolveDeckSlug(idOrSlug);
		return withDeckLock(this.deckDir(slug), () => this.saveCommentsUnlocked(slug, threads));
	}
}
