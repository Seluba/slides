import {
	type BezierTuple,
	type Build,
	type ClipTrack,
	type MotionChannel,
	type Slide,
	type SlideMotion,
	type TrackProperty,
	BUILD_EASING_BEZIER,
	PROPERTY_META,
	buildPoseAt,
	easingCss,
	restingAfter,
	restingValue,
	slideMotion,
} from "@slides/deck-model";
import { rotateCss, scaleCss, translateCss } from "./pose";

/**
 * Compiles both builds and clips to Web Animations, matching deck-model's stepPoseAt.
 * A clip track replaces its build property; other build properties keep playing.
 * X and Y use separate replace/add translations so their timings remain independent.
 * Model easing belongs to the destination keyframe; WAAPI easing belongs to the source.
 * Pop's effect-wide curve is split at its overshoot to preserve its original timing.
 * Each animation spans the step and holds its end value, then yields to the boundary style.
 * Chromium parity is tested within 0.6 px / 0.1° / 0.01 opacity and scale.
 */

export interface ClipAnimation {
	/** The CSS property it drives, named like the channel it moves. */
	property: MotionChannel;
	composite: "replace" | "add";
	/** WAAPI keyframes with explicit offsets and per-interval easings. */
	keyframes: Keyframe[];
}

export interface CompiledStep {
	/** The step's duration; every animation spans it. */
	durationMs: number;
	/** Every animated element in this step. */
	elements: Map<string, ClipAnimation[]>;
}

// ---------- bezier subdivision ----------

type Point = readonly [x: number, y: number];
const mix = (a: Point, b: Point, u: number): Point => [
	a[0] + (b[0] - a[0]) * u,
	a[1] + (b[1] - a[1]) * u,
];

/** A component of a unit cubic bezier at parameter u (0 = x, 1 = y). */
function bezierAt([x1, y1, x2, y2]: BezierTuple, axis: 0 | 1, u: number): number {
	const p1 = axis === 0 ? x1 : y1;
	const p2 = axis === 0 ? x2 : y2;
	const v = 1 - u;
	return 3 * v * v * u * p1 + 3 * v * u * u * p2 + u * u * u;
}

/** The parameter where a monotonic component of the curve reaches `value` (bisection). */
export function bezierParam(curve: BezierTuple, axis: 0 | 1, value: number): number {
	let lo = 0;
	let hi = 1;
	for (let i = 0; i < 60 && hi - lo > 1e-14; i++) {
		const mid = (lo + hi) / 2;
		if (bezierAt(curve, axis, mid) < value) lo = mid;
		else hi = mid;
	}
	return (lo + hi) / 2;
}

/**
 * Splits a CSS cubic-bezier timing function at curve parameter `u` (de Casteljau) into
 * two timing functions over [0, x(u)] and [x(u), 1], each normalized to the unit square.
 * Each half traces the same points as the original, so with keyframe values at the split
 * the two halves reproduce it exactly, provided both halves' x controls fall within [0,1]
 * (see `normalize`); callers must split only where they do.
 */
export function splitBezier(
	curve: BezierTuple,
	u: number,
): { at: Point; left: BezierTuple; right: BezierTuple } {
	const p0: Point = [0, 0];
	const p1: Point = [curve[0], curve[1]];
	const p2: Point = [curve[2], curve[3]];
	const p3: Point = [1, 1];
	const p01 = mix(p0, p1, u);
	const p12 = mix(p1, p2, u);
	const p23 = mix(p2, p3, u);
	const p012 = mix(p01, p12, u);
	const p123 = mix(p12, p23, u);
	const at = mix(p012, p123, u);
	const normalize = (a: Point, b: Point, c1: Point, c2: Point): BezierTuple => {
		const w = b[0] - a[0];
		const h = b[1] - a[1];
		// CSS requires x within [0,1]. Precondition: the halves' x controls already are, up to
		// float noise, which the clamp absorbs. That holds for the one split compiled (the
		// build curve at pop's 0.7 keyframe) and for the named easings at the tested points
		// (the splitBezier test asserts it); it does not hold for every curve and split point,
		// and there clamping would change the curve, so such splits must not use this.
		const x = (p: Point) => Math.min(1, Math.max(0, (p[0] - a[0]) / w));
		// A flat half (no progress at all) moves nothing; any curve will do.
		const y = (p: Point, fallback: number) =>
			Math.abs(h) < 1e-12 ? fallback : (p[1] - a[1]) / h;
		return [x(c1), y(c1, 0), x(c2), y(c2, 1)];
	};
	return { at, left: normalize(p0, at, p01, p012), right: normalize(at, p3, p123, p23) };
}

