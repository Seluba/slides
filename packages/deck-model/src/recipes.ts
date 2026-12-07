import type { EasingName, Element, Slide, TrackProperty } from "./document";
import { TRACK_RANGES } from "./document";
import type { Pose } from "./animation";
import { type StepTrigger, fullPose, restingAfter, slideMotion } from "./motion";
import type { ClipEdit, TrackInput } from "./motion-edit";
import { LIMITS } from "./primitives";

/**
 * Animation presets for the agent, lowered through editClips.
 * Entrances end at the designed layout; exits and emphasis use the resting pose before
 * their step. Every track starts explicitly at 0 ms; a delay adds a hold at the same value.
 * Relative values can exceed a property's range: editClips rejects them without clamping.
 * `presetClipEdit` validates timing and distance (`presetParamError`) before compiling tracks.
 */

export const PRESET_NAMES = [
	"slide-in-left",
	"slide-in-right",
	"slide-in-up",
	"slide-in-down",
	"fly-out-left",
	"fly-out-right",
	"fly-out-up",
	"fly-out-down",
	"zoom-in",
	"zoom-out",
	"fade-in",
	"fade-out",
	"pulse",
	"shake",
	"spin",
	"float",
	"emphasize",
] as const;
export type PresetName = (typeof PRESET_NAMES)[number];

export interface PresetInfo {
	label: string;
	kind: "entrance" | "exit" | "emphasis";
	durationMs: number;
	/** Default travel in px for presets that move; absent where distance means nothing. */
	distance?: number;
	/** The axis `distance` travels along, for its range. */
	axis?: "x" | "y";
}

export const PRESETS: Record<PresetName, PresetInfo> = {
	"slide-in-left": {
		label: "Slide in from left",
		kind: "entrance",
		durationMs: 600,
		distance: 160,
		axis: "x",
	},
	"slide-in-right": {
		label: "Slide in from right",
		kind: "entrance",
		durationMs: 600,
		distance: 160,
		axis: "x",
	},
	"slide-in-up": {
		label: "Slide in upwards",
		kind: "entrance",
		durationMs: 600,
		distance: 120,
		axis: "y",
	},
	"slide-in-down": {
		label: "Slide in downwards",
		kind: "entrance",
		durationMs: 600,
		distance: 120,
		axis: "y",
	},
	"fly-out-left": {
		label: "Fly out left",
		kind: "exit",
		durationMs: 500,
		distance: 480,
		axis: "x",
	},
	"fly-out-right": {
		label: "Fly out right",
		kind: "exit",
		durationMs: 500,
		distance: 480,
		axis: "x",
	},
	"fly-out-up": { label: "Fly out up", kind: "exit", durationMs: 500, distance: 320, axis: "y" },
	"fly-out-down": {
		label: "Fly out down",
		kind: "exit",
		durationMs: 500,
		distance: 320,
		axis: "y",
	},
	"zoom-in": { label: "Zoom in", kind: "entrance", durationMs: 500 },
	"zoom-out": { label: "Zoom out", kind: "exit", durationMs: 500 },
	"fade-in": { label: "Fade in", kind: "entrance", durationMs: 500 },
	"fade-out": { label: "Fade out", kind: "exit", durationMs: 500 },
	pulse: { label: "Pulse", kind: "emphasis", durationMs: 600 },
	shake: { label: "Shake", kind: "emphasis", durationMs: 600, distance: 12, axis: "x" },
	spin: { label: "Spin", kind: "emphasis", durationMs: 800 },
	float: { label: "Float", kind: "emphasis", durationMs: 1200, distance: 16, axis: "y" },
	emphasize: { label: "Emphasize", kind: "emphasis", durationMs: 1000 },
};

export interface PresetParams {
	/** Motion length after the delay; defaults to the preset's `durationMs`. */
	durationMs?: number;
	/** Hold before the motion starts, within the step; default 0. */
	delayMs?: number;
	/** Travel in px, for presets with a default `distance` only. */
	distance?: number;
}

/** What a preset needs to know about its element. */
export interface PresetContext {
	/** The element's authored `style.opacity`: entrances end there. */
	opacity: number;
	/**
	 * The element's resting pose before the preset's step (`fullPose(restingAfter(motion,
	 * step), el)`): exits start there and emphasis starts and ends there.
	 */
	resting: Required<Pose>;
}

/** Shortest preset motion: shake's eight segments need at least a few ms each. */
export const PRESET_MIN_DURATION_MS = 100;

/**
 * Why `params` are not valid for `preset` (with the accepted ranges), or null. `presetTracks`
 * assumes this passed; nothing is clamped.
 */
export function presetParamError(preset: PresetName, params: PresetParams): string | null {
	const info = PRESETS[preset];
	const durationMs = params.durationMs ?? info.durationMs;
	const delayMs = params.delayMs ?? 0;
	if (!Number.isInteger(durationMs) || durationMs < PRESET_MIN_DURATION_MS)
		return `durationMs must be a whole number of ms, at least ${PRESET_MIN_DURATION_MS}.`;
	if (!Number.isInteger(delayMs) || delayMs < 0)
		return "delayMs must be a whole number of ms, 0 or more.";
	if (delayMs + durationMs > LIMITS.clipTimeMs)
		return `delayMs + durationMs must be at most ${LIMITS.clipTimeMs} ms (got ${delayMs + durationMs}).`;
	if (params.distance !== undefined) {
		if (!info.axis)
			return `${preset} has no distance; distance applies to ${PRESET_NAMES.filter((p) => PRESETS[p].axis).join(", ")}.`;
		const max = TRACK_RANGES[info.axis].max;
		if (!Number.isFinite(params.distance) || params.distance <= 0 || params.distance > max)
			return `distance for ${preset} must be greater than 0 and at most ${max} px.`;
	}
	return null;
}

