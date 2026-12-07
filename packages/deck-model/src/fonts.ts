import type { DeckDocument, FontRef } from "./document";
import type { FontChoice } from "./primitives";

/** A typeface the app ships (web chrome, server render and export); usable in every deck. */
export interface BundledFont {
	fontId: string;
	family: string;
	/** Other family names the same files are registered under (e.g. Fontsource's "… Variable"). */
	aliases: readonly string[];
	generic: "sans-serif" | "monospace";
}

export const BUNDLED_FONTS: readonly BundledFont[] = [
	{ fontId: "inter", family: "Inter", aliases: ["Inter Variable"], generic: "sans-serif" },
	{ fontId: "geist", family: "Geist", aliases: ["Geist Variable"], generic: "sans-serif" },
	{
		fontId: "ibm-plex-sans",
		family: "IBM Plex Sans",
		aliases: ["IBM Plex Sans Variable"],
		generic: "sans-serif",
	},
	{
		fontId: "geist-mono",
		family: "Geist Mono",
		aliases: ["Geist Mono Variable"],
		generic: "monospace",
	},
	{ fontId: "ibm-plex-mono", family: "IBM Plex Mono", aliases: [], generic: "monospace" },
	{ fontId: "paper-mono", family: "Paper Mono", aliases: [], generic: "monospace" },
];

const bundledById = new Map(BUNDLED_FONTS.map((f) => [f.fontId, f]));
const bundledByFamily = new Map(BUNDLED_FONTS.map((f) => [f.family.toLowerCase(), f]));

/** The deck's registered faces, then every bundled font it does not register itself. */
export function availableFonts(doc: Pick<DeckDocument, "faces">): FontRef[] {
	const ids = new Set(doc.faces.map((f) => f.fontId));
	return [
		...doc.faces,
		...BUNDLED_FONTS.filter((f) => !ids.has(f.fontId)).map((f) => ({
			fontId: f.fontId,
			family: f.family,
			assetHash: null,
		})),
	];
}

/** Finds a usable face by fontId or (case-insensitive) family name. */
export function findFont(doc: Pick<DeckDocument, "faces">, nameOrId: string): FontRef | undefined {
	const name = nameOrId.toLowerCase();
	return availableFonts(doc).find(
		(f) => f.fontId === nameOrId || f.family.toLowerCase() === name,
	);
}

/** The fontId a choice resolves to, following theme tokens. */
export function resolveFontId(doc: Pick<DeckDocument, "theme">, f: FontChoice): string {
	return "fontId" in f ? f.fontId : (doc.theme.fonts[f.token] ?? f.fallbackFontId);
}

/** The family name for a fontId; unknown ids pass through unchanged. */
export function fontFamilyOf(doc: Pick<DeckDocument, "faces">, fontId: string): string {
	return (
		doc.faces.find((f) => f.fontId === fontId)?.family ??
		bundledById.get(fontId)?.family ??
		fontId
	);
}

/** A CSS font-family stack for a fontId, including bundled aliases and a generic fallback. */
export function fontStack(doc: Pick<DeckDocument, "faces">, fontId: string): string {
	const family = fontFamilyOf(doc, fontId);
	const bundled = bundledByFamily.get(family.toLowerCase());
	const generic = bundled?.generic ?? "sans-serif";
	const fallback = generic === "monospace" ? [] : ["Inter", "Inter Variable"];
	const names = [...new Set([family, ...(bundled?.aliases ?? []), ...fallback])];
	const system = generic === "monospace" ? "ui-monospace" : "system-ui";
	return [...names.map((n) => `"${n}"`), system, generic].join(", ");
}
