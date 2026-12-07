import type { Build, Clip, ClipTrack, EasingName, Element, TrackProperty } from "./document";
import { TRACK_RANGES } from "./document";

/**
 * Keyframe clip sampling (docs/ANIMATION-PLAN.md D4, D9): the numeric truth that sampled
 * animation frames and the presenter's Web Animations must agree with.
 *
 * Named easings are defined once as CSS cubic-bezier tuples; `step` holds the previous value
 * until the keyframe's time (CSS `steps(1, jump-end)`). Times are local to the clip's step.
 */

export type BezierTuple = readonly [x1: number, y1: number, x2: number, y2: number];

export const EASING_BEZIERS = {
	linear: [0, 0, 1, 1],
	"ease-in": [0.42, 0, 1, 1],
	"ease-out": [0, 0, 0.58, 1],
	"ease-in-out": [0.42, 0, 0.58, 1],
} as const satisfies Record<Exclude<EasingName, "step">, BezierTuple>;

/** The CSS timing function for an easing, for Web Animations. */
export function easingCss(name: EasingName): string {
	if (name === "step") return "steps(1, jump-end)";
	if (name === "linear") return "linear";
	return `cubic-bezier(${EASING_BEZIERS[name].join(", ")})`;
}

/**
 * A CSS cubic-bezier timing function: maps progress x in [0,1] to eased progress. Solves
 * x(t) = x with Newton's method, falling back to bisection where the slope is flat. Like
 * CSS, it assumes x1 and x2 are within [0,1] (x(t) is then monotonic); y may overshoot.
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
	const cx = 3 * x1;
	const bx = 3 * (x2 - x1) - cx;
	const ax = 1 - cx - bx;
	const cy = 3 * y1;
	const by = 3 * (y2 - y1) - cy;
	const ay = 1 - cy - by;
	const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
	const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
	const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
	const solve = (x: number) => {
		let t = x;
		for (let i = 0; i < 8; i++) {
			const error = sampleX(t) - x;
			if (Math.abs(error) < 1e-7) return t;
			const slope = slopeX(t);
			if (Math.abs(slope) < 1e-6) break;
			t -= error / slope;
		}
		let lo = 0;
		let hi = 1;
		t = x;
		while (hi - lo > 1e-7) {
			if (sampleX(t) < x) lo = t;
			else hi = t;
			t = (lo + hi) / 2;
		}
		return t;
	};
	return (x) => (x <= 0 ? 0 : x >= 1 ? 1 : sampleY(solve(x)));
}

const curves = Object.fromEntries(
	Object.entries(EASING_BEZIERS).map(([name, [x1, y1, x2, y2]]) => [
		name,
		cubicBezier(x1, y1, x2, y2),
	]),
) as Record<keyof typeof EASING_BEZIERS, (x: number) => number>;

/** Maps segment progress through a named easing; input is clamped to [0,1]. */
export function applyEasing(name: EasingName, t: number): number {
	const c = Math.min(1, Math.max(0, t));
	if (name === "step") return c >= 1 ? 1 : 0;
	if (name === "linear") return c;
	return curves[name](c);
}

// ---------- properties ----------

export interface PropertyMeta {
	label: string;
	/**
	 * `absolute` replaces the authored value (opacity replaces `style.opacity`), `offset` adds
	 * to the frame (x/y px, rotation deg) and `factor` multiplies (scale).
	 */
	kind: "absolute" | "offset" | "factor";
	min: number;
	max: number;
}

export const PROPERTY_META: Record<TrackProperty, PropertyMeta> = {
	opacity: {
		label: "Opacity",
		kind: "absolute",
		...TRACK_RANGES.opacity,
	},
	x: { label: "X", kind: "offset", ...TRACK_RANGES.x },
	y: { label: "Y", kind: "offset", ...TRACK_RANGES.y },
	scale: {
		label: "Scale",
		kind: "factor",
		...TRACK_RANGES.scale,
	},
	rotation: {
		label: "Rotation",
		kind: "offset",
		...TRACK_RANGES.rotation,
	},
};

/** Whether a value is within the property's persisted range. */
export const inPropertyRange = (property: TrackProperty, value: number): boolean =>
	Number.isFinite(value) &&
	value >= TRACK_RANGES[property].min &&
	value <= TRACK_RANGES[property].max;

/** A property's value with no clip applied: the authored opacity, no offset, scale 1. */
export function propertyBase(el: Pick<Element, "style">, property: TrackProperty): number {
	switch (property) {
		case "opacity":
			return el.style.opacity;
		case "scale":
			return 1;
		case "x":
		case "y":
		case "rotation":
			return 0;
	}
}

/** Track values for some properties of one element; missing properties are at rest/base. */
export type Pose = Partial<Record<TrackProperty, number>>;

// ---------- sampling ----------

