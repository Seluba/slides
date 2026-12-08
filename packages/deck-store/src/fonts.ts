import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, extname, join, resolve } from "node:path";
import { BUNDLED_FONTS, type FontRef, LIMITS } from "@slides/deck-model";

const require = createRequire(import.meta.url);

export const EMBEDDED_BUNDLED_FONTS_KEY = Symbol.for("slides.embedded.bundledFonts.v1");

export type BundledFontAssetKey =
	| "inter"
	| "geist"
	| "geist-mono"
	| "ibm-plex-sans"
	| "ibm-plex-mono-400"
	| "ibm-plex-mono-500"
	| "paper-mono-regular"
	| "paper-mono-medium"
	| "paper-mono-semibold";

export type EmbeddedFontBytesProvider = () => Uint8Array;

export function registerEmbeddedBundledFonts(
	map: Partial<Record<BundledFontAssetKey, Uint8Array | EmbeddedFontBytesProvider>>,
): void {
	(globalThis as Record<symbol, unknown>)[EMBEDDED_BUNDLED_FONTS_KEY] = map;
}

function getEmbeddedBundledFontBytes(key: BundledFontAssetKey): Uint8Array | undefined {
	const map = (globalThis as Record<symbol, Record<string, Uint8Array | EmbeddedFontBytesProvider> | undefined>)[
		EMBEDDED_BUNDLED_FONTS_KEY
	];
	const entry = map?.[key];
	if (!entry) return undefined;
	return typeof entry === "function" ? entry() : entry;
}

