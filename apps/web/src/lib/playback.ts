import {
	type DeckDocument,
	type StepTrigger,
	type Transition,
	previousRestingPoint,
	slideMotion,
} from "@slides/deck-model";

export interface Playback {
	slideId: string;
	previousSlideId: string | null;
	step: number;
	phase: "idle" | "transition" | "build";
	effectId: string | null;
	effectStep: number | null;
	anchorMs: number;
	durationMs: number;
}

export interface SlideTiming {
	steps: Array<{ trigger: StepTrigger; durationMs: number }>;
	transitionMs: number;
}

export interface ActiveEffect {
	id: string;
	step: number;
	anchorMs: number;
}

export type TransitionKind = Exclude<Transition["kind"], "none">;

const FADE = { out: [{ opacity: 1 }, { opacity: 0 }], in: [{ opacity: 0 }, { opacity: 1 }] };

export const TRANSITION_KEYFRAMES: Record<TransitionKind, { out: Keyframe[]; in: Keyframe[] }> = {
	fade: FADE,
	push: {
		out: [{ transform: "translateX(0)" }, { transform: "translateX(-100%)" }],
		in: [{ transform: "translateX(100%)" }, { transform: "translateX(0)" }],
	},
	magic: FADE,
};

export function slideTimings(doc: DeckDocument, ids: readonly string[]): Record<string, SlideTiming> {
	return Object.fromEntries(
		ids.flatMap((id) => {
			const slide = doc.slides[id];
			if (!slide) return [];
			return [
				[
					id,
					{
						steps: slideMotion(slide).steps.map(({ trigger, durationMs }) => ({
							trigger,
							durationMs,
						})),
						transitionMs:
							slide.transition.kind === "none" ? 0 : slide.transition.durationMs,
					},
				],
			];
		}),
	);
}

export function activeEffect(p: Playback): ActiveEffect | null {
	if (p.phase !== "build" || p.effectStep === null || p.effectId === null) return null;
	return { id: p.effectId, step: p.effectStep, anchorMs: p.anchorMs };
}

export function idlePlayback(
	slideId: string,
	previousSlideId: string | null,
	step: number,
	now: number,
): Playback {
	return {
		slideId,
		previousSlideId,
		step,
		phase: "idle",
		effectId: null,
		effectStep: null,
		anchorMs: now,
		durationMs: 0,
	};
}

export function deadline(p: Playback): number | null {
	return p.phase === "idle" ? null : p.anchorMs + p.durationMs;
}

const NO_TIMING: SlideTiming = { steps: [], transitionMs: 0 };

export function createSequencer(
	timing: Readonly<Record<string, SlideTiming>> | undefined,
	effectPrefix: string,
) {
	let seq = 0;
	const nextId = () => `${effectPrefix}:${++seq}`;
	const timingOf = (id: string) => timing?.[id] ?? NO_TIMING;
	const stepsOf = (id: string) => timingOf(id).steps;

	const startBuild = (p: Playback, now: number): Playback => {
		const step = p.step + 1;
		return {
			...p,
			phase: "build",
			effectId: nextId(),
			effectStep: step,
			anchorMs: now,
			durationMs: stepsOf(p.slideId)[step - 1]?.durationMs ?? 0,
		};
	};

	const chain = (p: Playback, now: number): Playback =>
		stepsOf(p.slideId)[p.step]?.trigger === "after" ? startBuild(p, now) : p;

	const complete = (p: Playback, now: number): Playback => {
		if (p.phase === "idle") return p;
		const step = p.phase === "build" ? (p.effectStep ?? p.step) : p.step;
		return chain(idlePlayback(p.slideId, p.previousSlideId, step, now), now);
	};

	return {
		chain,
		advance(p: Playback, at: number): Playback {
			const end = deadline(p);
			return end === null || at < end ? p : complete(p, at);
		},
		next(p: Playback, now: number): Playback | null {
			if (p.phase !== "idle") return complete(p, now);
			return p.step < stepsOf(p.slideId).length ? startBuild(p, now) : null;
		},
		restingBefore(p: Playback): number | null {
			const steps = stepsOf(p.slideId);
			return p.phase === "build"
				? previousRestingPoint(steps, p.step, true)
				: p.phase === "idle"
					? previousRestingPoint(steps, p.step)
					: null;
		},
		enter(p: Playback, slideId: string, now: number, at: "start" | "end"): Playback {
			const from = p.slideId;
			if (at === "end") return idlePlayback(slideId, from, stepsOf(slideId).length, now);
			const transitionMs = timingOf(from).transitionMs;
			const entered = idlePlayback(slideId, from, 0, now);
			if (transitionMs <= 0) return chain(entered, now);
			return {
				...entered,
				phase: "transition",
				effectId: nextId(),
				durationMs: transitionMs,
			};
		},
	};
}
