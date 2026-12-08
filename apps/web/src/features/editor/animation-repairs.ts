/**
 * Repairs the Animate panel offers for stored animation warnings, built on deck-model's
 * motion and clip edits.
 */
import {
	type Clip,
	type DeckOp,
	type Slide,
	type SlideMotion,
	applyAnimationOps,
	buildChannels,
	editClips,
	isBuildStep,
	slideMotion,
	trackChannel,
} from "@slides/deck-model";

/** An edit's ops, or why it cannot be made: deck-model's rejection or one worded here. */
export type RepairResult = { ok: true; ops: DeckOp[] } | { ok: false; reason: string };

/** A clip's keyframe ids: what identifies it across renumbering (its `order` does not). */
export const clipKeyframeIds = (clip: Clip): string[] =>
	clip.tracks.flatMap((t) => t.keyframes.map((k) => k.id));

/** The element's clip holding any of `keyframeIds`, wherever renumbering moved it. */
function findClip(slide: Slide, elementId: string, keyframeIds: readonly string[]): Clip | null {
	const ids = new Set(keyframeIds);
	return (
		slide.elements[elementId]?.clips.find((c) =>
			c.tracks.some((t) => t.keyframes.some((k) => ids.has(k.id))),
		) ?? null
	);
}

/**
 * Runs edits one after another, each on the slide the previous ones left, as one result:
 * all of them or the first rejection.
 */
function chainEdits(
	slide: Slide,
	edits: ReadonlyArray<(slide: Slide) => RepairResult>,
): RepairResult {
	const ops: DeckOp[] = [];
	let current = slide;
	for (const edit of edits) {
		const result = edit(current);
		if (!result.ok) return result;
		ops.push(...result.ops);
		current = applyAnimationOps(current, result.ops);
	}
	return { ok: true, ops };
}

const failed = (reason: string) => ({ ok: false as const, reason });

/** Clips of the element playback skips (`CLIP_WHILE_HIDDEN`): those in no step. */
export function skippedClips(slide: Slide, motion: SlideMotion, elementId: string): Clip[] {
	const playing = new Set(
		motion.steps.flatMap((s) =>
			s.clips.filter((c) => c.elementId === elementId).map((c) => c.clip),
		),
	);
	return (slide.elements[elementId]?.clips ?? []).filter((c) => !playing.has(c));
}

/**
 * Removes `clips` of the element as one result. Each removal renumbers the element's
 * remaining clips, so every clip is found again by its keyframe ids on the slide the
 * previous removals left, never by a stored order that may now name another clip.
 */
export function removeClips(slide: Slide, elementId: string, clips: readonly Clip[]) {
	return chainEdits(
		slide,
		clips.map((c) => {
			const ids = clipKeyframeIds(c);
			return (current: Slide): RepairResult => {
				const found = findClip(current, elementId, ids);
				return found
					? editClips(current, { kind: "removeClip", elementId, order: found.order })
					: { ok: true, ops: [] };
			};
		}),
	);
}

/**
 * Moves skipped `clips` of the element into steps where it shows, without deleting them:
 * each into the first step from its appearance (or the first step) to its disappearance
 * that takes it, else a new step right after the appearance; later clips go after the
 * earlier ones, keeping their order. Clips are found by keyframe ids as in `removeClips`;
 * the first clip no step takes rejects the whole move with its reason.
 */
export function moveClipsIntoView(slide: Slide, elementId: string, clips: readonly Clip[]) {
	let landed: number | null = null;
	const stepOf = (s: Slide, clip: Clip | null) =>
		slideMotion(s).steps.findIndex((st) => st.clips.some((c) => c.clip === clip));
	return chainEdits(
		slide,
		clips.map((c) => {
			const ids = clipKeyframeIds(c);
			return (current: Slide): RepairResult => {
				const found = findClip(current, elementId, ids);
				if (!found) return { ok: true, ops: [] };
				const steps = slideMotion(current).steps.filter(isBuildStep);
				const at = (phase: "in" | "out") =>
					steps.findIndex((s) =>
						s.items.some((i) => i.elementId === elementId && i.phase === phase),
					);
				const enter = at("in");
				const exit = at("out");
				const first = Math.max(0, enter, landed ?? 0);
				const last = exit < 0 ? steps.length - 1 : exit;
				const move = (step: number, newStep?: boolean) =>
					editClips(current, {
						kind: "moveClipToStep",
						elementId,
						order: found.order,
						step,
						...(newStep ? { newStep } : {}),
					});
				let result: RepairResult = failed("There is no step where it shows.");
				for (let step = first; step <= last && !result.ok; step++) result = move(step);
				if (!result.ok) {
					const after = landed ?? enter;
					const fresh = move(after >= 0 ? after + 1 : Math.max(0, last), true);
					if (fresh.ok || first > last) result = fresh;
				}
				if (result.ok) {
					const next = applyAnimationOps(current, result.ops);
					landed = stepOf(next, findClip(next, elementId, ids));
				}
				return result;
			};
		}),
	);
}

/**
 * The step where the element's keyframes actually replace part of its build
 * (`CLIP_OVERRIDES_BUILD`): a clip track on a channel the build animates; -1 when none.
 */
export function overrideStep(motion: SlideMotion, elementId: string): number {
	return motion.steps.findIndex((s) => {
		const channels = new Set(
			s.items
				.filter((i) => i.elementId === elementId)
				.flatMap((i) => buildChannels(i.build.effect)),
		);
		return s.clips.some(
			(c) =>
				c.elementId === elementId &&
				c.clip.tracks.some((t) => channels.has(trackChannel(t.property))),
		);
	});
}
