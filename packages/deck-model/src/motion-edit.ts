import { PROPERTY_META, inPropertyRange } from "./animation";
import {
	type Build,
	type Clip,
	type ClipKeyframe,
	type ClipTrack,
	type EasingName,
	type Element,
	type Slide,
	type TrackProperty,
	clipList,
} from "./document";
import {
	type BuildEffect,
	type BuildPhase,
	type MotionStep,
	type StepTrigger,
	isBuildStep,
	liveBuilds,
	paintOrder,
	slideMotion,
} from "./motion";
import type { DeckOp } from "./operations";
import { LIMITS } from "./primitives";
import { countKeyframes, slideKeyframes } from "./queries";

/**
 * Animation authoring: the edits the Animate panel and the agent make to a slide's builds
 * and clips, checked against the interpretation in `motion.ts`.
 */

/** Defaults for builds the editor creates. */
const NEW_BUILD_DURATION_MS = 500;
/** Easing for keyframes created without one. */
const NEW_KEYFRAME_EASING: EasingName = "ease-out";

/**
 * `slide` with the builds and clips of `editMotion`/`editClips` ops applied, for drafts
 * that are drawn before they are committed. Only animation changes are merged.
 */
export function applyAnimationOps(slide: Slide, ops: readonly DeckOp[]): Slide {
	let elements = slide.elements;
	for (const op of ops) {
		if (op.type !== "element.set" || op.slideId !== slide.id) continue;
		const el = elements[op.elementId];
		if (!el) continue;
		const changes = op.changes as Partial<Pick<Element, "builds" | "clips">>;
		elements = {
			...elements,
			[el.id]: {
				...el,
				...(changes.builds ? { builds: changes.builds } : {}),
				...(changes.clips ? { clips: changes.clips } : {}),
			},
		};
	}
	return elements === slide.elements ? slide : { ...slide, elements };
}

export type MotionEdit =
	/**
	 * Adds one build per element. By default together as a new step (on click unless
	 * `trigger`), an appearance before the elements' disappearances and keyframes, anything
	 * else at the end. `step` joins animation step `step` (0-based) instead, adopting its
	 * trigger; `"end"` forces the new step after every existing one.
	 */
	| {
			kind: "add";
			elementIds: string[];
			phase: BuildPhase;
			effect?: BuildEffect;
			step?: number | "end";
			trigger?: StepTrigger;
	  }
	| { kind: "remove"; elementId: string; phase: BuildPhase }
	/** Removes every build of the element, including ones playback ignores. */
	| { kind: "clear"; elementId: string }
	| {
			kind: "update";
			elementId: string;
			phase: BuildPhase;
			changes: Partial<Pick<Build, "effect" | "durationMs" | "delayMs">>;
	  }
	/**
	 * `step` is a 0-based index into `slideMotion(slide).steps` (an animation step); its
	 * builds and clips move together.
	 */
	| { kind: "trigger"; step: number; trigger: StepTrigger }
	| { kind: "moveStep"; step: number; direction: -1 | 1 }
	/** Moves the build into the previous (-1) or next (+1) step, playing with it. */
	| { kind: "join"; elementId: string; phase: BuildPhase; direction: -1 | 1 }
	/** Takes the build out of a shared step into its own on-click step right after it. */
	| { kind: "split"; elementId: string; phase: BuildPhase };

/** The object as a message names it (`describe`): its quoted name, or "The object". */
type Named = { object: string };

/**
 * Why an edit is refused: the code and the sentence the Animate tab shows. A caller that
 * words a rejection for someone else (the agent tool) keys on the code, never on the text.
 */
