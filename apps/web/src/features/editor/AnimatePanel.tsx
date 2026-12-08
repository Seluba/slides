import {
	type BuildPhase,
	type ClipItem,
	type Diagnostic,
	type Element,
	type ElementOf,
	type MotionEdit,
	type MotionItem,
	type MotionStep,
	type Slide,
	type SlideMotion,
	buildEffect,
	clipDurationMs,
	editClips,
	editMotion,
	codeFrames,
	isBuildStep,
	slideMotion,
	BOUNDS,
} from "@slides/deck-model";
import {
	ChevronDown,
	ChevronUp,
	Code,
	Diamond,
	Eye,
	EyeOff,
	MoreHorizontal,
	Play,
	Trash2,
	TriangleAlert,
} from "lucide-react";
import { useMemo } from "react";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Tooltip } from "~/components/ui/tooltip";
import { useEditor, useEditorStore, useReadOnly } from "./core/EditorContext";
import { elementLabel } from "./core/elements";
import { IconAction, NumberField, Section } from "./fields";
import { EFFECT_LABELS, clipProperties, summaryLines } from "./motionSummary";
import {
	type RepairResult,
	moveClipsIntoView,
	overrideStep,
	removeClips,
	skippedClips,
} from "./animation-repairs";

const PHASE = {
	in: { verb: "Appear", Icon: Eye },
	out: { verb: "Disappear", Icon: EyeOff },
} as const;

/** The single step list: prompt for motion changes, preview and arrange the result. */
export function AnimatePanel({ slide }: { slide: Slide }) {
	const store = useEditorStore();
	const selection = useEditor((s) => s.selection);
	const readOnly = useReadOnly();
	const motion = useMemo(() => slideMotion(slide), [slide]);
	// Code highlight steps always follow the build steps and are not edited here.
	const buildStepCount = motion.steps.filter(isBuildStep).length;
	const dryRun = (edit: MotionEdit) => editMotion(slide, edit);
	const apply: Apply = (result, label) => {
		if (readOnly) return;
		if (!result.ok) store.setError(result.reason);
		else if (result.ops.length) void store.commit(result.ops, label);
	};
	const run: Run = (edit, label) => apply(editMotion(slide, edit), label);
	const clips: ClipActions = {
		remove: (elementId, order) =>
			apply(editClips(slide, { kind: "removeClip", elementId, order }), "Remove keyframes"),
		open: (step, elementId) => {
			if (readOnly) return;
			store.setSelection([elementId]);
			const label = elementLabel(slide.elements[elementId]!);
			store.prefillChat(
				`Adjust ${label}'s animation in step ${step + 1} on slide ${store.getState().doc.slideOrder.indexOf(slide.id) + 1}: `,
			);
		},
	};
	const selected = selection.map((id) => slide.elements[id]).filter((e): e is Element => !!e);

	return (
		<div className="flex flex-col" data-testid="animate-panel">
			<div className="flex flex-col gap-2 border-b border-border px-3 py-2.5">
				<Button
					size="sm"
					variant="secondary"
					disabled={readOnly}
					onClick={() =>
						store.prefillChat(
							`Animate ${selection.length ? "the selected objects" : "this slide"} on slide ${store.getState().doc.slideOrder.indexOf(slide.id) + 1}: `,
						)
					}
					data-testid="animate-with-claude"
				>
					Ask your agent to animate
				</Button>
				<p className="text-xs text-muted-foreground">
					Edit standard effects and timing below, or describe advanced motion in a comment for your coding agent.
					Preview the result here.
				</p>
			</div>
			<SelectionActions steps={motion.steps} selected={selected} dryRun={dryRun} run={run} />
			<section className="flex flex-col gap-2 border-b border-border px-3 py-2.5">
				<div className="flex h-7 items-center justify-between">
					<h3 className="text-xs font-medium text-muted-foreground">Build order</h3>
					<Button
						size="sm"
						variant="secondary"
						disabled={motion.steps.length === 0}
						onClick={() => void store.startMotionPreview()}
						data-testid="motion-preview-play"
					>
						<Play /> Preview
					</Button>
				</div>
				{motion.steps.length === 0 ? (
					<p className="text-xs text-muted-foreground" data-testid="motion-empty">
						Nothing on this slide animates yet. Objects without animation are on screen
						when the slide opens.
					</p>
				) : (
					<ol className="flex flex-col gap-2">
						{motion.steps.map((step, index) =>
							isBuildStep(step) ? (
								<StepCard
									key={index}
									slide={slide}
									step={step}
									index={index}
									count={buildStepCount}
									selection={selection}
									readOnly={readOnly}
									dryRun={dryRun}
									run={run}
									clips={clips}
								/>
							) : (
								<CodeStepCard key={index} slide={slide} step={step} index={index} />
							),
						)}
					</ol>
				)}
			</section>
			{motion.diagnostics.length ? (
				<Section title="Not playing">
					{dedupe(motion.diagnostics).map((d) => {
						const el = d.elementId ? slide.elements[d.elementId] : undefined;
						if (!el) return null;
						const { text, actions = [] } = describeWarning(d, el, {
							slide,
							motion,
							run,
							apply,
							clips,
						});
						return (
							<div
								key={`${d.code}:${el.id}`}
								className="flex items-start gap-2 text-xs"
								data-testid="motion-warning"
								data-code={d.code}
							>
								<TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
								<p className="min-w-0 flex-1">
									<span className="font-medium">{elementLabel(el)}</span>: {text}
								</p>
								{actions.map((action) => (
									<Button
										key={action.label}
										size="sm"
										variant="ghost"
										className="h-6 shrink-0 px-1.5 text-xs"
										onClick={action.onClick}
									>
										{action.label}
									</Button>
								))}
							</div>
						);
					})}
				</Section>
			) : null}
		</div>
	);
}

