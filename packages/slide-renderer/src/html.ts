import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	type DeckDocument,
	codeStepsAfter,
	slideMotion,
} from "@slides/deck-model";
import { boundaryStyles } from "./pose";
import { SLIDE_ROOT_CSS, SlideView } from "./Slide";

export interface StaticSlideOptions {
	doc: DeckDocument;
	slideId: string;
	assetUrl?: (assetId: string) => string | null;
	/**
	 * Renders the slide as it stands once this many animation steps have played (0 = slide
	 * entry): objects builds hide then are invisible, keyframed objects at their rest pose,
	 * code at its highlight (`boundaryStyles`). Omitted, the authored base composition, as
	 * exports and thumbnails show it.
	 */
	afterStep?: number;
}

export interface StaticDocumentOptions extends StaticSlideOptions {
	/** Font-face declarations with embedded (data:) sources; no remote URLs. */
	fontFaceCss?: string;
}

/** Static markup for one slide (the `<section>` only), for composing into a larger document. */
export function renderStaticSlideMarkup({
	doc,
	slideId,
	assetUrl,
	afterStep,
}: StaticSlideOptions): string {
	const slide = doc.slides[slideId];
	if (afterStep === undefined || !slide)
		return renderToStaticMarkup(createElement(SlideView, { doc, slideId, assetUrl }));
	const motion = slideMotion(slide);
	const styles = boundaryStyles(motion, afterStep);
	const code = codeStepsAfter(motion, afterStep);
	return renderToStaticMarkup(
		createElement(SlideView, {
			doc,
			slideId,
			assetUrl,
			elementStyle: (el) => styles.get(el.id),
			codeStep: (el) => code.get(el.id),
		}),
	);
}

/**
 * Wraps rendered slides in a self-contained HTML document: no scripts, no external
 * resources, CSP denies everything but inline styles and data:/blob: images and fonts.
 * `css` must include `SLIDE_ROOT_CSS` (and embedded fonts) for slides to render.
 */
export function staticHtmlDocument({
	title,
	css,
	body,
}: {
	title: string;
	css: string;
	body: string;
}): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;">
<title>${escapeHtml(title)}</title>
<style>
${css}
</style>
</head>
<body>${body}</body>
</html>`;
}

/** Builds a self-contained, viewport-sized HTML document for one slide. */
export function renderStaticSlideDocument(options: StaticDocumentOptions): string {
	const { doc, slideId, fontFaceCss = "" } = options;
	return staticHtmlDocument({
		title: doc.slides[slideId]?.title ?? "",
		css: `html, body { margin: 0; padding: 0; background: #000; }
body { width: ${SLIDE_WIDTH}px; height: ${SLIDE_HEIGHT}px; overflow: hidden; }
${fontFaceCss}
${SLIDE_ROOT_CSS}`,
		body: renderStaticSlideMarkup(options),
	});
}

function escapeHtml(s: string): string {
	return s.replace(
		/[&<>"']/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
	);
}