const REJECTIONS = {
	NOT_PINNED: () => "Only freely placed objects animate. Drag the object to pin it first.",
	OBJECT_GONE: () => "That object no longer exists.",
	BUILD_GONE: () => "That animation no longer exists.",
	CLIP_GONE: () => "That keyframe clip no longer exists.",
	STEP_GONE: () => "That step no longer exists.",
	BUILD_EXISTS: (p: { phase: BuildPhase }) =>
		`Already ${p.phase === "in" ? "appears" : "disappears"}; edit it in the list.`,
	BROKEN_BUILD: () => "Fix or remove this object's broken animation first.",
	NO_OBJECTS: () => "Select an object to animate.",
	NOTHING_TO_SWAP: () => "Nothing to swap with.",
	ALREADY_FIRST_STEP: () => "Already in the first step.",
	ALREADY_LAST_STEP: () => "Already in the last step.",
	ALREADY_OWN_STEP: () => "Already its own step.",
	TOO_MANY_STEPS: () => `A slide can have at most ${LIMITS.buildOrderMax} steps.`,
	TOO_MANY_KEYFRAMES: () => `A slide can have at most ${LIMITS.keyframesPerSlide} keyframes.`,
	TOO_MANY_CLIPS: () => `An object can have at most ${LIMITS.clipsPerElement} keyframe clips.`,
	APPEARS_AND_DISAPPEARS_TOGETHER: () => "An object can't appear and disappear in the same step.",
	DISAPPEARS_BEFORE_APPEARING: (p: Named) => `${p.object} would disappear before it appears.`,
	CLIP_BEFORE_APPEARING: (p: Named) => `${p.object} would animate before it appears.`,
	CLIP_AFTER_DISAPPEARING: (p: Named) => `${p.object} would animate after it disappears.`,
	TWO_CLIPS_IN_STEP: (p: Named) => `${p.object} can't have two keyframe clips in one step.`,
	/** A clip playback ignores that the edit would otherwise make play or collide. */
	BROKEN_CLIP: (p: Named & { order: number }) =>
		`${p.object} has a broken keyframe clip in step ${p.order}; fix or remove it first.`,
	CHANGES_OTHER_ANIMATIONS: () =>
		"That would change other animations on this slide; fix its warnings first.",
	/** The catch-all for a schema failure, naming the first problem. */
	INVALID: (p: { detail?: string }) =>
		`That would make an invalid animation${p.detail ? ` (${p.detail})` : ""}.`,
	TIME_NOT_WHOLE: () => "Keyframe times must be whole milliseconds.",
	TIME_OUT_OF_RANGE: () => `Keyframe times must be between 0 and ${LIMITS.clipTimeMs / 1000} s.`,
	VALUE_OUT_OF_RANGE: (p: { label: string; min: number; max: number }) =>
		`${p.label} must be between ${p.min} and ${p.max}.`,
	EMPTY_TRACK: () => "A track needs at least one keyframe.",
	TOO_MANY_TRACK_KEYFRAMES: () =>
		`A track can have at most ${LIMITS.keyframesPerTrack} keyframes.`,
	DUPLICATE_KEYFRAME_TIME: () => "Two keyframes of a track can't share a time.",
	NO_TRACKS: () => "Add at least one animated property.",
	DUPLICATE_TRACK: (p: { label: string }) => `Only one ${p.label} track per clip.`,
};
type RejectionParams<C extends MotionRejectionCode> = (typeof REJECTIONS)[C] extends (
	p: infer P,
) => string
	? P
	: never;

export type MotionRejectionCode = keyof typeof REJECTIONS;
export const MOTION_REJECTION_CODES = Object.keys(REJECTIONS) as MotionRejectionCode[];
/** A refused edit: `reason` is the editor's sentence, the other fields what it interpolates. */
export type MotionRejection = {
	[C in MotionRejectionCode]: { ok: false; code: C; reason: string } & RejectionParams<C>;
}[MotionRejectionCode];
export type MotionEditResult = { ok: true; ops: DeckOp[] } | MotionRejection;

type Fail = MotionRejection;
function fail<C extends MotionRejectionCode>(
	code: C,
	...params: unknown extends RejectionParams<C> ? [] : [RejectionParams<C>]
): Fail {
	const say = REJECTIONS[code] as (p: unknown) => string;
	return { ok: false, code, reason: say(params[0]), ...(params[0] as object) } as Fail;
}
const isFail = (v: unknown): v is Fail =>
	typeof v === "object" && v !== null && (v as { ok?: unknown }).ok === false;

/** A build, or a clip identified by its stored `order` (unique per element). */
type PlanItem =
	| { kind: "build"; elementId: string; phase: BuildPhase }
	| { kind: "clip"; elementId: string; order: number };
type PlanStep = { trigger: StepTrigger; items: PlanItem[] };

const buildKey = (elementId: string, phase: BuildPhase) => `${elementId}:${phase}`;
const clipKey = (elementId: string, order: number) => `${elementId}:clip:${order}`;
const itemKey = (i: PlanItem) =>
	i.kind === "build" ? buildKey(i.elementId, i.phase) : clipKey(i.elementId, i.order);

