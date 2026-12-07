import { BUNDLED_FONTS } from "@slides/deck-model";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

function resolvePaperMono(name: string): string {
	const filename = `PaperMono-${name}.ttf`;
	const candidates: string[] = [];
	try {
		candidates.push(fileURLToPath(new URL(`../fonts/${filename}`, import.meta.url)));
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

export interface EmbeddedFont {
	family: string;
	weight: string;
	style: "normal" | "italic";
	file: string;
	format: "woff2" | "truetype";
}

let cache: Promise<string> | undefined;

type FontFile = Omit<EmbeddedFont, "family">;

export function bundledFonts(): EmbeddedFont[] {
	const woff2 = (weight: string, file: string): FontFile => ({
		weight,
		style: "normal",
		file,
		format: "woff2",
	});
	const variable = (pkg: string) =>
		require.resolve(`@fontsource-variable/${pkg}/files/${pkg}-latin-wght-normal.woff2`);
	const inter = require.resolve("@fontsource-variable/inter/files/inter-latin-wght-normal.woff2");
	const plex400 =
		require.resolve("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2");
	const plex500 =
		require.resolve("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2");
	const paper = (weight: string, name: string): FontFile => ({
		weight,
		style: "normal",
		file: resolvePaperMono(name),
		format: "truetype",
	});
	const files: Record<string, { files: FontFile[]; embedAliases?: true }> = {
		inter: { files: [woff2("100 900", inter)], embedAliases: true },
		geist: { files: [woff2("100 900", variable("geist"))] },
		"geist-mono": { files: [woff2("100 900", variable("geist-mono"))] },
		"ibm-plex-sans": { files: [woff2("100 700", variable("ibm-plex-sans"))] },
		"ibm-plex-mono": { files: [woff2("400", plex400), woff2("500", plex500)] },
		"paper-mono": {
			files: [paper("400", "Regular"), paper("500", "Medium"), paper("600", "SemiBold")],
		},
	};
	return Object.entries(files).flatMap(([fontId, entry]) => {
		const font = BUNDLED_FONTS.find((f) => f.fontId === fontId);
		if (!font) throw new Error(`No bundled font "${fontId}" in the deck model`);
		const families = [font.family, ...(entry.embedAliases ? font.aliases : [])];
		return families.flatMap((family) => entry.files.map((file) => ({ family, ...file })));
	});
}

export async function embeddedFontFaceCss(): Promise<string> {
	cache ??= Promise.all(
		bundledFonts().map(async (f) => {
			const bytes = await readFile(f.file);
			const mime = f.format === "woff2" ? "font/woff2" : "font/ttf";
			return `@font-face{font-family:"${f.family}";font-style:${f.style};font-weight:${f.weight};font-display:block;src:url(data:${mime};base64,${bytes.toString("base64")}) format("${f.format}");}`;
		}),
	).then((parts) => parts.join("\n"));
	return cache;
}
