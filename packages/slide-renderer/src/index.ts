/**
 * The package's public surface: what the app, its scripts and tests use. Style, shape and
 * sketch helpers that only the renderer's own modules need stay unlisted.
 */
export { type Resolver, createResolver, fillToCss, insetsToCss, typographyToCss } from "./styles";
export { ElementView, connectorPath } from "./Element";
export { renderIcon } from "./icons";
export { type RoughOptions, roughLinePath, sketchOptions } from "./rough";
export { SLIDE_ROOT_CSS, SlideStyles, SlideView, type SlideViewProps } from "./Slide";
export { renderStaticSlideDocument, renderStaticSlideMarkup, staticHtmlDocument } from "./html";
export { type CodePalette, codePalette, preloadCodeSyntax, preloadDeckCodeSyntax } from "./code";
export {
	type DiagramProblem,
	type DiagramTextMeasurer,
	checkDiagramSource,
	preloadDeckDiagrams,
	preloadDiagrams,
	setDiagramTextMeasurer,
} from "./diagram";
export { boundaryStyles, poseToCss } from "./pose";
export {
	bezierParam,
	compileStep,
	compiledStep,
	playClipAnimations,
	splitBezier,
	type ClipAnimation,
	type CompiledStep,
} from "./animation";
