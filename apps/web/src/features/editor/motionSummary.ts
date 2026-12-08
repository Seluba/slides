import {
	type BuildEffect,
	type BuildPhase,
	type ClipItem,
	type MotionStep,
	PROPERTY_META,
} from "@slides/deck-model";

/** What each effect looks like, in the words of the phase it plays in. */
export const EFFECT_LABELS: Record<BuildPhase, Record<BuildEffect, string>> = {
	in: {
		fade: "Fade in",
		rise: "Rise up",
		drop: "Drop down",
		left: "From left",
		right: "From right",
		scale: "Grow",
		pop: "Pop in",
	},
	out: {
		fade: "Fade out",
		rise: "Sink down",
		drop: "Lift up",
		left: "To left",
		right: "To right",
		scale: "Shrink",
		pop: "Pop out",
	},
};

function stepsOf(steps: MotionStep[], elementId: string) {
	return steps.flatMap((s, index) =>
		s.items
			.filter((i) => i.elementId === elementId)
			.map((i) => ({ phase: i.phase, step: index + 1, effect: i.build.effect })),
	);
}

export const clipProperties = (item: ClipItem) =>
	item.clip.tracks.map((t) => PROPERTY_META[t.property].label).join(", ");

/** The steps whose keyframe clips move the element, with the properties they animate. */
function clipStepsOf(steps: MotionStep[], elementId: string) {
	return steps.flatMap((s, index) =>
		s.clips
			.filter((c) => c.elementId === elementId)
			.map((c) => ({ step: index + 1, properties: clipProperties(c) })),
	);
}

/** Where one element animates, a line per appearance, disappearance and keyframe move. */
export function summaryLines(steps: MotionStep[], elementId: string): string[] {
	return [
		...stepsOf(steps, elementId).map(
			({ phase, step, effect }) =>
				`${phase === "in" ? "Appears" : "Disappears"} in step ${step} · ${EFFECT_LABELS[phase][effect]}`,
		),
		...clipStepsOf(steps, elementId).map(
			({ step, properties }) => `Moves in step ${step} · ${properties}`,
		),
	];
}
