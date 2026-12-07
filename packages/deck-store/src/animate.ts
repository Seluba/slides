import {
	BOUNDS,
	type Build,
	type Clip,
	type DeckOp,
	type Element,
	type MotionEditResult,
	type MotionRejection,
	type MotionRejectionCode,
	PRESET_NAMES,
	type Pose,
	type Slide,
	type StepTrigger,
	applyAnimationOps,
	buildEffect,
	easingName,
	editClips,
	editMotion,
	isBuildStep,
	motionSummary,
	presetClipEdit,
	presetParamError,
	slideMotion,
	trackProperty,
} from "@slides/deck-model";
import { z } from "zod";

/**
 * `slide_animate` (docs/ANIMATION-PLAN.md, Agent tool): structured animation ops lowered
 * through the editor's pure helpers (`editMotion`, `editClips`, `recipes.ts`) to one
 * `element.set` per changed element. Ops apply in order to a working copy; the first
 * structural rejection fails the whole batch with the helper's reason. Nothing is clamped.
 */

const elementIds = z.array(z.uuid()).min(1).max(50);
/** 1-based step number as the Animate tab and the steps summary show it, or a new last step. */
const step = z.union([z.number().int(), z.literal("end")]);
const trigger = z.enum(["click", "after"]);
const ms = z.number().int();

export const animateOp = z.discriminatedUnion("kind", [
	z.object({
		kind: z.enum(["appear", "disappear"]),
		elementIds,
		effect: buildEffect.optional(),
		step: step.optional(),
		trigger: trigger.optional(),
		durationMs: ms.optional(),
		delayMs: ms.optional(),
	}),
	z.object({
		kind: z.literal("preset"),
		elementIds,
		preset: z.enum(PRESET_NAMES),
		step: step.optional(),
		trigger: trigger.optional(),
		durationMs: ms.optional(),
		delayMs: ms.optional(),
		staggerMs: ms.optional(),
		distance: z.number().optional(),
	}),
	z.object({
		kind: z.literal("keyframes"),
		elementId: z.uuid(),
		step: step.optional(),
		trigger: trigger.optional(),
		tracks: z
			.array(
				z.object({
					property: trackProperty,
					keyframes: z
						.array(
							z.object({
								timeMs: z.number(),
								value: z.number(),
								easing: easingName.optional(),
							}),
						)
						.min(1)
						.max(64),
				}),
			)
			.min(1)
			.max(5),
	}),
	z.object({
		kind: z.literal("clear"),
		elementIds,
		what: z.enum(["builds", "clips", "both"]).optional(),
	}),
]);
type AnimateOp = z.infer<typeof animateOp>;
export const MAX_ANIMATE_OPS = 50;

type LowerResult =
	| { ok: true; ops: DeckOp[]; slide: Slide }
	| { ok: false; opIndex: number; reason: string };

class Rejected extends Error {}

/** A slide's animation steps (builds and keyframes); code highlight steps are not among them. */
export const animationSteps = (slide: Slide) => slideMotion(slide).steps.filter(isBuildStep);

/**
 * A slide's animation steps and warnings in words, for `slide_animate` results and
 * `slides_read` metadata alike (one function, so they cannot disagree).
 */
export function animationReadBack(slide: Slide) {
	const motion = slideMotion(slide);
	return {
		steps: motionSummary(motion),
		warnings: motion.diagnostics.map((d) => ({
			code: d.code,
			elementId: d.elementId,
			message: d.message,
		})),
	};
}

type Reword<C extends MotionRejectionCode> = (r: Extract<MotionRejection, { code: C }>) => string;

/**
 * The editor helpers' rejection reasons are written for the Animate tab ("edit it in the
 * list", "drag the object"); the agent gets the same rule as an action it can take with
 * slide_animate or slides_write. `null` keeps deck-model's sentence (ranges, limits and
 * edits the tool cannot make already read right).
 */
