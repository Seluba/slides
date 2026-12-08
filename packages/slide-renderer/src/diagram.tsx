import { type CSSProperties, type ReactNode, useEffect, useSyncExternalStore } from "react";
import type { DeckDocument, Element, Fill, Slide } from "@slides/deck-model";
import {
	PeleError,
	type TextMeasurer,
	detectType,
	forgetTextWidths,
	load,
	parse,
	registered,
	render,
} from "pele/lazy";
import { type Resolver, insetsToCss } from "./styles";

type DiagramElement = Extract<Element, { type: "diagram" }>;

/** Pele's base text size; the drawing is scaled to its box, so only proportions matter. */
const DIAGRAM_FONT_SIZE = 16;
const BODY_FONT = { token: "body", fallbackFontId: "inter" } as const;

export type DiagramTextMeasurer = TextMeasurer;
export interface DiagramProblem {
	message: string;
	/** 1-based position in the source, when the parser reports one. */
	line?: number;
	column?: number;
}
type Drawing = { svg: string; width: number; height: number } | { problem: DiagramProblem };

let measurerFor: ((fontFamily: string) => TextMeasurer | undefined) | undefined;
const drawings = new Map<string, Drawing>();
const DRAWING_CACHE_SIZE = 64;
const listeners = new Set<() => void>();
let version = 0;

function invalidate(): void {
	drawings.clear();
	forgetTextWidths();
	version++;
	for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => void listeners.delete(listener);
};
const getVersion = () => version;

/**
 * Supplies the text measurer diagrams are laid out with, per font-family stack. Browsers
 * need none (Pele measures on a canvas with the page's fonts); a server registers one that
 * knows the bundled fonts, so exported diagrams match the viewer. Without one, a server
 * falls back to Pele's built-in width table.
 */
export function setDiagramTextMeasurer(
	factory: ((fontFamily: string) => TextMeasurer | undefined) | undefined,
): void {
	measurerFor = factory;
	invalidate();
}

function problemOf(err: unknown): DiagramProblem {
	if (err instanceof PeleError)
		return {
			// The first line is the summary; later lines repeat the snippet and token names.
			message:
				err.code === "unsupported-diagram"
					? "No diagram type found: start with a Mermaid type line such as flowchart LR"
					: err.message.split("\n")[0]!.replace(/:$/, ""),
			...(err.line > 0 ? { line: err.line, column: err.column } : {}),
		};
	return { message: err instanceof Error ? err.message : "The diagram could not be drawn" };
}

/** True once the renderer for this source's diagram type is loaded (or it has no known type). */
function isDiagramReady(source: string): boolean {
	const type = detectType(source);
	return type === null || registered(type);
}

let watchingFonts = false;
/** Text measured before a web font arrived is wrong; lay diagrams out again once fonts settle. */
function watchFonts(): void {
	if (watchingFonts || typeof document === "undefined" || !document.fonts) return;
	watchingFonts = true;
	document.fonts.addEventListener("loadingdone", invalidate);
}

/**
 * Loads the Pele renderers for the given Mermaid sources (and, in a browser, the font they
 * are measured with), so `DiagramBlock` can draw synchronously. Safe to call concurrently.
 */
export async function preloadDiagrams(sources: Iterable<string>, fontFamily?: string): Promise<void> {
	const types = new Set([...sources].map((source) => detectType(source)));
	const tasks: Promise<unknown>[] = [...types]
		.filter((type) => type !== null && !registered(type))
		.map((type) => load(type));
	if (fontFamily && typeof document !== "undefined" && document.fonts) {
		watchFonts();
		for (const weight of ["400", "700"]) {
			const font = `${weight} ${DIAGRAM_FONT_SIZE}px ${fontFamily}`;
			// A font already usable was measured correctly; only a new arrival needs a redraw.
			if (!document.fonts.check(font))
				tasks.push(document.fonts.load(font).catch(() => undefined));
		}
	}
	if (tasks.length === 0) return;
	await Promise.all(tasks);
	invalidate();
}

/** Preloads what the diagrams on the given slides (or the whole deck) need to render. */
export async function preloadDeckDiagrams(
	doc: Pick<DeckDocument, "slides">,
	slideIds?: Iterable<string>,
): Promise<void> {
	const sources: string[] = [];
	for (const id of slideIds ?? Object.keys(doc.slides))
		for (const el of Object.values(doc.slides[id]?.elements ?? {}))
			if (el.type === "diagram") sources.push(el.source);
	if (sources.length) await preloadDiagrams(sources);
}

/**
 * Parses Mermaid text with Pele and returns what is wrong with it, or `null` when it is a
 * diagram Pele can draw. Used to reject a write instead of storing a broken diagram.
 */
export async function checkDiagramSource(source: string): Promise<DiagramProblem | null> {
	try {
		await load(detectType(source));
		parse(source);
		return null;
	} catch (err) {
		return problemOf(err);
	}
}

