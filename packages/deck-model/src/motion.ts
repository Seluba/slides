import {
	type Pose,
	PROPERTY_META,
	buildPoseAt,
	clipDurationMs,
	clipValuesAt,
	propertyBase,
} from "./animation";
import { CODE_CHANGE_MS, CODE_TRANSITION_MS, codeFrames, codeStepCount } from "./code";
import { type Build, type Clip, type Element, type Slide, type TrackProperty } from "./document";
import { walkElements } from "./queries";
import type { Diagnostic } from "./validation";

/**
 * Build sequencing (PLAN §5.5): the one interpretation of `Element.builds` and
 * `Element.clips` shared by the editor's Animate panel, its preview and the presenter.
 *
 * A slide's builds and keyframe clips form numbered steps. All builds and clips with the
 * same `order` are one step and play together; a step lasts max(delayMs + durationMs) over
 * its builds and the last keyframe time over its clips. A step either waits for a click or
 * starts automatically when the previous step (or, for the first step, the slide's entry)
 * has finished. An `in` build hides its element until its step plays; an `out` build hides
 * it from its step on. A clip moves its element while its step plays and leaves it at the
 * clip's last keyframes (`restingAfter`, docs/ANIMATION-PLAN.md D9).
 *
 * Code steps follow the builds: each code element (in element order) adds one on-click
 * step per highlight after its first, moving its emphasis on, and then one per hunk of each
 * of its code steps, changing the code. They come from the element's highlights and steps,
 * not from builds, so the edit helpers leave them alone.
 *
 * Stored documents may break the authoring rules (mixed triggers within one step, an
 * element that leaves before it enters, builds or clips on flow elements, a clip while its
 * element is hidden). Those are reported as warnings, never errors, so one malformed
 * animation cannot block edits elsewhere in the deck. Playback treats a mixed step as
 * on-click and ignores the other cases, leaving those elements statically visible. An
 * element whose builds are ignored still plays its clips: it is always visible, so they
 * have something to move. The edit helpers in `motion-edit.ts` never introduce these cases.
 *
 * A clip beside a build of the same element in one step overrides the build's motion on
 * the channels it animates (`CLIP_OVERRIDES_BUILD`, D3); visibility stays the build's.
 */

export type BuildPhase = Build["phase"];
export type BuildEffect = Build["effect"];
export type StepTrigger = "click" | "after";

export interface MotionItem {
	elementId: string;
	phase: BuildPhase;
	build: Build;
}

/** A keyframe clip playing in a step. */
export interface ClipItem {
	elementId: string;
	clip: Clip;
}

/** A code element that moves to frame `index` of `codeFrames` in this step. */
export interface CodeHighlightMove {
	elementId: string;
	index: number;
}

export interface MotionStep {
	trigger: StepTrigger;
	/**
	 * max(delayMs + durationMs) over the step's builds and last keyframe time over its clips;
	 * a code step lasts its transition.
	 */
	durationMs: number;
	/** Builds playing in this step; empty for a code highlight step. */
	items: MotionItem[];
	/** Keyframe clips playing in this step; empty for a code highlight step. */
	clips: ClipItem[];
	/** Code highlight moves in this step; empty for an animation step. */
	code: CodeHighlightMove[];
}

export interface SlideMotion {
	/** steps[0] is step 1. */
	steps: MotionStep[];
	/** Builds and clips playback ignores or overrides, with the reason. */
	diagnostics: Diagnostic[];
}

// ---------- channels (D3) ----------

/** What a build or clip track moves; a clip track replaces a build on the same channel. */
export type MotionChannel = "opacity" | "translate" | "scale" | "rotate";

/** Channels a build effect animates; every effect fades. */
export function buildChannels(effect: BuildEffect): MotionChannel[] {
	switch (effect) {
		case "fade":
			return ["opacity"];
		case "rise":
		case "drop":
		case "left":
		case "right":
			return ["opacity", "translate"];
		case "scale":
		case "pop":
			return ["opacity", "scale"];
	}
}

export function trackChannel(property: TrackProperty): MotionChannel {
	switch (property) {
		case "opacity":
			return "opacity";
		case "x":
		case "y":
			return "translate";
		case "scale":
			return "scale";
		case "rotation":
			return "rotate";
	}
}