const bezierCss = (b: BezierTuple) => `cubic-bezier(${b.join(", ")})`;

// ---------- sources ----------

/** A property's value over the step: points at times, each with the easing of the interval it starts. */
interface Stop {
	timeMs: number;
	value: number;
	easing: string;
}

/** A clip track as stops, with the easing moved one keyframe back (see the module comment). */
function trackStops(track: ClipTrack, restingBefore: number): Stop[] {
	const [first, ...rest] = track.keyframes;
	if (!first) return [{ timeMs: 0, value: restingBefore, easing: "linear" }];
	const keys = first.timeMs === 0 ? rest : track.keyframes;
	const stops: Stop[] = [
		{
			timeMs: 0,
			value: first.timeMs === 0 ? first.value : restingBefore,
			easing: keys[0] ? easingCss(keys[0].easing) : "linear",
		},
	];
	keys.forEach((k, i) =>
		stops.push({
			timeMs: k.timeMs,
			value: k.value,
			easing: keys[i + 1] ? easingCss(keys[i + 1]!.easing) : "linear",
		}),
	);
	return stops;
}

/** Pop-in's 0.7 keyframe on its effect-wide curve, as a split of that curve. */
const POP_SPLIT = splitBezier(BUILD_EASING_BEZIER, bezierParam(BUILD_EASING_BEZIER, 1, 0.7));

/**
 * One property of a build as stops, composed with the rest pose before the step the way
 * `stepPoseAt` does: opacity travels between 0 and the resting opacity and replaces it,
 * offsets add, factors multiply. Values are sampled from `buildPoseAt` at the stops; the
 * curve between them is the build's own bezier.
 */
function buildStops(
	build: Build,
	property: TrackProperty,
	rest: (property: TrackProperty) => number,
): Stop[] {
	const kind = PROPERTY_META[property].kind;
	const at = (timeMs: number) => {
		const value = buildPoseAt(build, timeMs, rest("opacity"))[property] ?? 0;
		return kind === "absolute"
			? value
			: kind === "offset"
				? rest(property) + value
				: rest(property) * value;
	};
	const start = build.delayMs;
	const end = start + build.durationMs;
	const stops: Stop[] = [];
	if (start > 0) stops.push({ timeMs: 0, value: at(-Infinity), easing: "linear" });
	if (build.durationMs === 0) {
		// An instant build jumps at its delay: two keyframes at one offset.
		stops.push({ timeMs: start, value: at(-Infinity), easing: "linear" });
	} else if (build.effect === "pop" && build.phase === "in") {
		const mid = start + POP_SPLIT.at[0] * build.durationMs;
		stops.push({ timeMs: start, value: at(-Infinity), easing: bezierCss(POP_SPLIT.left) });
		stops.push({ timeMs: mid, value: at(mid), easing: bezierCss(POP_SPLIT.right) });
	} else {
		stops.push({ timeMs: start, value: at(-Infinity), easing: bezierCss(BUILD_EASING_BEZIER) });
	}
	stops.push({ timeMs: end, value: at(Infinity), easing: "linear" });
	return stops;
}

