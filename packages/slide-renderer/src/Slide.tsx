import type { CSSProperties, ReactNode } from "react";
import {
	HTML_FORMAT,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	type DeckDocument,
	type Element,
	type Slide,
} from "@slides/deck-model";
import { ElementView } from "./Element";
import { type Resolver, createResolver, fillToCss, insetsToCss, layoutToCss } from "./styles";

export interface SlideViewProps {
	/** Only the slide itself plus theme and faces are read, so a partial document is enough. */
	doc: Pick<DeckDocument, "slides" | "theme" | "faces">;
	slideId: string;
	assetUrl?: (assetId: string) => string | null;
	resolver?: Resolver;
	dataAttributes?: (el: Element) => Record<string, string>;
	elementStyle?: (el: Element) => CSSProperties | undefined;
	/** Mount video players (default false: placeholders only, no network). See `ElementProps`. */
	mediaPlayback?: boolean;
	/** With `mediaPlayback`, whether an element is currently shown; false unmounts its player. */
	mediaVisible?: (el: Element) => boolean;
	/** Highlight step per code element (default 0). See `ElementProps`. */
	codeStep?: (el: Element) => number | undefined;
	/** Extra style on the root, e.g. a viewport transform supplied by the editor stage. */
	style?: CSSProperties;
}

/** Scoped reset: deck pixels never depend on application typography or Tailwind preflight. */
export const SLIDE_ROOT_CSS = `
.slider-slide, .slider-slide * { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid transparent; }
.slider-slide { position: relative; overflow: hidden; width: ${SLIDE_WIDTH}px; height: ${SLIDE_HEIGHT}px; contain: strict; font-family: Inter, system-ui, sans-serif; font-size: 32px; line-height: 1.2; color: #111113; -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
.slider-slide img { display: block; }
.slider-slide table { border-spacing: 0; }
.slider-slide ul, .slider-slide ol { list-style-position: outside; }
@keyframes slider-code-grow { from { height: 0; } }
@keyframes slider-code-fade { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .slider-slide [data-code-line], .slider-slide [data-code-scroll] { transition: none !important; animation: none !important; } }
`;

/** The `<style>` carrying `SLIDE_ROOT_CSS`; a surface that mounts `SlideView` renders one. */
export function SlideStyles() {
	return <style>{SLIDE_ROOT_CSS}</style>;
}

/** Pure, SSR-safe slide renderer. Receives no selection state and no app theme tokens. */
export function SlideView({
	doc,
	slideId,
	assetUrl,
	resolver,
	dataAttributes,
	elementStyle,
	mediaPlayback = false,
	mediaVisible,
	codeStep,
	style,
}: SlideViewProps): ReactNode {
	const slide: Slide | undefined = doc.slides[slideId];
	if (!slide) return null;
	const r = resolver ?? createResolver(doc, assetUrl ?? (() => null));
	const bgImage = slide.backgroundImage ? r.assetUrl(slide.backgroundImage.assetId) : null;
	return (
		<section
			className="slider-slide"
			data-slide-id={slide.id}
			data-slider-format={HTML_FORMAT}
			style={{
				...layoutToCss(slide.layout),
				background: fillToCss(slide.background, r),
				padding: insetsToCss(slide.padding),
				...style,
			}}
		>
			{bgImage && slide.backgroundImage ? (
				<img
					src={bgImage}
					alt=""
					aria-hidden
					style={{
						position: "absolute",
						inset: 0,
						width: "100%",
						height: "100%",
						objectFit: slide.backgroundImage.fit,
						objectPosition: `${slide.backgroundImage.focalPoint.x * 100}% ${slide.backgroundImage.focalPoint.y * 100}%`,
						opacity: slide.backgroundImage.opacity,
						pointerEvents: "none",
					}}
				/>
			) : null}
			{slide.rootIds.map((id) => {
				const el = slide.elements[id];
				return el ? (
					<ElementView
						key={id}
						slide={slide}
						element={el}
						resolver={r}
						dataAttributes={dataAttributes}
						elementStyle={elementStyle}
						mediaPlayback={mediaPlayback}
						mediaVisible={mediaVisible}
						codeStep={codeStep}
					/>
				) : null;
			})}
		</section>
	);
}