// ---------- interpretation ----------

/** Elements in paint order: roots depth-first through children, then anything unreachable. */
export function paintOrder(slide: Slide): Element[] {
	const out: Element[] = [];
	const seen = new Set<string>();
	const visit = (el: Element, id: string) => {
		if (seen.has(id)) return false;
		seen.add(id);
		out.push(el);
	};
	walkElements(slide, slide.rootIds, visit);
	walkElements(slide, Object.keys(slide.elements), visit);
	return out;
}

function warning(
	slide: Slide,
	el: Element,
	code: string,
	message: string,
	field: "builds" | "clips" = "builds",
): Diagnostic {
	return {
		code,
		severity: "warning",
		slideId: slide.id,
		elementId: el.id,
		path: `slides.${slide.id}.elements.${el.id}.${field}`,
		message,
	};
}

/**
 * The builds playback honours: none when the build-out does not come after the build-in
 * (`BUILD_OUT_BEFORE_IN`; the element stays visible throughout and its clips still play).
 */
export function liveBuilds(builds: readonly Build[]): { enter?: Build; exit?: Build } {
	const enter = builds.find((b) => b.phase === "in");
	const exit = builds.find((b) => b.phase === "out");
	return enter && exit && enter.order >= exit.order ? {} : { enter, exit };
}

export function slideMotion(slide: Slide): SlideMotion {
	const diagnostics: Diagnostic[] = [];
	const byOrder = new Map<number, { items: MotionItem[]; clips: ClipItem[] }>();
	const slot = (order: number) => {
		let s = byOrder.get(order);
		if (!s) byOrder.set(order, (s = { items: [], clips: [] }));
		return s;
	};
	for (const el of paintOrder(slide)) {
		const clips = el.clips;
		if (el.builds.length === 0 && clips.length === 0) continue;
		if (el.placement.kind !== "absolute") {
			if (el.builds.length > 0)
				diagnostics.push(
					warning(
						slide,
						el,
						"BUILD_ON_FLOW",
						"builds apply only to pinned objects; pin it first",
					),
				);
			if (clips.length > 0)
				diagnostics.push(
					warning(
						slide,
						el,
						"CLIP_ON_FLOW",
						"keyframes apply only to pinned objects; pin it first",
						"clips",
					),
				);
			continue;
		}
		const { enter, exit } = liveBuilds(el.builds);
		const storedIn = el.builds.find((b) => b.phase === "in");
		const storedOut = el.builds.find((b) => b.phase === "out");
		if (storedIn && storedOut && !enter)
			diagnostics.push(
				warning(
					slide,
					el,
					"BUILD_OUT_BEFORE_IN",
					`build-out (order ${storedOut.order}) must come after build-in (order ${storedIn.order})`,
				),
			);
		for (const build of [enter, exit])
			if (build)
				slot(build.order).items.push({ elementId: el.id, phase: build.phase, build });
		for (const clip of clips) {
			if ((enter && clip.order < enter.order) || (exit && clip.order > exit.order)) {
				diagnostics.push(
					warning(
						slide,
						el,
						"CLIP_WHILE_HIDDEN",
						enter && clip.order < enter.order
							? `keyframes with order ${clip.order} play before the object appears (order ${enter.order})`
							: `keyframes with order ${clip.order} play after the object disappears (order ${exit!.order})`,
						"clips",
					),
				);
				continue;
			}
			slot(clip.order).clips.push({ elementId: el.id, clip });
			const build = [enter, exit].find((b) => b?.order === clip.order);
			if (!build) continue;
			const built = new Set(buildChannels(build.effect));
			const overridden = [
				...new Set(clip.tracks.map((t) => trackChannel(t.property))),
			].filter((c) => built.has(c));
			if (overridden.length > 0)
				diagnostics.push(
					warning(
						slide,
						el,
						"CLIP_OVERRIDES_BUILD",
						`keyframes replace the ${build.effect} build's ${overridden.join(", ")} in order ${clip.order}`,
						"clips",
					),
				);
		}
	}
	const steps = [...byOrder.entries()]
		.sort(([a], [b]) => a - b)
		.map(([order, { items, clips }]): MotionStep => {
			const autos = new Set([
				...items.map((i) => i.build.auto),
				...clips.map((c) => c.clip.auto),
			]);
			if (autos.size > 1) {
				const el = slide.elements[(items[0] ?? clips[0])!.elementId]!;
				diagnostics.push(
					warning(
						slide,
						el,
						"BUILD_MIXED_TRIGGER",
						`${clips.length ? "animations" : "builds"} with order ${order} mix auto and on-click; the step plays on click`,
						items.length ? "builds" : "clips",
					),
				);
			}
			return {
				trigger: autos.size === 1 && autos.has(true) ? "after" : "click",
				durationMs: Math.max(
					0,
					...items.map((i) => i.build.delayMs + i.build.durationMs),
					...clips.map((c) => clipDurationMs(c.clip)),
				),
				items,
				clips,
				code: [],
			};
		});
	hiddenByClip(slide, steps, diagnostics);
	for (const el of Object.values(slide.elements)) {
		if (el.type !== "code") continue;
		const count = codeStepCount(el);
		// Frames are only needed to tell a highlight move from a code change.
		const frames = el.steps.length ? codeFrames(el) : [];
		for (let index = 1; index <= count; index++)
			steps.push({
				trigger: "click",
				durationMs: frames[index]?.change ? CODE_CHANGE_MS : CODE_TRANSITION_MS,
				items: [],
				clips: [],
				code: [{ elementId: el.id, index }],
			});
	}
	return { steps, diagnostics };
}