/**
 * An edit in progress: the animation steps as a plan, plus every element's builds and
 * clips, including the ones playback ignores (which keep their stored values on write).
 */
interface Draft {
	slide: Slide;
	plan: PlanStep[];
	builds: Map<string, Build[]>;
	clips: Map<string, Clip[]>;
}

function draft(slide: Slide, motion = slideMotion(slide)): Draft {
	return {
		slide,
		plan: motion.steps.filter(isBuildStep).map((s) => ({
			trigger: s.trigger,
			items: [
				...s.items.map(({ elementId, phase }): PlanItem => ({
					kind: "build",
					elementId,
					phase,
				})),
				...s.clips.map(({ elementId, clip }): PlanItem => ({
					kind: "clip",
					elementId,
					order: clip.order,
				})),
			],
		})),
		builds: new Map(Object.values(slide.elements).map((el) => [el.id, [...el.builds]])),
		clips: new Map(Object.values(slide.elements).map((el) => [el.id, [...el.clips]])),
	};
}

function locate(d: Draft, item: PlanItem): number | null {
	const k = itemKey(item);
	const step = d.plan.findIndex((s) => s.items.some((i) => itemKey(i) === k));
	return step < 0 ? null : step;
}

function without(d: Draft, item: PlanItem): void {
	const k = itemKey(item);
	d.plan = d.plan.map((s) => ({ ...s, items: s.items.filter((i) => itemKey(i) !== k) }));
}

/** Steps (plan indices) holding any of the element's items of `kind`. */
const stepsOf = (d: Draft, elementId: string, kind: PlanItem["kind"]) =>
	d.plan.flatMap((s, i) =>
		s.items.some((it) => it.elementId === elementId && it.kind === kind) ? [i] : [],
	);

const notPinned = fail("NOT_PINNED");

/**
 * Applies one Animate-panel edit and returns the `element.set` ops for every element whose
 * builds or clips change, or the reason the edit is not possible. Structural edits
 * renumber the steps to 1..N and give every build and clip in a step the step's trigger;
 * builds and clips playback ignores keep their stored values, except that a clip ignored
 * while its element is hidden may be renumbered to stay hidden (see `write`). Only animation
 * steps are edited: code highlight steps always follow them, so animation step indices are
 * the same in `slideMotion(slide).steps`.
 */
