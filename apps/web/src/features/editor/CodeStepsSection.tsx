import {
	CODE_CHANGE_MS,
	type ElementOf,
	LIMITS,
	type TypedElementChanges,
	codeFrames,
	codeSnapshotFrame,
} from "@slides/deck-model";
import { Eye, Pause, Pencil, Play, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "~/components/ui/button";
import { useEditor, useEditorStore } from "./core/EditorContext";
import { Section } from "./fields";
import { AutosaveInput, useAutosave } from "./core/useAutosave";

export type CodeChanges = Extract<TypedElementChanges, { type: "code" }>;
type CodeStep = ElementOf<"code">["steps"][number];

/**
 * Previews frames of a code block on the stage: `show` one, or play them in turn every
 * `intervalMs`. Playing stops when anything else (deselection, an eye, another Play) moves the
 * preview, and the stage returns to the slide's own emphasis when the element is deselected.
 */
export function useCodePreview(elementId: string, frameCount: number, intervalMs: number) {
	const store = useEditorStore();
	const preview = useEditor((s) =>
		s.codePreview?.elementId === elementId ? s.codePreview.step : null,
	);
	const [playRequested, setPlaying] = useState(false);
	const playing = playRequested && frameCount > 1;
	const show = (frame: number | null) =>
		store.setCodePreview(frame === null ? null : { elementId, step: frame });
	useEffect(() => () => store.setCodePreview(null), [store, elementId]);
	useEffect(() => {
		if (!playing) return;
		let frame = 0;
		store.setCodePreview({ elementId, step: frame });
		const timer = window.setInterval(() => {
			const current = store.getState().codePreview;
			if (current?.elementId !== elementId || current.step !== frame) {
				window.clearInterval(timer);
				setPlaying(false);
				return;
			}
			frame = (frame + 1) % frameCount;
			store.setCodePreview({ elementId, step: frame });
		}, intervalMs);
		return () => window.clearInterval(timer);
	}, [playing, frameCount, intervalMs, store, elementId]);
	return { preview, playing, setPlaying, show };
}

/**
 * A code block's code steps: later versions of the code. Presenting plays the change to
 * each one hunk by hunk on Next, after the highlight steps. The eye previews a step on the
 * stage and Play runs every change.
 */
export function CodeStepsSection({
	element: el,
	set,
}: {
	element: ElementOf<"code">;
	set: (changes: CodeChanges, label: string, group?: string) => Promise<boolean>;
}) {
	const store = useEditorStore();
	const [editing, setEditing] = useState<number | null>(null);
	const steps = el.steps ?? [];
	const frameCount = codeFrames(el).length;
	const { preview, playing, setPlaying, show } = useCodePreview(
		el.id,
		frameCount,
		CODE_CHANGE_MS + 700,
	);
	const save = (next: CodeStep[], label: string) => set({ type: "code", steps: next }, label);
	/**
	 * Saves a draft typed into row `i` while it showed `base`. Rows remount when the number
	 * of steps changes and flush on unmount, so a draft may arrive after an undo or the agent
	 * added or removed a step: it then follows its step by content, or is dropped when that
	 * step is gone, and never lands on a neighbour.
	 */
	const saveDraft = (i: number, base: CodeStep, patch: Partial<CodeStep>, label: string) => {
		const state = store.getState();
		const live = Object.values(state.doc.slides)
			.map((slide) => slide.elements[el.id])
			.find((e) => e?.type === "code");
		const latest = live?.type === "code" ? (live.steps ?? []) : steps;
		const at =
			latest.length === steps.length
				? i
				: latest.findIndex((s) => s.title === base.title && s.code === base.code);
		if (!latest[at]) return Promise.resolve(true);
		return set({ type: "code", steps: latest.with(at, { ...latest[at], ...patch }) }, label);
	};

	return (
		<Section title="Code steps">
			{steps.length === 0 ? (
				<p className="text-xs text-muted-foreground">
					Change the code step by step while presenting. Insert → Code Steps imports a
					recording from the Code Steps plugin.
				</p>
			) : null}
			<ol className="flex flex-col gap-1.5" data-testid="code-steps">
				{steps.map((step, i) => {
					const frame = codeSnapshotFrame(el, i + 1);
					const shown = preview === frame;
					return (
						<li key={`${i}/${steps.length}`} className="flex flex-col gap-1">
							<div className="flex items-center gap-1">
								<span className="w-5 shrink-0 text-[11px] text-muted-foreground tabular-nums">
									{i + 2}
								</span>
								<AutosaveInput
									aria-label={`Code step ${i + 2} title`}
									value={step.title}
									placeholder="Title"
									maxLength={LIMITS.nameChars}
									onSave={(title) =>
										saveDraft(i, step, { title }, "Rename code step")
									}
									className="h-7 min-w-0 flex-1"
								/>
								<Button
									size="icon-sm"
									variant="ghost"
									aria-label={`Edit code step ${i + 2}`}
									aria-pressed={editing === i}
									onClick={() => setEditing(editing === i ? null : i)}
									className={editing === i ? "bg-surface-3" : ""}
								>
									<Pencil />
								</Button>
								<Button
									size="icon-sm"
									variant="ghost"
									aria-label={`Preview code step ${i + 2}`}
									aria-pressed={shown}
									onClick={() => {
										setPlaying(false);
										show(shown ? null : frame);
									}}
									className={shown ? "bg-surface-3" : ""}
								>
									<Eye />
								</Button>
								<Button
									size="icon-sm"
									variant="ghost"
									aria-label={`Remove code step ${i + 2}`}
									onClick={() => {
										setPlaying(false);
										setEditing(null);
										show(null);
										void save(
											steps.filter((_, j) => j !== i),
											"Remove code step",
										);
									}}
								>
									<X />
								</Button>
							</div>
							{editing === i ? (
								<StepCode
									label={`Code step ${i + 2} code`}
									code={step.code}
									onSave={(code) =>
										saveDraft(i, step, { code }, "Edit code step")
									}
								/>
							) : null}
						</li>
					);
				})}
			</ol>
			<div className="flex gap-1.5">
				<Button
					size="sm"
					variant="secondary"
					disabled={steps.length >= LIMITS.codeSteps}
					data-testid="add-code-step"
					onClick={() => {
						// Starts as a copy of the code before it, ready to edit.
						const next = [...steps, { title: "", code: steps.at(-1)?.code ?? el.code }];
						void save(next, "Add code step").then((ok) => {
							if (ok) setEditing(next.length - 1);
						});
					}}
				>
					<Plus /> Add step
				</Button>
				{frameCount > 1 && steps.length ? (
					<Button
						size="sm"
						variant="ghost"
						aria-pressed={playing}
						onClick={() => {
							if (playing) show(null);
							setPlaying(!playing);
						}}
						data-testid="play-code-steps"
					>
						{playing ? <Pause /> : <Play />} {playing ? "Stop" : "Play"}
					</Button>
				) : null}
			</div>
			{steps.length ? (
				<p className="text-xs text-muted-foreground">
					Step 1 is the code above. Each step is the complete code after its change; every
					block of changed lines plays on its own Next ({frameCount - 1}{" "}
					{frameCount === 2 ? "step" : "steps"} with the highlights).
				</p>
			) : null}
		</Section>
	);
}

function StepCode({
	label,
	code,
	onSave,
}: {
	label: string;
	code: string;
	onSave: (code: string) => Promise<boolean>;
}) {
	const draft = useAutosave(code, onSave);
	return (
		<textarea
			aria-label={label}
			value={draft.value}
			maxLength={LIMITS.codeChars}
			spellCheck={false}
			rows={7}
			onChange={(e) => draft.setValue(e.target.value)}
			onBlur={draft.onBlur}
			onKeyDown={draft.onKeyDown}
			className="min-h-24 w-full resize-y rounded-md border border-input bg-background px-2 py-1.5 font-mono text-[11px] leading-4 whitespace-pre outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
		/>
	);
}