/**
 * `BUILD_HIDDEN_BY_CLIP`: an appearance that shows nothing. When an element's first opacity
 * keyframes open with an explicit 0 ms keyframe at 0 (an entrance preset), that 0 holds from
 * slide entry (D9), and a build-in in an earlier step fades to that resting 0: the object
 * "appears" invisibly and only shows when the clip plays. Not reported for keyframes alone
 * (appear-by-keyframes is how entrances work), for a resting opacity above 0, or when a clip
 * in the build's own step animates opacity (it replaces the build's fade, D3).
 */
function hiddenByClip(slide: Slide, steps: MotionStep[], diagnostics: Diagnostic[]): void {
	if (!steps.some((s) => s.clips.length > 0)) return;
	const boundaries = restingBoundaries({ steps, diagnostics: [] });
	const fadesOpacity = (step: MotionStep, id: string) =>
		step.clips.some(
			(c) => c.elementId === id && c.clip.tracks.some((t) => t.property === "opacity"),
		);
	steps.forEach((step, index) => {
		for (const { elementId, phase } of step.items) {
			if (phase !== "in" || boundaries[index]!.get(elementId)?.opacity !== 0) continue;
			if (fadesOpacity(step, elementId)) continue;
			const shows = steps.findIndex((s, i) => i > index && fadesOpacity(s, elementId));
			diagnostics.push(
				warning(
					slide,
					slide.elements[elementId]!,
					"BUILD_HIDDEN_BY_CLIP",
					`its appearance in step ${index + 1} stays invisible: keyframes hold its opacity at 0${shows >= 0 ? ` until step ${shows + 1}` : ""}; use one entrance (appear or an entrance preset), not both`,
				),
			);
		}
	});
}

/**
 * Whether a step comes from builds and/or keyframe clips (editable in the Animate tab)
 * rather than code highlights.
 */
export const isBuildStep = (step: MotionStep): boolean => step.code.length === 0;

/** One build or clip of a step, for readers that do not parse the document (`motionSummary`). */
export interface StepSummaryItem {
	elementId: string;
	kind: "in" | "out" | "clip";
	/** "fade in · 500ms", "rise out · 300ms +200ms delay", "opacity+x · 800ms". */
	summary: string;
}

export interface StepSummary {
	/** 1-based, as numbered in the Animate tab. */
	n: number;
	trigger: StepTrigger;
	durationMs: number;
	items: StepSummaryItem[];
}

/**
 * The slide's animation steps in words: the agent's `slide_animate` result and `slides_read`
 * metadata both come from here, so they cannot disagree. Code highlight steps, which always
 * follow, are left out.
 */