type Key = { timeMs: number; value: number; easing: EasingName };

/**
 * A track from its start value and the motion's keyframes (times relative to the motion's
 * start): an explicit 0 ms key at the start value, a hold at the delay, then the motion.
 */
function track(
	property: TrackProperty,
	start: number,
	delayMs: number,
	motion: Array<[at: number, value: number, easing: EasingName]>,
): TrackInput {
	const keyframes: Key[] = [{ timeMs: 0, value: start, easing: "linear" }];
	if (delayMs > 0) keyframes.push({ timeMs: delayMs, value: start, easing: "linear" });
	for (const [at, value, easing] of motion)
		keyframes.push({ timeMs: delayMs + Math.round(at), value, easing });
	return { property, keyframes };
}

/**
 * The preset's tracks as authored keyframes (no ids): what `addClip` takes. Assumes
 * `presetParamError(preset, params)` is null.
 */
function presetTracks(
	preset: PresetName,
	params: PresetParams,
	context: PresetContext,
): TrackInput[] {
	const info = PRESETS[preset];
	const D = params.durationMs ?? info.durationMs;
	const d = params.delayMs ?? 0;
	const s = params.distance ?? info.distance ?? 0;
	const o = context.opacity;
	const r = context.resting;
	const fadeIn = track("opacity", 0, d, [[D, o, "ease-out"]]);
	const fadeOut = track("opacity", r.opacity, d, [[D, 0, "ease-in"]]);
	const enter = (property: TrackProperty, from: number) => [
		track(property, from, d, [[D, 0, "ease-out"]]),
		fadeIn,
	];
	const leave = (property: "x" | "y", by: number) => [
		track(property, r[property], d, [[D, r[property] + by, "ease-in"]]),
		fadeOut,
	];
	switch (preset) {
		case "slide-in-left":
			return enter("x", -s);
		case "slide-in-right":
			return enter("x", s);
		case "slide-in-up":
			return enter("y", s);
		case "slide-in-down":
			return enter("y", -s);
		case "fly-out-left":
			return leave("x", -s);
		case "fly-out-right":
			return leave("x", s);
		case "fly-out-up":
			return leave("y", -s);
		case "fly-out-down":
			return leave("y", s);
		case "zoom-in":
			return [track("scale", 0.6, d, [[D, 1, "ease-out"]]), fadeIn];
		case "zoom-out":
			return [track("scale", r.scale, d, [[D, 0.6 * r.scale, "ease-in"]]), fadeOut];
		case "fade-in":
			return [fadeIn];
		case "fade-out":
			return [fadeOut];
		case "pulse":
			return [
				track("scale", r.scale, d, [
					[D / 2, 1.08 * r.scale, "ease-out"],
					[D, r.scale, "ease-in-out"],
				]),
			];
		case "shake":
			return [
				track("x", r.x, d, [
					...[1, 2, 3, 4, 5, 6, 7].map((k): [number, number, EasingName] => [
						(D * k) / 8,
						r.x + (k % 2 ? -s : s),
						"linear",
					]),
					[D, r.x, "linear"],
				]),
			];
		case "spin":
			return [track("rotation", r.rotation - 360, d, [[D, r.rotation, "ease-in-out"]])];
		case "float":
			return [
				track("y", r.y, d, [
					[D / 2, r.y - s, "ease-in-out"],
					[D, r.y, "ease-in-out"],
				]),
			];
		case "emphasize":
			return [
				track("scale", r.scale, d, [
					[D / 5, 1.12 * r.scale, "ease-out"],
					[(D * 4) / 5, 1.12 * r.scale, "linear"],
					[D, r.scale, "ease-in-out"],
				]),
			];
	}
}

/**
 * The `editClips` edit adding `preset` to one element of `slide` as a clip named after the
 * preset: into animation step `step` (0-based) when given, else a new step (see `addClip`).
 * Refused with `presetParamError`'s reason when `params` are out of range. `resting` is the
 * pose the preset was compiled around (exits and emphasis are relative to it,
 * `PresetContext`): where the element rests before step `step`, or by design without one.
 */
export function presetClipEdit(
	slide: Slide,
	el: Pick<Element, "id" | "style">,
	preset: PresetName,
	params: PresetParams,
	placement: { step?: number; newStep?: boolean; trigger?: StepTrigger } = {},
): { ok: true; edit: ClipEdit; resting: Required<Pose> } | { ok: false; reason: string } {
	const reason = presetParamError(preset, params);
	if (reason) return { ok: false, reason };
	const resting = fullPose(
		placement.step === undefined ? new Map() : restingAfter(slideMotion(slide), placement.step),
		el,
	);
	return {
		ok: true,
		resting,
		edit: {
			kind: "addClip",
			elementIds: [el.id],
			tracks: presetTracks(preset, params, { opacity: el.style.opacity, resting }),
			name: preset,
			...(placement.step !== undefined ? { step: placement.step } : {}),
			...(placement.newStep ? { newStep: true } : {}),
			...(placement.trigger ? { trigger: placement.trigger } : {}),
		},
	};
}