function animation(
	property: MotionChannel,
	composite: ClipAnimation["composite"],
	stops: Stop[],
	durationMs: number,
	css: (value: number) => string | number,
): ClipAnimation {
	const last = stops.at(-1)!;
	const held = last.timeMs < durationMs ? [...stops, { ...last, timeMs: durationMs }] : stops;
	return {
		property,
		composite,
		keyframes: held.map((s) => ({
			offset: s.timeMs / durationMs,
			easing: s.easing,
			[property]: css(s.value),
		})),
	};
}

/**
 * The compiled animations of step `step` (0-based) of a slide. Pure; see `compiledStep`
 * for the cached form.
 */
export function compileStep(
	slide: Slide,
	step: number,
	motion: SlideMotion = slideMotion(slide),
): CompiledStep {
	const current = motion.steps[step];
	const durationMs = current?.durationMs ?? 0;
	const elements = new Map<string, ClipAnimation[]>();
	if (!current || durationMs <= 0) return { durationMs, elements };
	const before = restingAfter(motion, step);
	const ids = new Set([
		...current.items.map((i) => i.elementId),
		...current.clips.map((c) => c.elementId),
	]);
	for (const id of ids) {
		const el = slide.elements[id];
		if (!el) continue;
		const build = current.items.find((i) => i.elementId === id)?.build;
		const clip = current.clips.find((c) => c.elementId === id)?.clip;
		const rest = (p: TrackProperty) => restingValue(before, el, p);
		const buildPose = build ? buildPoseAt(build, 0, rest("opacity")) : {};
		const stops = (p: TrackProperty): Stop[] | null => {
			const track = clip?.tracks.find((t) => t.property === p);
			if (track) return trackStops(track, rest(p));
			if (build && buildPose[p] !== undefined) return buildStops(build, p, rest);
			return null;
		};
		const anims: ClipAnimation[] = [];
		const opacity = stops("opacity");
		if (opacity) anims.push(animation("opacity", "replace", opacity, durationMs, (v) => v));
		const x = stops("x");
		const y = stops("y");
		if (x && y) {
			anims.push(animation("translate", "replace", x, durationMs, (v) => translateCss(v, 0)));
			anims.push(animation("translate", "add", y, durationMs, (v) => translateCss(0, v)));
		} else if (x) {
			const ry = rest("y");
			anims.push(
				animation("translate", "replace", x, durationMs, (v) => translateCss(v, ry)),
			);
		} else if (y) {
			const rx = rest("x");
			anims.push(
				animation("translate", "replace", y, durationMs, (v) => translateCss(rx, v)),
			);
		}
		const scale = stops("scale");
		if (scale) anims.push(animation("scale", "replace", scale, durationMs, scaleCss));
		const rotation = stops("rotation");
		if (rotation) anims.push(animation("rotate", "replace", rotation, durationMs, rotateCss));
		elements.set(id, anims);
	}
	return { durationMs, elements };
}

/**
 * `compileStep`, cached per slide object and step. Documents share untouched slide objects
 * across revisions and replace edited ones, so an edit compiles afresh and a dropped
 * document takes its entries with it. It derives the motion itself: the cache is keyed by
 * the slide alone, so a caller-supplied motion could not be told apart.
 */
const cache = new WeakMap<Slide, Map<number, CompiledStep>>();
export function compiledStep(slide: Slide, step: number): CompiledStep {
	let bySlide = cache.get(slide);
	if (!bySlide) cache.set(slide, (bySlide = new Map()));
	let compiled = bySlide.get(step);
	if (!compiled) bySlide.set(step, (compiled = compileStep(slide, step)));
	return compiled;
}

/** Starts an element's compiled animations, seeked `elapsedMs` into the step. */
export function playClipAnimations(
	node: HTMLElement,
	anims: readonly ClipAnimation[],
	durationMs: number,
	elapsedMs: number,
): Animation[] {
	return anims.map(({ keyframes, composite }) => {
		const anim = node.animate(keyframes, {
			duration: durationMs,
			fill: "backwards",
			composite,
		});
		anim.currentTime = elapsedMs;
		return anim;
	});
}