export function motionSummary(motion: SlideMotion): StepSummary[] {
	return motion.steps.filter(isBuildStep).map((step, i) => ({
		n: i + 1,
		trigger: step.trigger,
		durationMs: step.durationMs,
		items: [
			...step.items.map(({ elementId, phase, build }) => ({
				elementId,
				kind: phase,
				summary: `${build.effect} ${phase} · ${build.durationMs}ms${build.delayMs ? ` +${build.delayMs}ms delay` : ""}`,
			})),
			...step.clips.map(({ elementId, clip }) => ({
				elementId,
				kind: "clip" as const,
				summary: `${clip.tracks.map((t) => t.property).join("+")} · ${clipDurationMs(clip)}ms`,
			})),
		],
	}));
}

/** Elements hidden by builds once `completed` steps have finished (0 = slide entry). */
export function hiddenAfter(motion: SlideMotion, completed: number): Set<string> {
	const hidden = new Set<string>();
	for (const step of motion.steps)
		for (const item of step.items) if (item.phase === "in") hidden.add(item.elementId);
	motion.steps.slice(0, completed).forEach((step) => {
		for (const item of step.items) {
			if (item.phase === "in") hidden.delete(item.elementId);
			else hidden.add(item.elementId);
		}
	});
	return hidden;
}

/**
 * Where clips leave each element once `completed` steps have finished (0 = slide entry),
 * per property; properties without an entry rest at base (`restingValue`). D9: before a
 * property's first clip it rests at base, unless that clip has a keyframe at 0 ms, which
 * holds from slide entry; after a clip's step its last keyframes persist until a later
 * clip moves the same property.
 */
export function restingAfter(motion: SlideMotion, completed: number): Map<string, Pose> {
	const resting = restingAtEntry(motion);
	for (const step of motion.steps.slice(0, completed)) settle(resting, step);
	return resting;
}

/**
 * `restingAfter` for every boundary at once: entry `[0]` through the slide's end
 * `[steps.length]`, in one pass. Each map and pose is its own copy.
 */
export function restingBoundaries(motion: SlideMotion): Map<string, Pose>[] {
	const copy = (m: Map<string, Pose>) => new Map([...m].map(([id, pose]) => [id, { ...pose }]));
	const resting = restingAtEntry(motion);
	const out = [copy(resting)];
	for (const step of motion.steps) {
		settle(resting, step);
		out.push(copy(resting));
	}
	return out;
}

function setResting(resting: Map<string, Pose>, id: string, property: TrackProperty, v: number) {
	const pose = resting.get(id) ?? {};
	pose[property] = v;
	resting.set(id, pose);
}

/** The rest pose at slide entry: each property's first clip's explicit 0 ms keyframe. */
function restingAtEntry(motion: SlideMotion): Map<string, Pose> {
	const resting = new Map<string, Pose>();
	const started = new Set<string>();
	for (const step of motion.steps)
		for (const { elementId, clip } of step.clips)
			for (const track of clip.tracks) {
				const k = `${elementId}:${track.property}`;
				if (started.has(k)) continue;
				started.add(k);
				const first = track.keyframes[0];
				if (first?.timeMs === 0)
					setResting(resting, elementId, track.property, first.value);
			}
	return resting;
}

/** Moves a rest pose past one step: its clips leave their last keyframes. */
function settle(resting: Map<string, Pose>, step: MotionStep): void {
	for (const { elementId, clip } of step.clips)
		for (const track of clip.tracks) {
			const last = track.keyframes.at(-1);
			if (last) setResting(resting, elementId, track.property, last.value);
		}
}

/** One property's resting value from a `restingAfter` result, falling back to base. */
export function restingValue(
	resting: ReadonlyMap<string, Pose>,
	el: Pick<Element, "id" | "style">,
	property: TrackProperty,
): number {
	return resting.get(el.id)?.[property] ?? propertyBase(el, property);
}

/**
 * An element's complete pose from a map of poses (`restingAfter`, `stepPoseAt`), every
 * property it lacks at base.
 */
export function fullPose(
	poses: ReadonlyMap<string, Pose>,
	el: Pick<Element, "id" | "style">,
): Required<Pose> {
	return {
		opacity: restingValue(poses, el, "opacity"),
		x: restingValue(poses, el, "x"),
		y: restingValue(poses, el, "y"),
		scale: restingValue(poses, el, "scale"),
		rotation: restingValue(poses, el, "rotation"),
	};
}