/** A clip's length: its latest keyframe across tracks (values hold afterwards). */
export function clipDurationMs(clip: Clip): number {
	let end = 0;
	for (const track of clip.tracks) end = Math.max(end, track.keyframes.at(-1)?.timeMs ?? 0);
	return end;
}

/**
 * A track's value `timeMs` into its step. Without a keyframe at 0 ms the track starts from
 * an implicit one holding `restingBefore` (where the element rests before the step), so
 * motion continues from where the element is. Between keyframes the destination keyframe's
 * easing applies; before 0 and after the last keyframe the value holds. Keyframes are
 * sorted by time (a schema invariant).
 */
export function trackValueAt(track: ClipTrack, timeMs: number, restingBefore: number): number {
	const ks = track.keyframes;
	const first = ks[0];
	if (!first) return restingBefore;
	let prevTime = 0;
	let prevValue = first.timeMs === 0 ? first.value : restingBefore;
	if (timeMs <= 0) return prevValue;
	for (const k of ks) {
		if (timeMs < k.timeMs) {
			// Unsaved drafts may transiently hold equal times; a zero-length segment is at its end.
			const span = k.timeMs - prevTime;
			if (span <= 0) return k.value;
			const progress = (timeMs - prevTime) / span;
			return prevValue + (k.value - prevValue) * applyEasing(k.easing, progress);
		}
		prevTime = k.timeMs;
		prevValue = k.value;
	}
	return prevValue;
}

/**
 * Values of every track of an element's clip `timeMs` into its step. `restingBefore` is the
 * element's pose before the step (see `restingAfter`); properties it lacks rest at base.
 */
export function clipValuesAt(
	el: Pick<Element, "style">,
	clip: Clip,
	timeMs: number,
	restingBefore: Pose = {},
): Pose {
	const out: Pose = {};
	for (const track of clip.tracks)
		out[track.property] = trackValueAt(
			track,
			timeMs,
			restingBefore[track.property] ?? propertyBase(el, track.property),
		);
	return out;
}

// ---------- builds (D3) ----------

/** The timing curve shared by build sampling and Web Animations. */
export const BUILD_EASING_BEZIER: BezierTuple = [0.2, 0, 0, 1];
const buildCurve = cubicBezier(...BUILD_EASING_BEZIER);
/** How far rise, drop, left and right travel, in px. */
const BUILD_DISTANCE = 32;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * A build's own channel values `timeMs` into its step, matching the presenter's Web
 * Animation: one effect-wide `BUILD_EASING_BEZIER`
 * over `durationMs` after `delayMs`, the start pose before the delay (fill backwards) and the
 * end pose from the end on. Every effect returns `opacity`, travelling between 0 (hidden)
 * and `opacity` (shown): the element's resting opacity before the step (`restingValue` in
 * motion.ts), which is the authored `style.opacity` unless a clip sets it (D9). Like x/y
 * and scale, a build reveals or hides the element against its resting pose, so a fade-in
 * ends where the element then rests instead of snapping to it. Rise/drop add `y` (±32 → 0
 * px), left/right `x` (∓32 → 0 px), scale and pop `scale` (0.9 → 1; pop in 0.8 → 1.05 at
 * eased progress 0.7 → 1). An `out` build plays its two keyframes reversed, so pop leaves
 * without the overshoot. Values are the build's alone: x/y are offsets from the frame and
 * scale a factor, as on clip tracks.
 */
export function buildPoseAt(build: Build, timeMs: number, opacity: number): Pose {
	const local = timeMs - build.delayMs;
	const eased =
		local >= build.durationMs ? 1 : local <= 0 ? 0 : buildCurve(local / build.durationMs);
	// Position along the keyframes from hidden (0) to shown (1).
	const shown = build.phase === "in" ? eased : 1 - eased;
	if (build.effect === "pop" && build.phase === "in")
		return shown <= 0.7
			? { opacity: lerp(0, opacity, shown / 0.7), scale: lerp(0.8, 1.05, shown / 0.7) }
			: { opacity, scale: lerp(1.05, 1, (shown - 0.7) / 0.3) };
	const pose: Pose = { opacity: lerp(0, opacity, shown) };
	switch (build.effect) {
		case "fade":
			break;
		case "rise":
			pose.y = lerp(BUILD_DISTANCE, 0, shown);
			break;
		case "drop":
			pose.y = lerp(-BUILD_DISTANCE, 0, shown);
			break;
		case "left":
			pose.x = lerp(-BUILD_DISTANCE, 0, shown);
			break;
		case "right":
			pose.x = lerp(BUILD_DISTANCE, 0, shown);
			break;
		case "scale":
			pose.scale = lerp(0.9, 1, shown);
			break;
		case "pop":
			pose.scale = lerp(0.8, 1, shown);
			break;
	}
	return pose;
}
