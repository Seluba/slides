import { z } from "zod";
import { codeLanguage, codeStepList, codeTheme, lineRanges } from "./code";
import {
	BOUNDS,
	DECK_MODEL_SCHEMA_VERSION,
	LIMITS,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	assetRef,
	color,
	fill,
	fontChoice,
	insets,
	layout,
	num,
	paintColor,
	placement,
	point01,
	style,
	typography,
	uuid,
} from "./primitives";

/** Link targets a text run may carry. */
export const isAllowedLink = (href: string) => /^(https:\/\/|mailto:)/.test(href);

export const inlineMarks = z.strictObject({
	bold: z.boolean().optional(),
	italic: z.boolean().optional(),
	underline: z.boolean().optional(),
	strike: z.boolean().optional(),
	color: paintColor.optional(),
	font: fontChoice.optional(),
	size: num(BOUNDS.fontSize.min, BOUNDS.fontSize.max).optional(),
	link: z.string().max(2048).refine(isAllowedLink, "links must be https or mailto").optional(),
});
export type InlineMarks = z.infer<typeof inlineMarks>;

export const textRun = z.strictObject({
	text: z.string().max(LIMITS.textChars),
	marks: inlineMarks,
});
export type TextRun = z.infer<typeof textRun>;

export const paragraph = z.strictObject({
	id: uuid,
	tag: z.enum(["h1", "h2", "h3", "p"]),
	list: z.enum(["bullet", "ordered"]).optional(),
	runs: z.array(textRun).max(1_000),
});
export type Paragraph = z.infer<typeof paragraph>;

export const richText = z.strictObject({
	paragraphs: z.array(paragraph).min(1).max(1_000),
});
export type RichText = z.infer<typeof richText>;

export function richTextLength(text: RichText): number {
	let n = 0;
	for (const p of text.paragraphs) for (const r of p.runs) n += r.text.length;
	return n;
}

export const buildEffect = z.enum(["fade", "rise", "drop", "left", "right", "scale", "pop"]);
export const build = z.strictObject({
	phase: z.enum(["in", "out"]),
	effect: buildEffect,
	order: z.number().int().min(1).max(LIMITS.buildOrderMax),
	auto: z.boolean(),
	durationMs: z.number().int().min(0).max(BOUNDS.buildDurationMs),
	delayMs: z.number().int().min(0).max(BOUNDS.buildDelayMs),
});
export type Build = z.infer<typeof build>;

/**
 * Keyframe clips (docs/ANIMATION-PLAN.md D1): an element's keyframed motion in one step,
 * numbered like builds (`order` is the step; `auto` its trigger). A track animates one
 * property: `opacity` replaces `style.opacity`, `x`/`y`/`rotation` are offsets from the
 * element's frame and `scale` multiplies. A keyframe's easing shapes the segment ending at
 * it; the first keyframe's easing shapes the segment from the implicit 0 ms keyframe, and is
 * ignored only when the first keyframe sits at 0 ms. Semantic problems (a clip on a flow
 * element, while hidden, beside a build) are `slideMotion` warnings; everything here is
 * structure.
 */
export const trackProperty = z.enum(["opacity", "x", "y", "scale", "rotation"]);
export type TrackProperty = z.infer<typeof trackProperty>;

export const easingName = z.enum(["linear", "ease-in", "ease-out", "ease-in-out", "step"]);
export type EasingName = z.infer<typeof easingName>;

/** Inclusive value range of each track property; x and y offsets reach two slide spans. */
export const TRACK_RANGES: Record<TrackProperty, { min: number; max: number }> = {
	opacity: { min: 0, max: 1 },
	x: { min: -2 * SLIDE_WIDTH, max: 2 * SLIDE_WIDTH },
	y: { min: -2 * SLIDE_HEIGHT, max: 2 * SLIDE_HEIGHT },
	scale: { min: 0, max: 4 },
	rotation: { min: -3600, max: 3600 },
};