/**
 * Every animated element's pose `timeMs` into step `step` (0-based), composing builds and
 * clips per D3. This is the numeric truth for scrubbing, step renders and build/clip
 * conflicts; the presenter keeps its Web Animation path for builds without a clip.
 *
 * 1. Start from the resting pose before the step (`restingAfter`).
 * 2. Apply each build's `buildPoseAt` values the way the presenter composes its `transform`
 *    with the resting individual properties: the build reveals or hides the element against
 *    its resting pose on every channel. Its opacity travels between 0 and the resting
 *    opacity and replaces it (never multiplies with `style.opacity`), x/y add to the
 *    resting offset, scale multiplies the resting factor. Without clips the resting
 *    opacity is `style.opacity`, the shipped build.
 * 3. Clip tracks then replace values property by property; a track starts from the resting
 *    pose before the step, not from the build. The replacement is per property, not per
 *    channel: an x track replaces a rise's x (none) and leaves its y motion, a y track
 *    replaces it. Rotation is clip-only.
 *
 * Visibility is not a pose: `hiddenAfter` still decides whether the element shows.
 */
export function stepPoseAt(
	slide: Slide,
	motion: SlideMotion,
	step: number,
	timeMs: number,
): Map<string, Pose> {
	const before = restingAfter(motion, step);
	const poses = new Map<string, Pose>([...before].map(([id, pose]) => [id, { ...pose }]));
	for (const { elementId, build } of motion.steps[step]?.items ?? []) {
		const el = slide.elements[elementId];
		if (!el) continue;
		const pose = poses.get(elementId) ?? {};
		const rest = before.get(elementId) ?? {};
		const opacity = restingValue(before, el, "opacity");
		for (const [property, value] of Object.entries(buildPoseAt(build, timeMs, opacity)) as [
			TrackProperty,
			number,
		][]) {
			const resting = rest[property] ?? propertyBase(el, property);
			const kind = PROPERTY_META[property].kind;
			pose[property] =
				kind === "absolute" ? value : kind === "offset" ? resting + value : resting * value;
		}
		poses.set(elementId, pose);
	}
	for (const { elementId, clip } of motion.steps[step]?.clips ?? []) {
		const el = slide.elements[elementId];
		if (!el) continue;
		const pose = poses.get(elementId) ?? {};
		Object.assign(pose, clipValuesAt(el, clip, timeMs, before.get(elementId)));
		poses.set(elementId, pose);
	}
	return poses;
}

/**
 * Frame index (`codeFrames`) each code element shows once `completed` steps have finished;
 * elements without an entry show their first frame.
 */
export function codeStepsAfter(motion: SlideMotion, completed: number): Map<string, number> {
	const shown = new Map<string, number>();
	for (const step of motion.steps.slice(0, completed))
		for (const { elementId, index } of step.code) shown.set(elementId, index);
	return shown;
}

// ---------- resting points ----------

/**
 * A resting point is a completed-step count where playback waits for the presenter: the
 * end of the slide, or a boundary followed by an on-click step. Back returns to resting
 * points so it is not immediately undone by an automatic step.
 */
function isRestingPoint(steps: ReadonlyArray<{ trigger: StepTrigger }>, completed: number) {
	return completed >= steps.length || steps[completed]!.trigger === "click";
}

/** The first resting point after `completed` (the slide end when nothing waits earlier). */
export function nextRestingPoint(
	steps: ReadonlyArray<{ trigger: StepTrigger }>,
	completed: number,
): number {
	for (let k = completed + 1; k < steps.length; k++) if (isRestingPoint(steps, k)) return k;
	return steps.length;
}

/** The last resting point below `completed` (or at it, with `inclusive`); null when none. */
export function previousRestingPoint(
	steps: ReadonlyArray<{ trigger: StepTrigger }>,
	completed: number,
	inclusive = false,
): number | null {
	for (let k = inclusive ? completed : completed - 1; k >= 0; k--)
		if (isRestingPoint(steps, k)) return k;
	return null;
}
