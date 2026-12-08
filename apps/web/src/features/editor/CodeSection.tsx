import {
	BOUNDS,
	CODE_LANGUAGES,
	CODE_LANGUAGE_LABELS,
	CODE_THEMES,
	CODE_THEME_LABELS,
	CODE_TRANSITION_MS,
	type ElementOf,
	LIMITS,
	codeLanguage,
	codeTheme,
	normalizeLineRanges,
} from "@slides/deck-model";
import { codePalette } from "@slides/slide-renderer";
import { Eye, Pause, Play, Plus, X } from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { type CodeChanges, CodeStepsSection, useCodePreview } from "./CodeStepsSection";
import { useAutosave } from "./core/useAutosave";
import { Field, NumberField, Section } from "./fields";

type CodeElement = ElementOf<"code">;

const selectClass = "h-7 w-full rounded-md border border-input bg-background px-2 text-xs";

/** Code, language, theme and display options of a code block. */
export function CodeSection({
	element: el,
	set,
}: {
	element: CodeElement;
	set: (changes: CodeChanges, label: string, group?: string) => Promise<boolean>;
}) {
	const code = useAutosave(el.code, (value) => set({ type: "code", code: value }, "Edit code"));
	return (
		<>
			<Section title="Code">
				<textarea
					aria-label="Code"
					data-testid="code-input"
					value={code.value}
					maxLength={LIMITS.codeChars}
					spellCheck={false}
					rows={9}
					onChange={(e) => code.setValue(e.target.value)}
					onBlur={code.onBlur}
					onKeyDown={(e) => {
						code.onKeyDown(e);
						// Tab indents inside the code; Shift+Tab still leaves the field.
						if (e.key === "Tab" && !e.shiftKey) {
							e.preventDefault();
							const t = e.currentTarget;
							const { selectionStart: a, selectionEnd: b, value } = t;
							code.setValue(`${value.slice(0, a)}\t${value.slice(b)}`);
							requestAnimationFrame(() => t.setSelectionRange(a + 1, a + 1));
						}
					}}
					className="min-h-32 w-full resize-y rounded-md border border-input bg-background px-2 py-1.5 font-mono text-[11px] leading-4 whitespace-pre outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
				/>
				<Field label="Language">
					<select
						aria-label="Code language"
						value={el.language}
						onChange={(e) =>
							set(
								{ type: "code", language: codeLanguage.parse(e.target.value) },
								"Code language",
							)
						}
						className={selectClass}
					>
						{CODE_LANGUAGES.map((l) => (
							<option key={l} value={l}>
								{CODE_LANGUAGE_LABELS[l]}
							</option>
						))}
					</select>
				</Field>
				<Field label="Theme">
					<div className="flex items-center gap-1.5">
						<span
							aria-hidden
							className="size-5 shrink-0 rounded border border-border"
							style={{ background: codePalette(el.theme).background }}
						/>
						<select
							aria-label="Code theme"
							value={el.theme}
							onChange={(e) =>
								set(
									{ type: "code", theme: codeTheme.parse(e.target.value) },
									"Code theme",
								)
							}
							className={selectClass}
						>
							{CODE_THEMES.map((t) => (
								<option key={t} value={t}>
									{CODE_THEME_LABELS[t]}
								</option>
							))}
						</select>
					</div>
				</Field>
				<Field label="Size">
					<NumberField
						label="Code font size"
						value={el.fontSize}
						min={BOUNDS.codeFontSize.min}
						max={BOUNDS.codeFontSize.max}
						onCommit={(v, g) => set({ type: "code", fontSize: v }, "Code size", g)}
					/>
				</Field>
				<Field label="Line height">
					<NumberField
						label="Code line height"
						value={el.lineHeight}
						min={BOUNDS.codeLineHeight.min}
						max={BOUNDS.codeLineHeight.max}
						step={0.1}
						onCommit={(v, g) =>
							set({ type: "code", lineHeight: v }, "Code line height", g)
						}
					/>
				</Field>
				<Field label="Padding">
					<NumberField
						label="Code padding"
						value={el.padding.left}
						min={0}
						max={BOUNDS.inset}
						onCommit={(v, g) =>
							set(
								{
									type: "code",
									padding: {
										top: (v * 5) / 6,
										right: v,
										bottom: (v * 5) / 6,
										left: v,
									},
								},
								"Code padding",
								g,
							)
						}
					/>
				</Field>
				<div className="flex flex-wrap gap-x-3 gap-y-1.5">
					<label className="flex items-center gap-1.5 text-xs">
						<input
							type="checkbox"
							aria-label="Line numbers"
							checked={el.lineNumbers}
							onChange={(e) =>
								set({ type: "code", lineNumbers: e.target.checked }, "Line numbers")
							}
						/>{" "}
						Line numbers
					</label>
					<label className="flex items-center gap-1.5 text-xs">
						<input
							type="checkbox"
							aria-label="Show whitespace"
							checked={el.whitespace}
							onChange={(e) =>
								set(
									{ type: "code", whitespace: e.target.checked },
									"Show whitespace",
								)
							}
						/>{" "}
						Show whitespace
					</label>
				</div>
			</Section>
			<HighlightSection element={el} set={set} />
			<CodeStepsSection element={el} set={set} />
		</>
	);
}