/** One warning per code and element (an element may have several hidden clips). */
const dedupe = (diagnostics: Diagnostic[]) => {
	const seen = new Set<string>();
	return diagnostics.filter((d) => {
		const k = `${d.code}:${d.elementId}`;
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
};

function describeWarning(
	d: Diagnostic,
	el: Element,
	{
		slide,
		motion,
		run,
		apply,
		clips,
	}: { slide: Slide; motion: SlideMotion; run: Run; apply: Apply; clips: ClipActions },
): { text: string; actions?: { label: string; onClick: () => void }[] } {
	const removeBuilds = {
		label: "Remove",
		onClick: () => run({ kind: "clear", elementId: el.id }, "Remove animation"),
	};
	switch (d.code) {
		case "BUILD_ON_FLOW":
			return { text: "only freely placed objects animate.", actions: [removeBuilds] };
		case "BUILD_OUT_BEFORE_IN":
			return {
				text: "disappears before it appears, so it stays on screen.",
				actions: [removeBuilds],
			};
		case "CLIP_ON_FLOW":
			return {
				text: "only freely placed objects move with keyframes.",
				actions: [
					{
						label: "Remove",
						onClick: () =>
							apply(
								editClips(slide, { kind: "clearClips", elementId: el.id }),
								"Remove keyframes",
							),
					},
				],
			};
		case "CLIP_WHILE_HIDDEN": {
			// The clips playback skips: those in no step. Both fixes take them all as one edit.
			const skipped = skippedClips(slide, motion, el.id);
			return {
				text: "has keyframes in a step while it is hidden, so they are skipped.",
				actions: [
					{
						label: "Move after appearance",
						onClick: () =>
							apply(
								moveClipsIntoView(slide, el.id, skipped),
								"Move keyframes into view",
							),
					},
					{
						label: "Remove",
						onClick: () =>
							apply(removeClips(slide, el.id, skipped), "Remove keyframes"),
					},
				],
			};
		}
		case "CLIP_OVERRIDES_BUILD": {
			// The step where a track is on a channel the build animates, not merely beside it.
			const step = overrideStep(motion, el.id);
			return {
				text: `keyframes replace part of its build in step ${step + 1}.`,
				actions:
					step >= 0
						? [{ label: "Ask your agent", onClick: () => clips.open(step, el.id) }]
						: [],
			};
		}
		case "BUILD_HIDDEN_BY_CLIP": {
			// The step whose keyframes finally fade it in: where to fix the double entrance.
			const step = motion.steps.findIndex((s) =>
				s.clips.some(
					(c) =>
						c.elementId === el.id &&
						c.clip.tracks.some((t) => t.property === "opacity"),
				),
			);
			return {
				text: "its appearance stays invisible: keyframes hold it at 0% opacity until they play. Use one entrance, not both.",
				actions: [
					{
						label: "Remove appear",
						onClick: () =>
							run(
								{ kind: "remove", elementId: el.id, phase: "in" },
								"Remove appearance",
							),
					},
					...(step >= 0
						? [{ label: "Ask your agent", onClick: () => clips.open(step, el.id) }]
						: []),
				],
			};
		}
		case "BUILD_MIXED_TRIGGER":
			return { text: "this step mixes automatic and on-click starts; it plays on click." };
		default:
			return { text: `${d.message}.` };
	}
}

/** What keyframe rows and clip warnings can do with a clip. */
interface ClipActions {
	remove: (elementId: string, order: number) => void;
	/** Prefills the existing chat composer with the step and object to adjust. */
	open: (step: number, elementId: string) => void;
}

type DryRun = (edit: MotionEdit) => ReturnType<typeof editMotion>;
type Run = (edit: MotionEdit, label: string) => void;
/** Commits an edit's ops under `label`, or shows why it cannot be made. */
type Apply = (result: RepairResult, label: string) => void;

function SelectionActions({
	steps,
	selected,
	dryRun,
	run,
}: {
	steps: MotionStep[];
	selected: Element[];
	dryRun: DryRun;
	run: Run;
}) {
	const ids = selected.map((el) => el.id);
	const title =
		selected.length === 0
			? "Selection"
			: selected.length === 1
				? elementLabel(selected[0]!)
				: `${selected.length} objects`;
	const add = (phase: BuildPhase) => dryRun({ kind: "add", elementIds: ids, phase });
	const appear = add("in");
	const disappear = add("out");
	// Name the shared reason once when neither action is possible (e.g. not pinned).
	const reason =
		!appear.ok && !disappear.ok && appear.reason === disappear.reason ? appear.reason : null;
	return (
		<section className="flex flex-col gap-2 border-b border-border px-3 py-2.5">
			<h3 className="truncate text-xs font-medium text-muted-foreground">{title}</h3>
			{selected.length === 0 ? (
				<p className="text-xs text-muted-foreground">
					Select objects on the slide to make them appear or disappear.
				</p>
			) : (
				<>
					<div className="grid grid-cols-2 gap-2">
						{(["in", "out"] as const).map((phase) => {
							const result = phase === "in" ? appear : disappear;
							const { verb, Icon } = PHASE[phase];
							const button = (
								<Button
									size="sm"
									variant="secondary"
									disabled={!result.ok}
									onClick={() =>
										run(
											{ kind: "add", elementIds: ids, phase },
											phase === "in" ? "Add appear" : "Add disappear",
										)
									}
									data-testid={phase === "in" ? "add-appear" : "add-disappear"}
								>
									<Icon /> {verb}
								</Button>
							);
							// Disabled buttons get no pointer events, so the tooltip hangs off a wrapper.
							return (
								<Tooltip
									key={phase}
									label={result.ok ? `${verb} on a new click` : result.reason}
								>
									<span className="grid">{button}</span>
								</Tooltip>
							);
						})}
					</div>
					{reason ? <p className="text-xs text-muted-foreground">{reason}</p> : null}
					<SelectionSummary steps={steps} selected={selected} />
				</>
			)}
		</section>
	);
}

/** Where the selected objects already animate, so the list below needn't be scanned. */
function SelectionSummary({ steps, selected }: { steps: MotionStep[]; selected: Element[] }) {
	const id = selected.length === 1 ? selected[0]!.id : null;
	const lines = id ? summaryLines(steps, id) : [];
	if (!lines.length) return null;
	return (
		<p className="text-xs text-muted-foreground" data-testid="motion-selection-summary">
			{lines.join("; ")}
		</p>
	);
}

function StepCard({
	slide,
	step,
	index,
	count,
	selection,
	readOnly,
	dryRun,
	run,
	clips,
}: {
	slide: Slide;
	step: MotionStep;
	index: number;
	count: number;
	selection: string[];
	readOnly: boolean;
	dryRun: DryRun;
	run: Run;
	clips: ClipActions;
}) {
	const store = useEditorStore();
	const n = index + 1;
	const move = (direction: -1 | 1) => dryRun({ kind: "moveStep", step: index, direction });
	return (
		<li
			className="rounded-md border border-border bg-background"
			data-testid="motion-step"
			data-trigger={step.trigger}
		>
			<div className="flex items-center gap-1 border-b border-border py-1 pr-1 pl-2">
				<span
					className="font-mono text-2xs text-faint tabular-nums"
					title={`Lasts ${formatSeconds(step.durationMs)}`}
				>
					{n}
				</span>
				<select
					aria-label={`Step ${n} starts`}
					value={step.trigger}
					onChange={(e) =>
						run(
							{
								kind: "trigger",
								step: index,
								trigger: e.target.value as MotionStep["trigger"],
							},
							"Animation start",
						)
					}
					className="h-6 min-w-0 flex-1 rounded-sm border border-input bg-background px-1 text-xs"
					data-testid="motion-step-trigger"
				>
					<option value="click">On click</option>
					<option value="after">
						{index === 0 ? "When slide opens" : "After previous"}
					</option>
				</select>
				<IconAction
					label={`Preview step ${n}`}
					onClick={() => void store.startMotionPreview({ fromStep: index, single: true })}
				>
					<Play />
				</IconAction>
				<IconAction
					label={moveLabel(move(-1), "Move step earlier")}
					onClick={() =>
						run({ kind: "moveStep", step: index, direction: -1 }, "Reorder animation")
					}
					disabled={readOnly || index === 0 || !move(-1).ok}
				>
					<ChevronUp />
				</IconAction>
				<IconAction
					label={moveLabel(move(1), "Move step later")}
					onClick={() =>
						run({ kind: "moveStep", step: index, direction: 1 }, "Reorder animation")
					}
					disabled={readOnly || index === count - 1 || !move(1).ok}
				>
					<ChevronDown />
				</IconAction>
			</div>
			<ul className="flex flex-col divide-y divide-border">
				{step.items.map((item) => (
					<ItemRow
						key={`${item.elementId}:${item.phase}`}
						slide={slide}
						item={item}
						stepItems={step.items.length}
						selected={selection.includes(item.elementId)}
						dryRun={dryRun}
						run={run}
					/>
				))}
				{step.clips.map((item) => (
					<ClipRow
						key={`${item.elementId}:clip`}
						slide={slide}
						item={item}
						step={index}
						selected={selection.includes(item.elementId)}
						actions={clips}
					/>
				))}
			</ul>
		</li>
	);
}

/**
 * A keyframe clip in a step: which object moves, what it animates and for how long. Its
 * motion is adjusted through chat; here it can be selected, discussed or removed.
 */
function ClipRow({
	slide,
	item,
	step,
	selected,
	actions,
}: {
	slide: Slide;
	item: ClipItem;
	step: number;
	selected: boolean;
	actions: ClipActions;
}) {
	const store = useEditorStore();
	const el = slide.elements[item.elementId];
	if (!el) return null;
	const label = elementLabel(el);
	return (
		<li
			className={`flex flex-col gap-0.5 px-2 py-1.5 ${selected ? "bg-brand-subtle" : ""}`}
			data-testid="motion-clip"
			data-element-id={item.elementId}
			data-order={item.clip.order}
		>
			<div className="flex items-center gap-1.5">
				<Diamond
					aria-label="Keyframes"
					className="size-3.5 shrink-0 text-muted-foreground"
				/>
				<button
					type="button"
					className="min-w-0 flex-1 truncate text-left text-xs"
					onClick={() => store.setSelection([item.elementId])}
					title={`Keyframes: ${label}`}
				>
					{label}
				</button>
				<span className="shrink-0 font-mono text-2xs text-faint tabular-nums">
					{formatSeconds(clipDurationMs(item.clip))}
				</span>
				<Button
					size="sm"
					variant="ghost"
					className="h-6 px-1.5 text-xs"
					onClick={() => actions.open(step, item.elementId)}
					data-testid="motion-clip-edit"
				>
					Ask your agent
				</Button>
				<IconAction
					label={`Remove ${label}'s keyframes`}
					onClick={() => actions.remove(item.elementId, item.clip.order)}
				>
					<Trash2 />
				</IconAction>
			</div>
			<p className="truncate pl-5 text-2xs text-faint" data-testid="motion-clip-properties">
				{clipProperties(item)}
			</p>
		</li>
	);
}

/** "Highlight 2 of 3", or "Read numbers · change 1 of 2" for a hunk of a code step. */
function codeStepLabel(el: ElementOf<"code">, frame: number): string {
	const change = codeFrames(el)[frame]?.change;
	if (!change) return `Highlight ${frame + 1} of ${el.highlights.length}`;
	const title = el.steps?.[change.step]?.title || `Code step ${change.step + 2}`;
	return change.hunks > 1 ? `${title} · change ${change.hunk} of ${change.hunks}` : title;
}

/**
 * A code step, read-only here: it comes from a code block's highlights or code steps, which
 * are edited with the block in Properties, and always plays on click after the builds.
 */
function CodeStepCard({ slide, step, index }: { slide: Slide; step: MotionStep; index: number }) {
	const store = useEditorStore();
	const n = index + 1;
	return (
		<li
			className="rounded-md border border-border bg-background"
			data-testid="motion-step"
			data-trigger={step.trigger}
			data-kind="code"
			title="Code steps come from the code block's highlights and code steps; edit them in Properties."
		>
			<div className="flex items-center gap-1 border-b border-border py-1 pr-1 pl-2">
				<span
					className="font-mono text-2xs text-faint tabular-nums"
					title={`Lasts ${formatSeconds(step.durationMs)}`}
				>
					{n}
				</span>
				<span className="min-w-0 flex-1 px-1 text-xs text-muted-foreground">On click</span>
				<IconAction
					label={`Preview step ${n}`}
					onClick={() => void store.startMotionPreview({ fromStep: index, single: true })}
				>
					<Play />
				</IconAction>
			</div>
			<ul className="flex flex-col divide-y divide-border">
				{step.code.map(({ elementId, index: highlight }) => {
					const el = slide.elements[elementId];
					if (el?.type !== "code") return null;
					const label = elementLabel(el);
					return (
						<li
							key={elementId}
							className="flex items-center gap-1.5 px-2 py-1.5"
							data-testid="motion-code-item"
							data-element-id={elementId}
						>
							<Code
								aria-label="Code highlight"
								className="size-3.5 shrink-0 text-muted-foreground"
							/>
							<button
								type="button"
								className="min-w-0 flex-1 truncate text-left text-xs"
								onClick={() => store.setSelection([elementId])}
								title={`Highlight: ${label}`}
							>
								{label}
							</button>
							<span className="shrink-0 truncate text-2xs text-faint tabular-nums">
								{codeStepLabel(el, highlight)}
							</span>
						</li>
					);
				})}
			</ul>
		</li>
	);
}

function ItemRow({
	slide,
	item,
	stepItems,
	selected,
	dryRun,
	run,
}: {
	slide: Slide;
	item: MotionItem;
	stepItems: number;
	selected: boolean;
	dryRun: DryRun;
	run: Run;
}) {
	const store = useEditorStore();
	const el = slide.elements[item.elementId];
	if (!el) return null;
	const label = elementLabel(el);
	const { verb, Icon } = PHASE[item.phase];
	const target = { elementId: item.elementId, phase: item.phase };
	const update = (changes: Extract<MotionEdit, { kind: "update" }>["changes"]) =>
		run({ kind: "update", ...target, changes }, "Animation settings");
	const joinPrev = dryRun({ kind: "join", ...target, direction: -1 });
	const joinNext = dryRun({ kind: "join", ...target, direction: 1 });
	return (
		<li
			className={`flex flex-col gap-1.5 px-2 py-1.5 ${selected ? "bg-brand-subtle" : ""}`}
			data-testid="motion-item"
			data-phase={item.phase}
			data-element-id={item.elementId}
		>
			<div className="flex items-center gap-1.5">
				<Icon aria-label={verb} className="size-3.5 shrink-0 text-muted-foreground" />
				<button
					type="button"
					className="min-w-0 flex-1 truncate text-left text-xs"
					onClick={() => store.setSelection([item.elementId])}
					title={`${verb}: ${label}`}
				>
					{label}
				</button>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button
							size="icon-sm"
							variant="ghost"
							className="size-6 text-muted-foreground"
							aria-label={`More for ${label} ${verb.toLowerCase()}`}
						>
							<MoreHorizontal />
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end">
						<DropdownMenuItem
							disabled={!joinPrev.ok}
							onSelect={() =>
								run({ kind: "join", ...target, direction: -1 }, "Reorder animation")
							}
						>
							<ChevronUp /> Play with previous step
						</DropdownMenuItem>
						<DropdownMenuItem
							disabled={!joinNext.ok}
							onSelect={() =>
								run({ kind: "join", ...target, direction: 1 }, "Reorder animation")
							}
						>
							<ChevronDown /> Play with next step
						</DropdownMenuItem>
						<DropdownMenuItem
							disabled={stepItems < 2}
							onSelect={() => run({ kind: "split", ...target }, "Reorder animation")}
						>
							Play as its own step
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							destructive
							onSelect={() => run({ kind: "remove", ...target }, "Remove animation")}
						>
							Remove
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
			<div className="grid grid-cols-[1fr_52px_52px] items-end gap-1">
				<label className="flex min-w-0 flex-col gap-0.5">
					<span className="text-2xs text-faint">Effect</span>
					<select
						aria-label={`${label} ${verb.toLowerCase()} effect`}
						value={item.build.effect}
						onChange={(e) => update({ effect: buildEffect.parse(e.target.value) })}
						className="h-7 min-w-0 rounded-sm border border-input bg-background px-1 text-xs"
						data-testid="motion-effect"
					>
						{buildEffect.options.map((effect) => (
							<option key={effect} value={effect}>
								{EFFECT_LABELS[item.phase][effect]}
							</option>
						))}
					</select>
				</label>
				{/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- NumberField renders the input */}
				<label className="flex flex-col gap-0.5">
					<span className="text-2xs text-faint">Duration</span>
					<NumberField
						label={`${label} ${verb.toLowerCase()} duration in seconds`}
						value={item.build.durationMs / 1000}
						min={0}
						max={BOUNDS.buildDurationMs / 1000}
						step={0.1}
						onCommit={(v) => update({ durationMs: Math.round(v * 1000) })}
					/>
				</label>
				{/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- NumberField renders the input */}
				<label className="flex flex-col gap-0.5">
					<span className="text-2xs text-faint">Delay</span>
					<NumberField
						label={`${label} ${verb.toLowerCase()} delay in seconds`}
						value={item.build.delayMs / 1000}
						min={0}
						max={BOUNDS.buildDelayMs / 1000}
						step={0.1}
						onCommit={(v) => update({ delayMs: Math.round(v * 1000) })}
					/>
				</label>
			</div>
		</li>
	);
}

function moveLabel(result: ReturnType<typeof editMotion>, fallback: string): string {
	return result.ok ? fallback : `${fallback} (${result.reason})`;
}

function formatSeconds(ms: number): string {
	return `${Math.round(ms / 100) / 10}s`;
}