export function editMotion(slide: Slide, edit: MotionEdit): MotionEditResult {
	const motion = slideMotion(slide);
	const d = draft(slide, motion);
	const active = (elementId: string, phase: BuildPhase) =>
		motion.steps
			.flatMap((s) => s.items)
			.find((i) => i.elementId === elementId && i.phase === phase)?.build;
	const item = (elementId: string, phase: BuildPhase): PlanItem => ({
		kind: "build",
		elementId,
		phase,
	});

	switch (edit.kind) {
		case "update": {
			const el = slide.elements[edit.elementId];
			const build = active(edit.elementId, edit.phase);
			if (!el || !build) return fail("BUILD_GONE");
			const next = { ...build, ...edit.changes };
			return {
				ok: true,
				ops: [
					setAnimation(slide, el, {
						builds: el.builds.map((b) => (b.phase === edit.phase ? next : b)),
					}),
				],
			};
		}
		case "clear": {
			const el = slide.elements[edit.elementId];
			if (!el || el.builds.length === 0) return { ok: true, ops: [] };
			d.builds.set(el.id, []);
			d.plan = d.plan.map((s) => ({
				...s,
				items: s.items.filter((i) => !(i.kind === "build" && i.elementId === el.id)),
			}));
			return write(d);
		}
		case "remove": {
			if (locate(d, item(edit.elementId, edit.phase)) === null) return { ok: true, ops: [] };
			d.builds.set(
				edit.elementId,
				d.builds.get(edit.elementId)!.filter((b) => b.phase !== edit.phase),
			);
			without(d, item(edit.elementId, edit.phase));
			return write(d);
		}
		case "add": {
			const els: Element[] = [];
			for (const id of new Set(edit.elementIds)) {
				const el = slide.elements[id];
				if (!el) return fail("OBJECT_GONE");
				if (el.placement.kind !== "absolute") return notPinned;
				if (el.builds.some((b) => b.phase === edit.phase))
					return fail("BUILD_EXISTS", { phase: edit.phase });
				if (el.builds.length > 0 && locate(d, item(el.id, el.builds[0]!.phase)) === null)
					return fail("BROKEN_BUILD");
				els.push(el);
			}
			if (els.length === 0) return fail("NO_OBJECTS");
			if (typeof edit.step === "number" && !d.plan[edit.step]) return fail("STEP_GONE");
			// An appearance goes before any disappearance or keyframes it pairs with; otherwise
			// at the end.
			const before =
				edit.phase === "in" && edit.step === undefined
					? els.flatMap((el) => [
							...stepsOf(d, el.id, "clip"),
							...[locate(d, item(el.id, "out"))].filter(
								(i): i is number => i !== null,
							),
						])
					: [];
			const at = before.length ? Math.min(...before) : d.plan.length;
			for (const el of els)
				d.builds.set(el.id, [
					...d.builds.get(el.id)!,
					{
						phase: edit.phase,
						effect: edit.effect ?? "fade",
						order: 1,
						auto: false,
						durationMs: NEW_BUILD_DURATION_MS,
						delayMs: 0,
					},
				]);
			const items = els.map((el) => item(el.id, edit.phase));
			if (typeof edit.step === "number") d.plan[edit.step]!.items.push(...items);
			else d.plan.splice(at, 0, { trigger: edit.trigger ?? "click", items });
			return write(d);
		}
		case "trigger": {
			const step = d.plan[edit.step];
			if (!step) return fail("STEP_GONE");
			d.plan[edit.step] = { ...step, trigger: edit.trigger };
			return write(d);
		}
		case "moveStep": {
			const to = edit.step + edit.direction;
			if (!d.plan[edit.step] || !d.plan[to]) return fail("NOTHING_TO_SWAP");
			[d.plan[edit.step], d.plan[to]] = [d.plan[to]!, d.plan[edit.step]!];
			return write(d);
		}
		case "join": {
			const it = item(edit.elementId, edit.phase);
			const from = locate(d, it);
			if (from === null) return fail("BUILD_GONE");
			const to = from + edit.direction;
			if (!d.plan[to])
				return fail(edit.direction < 0 ? "ALREADY_FIRST_STEP" : "ALREADY_LAST_STEP");
			without(d, it);
			d.plan[to]!.items.push(it);
			return write(d);
		}
		case "split": {
			const it = item(edit.elementId, edit.phase);
			const from = locate(d, it);
			if (from === null) return fail("BUILD_GONE");
			if (d.plan[from]!.items.length < 2) return fail("ALREADY_OWN_STEP");
			without(d, it);
			d.plan.splice(from + 1, 0, { trigger: "click", items: [it] });
			return write(d);
		}
	}
}

const tooManyKeyframes = fail("TOO_MANY_KEYFRAMES");

/**
 * Writes the plan back: order = step number, auto = the step's trigger, for every build and
 * clip in it; ignored ones keep their stored values.
 *
 * Clips ignored while their element is hidden (`CLIP_WHILE_HIDDEN`) are not in the plan but
 * must stay ignored: each keeps a distinct order on the same side of its element's
 * appearance or disappearance, never shared with a live clip of the element. The appearance
 * step's number leaves room below it for the element's earlier hidden clips, so steps may
 * skip numbers; hidden clips whose stored orders no longer fit move next to that build.
 * Finally the written slide is read back with `slideMotion` and must play exactly the plan;
 * anything else (say, removing the appearance a hidden clip sits before) is refused.
 */