/** A custom issue whose `params.code` becomes the diagnostic code (see `zodDiagnostics`). */
const issue = (
	ctx: z.RefinementCtx,
	code: string,
	message: string,
	path: (string | number)[] = [],
) => ctx.addIssue({ code: "custom", message, path, params: { code } });

export const clipKeyframe = z.strictObject({
	id: uuid,
	timeMs: z.number().int().min(0).max(LIMITS.clipTimeMs),
	value: z.number(),
	easing: easingName,
});
export type ClipKeyframe = z.infer<typeof clipKeyframe>;

export const clipTrack = z
	.strictObject({
		property: trackProperty,
		keyframes: z.array(clipKeyframe).min(1).max(LIMITS.keyframesPerTrack),
	})
	.superRefine((track, ctx) => {
		const { min, max } = TRACK_RANGES[track.property];
		track.keyframes.forEach((k, i) => {
			if (i > 0 && k.timeMs <= track.keyframes[i - 1]!.timeMs)
				issue(ctx, "KEYFRAME_ORDER", "keyframe times must strictly increase", [
					"keyframes",
					i,
					"timeMs",
				]);
			if (k.value < min || k.value > max)
				issue(
					ctx,
					"OUT_OF_RANGE",
					`${track.property} values must be within ${min}..${max}`,
					["keyframes", i, "value"],
				);
		});
	});
export type ClipTrack = z.infer<typeof clipTrack>;

export const clip = z
	.strictObject({
		order: z.number().int().min(1).max(LIMITS.buildOrderMax),
		auto: z.boolean(),
		name: z.string().max(LIMITS.nameChars).optional(),
		tracks: z.array(clipTrack).min(1).max(trackProperty.options.length),
	})
	.superRefine((c, ctx) => {
		const properties = new Set<string>();
		const ids = new Set<string>();
		c.tracks.forEach((track, i) => {
			if (properties.has(track.property))
				issue(ctx, "DUPLICATE_TRACK", `more than one ${track.property} track`, [
					"tracks",
					i,
				]);
			properties.add(track.property);
			track.keyframes.forEach((k, j) => {
				if (ids.has(k.id))
					issue(
						ctx,
						"DUPLICATE_KEYFRAME_ID",
						`keyframe id ${k.id} is used twice in the clip`,
						["tracks", i, "keyframes", j, "id"],
					);
				ids.add(k.id);
			});
		});
	});
export type Clip = z.infer<typeof clip>;

/** An element's clips: at most one per step, so `order` is unique. */
export const clipList = z
	.array(clip)
	.max(LIMITS.clipsPerElement)
	.superRefine((clips, ctx) => {
		const orders = new Set<number>();
		clips.forEach((c, i) => {
			if (orders.has(c.order))
				issue(ctx, "DUPLICATE_CLIP_ORDER", `more than one clip with order ${c.order}`, [
					i,
					"order",
				]);
			orders.add(c.order);
		});
	});

export const transition = z.strictObject({
	kind: z.enum(["none", "fade", "push", "magic"]),
	durationMs: z.number().int().min(0).max(BOUNDS.transitionDurationMs),
});
export type Transition = z.infer<typeof transition>;

export const elementCommon = z.strictObject({
	id: uuid,
	name: z.string().max(LIMITS.nameChars),
	placement,
	style,
	locked: z.boolean(),
	visible: z.boolean(),
	motionKey: z.string().min(1).max(64).optional(),
	builds: z.array(build).max(2),
	/**
	 * Parsing always materialises `[]` so persisted inverse ops record "no clips" as a value
	 * undo can restore (docs/ANIMATION-PLAN.md D1); stored JSON written before clips existed
	 * may omit it.
	 */
	clips: clipList.default([]),
});

export const sketch = z.enum(["architect", "artist", "cartoonist"]);
export type Sketch = z.infer<typeof sketch>;