function resolvePaperMono(name: string): string {
	const filename = `PaperMono-${name}.ttf`;
	const candidates: string[] = [];
	try {
		candidates.push(new URL(`../fonts/${filename}`, import.meta.url).pathname);
	} catch {
		// ignore
	}
	if (process.env.SLIDES_ROOT) {
		const root = resolve(process.env.SLIDES_ROOT);
		candidates.push(join(root, "packages/deck-store/fonts", filename));
		candidates.push(join(root, "apps/web/public/fonts", filename));
	}
	let dir = resolve(process.cwd());
	for (let i = 0; i < 6; i++) {
		candidates.push(join(dir, "packages/deck-store/fonts", filename));
		candidates.push(join(dir, "apps/web/public/fonts", filename));
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	for (const p of candidates) {
		if (existsSync(p)) return p;
	}
	return candidates[0] ?? filename;
}

export type FontFormat = "woff2" | "woff" | "truetype" | "opentype";

export interface EmbeddedFont {
	fontId: string;
	family: string;
	weight: string;
	style: "normal" | "italic";
	file?: string;
	format: FontFormat;
	mime: string;
	readBytes: () => Promise<Uint8Array>;
	readBytesSync: () => Uint8Array;
}

export interface CustomFontEntry extends EmbeddedFont {
	file: string;
	filename: string;
	scope: "workspace" | "deck";
	assetHash: string;
}

export const FONT_EXTENSIONS: Record<string, { format: FontFormat; mime: string }> = {
	".woff2": { format: "woff2", mime: "font/woff2" },
	".woff": { format: "woff", mime: "font/woff" },
	".ttf": { format: "truetype", mime: "font/ttf" },
	".otf": { format: "opentype", mime: "font/otf" },
};

export function fontFormatForExt(filename: string): { format: FontFormat; mime: string } | null {
	return FONT_EXTENSIONS[extname(filename).toLowerCase()] ?? null;
}

let bundledCssCache: Promise<string> | undefined;

type BundledFileSpec = {
	key: BundledFontAssetKey;
	weight: string;
	style: "normal" | "italic";
	format: "woff2" | "truetype";
	resolvePath: () => string;
};

function makeBundledEntry(
	fontId: string,
	family: string,
	spec: BundledFileSpec,
): EmbeddedFont {
	const mime = spec.format === "woff2" ? "font/woff2" : "font/ttf";
	let resolvedPath: string | undefined;
	const getPath = () => {
		resolvedPath ??= spec.resolvePath();
		return resolvedPath;
	};
	return {
		fontId,
		family,
		weight: spec.weight,
		style: spec.style,
		format: spec.format,
		mime,
		get file() {
			return getEmbeddedBundledFontBytes(spec.key) ? undefined : getPath();
		},
		async readBytes() {
			const embedded = getEmbeddedBundledFontBytes(spec.key);
			if (embedded) return embedded;
			return new Uint8Array(await readFile(getPath()));
		},
		readBytesSync() {
			const embedded = getEmbeddedBundledFontBytes(spec.key);
			if (embedded) return embedded;
			return new Uint8Array(readFileSync(getPath()));
		},
	};
}

export function bundledFonts(): EmbeddedFont[] {
	const woff2 = (
		key: BundledFontAssetKey,
		weight: string,
		resolvePath: () => string,
	): BundledFileSpec => ({
		key,
		weight,
		style: "normal",
		format: "woff2",
		resolvePath,
	});
	const variable = (pkg: BundledFontAssetKey & ("inter" | "geist" | "geist-mono" | "ibm-plex-sans")) =>
		() => require.resolve(`@fontsource-variable/${pkg}/files/${pkg}-latin-wght-normal.woff2`);
	const paper = (
		key: BundledFontAssetKey,
		weight: string,
		name: string,
	): BundledFileSpec => ({
		key,
		weight,
		style: "normal",
		format: "truetype",
		resolvePath: () => resolvePaperMono(name),
	});

	const files: Record<string, { files: BundledFileSpec[]; embedAliases?: true }> = {
		inter: { files: [woff2("inter", "100 900", variable("inter"))], embedAliases: true },
		geist: { files: [woff2("geist", "100 900", variable("geist"))] },
		"geist-mono": { files: [woff2("geist-mono", "100 900", variable("geist-mono"))] },
		"ibm-plex-sans": { files: [woff2("ibm-plex-sans", "100 700", variable("ibm-plex-sans"))] },
		"ibm-plex-mono": {
			files: [
				woff2("ibm-plex-mono-400", "400", () =>
					require.resolve("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2"),
				),
				woff2("ibm-plex-mono-500", "500", () =>
					require.resolve("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2"),
				),
			],
		},
		"paper-mono": {
			files: [
				paper("paper-mono-regular", "400", "Regular"),
				paper("paper-mono-medium", "500", "Medium"),
				paper("paper-mono-semibold", "600", "SemiBold"),
			],
		},
	};
	return Object.entries(files).flatMap(([fontId, entry]) => {
		const font = BUNDLED_FONTS.find((f) => f.fontId === fontId);
		if (!font) throw new Error(`No bundled font "${fontId}" in the deck model`);
		const families = [font.family, ...(entry.embedAliases ? font.aliases : [])];
		return families.flatMap((family) =>
			entry.files.map((spec) => makeBundledEntry(fontId, family, spec)),
		);
	});
}

function slugifyFontId(input: string): string {
	const s = input
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 64);
	return s || "custom-font";
}

function humanizeFamilyName(raw: string): string {
	const cleaned = raw
		.replace(/\[[^\]]*\]/g, "")
		.replace(/[_-]+/g, " ")
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
		.replace(/\s+/g, " ")
		.trim();
	if (!cleaned) return "Custom Font";
	return cleaned
		.split(" ")
		.map((part) => (part === part.toLowerCase() ? part.charAt(0).toUpperCase() + part.slice(1) : part))
		.join(" ");
}

const WEIGHT_TOKENS: Array<[RegExp, string]> = [
	[/\b(?:variable|vf|wght)\b/i, "100 900"],
	[/\b(?:extra\s*light|ultra\s*light)\b/i, "200"],
	[/\b(?:extra\s*bold|ultra\s*bold)\b/i, "800"],
	[/\b(?:semi\s*bold|demi\s*bold)\b/i, "600"],
	[/\b(?:thin|hairline)\b/i, "100"],
	[/\blight\b/i, "300"],
	[/\b(?:regular|normal|book|roman)\b/i, "400"],
	[/\bmedium\b/i, "500"],
	[/\bbold\b/i, "700"],
	[/\b(?:black|heavy)\b/i, "900"],
	[/\b([1-9]00)\b/, "$1"],
];

