import {
	CODE_STEPS_MANIFEST,
	type CodeStepsImport,
	type CodeStepsManifest,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	codeStepsImport,
	parseCodeStepsManifest,
	readCodeSteps,
} from "@slides/deck-model";
import { useMemo, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { useEditor, useEditorStore, useReadOnly } from "./core/EditorContext";
import { insertElement } from "./core/commands";
import { newCodeElement } from "./core/elements";

/** A Code Steps presentation read from the picked files, ready to crop and insert. */
interface Loaded {
	/** Folder of the manifest inside the picked folder; "" for loose files. */
	folder: string;
	manifest: CodeStepsManifest;
	snapshots: Array<{ title: string; lines: string[] }>;
}

/** Folder of a picked file, relative to the picked folder ("" when files were picked). */
const folderOf = (file: File) => file.webkitRelativePath.split("/").slice(0, -1).join("/");

/**
 * Reads every presentation (a `presentation.yaml` and its step files) among the picked
 * files. One that cannot be read is reported in `skipped` and does not hide the others.
 */
async function loadPresentations(files: File[]): Promise<{ loaded: Loaded[]; skipped: string[] }> {
	const manifests = files.filter((f) => f.name === CODE_STEPS_MANIFEST);
	if (!manifests.length)
		throw new Error(
			`No ${CODE_STEPS_MANIFEST} found. Pick a presentation folder inside .codesteps, or its ${CODE_STEPS_MANIFEST} together with the step files.`,
		);
	const loaded: Loaded[] = [];
	const skipped: string[] = [];
	for (const file of manifests) {
		const folder = folderOf(file);
		try {
			const manifest = parseCodeStepsManifest(await file.text());
			const texts = new Map<string, string>();
			for (const step of manifest.steps) {
				const source = files.find((f) => f.name === step.file && folderOf(f) === folder);
				if (source) texts.set(step.file, await source.text());
			}
			loaded.push({
				folder,
				manifest,
				snapshots: readCodeSteps(manifest, (f) => texts.get(f)),
			});
		} catch (e) {
			const reason = e instanceof Error ? e.message : "could not be read";
			skipped.push(`${folder.split("/").at(-1) || CODE_STEPS_MANIFEST}: ${reason}`);
		}
	}
	if (!loaded.length) throw new Error(skipped.join(" "));
	return { loaded, skipped };
}

/** "12-40" or "12" as 1-based inclusive lines; null when empty, undefined when unreadable. */
function parseRange(input: string): { from: number; to: number } | null | undefined {
	const text = input.replace(/\s+/g, "");
	if (!text) return null;
	const m = /^(\d{1,6})(?:[-–](\d{1,6}))?$/.exec(text);
	if (!m) return undefined;
	return { from: Number(m[1]), to: Number(m[2] ?? m[1]) };
}

/** What the current range would insert, or why it cannot be inserted. */
function plan(loaded: Loaded, range: string): { result?: CodeStepsImport; error?: string } {
	const lines = parseRange(range);
	if (lines === undefined)
		return { error: "Enter lines like 12-40, or leave empty for the whole file." };
	try {
		return { result: codeStepsImport(loaded.manifest, loaded.snapshots, lines ?? undefined) };
	} catch (e) {
		return { error: e instanceof Error ? e.message : "Could not read the presentation" };
	}
}

/** The "Code Steps" dialog (toolbar Insert menu): turns a recorded presentation into a stepped code block. */
export function InsertCodeStepsDialog({
	open,
	onOpenChange: setOpen,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const store = useEditorStore();
	const slideId = useEditor((s) => s.activeSlideId);
	const readOnly = useReadOnly();
	const [presentations, setPresentations] = useState<Loaded[]>([]);
	const [skipped, setSkipped] = useState<string[]>([]);
	const [selected, setSelected] = useState(0);
	const [range, setRange] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const folderInput = useRef<HTMLInputElement>(null);
	const filesInput = useRef<HTMLInputElement>(null);

	const loaded = presentations[selected];
	// Diffs every pair of steps, so only when the presentation or the range changes.
	const planned = useMemo(() => (loaded ? plan(loaded, range) : {}), [loaded, range]);

	const pick = async (input: HTMLInputElement) => {
		const files = [...(input.files ?? [])];
		input.value = "";
		if (!files.length) return;
		setBusy(true);
		setError(null);
		try {
			const read = await loadPresentations(files);
			setPresentations(read.loaded);
			setSkipped(read.skipped);
			setSelected(0);
			setRange("");
		} catch (e) {
			setPresentations([]);
			setSkipped([]);
			setError(e instanceof Error ? e.message : "Could not read the files");
		} finally {
			setBusy(false);
		}
	};

	const insert = async (result: CodeStepsImport) => {
		if (!slideId) return;
		const base = newCodeElement(
			{ x: 0, y: 0, width: 1400, height: 1, rotation: 0 },
			result.code,
		);
		if (base.type !== "code" || base.placement.kind !== "absolute") return;
		// Tall enough for the longest step, within the slide; longer code scrolls to each change.
		const longest = Math.max(
			...[result.code, ...result.steps.map((s) => s.code)].map((c) => c.split("\n").length),
		);
		const height = Math.min(
			SLIDE_HEIGHT - 120,
			Math.round(
				longest * base.fontSize * base.lineHeight + base.padding.top + base.padding.bottom,
			),
		);
		const element = {
			...base,
			name: result.name,
			language: result.language,
			steps: result.steps,
			placement: {
				kind: "absolute" as const,
				frame: {
					x: (SLIDE_WIDTH - 1400) / 2,
					y: Math.round((SLIDE_HEIGHT - height) / 2),
					width: 1400,
					height,
					rotation: 0,
				},
			},
		};
		setBusy(true);
		const ok = await insertElement(store, slideId, element, "Insert code steps");
		setBusy(false);
		if (ok) {
			setOpen(false);
			setPresentations([]);
		} else setError(store.getState().errorMessage ?? "Could not insert the code steps");
	};

	const { result } = planned;
	const shownError = error ?? planned.error;
	return (
		<Dialog
			open={open}
			onOpenChange={(value) => {
				if (busy) return;
				setOpen(value);
				setError(null);
			}}
		>
			<DialogContent
				title="Code Steps"
				description="Insert a presentation recorded with the Code Steps plugin. Each change plays on Next while presenting."
			>
				<div className="flex flex-wrap gap-2">
					<Button
						variant="secondary"
						disabled={busy || readOnly}
						onClick={() => folderInput.current?.click()}
					>
						Choose folder…
					</Button>
					<Button
						variant="ghost"
						disabled={busy || readOnly}
						onClick={() => filesInput.current?.click()}
					>
						Choose files…
					</Button>
				</div>
				<p className="mt-2 text-xs text-muted-foreground">
					Pick a folder inside <code>.codesteps</code>, or its {CODE_STEPS_MANIFEST} and
					step files. On macOS, ⌘⇧. shows hidden folders in the file picker.
				</p>
				<input
					ref={folderInput}
					type="file"
					className="hidden"
					data-testid="code-steps-folder-input"
					// Not in React's types; lets the picker choose a whole folder.
					{...{ webkitdirectory: "" }}
					onChange={(e) => void pick(e.target)}
				/>
				<input
					ref={filesInput}
					type="file"
					multiple
					className="hidden"
					data-testid="code-steps-files-input"
					onChange={(e) => void pick(e.target)}
				/>
				{loaded ? (
					<div className="mt-4 flex flex-col gap-3" data-testid="code-steps-loaded">
						{presentations.length > 1 ? (
							<label className="flex flex-col gap-1.5 text-sm font-medium">
								Presentation
								<select
									aria-label="Presentation"
									value={selected}
									onChange={(e) => {
										setSelected(Number(e.target.value));
										setRange("");
									}}
									className="h-8 rounded-md border border-input bg-background px-2 text-sm font-normal"
								>
									{presentations.map((p, i) => (
										<option key={p.folder || i} value={i}>
											{p.manifest.title || p.folder || p.manifest.target}
										</option>
									))}
								</select>
							</label>
						) : null}
						<p className="text-sm">
							<span className="font-medium">
								{loaded.manifest.title || loaded.manifest.target}
							</span>{" "}
							<span className="text-muted-foreground">
								· {loaded.manifest.target} · {loaded.snapshots.length}{" "}
								{loaded.snapshots.length === 1 ? "step" : "steps"} · first step has{" "}
								{loaded.snapshots[0]!.lines.length} lines
							</span>
						</p>
						<label
							htmlFor="code-steps-lines"
							className="flex flex-col gap-1.5 text-sm font-medium"
						>
							Lines to show
							<Input
								id="code-steps-lines"
								aria-label="Lines to show"
								placeholder={`1-${loaded.snapshots[0]!.lines.length} (whole file)`}
								value={range}
								onChange={(e) => {
									setRange(e.target.value);
									setError(null);
								}}
								aria-invalid={planned.error ? true : undefined}
							/>
							<span className="text-xs font-normal text-muted-foreground">
								Line numbers of the first step. The range follows the code as later
								steps add or remove lines.
							</span>
						</label>
						{result ? (
							<p
								className="text-xs text-muted-foreground"
								data-testid="code-steps-summary"
							>
								Inserts {result.code.split("\n").length} lines with{" "}
								{result.steps.length}{" "}
								{result.steps.length === 1 ? "change" : "changes"}
								{result.steps.length < loaded.snapshots.length - 1
									? ` (${loaded.snapshots.length - 1 - result.steps.length} outside the range left out)`
									: ""}
								.
							</p>
						) : null}
					</div>
				) : null}
				{skipped.length ? (
					<p
						className="mt-3 text-xs text-muted-foreground"
						data-testid="code-steps-skipped"
					>
						Not shown: {skipped.join(" ")}
					</p>
				) : null}
				{shownError ? (
					<p role="alert" className="mt-3 text-sm text-destructive">
						{shownError}
					</p>
				) : null}
				<DialogFooter>
					<Button
						disabled={busy || readOnly || !result || !slideId}
						onClick={() => result && void insert(result)}
						data-testid="code-steps-insert"
					>
						Insert
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
