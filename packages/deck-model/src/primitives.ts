import { z } from "zod";

export const DECK_MODEL_SCHEMA_VERSION = 1 as const;
export const SLIDE_WIDTH = 1920 as const;
export const SLIDE_HEIGHT = 1080 as const;

/**
 * Numeric bounds the schemas enforce and the slider-html parser reports with its own
 * diagnostics. A bare number is an inclusive maximum whose minimum is 0 (for `coord`, the
 * magnitude of a px coordinate or length).
 */
export const BOUNDS = {
	coord: 100_000,
	inset: 256,
	gap: 512,
	gridTracks: 24,
	borderWidth: 16,
	radius: 540,
	blur: 20,
	fontSize: { min: 8, max: 400 },
	fontWeight: { min: 100, max: 900, step: 100 },
	lineHeight: { min: 0.5, max: 4 },
	letterSpacing: { min: -20, max: 100 },
	codeFontSize: { min: 8, max: 200 },
	codeLineHeight: { min: 1, max: 3 },
	buildDurationMs: 3_000,
	buildDelayMs: 10_000,
	transitionDurationMs: 3_000,
} as const;

/** Finite number helper with an inclusive range. */
export const num = (min: number, max: number) => z.number().min(min).max(max);

export const uuid = z.uuid();
export type UUID = z.infer<typeof uuid>;

/**
 * A safe relative path under a deck's `assets/` folder (BASE_LAYER §1): starts and ends with
 * an alphanumeric, at most 200 characters of `[A-Za-z0-9._/-]`, no `..` or `//` segments, and
 * a media extension from {@link ASSET_PATH_EXTENSIONS}. Case is preserved.
 */
export const ASSET_PATH = /^[a-zA-Z0-9](?:[a-zA-Z0-9._/-]{0,198}[a-zA-Z0-9])?$/;
export const ASSET_PATH_EXTENSIONS = [
	"png",
	"jpg",
	"jpeg",
	"webp",
	"gif",
	"svg",
	"mp4",
	"webm",
	"mov",
] as const;
const ASSET_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when `ref` is a canonical asset UUID (the only form Slider's own store issues). */
export const isAssetUuid = (ref: string): boolean => ASSET_UUID.test(ref);

/** True when `ref` is a safe relative asset path as defined by {@link ASSET_PATH}. */
export function isAssetPath(ref: string): boolean {
	if (!ASSET_PATH.test(ref) || ref.includes("..") || ref.includes("//")) return false;
	const ext = ref.slice(ref.lastIndexOf(".") + 1).toLowerCase();
	return ref.includes(".") && (ASSET_PATH_EXTENSIONS as readonly string[]).includes(ext);
}

/**
 * What an `assetId` field holds: an asset UUID, or (for local file-based decks) a safe
 * relative path under `assets/`. Slider's store only ever issues UUIDs and refuses paths at
 * its write boundary (`ASSET_REF_UUID_ONLY`); the model and `slider-html/1` accept both so
 * all three implementations of the format agree.
 */
export const assetRef = z.string().refine((ref) => isAssetUuid(ref) || isAssetPath(ref), {
	message: "asset refs are a UUID or a safe relative path under assets/",
	params: { code: "INVALID_ASSET_REF" },
});
export type AssetRefId = z.infer<typeof assetRef>;

/** The VALIDATION message Slider answers when a write carries a path-form asset ref. */
export const ASSET_REF_UUID_ONLY = "asset refs must be asset:<uuid> here";

/** Canonical lowercase #rrggbb or #rrggbbaa. */
export const color = z
	.string()
	.regex(/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/, "expected canonical #rrggbb or #rrggbbaa (lowercase)");
export type Color = z.infer<typeof color>;

export const paintColor = z.union([
	z.strictObject({ value: color }),
	z.strictObject({ token: z.string().min(1).max(64), fallback: color }),
]);
export type PaintColor = z.infer<typeof paintColor>;

export const stop = z.strictObject({ position: num(0, 1), color: paintColor });
export type Stop = z.infer<typeof stop>;

const stops = z
	.array(stop)
	.min(2)
	.max(8)
	.superRefine((arr, ctx) => {
		for (let i = 1; i < arr.length; i++) {
			if (arr[i]!.position < arr[i - 1]!.position) {
				ctx.addIssue({
					code: "custom",
					message: "gradient stops must be sorted by position",
				});
				return;
			}
		}
		if (new Set(arr.map((s) => s.position)).size < 2) {
			ctx.addIssue({
				code: "custom",
				message: "gradient needs at least two distinct stop positions",
			});
		}
	});

export const fill = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("none") }),
	z.strictObject({ kind: z.literal("solid"), color: paintColor }),
	z.strictObject({ kind: z.literal("linear"), angle: num(-360, 360), stops }),
	z.strictObject({
		kind: z.literal("radial"),
		cx: num(0, 1),
		cy: num(0, 1),
		radius: num(0, 4),
		stops,
	}),
]);
export type Fill = z.infer<typeof fill>;

export const insets = z.strictObject({
	top: num(0, BOUNDS.inset),
	right: num(0, BOUNDS.inset),
	bottom: num(0, BOUNDS.inset),
	left: num(0, BOUNDS.inset),
});
export type Insets = z.infer<typeof insets>;