export const shapeKind = z.enum([
	"rect",
	"rounded",
	"ellipse",
	"diamond",
	"triangle",
	"arrow-right",
	"arrow-left",
	"arrow-up",
	"arrow-down",
	"line",
]);
export type ShapeKind = z.infer<typeof shapeKind>;

export const tableCell = z.strictObject({
	id: uuid,
	text: richText,
	typography,
	padding: insets,
	fill,
	border: style.shape.border,
	header: z.boolean(),
});
export type TableCell = z.infer<typeof tableCell>;

export const tableRow = z.strictObject({
	id: uuid,
	fill,
	cells: z.array(tableCell).min(1).max(LIMITS.tableColumns),
});
export type TableRow = z.infer<typeof tableRow>;

export const textElement = z.strictObject({
	...elementCommon.shape,
	type: z.literal("text"),
	text: richText,
	typography,
	padding: insets,
	fit: z.enum(["none", "grow"]),
});
export const containerElement = z.strictObject({
	...elementCommon.shape,
	type: z.literal("container"),
	layout,
	padding: insets,
	childIds: z.array(uuid).max(LIMITS.elementsPerSlide),
});
export const groupElement = z.strictObject({
	...elementCommon.shape,
	type: z.literal("group"),
	layout: z.strictObject({ kind: z.literal("free") }),
	childIds: z.array(uuid).max(LIMITS.elementsPerSlide),
});
export const shapeElement = z.strictObject({
	...elementCommon.shape,
	type: z.literal("shape"),
	shape: shapeKind,
});
export const connectorElement = z.strictObject({
	...elementCommon.shape,
	type: z.literal("connector"),
	x1: num(-BOUNDS.coord, BOUNDS.coord),
	y1: num(-BOUNDS.coord, BOUNDS.coord),
	x2: num(-BOUNDS.coord, BOUNDS.coord),
	y2: num(-BOUNDS.coord, BOUNDS.coord),
	route: z.enum(["straight", "hv", "vh", "elbow"]),
	headStart: z.enum(["none", "open", "filled"]),
	headEnd: z.enum(["none", "open", "filled"]),
	/**
	 * Hand-drawn rendering (Excalidraw's sloppiness): `architect` is a clean stroke, `artist`
	 * a light wobble, `cartoonist` a strong one. Absent means `architect`; the wobble is seeded
	 * by the element id so it is stable across renders and exports.
	 */
	sketch: sketch.optional(),
});
/** A Lucide icon name: lowercase kebab-case. */
export const ICON_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const iconElement = z.strictObject({
	...elementCommon.shape,
	type: z.literal("icon"),
	iconName: z.string().regex(ICON_NAME, "lucide icon names are kebab-case"),
	strokeWidth: num(0.5, 4),
});
export const imageElement = z.strictObject({
	...elementCommon.shape,
	type: z.literal("image"),
	assetId: assetRef,
	fit: z.enum(["contain", "cover"]),
	focalPoint: point01,
	alt: z.string().max(LIMITS.nameChars),
});
export const svgElement = z.strictObject({
	...elementCommon.shape,
	type: z.literal("svg"),
	assetId: assetRef,
	viewBox: z.tuple([z.number(), z.number(), z.number().gt(0), z.number().gt(0)]),
	alt: z.string().max(LIMITS.nameChars),
});
/** A YouTube video id: exactly 11 characters from the URL-safe base64 alphabet. */
export const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * Where a video's bytes come from: an uploaded asset, or a YouTube video id (never a URL;
 * renderers build the embed URL themselves).
 */
export const videoSource = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("upload"), assetId: assetRef }),
	z.strictObject({
		kind: z.literal("youtube"),
		videoId: z
			.string()
			.regex(YOUTUBE_VIDEO_ID, "YouTube video ids are 11 characters [A-Za-z0-9_-]"),
	}),
]);
export type VideoSource = z.infer<typeof videoSource>;