/** The drawing for a source, or `undefined` while its diagram type is still loading. */
function drawDiagram(source: string, fontFamily: string, idPrefix: string): Drawing | undefined {
	if (!isDiagramReady(source)) return undefined;
	const key = `${idPrefix}\u0000${fontFamily}\u0000${source}`;
	const hit = drawings.get(key);
	if (hit) return hit;
	let drawing: Drawing;
	try {
		const measurer = measurerFor?.(fontFamily);
		const result = render(source, {
			fontFamily,
			fontSize: DIAGRAM_FONT_SIZE,
			idPrefix,
			// A slide is a fixed canvas: no reflow, and nothing that could reach the network.
			responsive: false,
			autoDirection: false,
			links: false,
			images: false,
			...(measurer ? { measurer } : {}),
		});
		drawing = {
			// Fill the box; the viewBox keeps the aspect ratio and centers the drawing.
			svg: result.svg.replace(
				/^(<svg\b[^>]*?) width="[\d.]+" height="[\d.]+"/,
				'$1 width="100%" height="100%"',
			),
			width: result.width,
			height: result.height,
		};
	} catch (err) {
		drawing = { problem: problemOf(err) };
	}
	drawings.set(key, drawing);
	if (drawings.size > DRAWING_CACHE_SIZE) drawings.delete(drawings.keys().next().value!);
	return drawing;
}

/** Relative luminance (WCAG) of a #rrggbb[aa] color. */
function luminance(hex: string): number {
	const channel = (i: number) => {
		const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
const contrast = (a: string, b: string) => {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
	return (hi + 0.05) / (lo + 0.05);
};

/** The color a diagram is drawn on: its own fill, else the slide's, else the theme's. */
function paperColor(el: DiagramElement, slide: Slide, resolver: Resolver): string {
	const first = (fill: Fill) =>
		fill.kind === "solid"
			? resolver.color(fill.color)
			: fill.kind === "none"
				? undefined
				: resolver.color(fill.stops[0]!.color);
	return (
		first(el.style.fill) ??
		first(slide.background) ??
		resolver.color({ token: "background", fallback: "#ffffff" })
	);
}

/**
 * Pele's theme variables derived from the paper color, so a diagram reads on a light and a
 * dark slide alike: ink is whichever of the theme's foreground and background contrasts
 * more with the paper, and fills, borders and secondary text are mixes of the two.
 */
function diagramPalette(paper: string, resolver: Resolver): Record<string, string> {
	const candidates = [
		resolver.color({ token: "foreground", fallback: "#111113" }),
		resolver.color({ token: "background", fallback: "#ffffff" }),
	] as const;
	const ink =
		contrast(candidates[0], paper) >= contrast(candidates[1], paper)
			? candidates[0]
			: candidates[1];
	const mix = (inkShare: number) => `color-mix(in srgb, ${ink} ${inkShare}%, ${paper})`;
	const accent = resolver.color({ token: "accent", fallback: "#5b7bd5" });
	return {
		// Edge labels are painted over their line with the background color.
		"--pele-bg": paper,
		"--pele-fg": ink,
		"--pele-fg-on-light": luminance(ink) < 0.5 ? ink : paper,
		"--pele-fg-on-dark": luminance(ink) < 0.5 ? paper : ink,
		"--pele-muted": mix(65),
		"--pele-line": mix(80),
		"--pele-surface": mix(8),
		"--pele-surface-alt": mix(4),
		"--pele-border": mix(35),
		"--pele-accent": accent,
		"--pele-series-1": accent,
	};
}

export function DiagramBlock({
	element: el,
	slide,
	resolver,
	base,
	data,
}: {
	element: DiagramElement;
	slide: Slide;
	resolver: Resolver;
	base: CSSProperties;
	data: Record<string, string>;
}): ReactNode {
	const fontFamily = resolver.fontFamily(BODY_FONT);
	useSyncExternalStore(subscribe, getVersion, getVersion);
	const ready = isDiagramReady(el.source);
	useEffect(() => {
		// Also on a ready diagram, so its font is loaded and watched for late arrival.
		void preloadDiagrams([el.source], fontFamily).catch(() => undefined);
	}, [ready, el.source, fontFamily]);

	const drawing = drawDiagram(el.source, fontFamily, `d${el.id.replace(/[^a-zA-Z0-9]/g, "")}`);
	const style = {
		...base,
		padding: insetsToCss(el.padding),
		overflow: "hidden",
		lineHeight: 0,
		...diagramPalette(paperColor(el, slide, resolver), resolver),
		"--pele-font": fontFamily,
		"--pele-font-mono": '"IBM Plex Mono", ui-monospace, monospace',
	} as CSSProperties;

	if (drawing && "problem" in drawing) {
		const { message, line } = drawing.problem;
		return (
			<div {...data} data-diagram-error="" style={style}>
				<p
					style={{
						fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
						fontSize: 24,
						lineHeight: 1.4,
						color: "#b42318",
						whiteSpace: "pre-wrap",
						overflowWrap: "break-word",
					}}
				>
					{`Diagram error${line ? ` (line ${line})` : ""}: ${message}`}
				</p>
			</div>
		);
	}
	return (
		<div
			{...data}
			style={style}
			// Pele escapes diagram text and emits no scripts, handlers, styles or (with links
			// and images off) URLs.
			dangerouslySetInnerHTML={{ __html: drawing?.svg ?? "" }}
		/>
	);
}