function write(d: Draft): MotionEditResult {
	const { slide } = d;
	const plan = d.plan.filter((s) => s.items.length > 0);
	const tooManySteps = fail("TOO_MANY_STEPS");
	if (plan.length > LIMITS.buildOrderMax) return tooManySteps;
	const stepOf = new Map<string, number>();
	plan.forEach((step, index) => {
		for (const item of step.items) stepOf.set(itemKey(item), index);
	});

	// Each element's hidden clips, by side, in stored order.
	const hidden = new Map<string, { before: Clip[]; after: Clip[] }>();
	const room: number[] = []; // least order per plan step
	for (const el of paintOrder(slide)) {
		if (el.placement.kind !== "absolute") continue;
		const { enter, exit } = liveBuilds(el.builds);
		const unplaced = (d.clips.get(el.id) ?? [])
			.filter((c) => !stepOf.has(clipKey(el.id, c.order)))
			.sort((a, b) => a.order - b.order);
		const before = unplaced.filter((c) => enter && c.order < enter.order);
		const after = unplaced.filter((c) => exit && c.order > exit.order);
		if (before.length === 0 && after.length === 0) continue;
		hidden.set(el.id, { before, after });
		const at = stepOf.get(buildKey(el.id, "in"));
		if (at !== undefined && before.length > 0)
			room[at] = Math.max(room[at] ?? 0, before.length + 1);
	}
	const orders: number[] = [];
	plan.forEach((_, i) => orders.push(Math.max((orders[i - 1] ?? 0) + 1, room[i] ?? 0)));
	if ((orders.at(-1) ?? 0) > LIMITS.buildOrderMax) return tooManySteps;

	const placed = new Map<string, { order: number; auto: boolean }>();
	for (const [key, index] of stepOf)
		placed.set(key, { order: orders[index]!, auto: plan[index]!.trigger === "after" });
	const renumbered = new Map<Clip, number>();
	for (const [id, { before, after }] of hidden) {
		const enter = placed.get(buildKey(id, "in"))?.order;
		if (enter !== undefined && before.some((c) => c.order >= enter))
			before.forEach((c, j) => renumbered.set(c, enter - before.length + j));
		const exit = placed.get(buildKey(id, "out"))?.order;
		if (exit !== undefined && after.some((c) => c.order <= exit)) {
			if (exit + after.length > LIMITS.buildOrderMax) return tooManySteps;
			after.forEach((c, j) => renumbered.set(c, exit + 1 + j));
		}
	}

	// Written clip → its order in the draft (stored, or provisional for a new clip).
	const draftOrder = new Map<Clip, number>();
	const next = new Map<string, { builds: Build[]; clips: Clip[] }>();
	for (const el of paintOrder(slide)) {
		// Lists with nothing placed or renumbered are left exactly as stored (ignored ones).
		let builds = d.builds.get(el.id) ?? el.builds;
		if (builds.some((b) => placed.has(buildKey(el.id, b.phase))))
			builds = builds
				.map((b) => ({ ...b, ...placed.get(buildKey(el.id, b.phase)) }))
				.sort((a, b) => (a.phase === b.phase ? 0 : a.phase === "in" ? -1 : 1));
		let moved = false;
		let clips = (d.clips.get(el.id) ?? el.clips).map((c) => {
			const at = placed.get(clipKey(el.id, c.order));
			const order = renumbered.get(c);
			const written = at ? { ...c, ...at } : order !== undefined ? { ...c, order } : c;
			moved ||= written !== c;
			draftOrder.set(written, c.order);
			return written;
		});
		if (moved) clips = clips.sort((a, b) => a.order - b.order);
		const enter = placed.has(buildKey(el.id, "in"))
			? builds.find((b) => b.phase === "in")
			: null;
		const exit = placed.has(buildKey(el.id, "out"))
			? builds.find((b) => b.phase === "out")
			: null;
		if (enter && exit && enter.order >= exit.order)
			return enter.order === exit.order
				? fail("APPEARS_AND_DISAPPEARS_TOGETHER")
				: fail("DISAPPEARS_BEFORE_APPEARING", { object: describe(el) });
		const isPlaced = (c: Clip) => placed.has(clipKey(el.id, draftOrder.get(c)!));
		for (const c of clips.filter(isPlaced)) {
			if (enter && c.order < enter.order)
				return fail("CLIP_BEFORE_APPEARING", { object: describe(el) });
			if (exit && c.order > exit.order)
				return fail("CLIP_AFTER_DISAPPEARING", { object: describe(el) });
		}
		const byOrder = new Map<number, Clip>();
		for (const c of clips) {
			const other = byOrder.get(c.order);
			byOrder.set(c.order, c);
			if (!other) continue;
			const stray = [other, c].find((x) => !isPlaced(x));
			return stray
				? brokenClip(el, draftOrder.get(stray)!)
				: fail("TWO_CLIPS_IN_STEP", { object: describe(el) });
		}
		const parsed = clipList.safeParse(clips);
		if (!parsed.success) return invalidAnimation(parsed.error);
		next.set(el.id, { builds, clips });
	}
	const total = countKeyframes([...next.values()].map((n) => n.clips));
	if (total > LIMITS.keyframesPerSlide && total > slideKeyframes(slide)) return tooManyKeyframes;

	// Safety net: the written slide must play exactly the plan, with the plan's triggers.
	const written: Slide = { ...slide, elements: { ...slide.elements } };
	for (const [id, { builds, clips }] of next)
		written.elements[id] = { ...slide.elements[id]!, builds, clips } as Element;
	const steps = slideMotion(written).steps.filter(isBuildStep);
	const keysOf = (step: MotionStep) =>
		[
			...step.items.map((i) => buildKey(i.elementId, i.phase)),
			...step.clips.map((c) => clipKey(c.elementId, draftOrder.get(c.clip) ?? c.clip.order)),
		].sort();
	const plays = (step: MotionStep, i: number) =>
		plan[i] !== undefined &&
		step.trigger === plan[i].trigger &&
		JSON.stringify(keysOf(step)) === JSON.stringify(plan[i].items.map(itemKey).sort());
	if (steps.length !== plan.length || !steps.every(plays)) {
		const stray = steps
			.flatMap((s) => s.clips)
			.find((c) => !placed.has(clipKey(c.elementId, draftOrder.get(c.clip) ?? c.clip.order)));
		return stray
			? brokenClip(
					slide.elements[stray.elementId],
					draftOrder.get(stray.clip) ?? stray.clip.order,
				)
			: fail("CHANGES_OTHER_ANIMATIONS");
	}

	const ops: DeckOp[] = [];
	for (const [id, { builds, clips }] of next) {
		const el = slide.elements[id]!;
		const changes: { builds?: Build[]; clips?: Clip[] } = {};
		if (JSON.stringify(builds) !== JSON.stringify(el.builds)) changes.builds = builds;
		if (JSON.stringify(clips) !== JSON.stringify(el.clips)) changes.clips = clips;
		if (changes.builds || changes.clips) ops.push(setAnimation(slide, el, changes));
	}
	return { ok: true, ops };
}