/**
 * A video plays with manual controls and audio on; there is deliberately no autoplay,
 * loop or mute setting. Animated GIFs are `image` elements.
 */
export const videoElement = z.strictObject({
	...elementCommon.shape,
	type: z.literal("video"),
	source: videoSource,
	fit: z.enum(["contain", "cover"]),
	alt: z.string().max(LIMITS.nameChars),
});
export const tableElement = z.strictObject({
	...elementCommon.shape,
	type: z.literal("table"),
	columnWidths: z
		.array(z.number().gt(0).max(1))
		.min(1)
		.max(LIMITS.tableColumns)
		.refine(
			(w) => Math.abs(w.reduce((a, b) => a + b, 0) - 1) < 1e-6,
			"column widths must sum to 1",
		),
	rows: z.array(tableRow).min(1).max(LIMITS.tableRows),
});

/**
 * A syntax-highlighted code block. `highlights[0]` is the emphasis shown on the slide
 * (`""` emphasizes nothing); each later entry is one presentation step that moves the
 * emphasis, played after the slide's builds. Lines outside the emphasis are dimmed.
 * `steps` then change the code itself (see `codeFrames`).
 */
export const codeElement = z.strictObject({
	...elementCommon.shape,
	type: z.literal("code"),
	code: z.string().max(LIMITS.codeChars),
	language: codeLanguage,
	theme: codeTheme,
	fontSize: num(BOUNDS.codeFontSize.min, BOUNDS.codeFontSize.max),
	lineHeight: num(BOUNDS.codeLineHeight.min, BOUNDS.codeLineHeight.max),
	padding: insets,
	lineNumbers: z.boolean(),
	/** Draws spaces as `·` and tabs as `→`. */
	whitespace: z.boolean(),
	highlights: z
		.array(lineRanges)
		.max(LIMITS.codeHighlightSteps)
		.refine((h) => !(h.length === 1 && h[0] === ""), "use [] for no highlight"),
	/**
	 * Later snapshots of the code (Code Steps). Presenting plays the change to each one hunk
	 * by hunk, after the highlight steps. Documents stored before code steps parse to `[]`.
	 */
	steps: codeStepList.default([]),
});

/**
 * A diagram written as Mermaid text (flowchart, sequence, class, state, ER, gantt, pie, …).
 * Renderers lay it out with Pele and scale the result to fit the element's box inside
 * `padding`, using the deck theme's colors and body font. The model stores only the source;
 * whether it parses is checked where the renderer is available (the store, on write).
 */
export const diagramElement = z.strictObject({
	...elementCommon.shape,
	type: z.literal("diagram"),
	source: z.string().max(LIMITS.diagramChars),
	padding: insets,
});

export const element = z.discriminatedUnion("type", [
	textElement,
	containerElement,
	groupElement,
	shapeElement,
	connectorElement,
	iconElement,
	imageElement,
	svgElement,
	videoElement,
	tableElement,
	codeElement,
	diagramElement,
]);
export type Element = z.infer<typeof element>;
export type ElementType = Element["type"];
/** The element of one type, e.g. `ElementOf<"code">`. */
export type ElementOf<T extends ElementType> = Extract<Element, { type: T }>;

/**
 * Element fields the schema fills in when stored JSON omits them, each with that default.
 * Undo writes the default back for an element that lacked the field, and `element.set`
 * changes take these fields without the default (see `optionalChanges`), so a new defaulted
 * field needs no edit beyond its schema.
 */
export const ELEMENT_FIELD_DEFAULTS: Readonly<Record<string, unknown>> = Object.fromEntries(
	element.options
		.flatMap((variant) => Object.entries(variant.shape))
		.flatMap(([key, field]) =>
			field instanceof z.ZodDefault ? [[key, field.parse(undefined)]] : [],
		),
);