export function parseFontFilename(filename: string): {
	fontId: string;
	family: string;
	weight: string;
	style: "normal" | "italic";
} {
	const stem = filename.slice(0, filename.length - extname(filename).length);
	const isVariableBracket = /\[[^\]]*wght[^\]]*\]/i.test(stem);
	const normalized = stem.replace(/\[[^\]]*\]/g, "");

	// Split at last hyphen or underscore before style/weight descriptors if present
	const parts = normalized.split(/[-_]+/);
	const styleTokens: string[] = [];
	const familyParts: string[] = [];
	let inStyleSuffix = false;

	const isStyleOrWeightWord = (token: string): boolean => {
		const splitCamel = token.replace(/([a-z])([A-Z])/g, "$1 $2");
		const words = splitCamel.split(/\s+/).filter(Boolean);
		if (words.length === 0) return false;
		return words.every(
			(w) =>
				/^(?:italic|oblique|variable|vf|wght|thin|hairline|extra|ultra|semi|demi|extralight|ultralight|light|regular|normal|book|roman|medium|semibold|demibold|bold|extrabold|ultrabold|black|heavy|[1-9]00)$/i.test(
					w,
				),
		);
	};

	for (let i = 0; i < parts.length; i++) {
		const p = parts[i]!;
		if (i > 0 && (inStyleSuffix || isStyleOrWeightWord(p))) {
			inStyleSuffix = true;
			styleTokens.push(p);
		} else {
			familyParts.push(p);
		}
	}

	const styleText = styleTokens
		.join(" ")
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.trim();
	const style: "normal" | "italic" = /\b(?:italic|oblique)\b/i.test(styleText)
		? "italic"
		: "normal";

	let weight = isVariableBracket ? "100 900" : "400";
	if (!isVariableBracket && styleText) {
		for (const [re, value] of WEIGHT_TOKENS) {
			const m = re.exec(styleText);
			if (m) {
				weight = value === "$1" ? m[1]! : value;
				break;
			}
		}
	}

	const rawFamily = familyParts.join(" ") || normalized;
	const family = humanizeFamilyName(rawFamily);
	const fontId = slugifyFontId(family);
	return { fontId, family, weight, style };
}

interface FontManifestEntry {
	fontId?: string;
	family: string;
	file?: string;
	weight?: string | number;
	style?: "normal" | "italic";
	files?: Array<{
		file: string;
		weight?: string | number;
		style?: "normal" | "italic";
	}>;
}