const brokenClip = (el: Element | undefined, order: number) =>
	fail("BROKEN_CLIP", { object: describe(el), order });

function invalidAnimation(error: { issues: ReadonlyArray<{ message: string }> }): Fail {
	const detail = error.issues[0]?.message;
	return fail("INVALID", detail ? { detail } : {});
}

function describe(el: Element | undefined): string {
	return el?.name ? `“${el.name}”` : "The object";
}

function setAnimation(
	slide: Slide,
	el: Element,
	changes: { builds?: Build[]; clips?: Clip[] },
): DeckOp {
	return {
		type: "element.set",
		slideId: slide.id,
		elementId: el.id,
		changes: { type: el.type, ...changes },
	};
}

// ---------- clip editing ----------

/** A keyframe as authored; ids are assigned by `editClips`. */
export interface KeyframeInput {
	timeMs: number;
	value: number;
	/** Defaults to `NEW_KEYFRAME_EASING`. */
	easing?: EasingName;
}

export interface TrackInput {
	property: TrackProperty;
	keyframes: KeyframeInput[];
}

/** Clips are addressed by element and stored `order` (unique per element). */
export type ClipEdit =
	/**
	 * One clip per element with the same tracks. Joins animation step `step` (0-based) when
	 * given; otherwise a new step at the end (before any of the elements' disappearance) with
	 * `trigger` (default on click).
	 */
	| {
			kind: "addClip";
			elementIds: string[];
			tracks: TrackInput[];
			step?: number;
			/** Insert a new step at `step` instead of joining it. */
			newStep?: boolean;
			trigger?: StepTrigger;
			name?: string;
	  }
	| { kind: "removeClip"; elementId: string; order: number }
	/** Removes every clip of the element, including ones playback ignores. */
	| { kind: "clearClips"; elementId: string }
	/** Into animation step `step`, or with `newStep` as a new on-click step at index `step`. */
	| { kind: "moveClipToStep"; elementId: string; order: number; step: number; newStep?: boolean }
	/**
	 * Inserts a keyframe, or updates the value (and easing, when given) of the one at exactly
	 * `timeMs`, keeping its id and existing easing unless supplied. Creates the track when
	 * missing. Neighboring keyframes, even 1 ms away, stay unchanged.
	 */
	| {
			kind: "setKeyframe";
			elementId: string;
			order: number;
			property: TrackProperty;
			timeMs: number;
			value: number;
			easing?: EasingName;
	  };