export const AGENT_REASONS: { [C in MotionRejectionCode]: Reword<C> | null } = {
	NOT_PINNED: () =>
		"only freely placed (pinned) objects animate; this object is in a layout — rewrite the slide with it pinned (position:absolute) or pick another object.",
	BUILD_EXISTS: (r) =>
		r.phase === "in"
			? 'already has an appear build; use clear {what:"builds"} first (this also removes its disappear build) or add a disappear instead.'
			: 'already has a disappear build; use clear {what:"builds"} first (this also removes its appear build) or add an appear instead.',
	BROKEN_BUILD: () =>
		"this object's stored builds do not play (see the slide's warnings); remove them with clear {what:\"builds\"} first.",
	NO_OBJECTS: () => "list at least one object in elementIds.",
	STEP_GONE: () =>
		'that step does not exist; read the slide\'s steps again (slides_read) and use 1..N or "end".',
	BUILD_GONE: () => "that build does not exist on this object; read the slide's steps again.",
	CLIP_GONE: () =>
		"that keyframe clip does not exist on this object; read the slide's steps again.",
	CHANGES_OTHER_ANIMATIONS: () =>
		"this would change other objects' animations because the slide has animations that do not play (see its warnings); fix or clear those first.",
	BROKEN_CLIP: (r) =>
		`${r.object} has keyframes that do not play (stored order ${r.order}, see the CLIP_WHILE_HIDDEN warning); remove them with clear {what:"clips"} first.`,
	TWO_CLIPS_IN_STEP: (r) =>
		`${r.object} can't have two keyframe clips in one step; edit its existing clip with a keyframes op naming that step, or pick another step.`,
	CLIP_BEFORE_APPEARING: (r) =>
		`${r.object} would animate before it appears; put its keyframes in or after its appear step.`,
	CLIP_AFTER_DISAPPEARING: (r) =>
		`${r.object} would animate after it disappears; put its keyframes in or before its disappear step.`,
	OBJECT_GONE: null,
	NOTHING_TO_SWAP: null,
	ALREADY_FIRST_STEP: null,
	ALREADY_LAST_STEP: null,
	ALREADY_OWN_STEP: null,
	TOO_MANY_STEPS: null,
	TOO_MANY_KEYFRAMES: null,
	TOO_MANY_CLIPS: null,
	APPEARS_AND_DISAPPEARS_TOGETHER: null,
	DISAPPEARS_BEFORE_APPEARING: null,
	INVALID: null,
	TIME_NOT_WHOLE: null,
	TIME_OUT_OF_RANGE: null,
	VALUE_OUT_OF_RANGE: null,
	EMPTY_TRACK: null,
	TOO_MANY_TRACK_KEYFRAMES: null,
	DUPLICATE_KEYFRAME_TIME: null,
	NO_TRACKS: null,
	DUPLICATE_TRACK: null,
};

/** A deck-model rejection in the agent's terms (`AGENT_REASONS`). */
function agentReason(rejection: MotionRejection): string {
	const reword = AGENT_REASONS[rejection.code] as Reword<MotionRejectionCode> | null;
	return reword ? reword(rejection) : rejection.reason;
}

/**
 * Lowers `ops` against `slide`. `newId` mints keyframe ids. On success returns one
 * `element.set` per element whose builds or clips changed, and the resulting slide.
 */