export const point01 = z.strictObject({ x: num(0, 1), y: num(0, 1) });
export type Point01 = z.infer<typeof point01>;

export const frame = z.strictObject({
	x: num(-BOUNDS.coord, BOUNDS.coord),
	y: num(-BOUNDS.coord, BOUNDS.coord),
	width: z.number().gt(0).max(BOUNDS.coord),
	height: z.number().gt(0).max(BOUNDS.coord),
	rotation: num(-360, 360),
});
export type Frame = z.infer<typeof frame>;

export const placement = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("absolute"), frame }),
	z.strictObject({
		kind: z.literal("flow"),
		width: z.union([z.number().gt(0).max(BOUNDS.coord), z.literal("auto")]),
		height: z.union([z.number().gt(0).max(BOUNDS.coord), z.literal("auto")]),
		grow: z.union([z.literal(0), z.literal(1)]),
	}),
]);
export type Placement = z.infer<typeof placement>;

export const align = z.enum(["start", "center", "end", "stretch"]);
export const justify = z.enum(["start", "center", "end", "space-between", "space-around"]);
export const track = z.discriminatedUnion("unit", [
	z.strictObject({ unit: z.literal("px"), value: z.number().gt(0).max(BOUNDS.coord) }),
	z.strictObject({ unit: z.literal("fr"), value: z.number().gt(0).max(100) }),
]);
export type Track = z.infer<typeof track>;

export const layout = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("free") }),
	z.strictObject({
		kind: z.literal("flex"),
		direction: z.enum(["row", "column"]),
		gap: num(0, BOUNDS.gap),
		align,
		justify,
	}),
	z.strictObject({
		kind: z.literal("grid"),
		columns: z.array(track).min(1).max(BOUNDS.gridTracks),
		rows: z.array(track).min(1).max(BOUNDS.gridTracks),
		gap: num(0, BOUNDS.gap),
		align,
		justify,
	}),
]);
export type Layout = z.infer<typeof layout>;

export const border = z.strictObject({
	width: num(0, BOUNDS.borderWidth),
	color: paintColor,
	style: z.enum(["solid", "dashed", "dotted"]),
});
export type Border = z.infer<typeof border>;

export const shadow = z.strictObject({
	x: num(-100, 100),
	y: num(-100, 100),
	blur: num(0, 100),
	spread: num(-100, 100),
	color: paintColor,
	inset: z.boolean(),
});
export type Shadow = z.infer<typeof shadow>;

export const style = z.strictObject({
	opacity: num(0, 1),
	fill,
	border: border.nullable(),
	radius: z.strictObject({
		topLeft: num(0, BOUNDS.radius),
		topRight: num(0, BOUNDS.radius),
		bottomRight: num(0, BOUNDS.radius),
		bottomLeft: num(0, BOUNDS.radius),
	}),
	shadows: z.array(shadow).max(8),
	blur: num(0, BOUNDS.blur),
	backdropBlur: num(0, BOUNDS.blur),
	blendMode: z.enum(["normal", "multiply", "screen", "overlay"]),
});
export type Style = z.infer<typeof style>;

export const fontChoice = z.union([
	z.strictObject({ fontId: z.string().min(1).max(64) }),
	z.strictObject({ token: z.string().min(1).max(64), fallbackFontId: z.string().min(1).max(64) }),
]);
export type FontChoice = z.infer<typeof fontChoice>;

export const typography = z.strictObject({
	font: fontChoice,
	size: num(BOUNDS.fontSize.min, BOUNDS.fontSize.max),
	weight: z
		.number()
		.int()
		.min(BOUNDS.fontWeight.min)
		.max(BOUNDS.fontWeight.max)
		.refine((w) => w % BOUNDS.fontWeight.step === 0, "weight must be a multiple of 100"),
	italic: z.boolean(),
	color: paintColor,
	lineHeight: num(BOUNDS.lineHeight.min, BOUNDS.lineHeight.max),
	letterSpacing: num(BOUNDS.letterSpacing.min, BOUNDS.letterSpacing.max),
	align: z.enum(["left", "center", "right", "justify"]),
	textTransform: z.enum(["none", "uppercase", "lowercase", "capitalize"]),
});
export type Typography = z.infer<typeof typography>;

export const LIMITS = {
	textChars: 50_000,
	notesChars: 4_000,
	sourceChars: 600,
	sourcesPerSlide: 50,
	nameChars: 200,
	titleChars: 300,
	slidesPerDeck: 100,
	elementsPerSlide: 200,
	elementsPerDeck: 10_000,
	nestingDepth: 8,
	tableRows: 100,
	tableColumns: 24,
	tableCellsPerDeck: 4_000,
	facesPerDeck: 32,
	buildOrderMax: 50,
	codeChars: 20_000,
	diagramChars: 10_000,
	codeHighlightSteps: 20,
	/** Snapshots after the first one a code element may step through. */
	codeSteps: 30,
	clipsPerElement: 8,
	keyframesPerTrack: 64,
	keyframesPerSlide: 2_000,
	clipTimeMs: 30_000,
} as const;