/**
 * Keyframe times as given must be whole milliseconds within 0..clipTimeMs; they are never
 * rounded into range (-0.4 would otherwise become an explicit 0 ms key).
 */
function checkTime(timeMs: number): Fail | null {
	if (!Number.isInteger(timeMs)) return fail("TIME_NOT_WHOLE");
	if (timeMs < 0 || timeMs > LIMITS.clipTimeMs) return fail("TIME_OUT_OF_RANGE");
	return null;
}

function checkValue(property: TrackProperty, value: number): Fail | null {
	if (inPropertyRange(property, value)) return null;
	const { label, min, max } = PROPERTY_META[property];
	return fail("VALUE_OUT_OF_RANGE", { label, min, max });
}

function makeTrack(input: TrackInput, newId: () => string): ClipTrack | Fail {
	if (input.keyframes.length === 0) return fail("EMPTY_TRACK");
	if (input.keyframes.length > LIMITS.keyframesPerTrack) return fail("TOO_MANY_TRACK_KEYFRAMES");
	const keyframes: ClipKeyframe[] = [];
	for (const k of input.keyframes) {
		const bad = checkTime(k.timeMs) ?? checkValue(input.property, k.value);
		if (bad) return bad;
		keyframes.push({
			id: newId(),
			timeMs: k.timeMs,
			value: k.value,
			easing: k.easing ?? NEW_KEYFRAME_EASING,
		});
	}
	keyframes.sort((a, b) => a.timeMs - b.timeMs);
	if (keyframes.some((k, i) => i > 0 && k.timeMs === keyframes[i - 1]!.timeMs))
		return fail("DUPLICATE_KEYFRAME_TIME");
	return { property: input.property, keyframes };
}

function makeTracks(inputs: TrackInput[], newId: () => string): ClipTrack[] | Fail {
	if (inputs.length === 0) return fail("NO_TRACKS");
	const tracks: ClipTrack[] = [];
	for (const input of inputs) {
		if (tracks.some((t) => t.property === input.property))
			return fail("DUPLICATE_TRACK", { label: PROPERTY_META[input.property].label });
		const track = makeTrack(input, newId);
		if (isFail(track)) return track;
		tracks.push(track);
	}
	return tracks;
}

/**
 * Applies one keyframe-clip edit and returns the `element.set` ops, or the reason it is not
 * possible. Step edits (add, remove, move) renumber like `editMotion`; content edits change
 * one clip's tracks and leave its step alone. Never produces an invalid document.
 */