function hashFileSync(filePath: string): string {
	return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function scanFontDirectory(dir: string, scope: "workspace" | "deck"): CustomFontEntry[] {
	if (!existsSync(dir)) return [];
	const entries: CustomFontEntry[] = [];
	const manifestFiles = new Set<string>();

	const manifestPath = join(dir, "fonts.json");
	if (existsSync(manifestPath)) {
		try {
			const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as
				| FontManifestEntry[]
				| { fonts?: FontManifestEntry[] };
			const list = Array.isArray(raw) ? raw : Array.isArray(raw?.fonts) ? raw.fonts : [];
			for (const item of list) {
				if (!item || typeof item.family !== "string" || !item.family.trim()) continue;
				const family = item.family.trim();
				const fontId = slugifyFontId(item.fontId?.trim() || family);
				const fileSpecs = Array.isArray(item.files)
					? item.files
					: item.file
						? [{ file: item.file, weight: item.weight, style: item.style }]
						: [];
				for (const fsSpec of fileSpecs) {
					if (!fsSpec.file) continue;
					const safeName = basename(fsSpec.file);
					const fullPath = resolve(dir, safeName);
					const fmt = fontFormatForExt(safeName);
					if (!fmt || !existsSync(fullPath)) continue;
					manifestFiles.add(safeName);
					const inferred = parseFontFilename(safeName);
					const weight =
						fsSpec.weight !== undefined ? String(fsSpec.weight) : inferred.weight;
					const style = fsSpec.style === "italic" ? "italic" : inferred.style;
					entries.push({
						fontId,
						family,
						weight,
						style,
						format: fmt.format,
						mime: fmt.mime,
						file: fullPath,
						filename: safeName,
						scope,
						assetHash: hashFileSync(fullPath),
						readBytes: async () => new Uint8Array(await readFile(fullPath)),
						readBytesSync: () => new Uint8Array(readFileSync(fullPath)),
					});
				}
			}
		} catch {
			// Ignore malformed fonts.json and fall back to scanning directory files.
		}
	}

	let names: string[];
	try {
		names = readdirSync(dir).sort();
	} catch {
		return entries;
	}
	for (const name of names) {
		if (manifestFiles.has(name) || name.startsWith(".")) continue;
		const fmt = fontFormatForExt(name);
		if (!fmt) continue;
		const fullPath = join(dir, name);
		const parsed = parseFontFilename(name);
		entries.push({
			fontId: parsed.fontId,
			family: parsed.family,
			weight: parsed.weight,
			style: parsed.style,
			format: fmt.format,
			mime: fmt.mime,
			file: fullPath,
			filename: name,
			scope,
			assetHash: hashFileSync(fullPath),
			readBytes: async () => new Uint8Array(await readFile(fullPath)),
			readBytesSync: () => new Uint8Array(readFileSync(fullPath)),
		});
	}
	return entries;
}

/**
 * Discovers custom fonts from `<workspaceRoot>/fonts/` and optional `<deckDir>/fonts/`.
 * Deck-scoped fonts override workspace-scoped entries with the same `(fontId, weight, style)`.
 */
export function discoverCustomFonts(workspaceRoot: string, deckDir?: string): CustomFontEntry[] {
	const workspaceEntries = scanFontDirectory(join(workspaceRoot, "fonts"), "workspace");
	const deckEntries = deckDir ? scanFontDirectory(join(deckDir, "fonts"), "deck") : [];
	const byKey = new Map<string, CustomFontEntry>();
	for (const entry of [...workspaceEntries, ...deckEntries]) {
		byKey.set(`${entry.fontId}::${entry.weight}::${entry.style}`, entry);
	}
	return [...byKey.values()];
}

/** Deduplicates custom font entries into deck-model `FontRef`s (one per `fontId`). */
export function customFontFaces(entries: readonly CustomFontEntry[]): FontRef[] {
	const byId = new Map<string, FontRef>();
	for (const entry of entries) {
		if (!byId.has(entry.fontId)) {
			byId.set(entry.fontId, {
				fontId: entry.fontId,
				family: entry.family,
				assetHash: entry.assetHash,
			});
		}
	}
	return [...byId.values()];
}

/** Merges discovered custom fonts into existing deck faces without exceeding `LIMITS.facesPerDeck`. */
export function mergeCustomFaces(
	existing: readonly FontRef[],
	customEntries: readonly CustomFontEntry[],
): FontRef[] {
	if (customEntries.length === 0) return [...existing];
	const customRefs = customFontFaces(customEntries);
	const byId = new Map<string, FontRef>();
	for (const face of existing) byId.set(face.fontId, face);
	for (const face of customRefs) {
		if (byId.has(face.fontId)) {
			// Refresh assetHash/family if custom file updated
			byId.set(face.fontId, face);
		} else if (byId.size < LIMITS.facesPerDeck) {
			byId.set(face.fontId, face);
		}
	}
	return [...byId.values()];
}

function escapeCssString(s: string): string {
	return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function customFontFaceCss(
	entries: readonly CustomFontEntry[],
	urlForEntry: (entry: CustomFontEntry) => string,
): string {
	return entries
		.map(
			(f) =>
				`@font-face{font-family:"${escapeCssString(f.family)}";font-style:${f.style};font-weight:${f.weight};font-display:swap;src:url("${urlForEntry(f)}") format("${f.format}");}`,
		)
		.join("\n");
}

async function fontFaceDataRule(f: EmbeddedFont): Promise<string> {
	const bytes = await f.readBytes();
	const b64 = Buffer.from(bytes).toString("base64");
	return `@font-face{font-family:"${escapeCssString(f.family)}";font-style:${f.style};font-weight:${f.weight};font-display:block;src:url(data:${f.mime};base64,${b64}) format("${f.format}");}`;
}

export async function embeddedFontFaceCss(
	customFonts: readonly CustomFontEntry[] = [],
): Promise<string> {
	bundledCssCache ??= Promise.all(bundledFonts().map(fontFaceDataRule)).then((parts) =>
		parts.join("\n"),
	);
	const baseCss = await bundledCssCache;
	if (customFonts.length === 0) return baseCss;
	const customCss = (await Promise.all(customFonts.map(fontFaceDataRule))).join("\n");
	return `${baseCss}\n${customCss}`;
}
