import { type DeckDocument, SLIDE_WIDTH } from "@slides/deck-model";
import {
	compileStep,
	renderStaticSlideDocument,
} from "@slides/slide-renderer";
import { type CaptureResult, ChromiumRenderer } from "./chromium";
import { preloadDeckRendering } from "./diagrams";
import { embeddedFontFaceCss } from "./fonts";
import { storyboardCellWidth } from "./storyboard";

export type AssetUrlResolver = (assetId: string) => string | null;

export async function captureSlide(
	renderer: ChromiumRenderer,
	input: {
		doc: DeckDocument;
		slideId: string;
		assetUrl: AssetUrlResolver;
		scale: number;
		afterStep?: number;
		animation?: { step: number; timesMs: number[] };
		signal?: AbortSignal;
	},
): Promise<CaptureResult> {
	const [fontFaceCss] = await Promise.all([
		embeddedFontFaceCss(),
		preloadDeckRendering(input.doc, [input.slideId]),
	]);
	const html = renderStaticSlideDocument({
		doc: input.doc,
		slideId: input.slideId,
		fontFaceCss,
		assetUrl: input.assetUrl,
		afterStep: input.animation?.step ?? input.afterStep,
	});
	const compiled =
		input.animation && input.animation.step > 0
			? compileStep(input.doc.slides[input.slideId]!, input.animation.step - 1)
			: undefined;
	return renderer.capture(html, {
		deviceScaleFactor: input.animation
			? storyboardCellWidth(input.animation.timesMs.length) / SLIDE_WIDTH
			: input.scale,
		...(input.signal ? { signal: input.signal } : {}),
		...(compiled && input.animation
			? {
					animation: {
						durationMs: compiled.durationMs,
						elements: [...compiled.elements],
						timesMs: input.animation.timesMs,
					},
				}
			: {}),
	});
}