export function editClips(
	slide: Slide,
	edit: ClipEdit,
	newId: () => string = () => crypto.randomUUID(),
): MotionEditResult {
	switch (edit.kind) {
		case "addClip": {
			const d = draft(slide);
			const els: Element[] = [];
			for (const id of new Set(edit.elementIds)) {
				const el = slide.elements[id];
				if (!el) return fail("OBJECT_GONE");
				if (el.placement.kind !== "absolute") return notPinned;
				if (el.clips.length >= LIMITS.clipsPerElement) return fail("TOO_MANY_CLIPS");
				els.push(el);
			}
			if (els.length === 0) return fail("NO_OBJECTS");
			if (
				edit.step !== undefined &&
				(!Number.isInteger(edit.step) ||
					edit.step < 0 ||
					(edit.newStep ? edit.step > d.plan.length : !d.plan[edit.step]))
			)
				return fail("STEP_GONE");
			// New clips get unused negative orders until `write` numbers them.
			const items: PlanItem[] = [];
			for (const [i, el] of els.entries()) {
				const tracks = makeTracks(edit.tracks, newId);
				if (isFail(tracks)) return tracks;
				const order = -1 - i;
				d.clips.set(el.id, [
					...d.clips.get(el.id)!,
					{ order, auto: false, ...(edit.name ? { name: edit.name } : {}), tracks },
				]);
				items.push({ kind: "clip", elementId: el.id, order });
			}
			if (edit.step !== undefined && !edit.newStep) d.plan[edit.step]!.items.push(...items);
			else {
				// Like an appearance, keyframes go before any disappearance of their elements.
				const exits = els
					.map((el) => locate(d, { kind: "build", elementId: el.id, phase: "out" }))
					.filter((i): i is number => i !== null);
				const at = edit.step ?? (exits.length ? Math.min(...exits) : d.plan.length);
				d.plan.splice(at, 0, { trigger: edit.trigger ?? "click", items });
			}
			return write(d);
		}
		case "removeClip": {
			const d = draft(slide);
			const list = d.clips.get(edit.elementId);
			if (!list?.some((c) => c.order === edit.order)) return { ok: true, ops: [] };
			d.clips.set(
				edit.elementId,
				list.filter((c) => c.order !== edit.order),
			);
			without(d, { kind: "clip", elementId: edit.elementId, order: edit.order });
			return write(d);
		}
		case "clearClips": {
			const el = slide.elements[edit.elementId];
			if (!el || el.clips.length === 0) return { ok: true, ops: [] };
			const d = draft(slide);
			d.clips.set(el.id, []);
			d.plan = d.plan.map((s) => ({
				...s,
				items: s.items.filter((i) => !(i.kind === "clip" && i.elementId === el.id)),
			}));
			return write(d);
		}
		case "moveClipToStep": {
			const el = slide.elements[edit.elementId];
			if (!el || !el.clips.some((c) => c.order === edit.order)) return fail("CLIP_GONE");
			if (el.placement.kind !== "absolute") return notPinned;
			const d = draft(slide);
			const it: PlanItem = { kind: "clip", elementId: el.id, order: edit.order };
			if (edit.newStep) {
				if (!Number.isInteger(edit.step) || edit.step < 0 || edit.step > d.plan.length)
					return fail("STEP_GONE");
				without(d, it);
				d.plan.splice(edit.step, 0, { trigger: "click", items: [it] });
			} else {
				if (!d.plan[edit.step]) return fail("STEP_GONE");
				without(d, it);
				d.plan[edit.step]!.items.push(it);
			}
			return write(d);
		}
		default:
			return editClipContent(slide, edit, newId);
	}
}

/** Upserts an exact-time keyframe; the clip's step and trigger stay as stored. */
function editClipContent(
	slide: Slide,
	edit: Extract<ClipEdit, { kind: "setKeyframe" }>,
	newId: () => string,
): MotionEditResult {
	const el = slide.elements[edit.elementId];
	const clip = el && el.clips.find((c) => c.order === edit.order);
	if (!el || !clip) return fail("CLIP_GONE");
	const bad = checkTime(edit.timeMs) ?? checkValue(edit.property, edit.value);
	if (bad) return bad;
	const track = clip.tracks.find((tr) => tr.property === edit.property);
	const keys = track?.keyframes ?? [];
	const existing = keys.find((k) => k.timeMs === edit.timeMs);
	if (!existing && keys.length >= LIMITS.keyframesPerTrack)
		return fail("TOO_MANY_TRACK_KEYFRAMES");
	const keyframe: ClipKeyframe = {
		id: existing?.id ?? newId(),
		timeMs: edit.timeMs,
		value: edit.value,
		easing: edit.easing ?? existing?.easing ?? NEW_KEYFRAME_EASING,
	};
	const updated: ClipTrack = {
		property: edit.property,
		keyframes: existing
			? keys.map((k) => (k === existing ? keyframe : k))
			: [...keys, keyframe].sort((a, b) => a.timeMs - b.timeMs),
	};
	const tracks = track
		? clip.tracks.map((t) => (t === track ? updated : t))
		: [...clip.tracks, updated];
	const next = { ...clip, tracks };
	const op = clipsOp(
		slide,
		el,
		el.clips.map((c) => (c === clip ? next : c)),
	);
	if (isFail(op)) return op;
	return { ok: true, ops: [op] };
}

/** An `element.set` replacing the element's clips, after the structural checks. */
function clipsOp(slide: Slide, el: Element, clips: Clip[]): DeckOp | Fail {
	const parsed = clipList.safeParse(clips);
	if (!parsed.success) return invalidAnimation(parsed.error);
	const total = slideKeyframes(slide) - countKeyframes([el.clips]) + countKeyframes([clips]);
	if (total > LIMITS.keyframesPerSlide && total > slideKeyframes(slide)) return tooManyKeyframes;
	return setAnimation(slide, el, { clips });
}