/**
 * Emphasized lines per step: the first is drawn on the slide, each later one plays on Next
 * when presenting. Selecting a step (or playing them) previews it on the stage.
 */
function HighlightSection({
	element: el,
	set,
}: {
	element: CodeElement;
	set: (changes: CodeChanges, label: string, group?: string) => Promise<boolean>;
}) {
	const steps = el.highlights;
	const {
		preview: frame,
		playing,
		setPlaying,
		show,
	} = useCodePreview(el.id, steps.length, CODE_TRANSITION_MS + 900);
	// The preview is a frame of the element; later frames belong to its code steps.
	const preview = frame !== null && frame < Math.max(1, steps.length) ? frame : null;
	const shown = Math.min(preview ?? 0, Math.max(0, steps.length - 1));
	const save = (next: string[], label: string) =>
		set({ type: "code", highlights: next.length === 1 && next[0] === "" ? [] : next }, label);
	return (
		<Section title="Highlight lines">
			{steps.length === 0 ? (
				<p className="text-xs text-muted-foreground">
					Emphasize lines and step through them while presenting.
				</p>
			) : null}
			<ol className="flex flex-col gap-1.5" data-testid="code-highlights">
				{steps.map((spec, i) => (
					<li key={i} className="flex items-center gap-1">
						<span className="w-11 shrink-0 text-[11px] text-muted-foreground">
							{i === 0 ? "Slide" : `Step ${i}`}
						</span>
						<LineRangeInput
							label={i === 0 ? "Highlighted lines" : `Step ${i} lines`}
							value={spec}
							placeholder={i === 0 ? "none" : "e.g. 2-4"}
							onFocus={() => show(i)}
							onCommit={(v) => save(steps.with(i, v), "Highlight lines")}
						/>
						<Button
							size="icon-sm"
							variant="ghost"
							aria-label={`Preview ${i === 0 ? "slide highlight" : `step ${i}`}`}
							aria-pressed={shown === i && preview !== null}
							onClick={() => {
								setPlaying(false);
								show(i);
							}}
							className={shown === i && preview !== null ? "bg-surface-3" : ""}
						>
							<Eye />
						</Button>
						<Button
							size="icon-sm"
							variant="ghost"
							aria-label={`Remove ${i === 0 ? "slide highlight" : `step ${i}`}`}
							onClick={() => {
								setPlaying(false);
								show(null);
								void save(
									steps.filter((_, j) => j !== i),
									"Remove highlight step",
								);
							}}
						>
							<X />
						</Button>
					</li>
				))}
			</ol>
			<div className="flex gap-1.5">
				<Button
					size="sm"
					variant="secondary"
					disabled={steps.length >= LIMITS.codeHighlightSteps}
					data-testid="add-highlight-step"
					onClick={() => {
						const next = steps.length === 0 ? ["1"] : [...steps, steps.at(-1) || "1"];
						void save(next, "Add highlight step").then((ok) => {
							if (ok) show(next.length - 1);
						});
					}}
				>
					<Plus /> {steps.length === 0 ? "Highlight lines" : "Add step"}
				</Button>
				{steps.length > 1 ? (
					<Button
						size="sm"
						variant="ghost"
						aria-pressed={playing}
						onClick={() => setPlaying(!playing)}
						data-testid="play-highlight-steps"
					>
						{playing ? <Pause /> : <Play />} {playing ? "Stop" : "Play"}
					</Button>
				) : null}
			</div>
			{steps.length ? (
				<p className="text-xs text-muted-foreground">
					Lines like 3, 2-4 or 1,5-7; empty emphasizes nothing.
					{steps.length > 1
						? ` Steps play on Next after the slide's animations (${steps.length - 1} ${steps.length === 2 ? "step" : "steps"}).`
						: " Add a step to move the highlight while presenting."}
				</p>
			) : null}
		</Section>
	);
}

/** Line-range text field that saves only canonical ranges and flags anything else. */
function LineRangeInput({
	label,
	value,
	placeholder,
	onFocus,
	onCommit,
}: {
	label: string;
	value: string;
	placeholder: string;
	onFocus: () => void;
	onCommit: (value: string) => Promise<boolean>;
}) {
	const [draft, setDraft] = useState<string | null>(null);
	const valid = draft === null || normalizeLineRanges(draft) !== null;
	const commit = () => {
		if (draft === null) return;
		const spec = normalizeLineRanges(draft);
		if (spec === null) return;
		setDraft(null);
		if (spec !== value) void onCommit(spec);
	};
	return (
		<Input
			aria-label={label}
			aria-invalid={!valid}
			value={draft ?? value}
			placeholder={placeholder}
			onFocus={onFocus}
			onChange={(e) => {
				setDraft(e.target.value);
				const spec = normalizeLineRanges(e.target.value);
				// Valid input saves as you type so the stage follows along.
				if (spec !== null && spec !== value) void onCommit(spec);
			}}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === "Enter") e.currentTarget.blur();
				if (e.key === "Escape") setDraft(null);
			}}
			className={`h-7 font-mono text-xs ${valid ? "" : "border-destructive"}`}
		/>
	);
}