export function lowerAnimateOps(
	slide: Slide,
	ops: readonly AnimateOp[],
	newId: () => string,
): LowerResult {
	let current = slide;
	const apply = (result: MotionEditResult) => {
		if (!result.ok) throw new Rejected(agentReason(result));
		current = applyAnimationOps(current, result.ops);
	};
	const reject = (reason: string): never => {
		throw new Rejected(reason);
	};
	const element = (id: string) =>
		current.elements[id] ?? reject(`element ${id} is not on this slide.`);
	/** A 1-based step number as a 0-based index into the animation steps. */
	const existing = (n: number) => {
		const count = animationSteps(current).length;
		if (n < 1 || n > count)
			reject(
				count === 0
					? `step ${n} does not exist: the slide has no animation steps yet; use "end" or omit step.`
					: `step ${n} does not exist: use 1..${count} or "end".`,
			);
		return n - 1;
	};
	/** Gives step `index` the explicit trigger, through `editMotion` like the Animate tab. */
	const retarget = (index: number, wanted: StepTrigger | undefined) => {
		if (wanted && animationSteps(current)[index]?.trigger !== wanted)
			apply(editMotion(current, { kind: "trigger", step: index, trigger: wanted }));
	};
	/**
	 * `apply` for a preset edit compiled around `resting` (where the element rests before the
	 * step, so a shake after a move keeps it): a range rejection names that pose, since
	 * emphasis and exit offsets add to it and can push a valid distance out of range.
	 */
	const applyPreset = (el: Element, resting: Required<Pose>, result: MotionEditResult) => {
		if (
			!result.ok &&
			(result.code === "VALUE_OUT_OF_RANGE" || result.code === "TIME_OUT_OF_RANGE")
		) {
			const moved = (["x", "y", "scale", "rotation"] as const)
				.filter((p) => resting[p] !== (p === "scale" ? 1 : 0))
				.map((p) => `${p} ${resting[p]}`);
			if (moved.length)
				reject(
					`${result.reason} The preset is relative to element ${el.id}'s resting pose at that step (${moved.join(", ")}); use a smaller distance or move it back first.`,
				);
		}
		apply(result);
	};
	for (const [i, op] of ops.entries()) {
		try {
			switch (op.kind) {
				case "appear":
				case "disappear": {
					const phase = op.kind === "appear" ? "in" : "out";
					for (const id of op.elementIds) element(id);
					for (const [name, value, max] of [
						["durationMs", op.durationMs, BOUNDS.buildDurationMs],
						["delayMs", op.delayMs, BOUNDS.buildDelayMs],
					] as const)
						if (value !== undefined && (value < 0 || value > max))
							reject(
								`${name} must be between 0 and ${max} ms for ${op.kind} (got ${value}).`,
							);
					const index = typeof op.step === "number" ? existing(op.step) : undefined;
					apply(
						editMotion(current, {
							kind: "add",
							elementIds: op.elementIds,
							phase,
							...(op.effect ? { effect: op.effect } : {}),
							...(op.step !== undefined ? { step: index ?? "end" } : {}),
							...(op.trigger ? { trigger: op.trigger } : {}),
						}),
					);
					const changes: Partial<Pick<Build, "durationMs" | "delayMs">> = {};
					if (op.durationMs !== undefined) changes.durationMs = op.durationMs;
					if (op.delayMs !== undefined) changes.delayMs = op.delayMs;
					if (Object.keys(changes).length)
						for (const id of op.elementIds)
							apply(
								editMotion(current, {
									kind: "update",
									elementId: id,
									phase,
									changes,
								}),
							);
					if (index !== undefined) retarget(index, op.trigger);
					break;
				}
				case "preset": {
					const els = op.elementIds.map(element);
					if (new Set(op.elementIds).size !== op.elementIds.length)
						reject("elementIds lists an element twice.");
					const stagger = op.staggerMs ?? 0;
					if (stagger < 0) reject(`staggerMs must be 0 or more (got ${stagger}).`);
					const params = (k: number) => ({
						...(op.durationMs !== undefined ? { durationMs: op.durationMs } : {}),
						delayMs: (op.delayMs ?? 0) + k * stagger,
						...(op.distance !== undefined ? { distance: op.distance } : {}),
					});
					// The last element has the longest delay: if it fits, every element does.
					const bad =
						presetParamError(op.preset, params(0)) ??
						presetParamError(op.preset, params(els.length - 1));
					if (bad) reject(stagger && els.length > 1 ? `${bad} (with staggerMs)` : bad);
					const steps = animationSteps(current);
					const inserting = typeof op.step !== "number";
					const firstExit = steps.findIndex((s) =>
						s.items.some(
							(it) => it.phase === "out" && op.elementIds.includes(it.elementId),
						),
					);
					const index =
						typeof op.step === "number"
							? existing(op.step)
							: firstExit < 0
								? steps.length
								: firstExit;
					for (const [k, el] of els.entries()) {
						const preset = presetClipEdit(current, el, op.preset, params(k), {
							step: index,
							newStep: inserting && k === 0,
							trigger: op.trigger,
						});
						if (!preset.ok) throw new Rejected(preset.reason);
						applyPreset(el, preset.resting, editClips(current, preset.edit, newId));
					}
					retarget(index, op.trigger);
					break;
				}
				case "keyframes": {
					element(op.elementId);
					const seen = new Set<string>();
					for (const t of op.tracks) {
						if (seen.has(t.property))
							reject(
								`tracks lists ${t.property} twice; give each property one track.`,
							);
						seen.add(t.property);
						const times = new Set<number>();
						for (const k of t.keyframes) {
							if (times.has(k.timeMs))
								reject(
									`the ${t.property} track lists timeMs ${k.timeMs} twice; give each keyframe its own time.`,
								);
							times.add(k.timeMs);
						}
					}
					if (typeof op.step !== "number") {
						apply(
							editClips(
								current,
								{
									kind: "addClip",
									elementIds: [op.elementId],
									tracks: op.tracks,
									...(op.trigger ? { trigger: op.trigger } : {}),
								},
								newId,
							),
						);
						break;
					}
					const index = existing(op.step);
					const clip: Clip | undefined = animationSteps(current)[index]!.clips.find(
						(c) => c.elementId === op.elementId,
					)?.clip;
					if (!clip)
						apply(
							editClips(
								current,
								{
									kind: "addClip",
									elementIds: [op.elementId],
									tracks: op.tracks,
									step: index,
								},
								newId,
							),
						);
					else
						for (const t of op.tracks) {
							// setKeyframe creates a missing track and preserves existing ids.
							for (const k of t.keyframes)
								apply(
									editClips(
										current,
										{
											kind: "setKeyframe",
											elementId: op.elementId,
											order: clip.order,
											property: t.property,
											timeMs: k.timeMs,
											value: k.value,
											...(k.easing ? { easing: k.easing } : {}),
										},
										newId,
									),
								);
						}
					retarget(index, op.trigger);
					break;
				}
				case "clear": {
					const what = op.what ?? "both";
					for (const id of op.elementIds) {
						element(id);
						// Clips first: clearing the builds first would make a clip they keep ignored
						// (CLIP_WHILE_HIDDEN) playable mid-edit, which editMotion refuses.
						if (what !== "builds")
							apply(editClips(current, { kind: "clearClips", elementId: id }));
						if (what !== "clips")
							apply(editMotion(current, { kind: "clear", elementId: id }));
					}
					break;
				}
			}
		} catch (e) {
			if (e instanceof Rejected) return { ok: false, opIndex: i, reason: e.message };
			throw e;
		}
	}

	const lowered: DeckOp[] = [];
	for (const el of Object.values(current.elements)) {
		const before = slide.elements[el.id]!;
		const changes: { builds?: Build[]; clips?: Clip[] } = {};
		if (JSON.stringify(el.builds) !== JSON.stringify(before.builds)) changes.builds = el.builds;
		if (JSON.stringify(el.clips) !== JSON.stringify(before.clips)) changes.clips = el.clips;
		if (changes.builds || changes.clips)
			lowered.push({
				type: "element.set",
				slideId: slide.id,
				elementId: el.id,
				changes: { type: el.type, ...changes },
			});
	}
	return { ok: true, ops: lowered, slide: current };
}
