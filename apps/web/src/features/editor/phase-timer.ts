/** Clock shared by the preview's sequencer and its timer (same base as `performance.now()`). */
export const nowMs = () => performance.now();

/**
 * The one timer for a running build or transition (from slider's present/phase-timer).
 * `arm()` (re)schedules it from the source's current deadline; when the deadline passes it
 * advances the source and reports the change, or re-arms if it woke up early.
 */
export function runPhaseTimer(
	source: {
		deadline(): number | null;
		advanceTime(at: number): boolean;
	},
	onChange: () => void,
) {
	let timer: number | undefined;
	const arm = () => {
		window.clearTimeout(timer);
		const deadline = source.deadline();
		if (deadline === null) return;
		timer = window.setTimeout(
			() => {
				if (source.advanceTime(nowMs())) onChange();
				else arm();
			},
			Math.max(0, deadline - nowMs()),
		);
	};
	return { arm, stop: () => window.clearTimeout(timer) };
}