/** Returns the list unchanged; a list that leaves out an element type does not compile. */
const everyElementType = <const T extends readonly ElementType[]>(
	types: [ElementType] extends [T[number]] ? T : never,
) => types;
export const ELEMENT_TYPES = everyElementType([
	"text",
	"container",
	"group",
	"shape",
	"connector",
	"icon",
	"image",
	"svg",
	"video",
	"table",
	"code",
	"diagram",
]);

/** Element payload as stored in the `elements` row: everything except id and type. */
export type ElementPayload<T extends Element = Element> = T extends unknown
	? Omit<T, "id" | "type">
	: never;

export const backgroundImage = z.strictObject({
	assetId: assetRef,
	fit: z.enum(["contain", "cover"]),
	focalPoint: point01,
	opacity: num(0, 1),
});
export type BackgroundImage = z.infer<typeof backgroundImage>;

export const slide = z.strictObject({
	id: uuid,
	title: z.string().max(LIMITS.titleChars),
	notes: z.string().max(LIMITS.notesChars),
	/**
	 * Legacy transcript links (short excerpts of the paragraphs a slide was built from). The
	 * transcript UI is gone. The field stays on the document and is still loaded and saved with
	 * the slide. The agent is not allowed to change it.
	 */
	sources: z.array(z.string().max(LIMITS.sourceChars)).max(LIMITS.sourcesPerSlide).default([]),
	status: z.enum(["pending", "ready"]),
	skipped: z.boolean(),
	background: fill,
	backgroundImage: backgroundImage.nullable(),
	layout,
	padding: insets,
	rootIds: z.array(uuid).max(LIMITS.elementsPerSlide),
	elements: z.record(uuid, element),
	transition,
});
export type Slide = z.infer<typeof slide>;

export const fontRef = z.strictObject({
	fontId: z.string().min(1).max(64),
	family: z.string().min(1).max(120),
	assetHash: z
		.string()
		.regex(/^[a-f0-9]{64}$/)
		.nullable(),
});
export type FontRef = z.infer<typeof fontRef>;

export const section = z.strictObject({
	id: uuid,
	title: z.string().max(LIMITS.titleChars),
	description: z.string().max(2_000),
	startSlideId: uuid,
});
export type Section = z.infer<typeof section>;

export const themeColors = z.strictObject({
	background: color,
	surface: color,
	foreground: color,
	muted: color,
	accent: color,
	accentForeground: color,
	border: color,
});

export const typographyRole = z.strictObject({
	font: fontChoice,
	size: typography.shape.size,
	weight: typography.shape.weight,
	lineHeight: typography.shape.lineHeight,
	letterSpacing: typography.shape.letterSpacing,
});

export const theme = z.strictObject({
	version: z.literal(1),
	name: z.string().min(1).max(120),
	colors: themeColors,
	fonts: z.record(z.string().min(1).max(64), z.string().min(1).max(64)), // token -> fontId
	roles: z.strictObject({
		h1: typographyRole,
		h2: typographyRole,
		h3: typographyRole,
		body: typographyRole,
		caption: typographyRole,
	}),
	spacing: z.strictObject({ padding: insets, gap: num(0, BOUNDS.gap) }),
	background: fill,
	sourceDesignId: uuid.optional(),
	sourceDesignVersion: z.number().int().positive().optional(),
});
export type Theme = z.infer<typeof theme>;

export const deckDocumentShape = z.strictObject({
	schemaVersion: z.literal(DECK_MODEL_SCHEMA_VERSION),
	id: uuid,
	title: z.string().max(LIMITS.titleChars),
	width: z.literal(SLIDE_WIDTH),
	height: z.literal(SLIDE_HEIGHT),
	theme,
	faces: z.array(fontRef).max(LIMITS.facesPerDeck),
	thumbnailSlideId: uuid.nullable(),
	slideOrder: z.array(uuid).max(LIMITS.slidesPerDeck),
	slides: z.record(uuid, slide),
	sections: z.array(section).max(LIMITS.slidesPerDeck),
});
export type DeckDocument = z.infer<typeof deckDocumentShape>;
