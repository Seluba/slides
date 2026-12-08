import { type DeckDocument } from "@slides/deck-model";
import {
	type DiagramProblem,
	type DiagramTextMeasurer,
	checkDiagramSource,
	preloadDeckCodeSyntax,
	preloadDeckDiagrams,
	setDiagramTextMeasurer,
} from "@slides/slide-renderer";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { bundledFonts, type CustomFontEntry } from "./fonts";

const MONO = '"IBM Plex Mono", monospace';
let installed = false;
const registeredCustomHashes = new Set<string>();

/**
 * Lays diagrams out with the bundled & custom fonts' real glyph widths, as the browser viewer does,
 * so a diagram drawn on the server (exports, renders) matches the one on screen. Falls back
 * to Pele's built-in width table when the fonts cannot be registered.
 */
function installDiagramText(customFonts: readonly CustomFontEntry[] = []): void {
	if (!installed) {
		installed = true;
		try {
			for (const font of bundledFonts()) {
				GlobalFonts.register(Buffer.from(font.readBytesSync()), font.family);
			}
			const ctx = createCanvas(1, 1).getContext("2d");
			setDiagramTextMeasurer(
				(fontFamily): DiagramTextMeasurer => ({
					// Style bits: 1 bold, 2 italic, 4 monospace.
					width(text, size, style) {
						ctx.font = `${style & 2 ? "italic " : ""}${style & 1 ? 700 : 400} ${size}px ${style & 4 ? MONO : fontFamily}`;
						return ctx.measureText(text).width;
					},
				}),
			);
		} catch {
			// Keep the built-in width table.
		}
	}
	for (const font of customFonts) {
		const key = `${font.family}::${font.assetHash}`;
		if (registeredCustomHashes.has(key)) continue;
		try {
			GlobalFonts.register(Buffer.from(font.readBytesSync()), font.family);
			registeredCustomHashes.add(key);
		} catch {
			// Ignore fonts Skia cannot register
		}
	}
}

/** Everything static slide markup needs loaded first: code grammars/themes and diagram renderers. */
export async function preloadDeckRendering(
	doc: Pick<DeckDocument, "slides">,
	slideIds?: Iterable<string>,
	customFonts: readonly CustomFontEntry[] = [],
): Promise<void> {
	installDiagramText(customFonts);
	await Promise.all([preloadDeckCodeSyntax(doc, slideIds), preloadDeckDiagrams(doc, slideIds)]);
}

export interface DiagramDiagnostic extends DiagramProblem {
	slideId: string;
	elementId: string;
}

/**
 * Mermaid problems in the diagrams of `next` that `previous` did not already hold with the
 * same source: a write may not add a broken diagram, but an untouched one never blocks it.
 */
export async function diagramDiagnostics(
	previous: Pick<DeckDocument, "slides">,
	next: Pick<DeckDocument, "slides">,
	slideIds: Iterable<string>,
): Promise<DiagramDiagnostic[]> {
	const out: DiagramDiagnostic[] = [];
	for (const slideId of slideIds) {
		for (const el of Object.values(next.slides[slideId]?.elements ?? {})) {
			if (el.type !== "diagram") continue;
			const before = previous.slides[slideId]?.elements[el.id];
			if (before?.type === "diagram" && before.source === el.source) continue;
			const problem = await checkDiagramSource(el.source);
			if (problem) out.push({ slideId, elementId: el.id, ...problem });
		}
	}
	return out;
}
