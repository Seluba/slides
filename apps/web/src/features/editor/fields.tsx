import type { PaintColor } from "@slides/deck-model";
import { Palette } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { Button, type ButtonProps } from "~/components/ui/button";
import { Tooltip } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { Input } from "~/components/ui/input";
import { ColorPopover } from "./ColorPicker";
import { round2 } from "./core/elements";
import { useEditorStore } from "./core/EditorContext";
import { useAutosave } from "./core/useAutosave";

/** Inspector building blocks shared by the Properties and Animate tabs. */

export function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="border-b border-border px-3 py-2.5">
			<h3 className="mb-2 text-xs font-medium text-muted-foreground">{title}</h3>
			<div className="flex flex-col gap-2">{children}</div>
		</section>
	);
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
	return (
		<label className="grid grid-cols-[72px_1fr] items-center gap-2">
			<span className="text-xs text-muted-foreground">{label}</span>
			{children}
		</label>
	);
}

/**
 * Autosaves valid numeric drafts; each typed save is its own undo step. Arrow scrubbing
 * coalesces only while the key auto-repeats (docs/HISTORY-PLAN.md §3).
 */
export function NumberField({
	value,
	onCommit,
	min,
	max,
	step = 1,
	label,
}: {
	value: number | "mixed";
	onCommit: (v: number, group?: string) => Promise<boolean | void> | boolean | void;
	min?: number;
	max?: number;
	step?: number;
	label: string;
}) {
	const store = useEditorStore();
	// Whether the pending draft came from arrow scrubbing rather than typing.
	const scrubbing = useRef(false);
	const draft = useAutosave(value === "mixed" ? "" : String(round2(value)), (raw) => {
		const n = Number(raw);
		if (!raw.trim() || !Number.isFinite(n)) return;
		const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
		return onCommit(clamped, scrubbing.current ? `field:${label}` : undefined);
	});
	return (
		<Input
			aria-label={label}
			placeholder={value === "mixed" ? "Mixed" : undefined}
			value={draft.value}
			inputMode="decimal"
			onChange={(e) => {
				scrubbing.current = false;
				draft.setValue(e.target.value);
			}}
			onBlur={draft.onBlur}
			onKeyDown={(e) => {
				if (e.key === "Enter") e.currentTarget.blur();
				draft.onKeyDown(e);
				if (e.key === "ArrowUp" || e.key === "ArrowDown") {
					e.preventDefault();
					// A fresh press is a new step; auto-repeats join it.
					if (!e.repeat) store.sealGroup();
					scrubbing.current = true;
					const delta = (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? step * 10 : step);
					const next = (Number(draft.value) || 0) + delta;
					draft.setValue(String(next));
					void draft.flush();
				}
			}}
			className="h-7 font-mono text-xs"
		/>
	);
}

export function ColorField({
	label,
	value,
	paintColor,
	onCommit,
	onPickColor,
}: {
	label: string;
	value: string;
	paintColor?: PaintColor;
	onCommit: (hex: string) => void;
	/** Optional theme-aware callback: lets the user bind to a theme swatch as well as custom hex. */
	onPickColor?: (color: PaintColor, scrub?: boolean) => void;
}) {
	return (
		<Field label={label}>
			<div className="flex items-center gap-1.5">
				<input
					type="color"
					aria-label={label}
					value={value.slice(0, 7)}
					onChange={(e) => onCommit(e.target.value)}
					className="size-7 shrink-0 cursor-pointer rounded border border-border bg-transparent p-0"
				/>
				<span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
					{paintColor && "token" in paintColor ? paintColor.token : value}
				</span>
				{paintColor && onPickColor ? (
					<ColorPopover label={label} value={paintColor} onPick={onPickColor}>
						<button
							type="button"
							aria-label="Theme swatches"
							title="Theme colors"
							className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
						>
							<Palette className="size-3.5" />
						</button>
					</ColorPopover>
				) : null}
			</div>
		</Field>
	);
}

/** Compact inspector action; the wrapper keeps tooltips available on disabled buttons. */
export function IconAction({ label, className, ...props }: ButtonProps & { label: string }) {
	return (
		<Tooltip label={label}>
			<span className="inline-flex">
				<Button
					size="icon-sm"
					variant="ghost"
					aria-label={label}
					className={cn(
						"size-6 text-muted-foreground aria-pressed:bg-surface-3 aria-pressed:text-foreground [&_svg]:size-3.5",
						className,
					)}
					{...props}
				/>
			</span>
		</Tooltip>
	);
}
