import { type Slide, motionSummary, slideMotion } from "@slides/deck-model";
import { AlertTriangle, Check, Code2, Copy, FileText, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { copyToClipboard } from "../lib/clipboard";

export type DrawerTab = "notes" | "motion" | "html";

export function BottomDrawer({
	slide,
	slideFile,
	html,
	tab,
	onTabChange,
	onClose,
	onSaveNotes,
	onJumpStep,
}: {
	slide: Slide;
	slideFile?: string;
	html: string;
	tab: DrawerTab;
	onTabChange: (t: DrawerTab) => void;
	onClose: () => void;
	onSaveNotes: (notes: string) => Promise<void>;
	onJumpStep: (step: number) => void;
}) {
	const [notesDraft, setNotesDraft] = useState(slide.notes);
	const [saving, setSaving] = useState(false);
	const [copiedHtml, setCopiedHtml] = useState(false);

	useEffect(() => {
		setNotesDraft(slide.notes);
	}, [slide.id, slide.notes]);

	const motion = useMemo(() => slideMotion(slide), [slide]);
	const steps = useMemo(() => motionSummary(motion), [motion]);
	const dirty = notesDraft !== slide.notes;

	const save = async () => {
		if (!dirty || saving) return;
		setSaving(true);
		try {
			await onSaveNotes(notesDraft);
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="flex h-52 shrink-0 flex-col border-t border-border bg-background">
			<div className="flex items-center justify-between border-b border-border px-3 py-1.5">
				<div className="flex items-center gap-1">
					<TabButton
						active={tab === "notes"}
						onClick={() => onTabChange("notes")}
						icon={<FileText className="size-3.5" />}
						label="Speaker Notes"
					/>
					<TabButton
						active={tab === "motion"}
						onClick={() => onTabChange("motion")}
						icon={<Sparkles className="size-3.5" />}
						label={`Animations (${steps.length})`}
					/>
					<TabButton
						active={tab === "html"}
						onClick={() => onTabChange("html")}
						icon={<Code2 className="size-3.5" />}
						label={slideFile ? `HTML · ${slideFile}` : "HTML"}
					/>
				</div>
				<div className="flex items-center gap-2">
					{tab === "notes" && dirty ? (
						<button
							type="button"
							disabled={saving}
							onClick={() => void save()}
							className="rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90"
						>
							{saving ? "Saving…" : "Save notes"}
						</button>
					) : null}
					{tab === "html" ? (
						<button
							type="button"
							onClick={async () => {
								await copyToClipboard(html);
								setCopiedHtml(true);
								setTimeout(() => setCopiedHtml(false), 1500);
							}}
							className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-surface-2 hover:text-foreground"
						>
							{copiedHtml ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
							{copiedHtml ? "Copied" : "Copy HTML"}
						</button>
					) : null}
					<button
						type="button"
						onClick={onClose}
						className="rounded p-1 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
						title="Close drawer"
					>
						<X className="size-3.5" />
					</button>
				</div>
			</div>

			<div className="min-h-0 flex-1 overflow-auto p-3">
				{tab === "notes" ? (
					<textarea
						value={notesDraft}
						onChange={(e) => setNotesDraft(e.target.value)}
						onBlur={() => void save()}
						placeholder="Write speaker notes for this slide (saved into <aside> in the slide HTML)…"
						className="h-full w-full resize-none bg-transparent text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none"
					/>
				) : tab === "motion" ? (
					<div className="space-y-2">
						{steps.length === 0 ? (
							<p className="text-xs text-muted-foreground">
								No animations on this slide yet. Ask your coding agent to animate objects with{" "}
								<code className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[11px]">
									slide_animate
								</code>{" "}
								(builds, presets, or custom keyframes).
							</p>
						) : (
							<div className="space-y-1.5">
								{steps.map((s) => (
									<div
										key={s.n}
										className="flex items-center justify-between gap-3 rounded-md border border-border bg-surface-2/60 px-3 py-1.5 text-xs"
									>
										<div className="flex min-w-0 items-center gap-2">
											<span className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-surface-3 font-mono text-[11px] font-semibold">
												{s.n}
											</span>
											<span className="shrink-0 rounded bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
												{s.trigger === "after" ? "after prev" : "on click"}
											</span>
											<span className="truncate text-foreground">
												{s.items.map((it) => it.summary).join(" · ")}
											</span>
										</div>
										<button
											type="button"
											onClick={() => onJumpStep(s.n)}
											className="shrink-0 rounded px-2 py-0.5 font-mono text-[11px] text-brand hover:bg-brand-subtle"
										>
											Preview
										</button>
									</div>
								))}
							</div>
						)}
						{motion.diagnostics.length > 0 ? (
							<div className="space-y-1 pt-1">
								{motion.diagnostics.map((d, i) => (
									<div
										key={i}
										className="flex items-center gap-1.5 rounded bg-warning-subtle px-2.5 py-1 text-xs text-warning"
									>
										<AlertTriangle className="size-3.5 shrink-0" />
										<span>
											<strong>{d.code}:</strong> {d.message}
										</span>
									</div>
								))}
							</div>
						) : null}
					</div>
				) : (
					<pre className="m-0 whitespace-pre-wrap break-all font-mono text-[11.5px] leading-relaxed text-foreground-2">
						{html}
					</pre>
				)}
			</div>
		</div>
	);
}

function TabButton({
	active,
	onClick,
	icon,
	label,
}: {
	active: boolean;
	onClick: () => void;
	icon: React.ReactNode;
	label: string;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
				active
					? "bg-surface-3 text-foreground"
					: "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
			}`}
		>
			{icon}
			{label}
		</button>
	);
}
