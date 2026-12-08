import { ChevronDown } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Tooltip } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

/** Holding the tool button this long opens its menu instead of using the tool. */
const HOLD_MS = 400;

/**
 * Toolbar button for a group of related tools (40×28): the icon part uses the last-used tool,
 * the faint caret (or pressing and holding) opens the menu.
 * Ink fill while one of the group's tools is the current tool.
 */
export function MenuToolButton({
	label,
	toolLabel,
	shortcut,
	icon,
	selected = false,
	disabled,
	onUse,
	testId,
	children,
}: {
	/** The group, e.g. "Shapes": names the caret and the menu. */
	label: string;
	/** The last-used tool the icon part applies, e.g. "Rectangle (R)". */
	toolLabel: string;
	shortcut?: string;
	icon: ReactNode;
	selected?: boolean;
	disabled?: boolean;
	onUse: () => void;
	testId: string;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const hold = useRef<{ timer: number; opened: boolean } | null>(null);
	const release = () => {
		if (hold.current) window.clearTimeout(hold.current.timer);
	};
	const part = cn(
		"flex h-7 items-center justify-center transition-colors outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none",
		selected ? "hover:bg-primary-hover" : "hover:bg-surface-3/60",
	);
	return (
		<DropdownMenu open={open} onOpenChange={setOpen}>
			<div
				className={cn(
					"group/split flex h-7 shrink-0 items-center rounded-md transition-colors",
					disabled && "opacity-40",
					selected
						? "bg-primary text-primary-foreground"
						: open
							? "bg-surface-3 text-foreground"
							: "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
				)}
				data-testid={testId}
			>
				<Tooltip label={toolLabel.replace(/ \(.*\)$/, "")} shortcut={shortcut}>
					<button
						type="button"
						aria-label={toolLabel}
						aria-pressed={selected}
						disabled={disabled}
						className={cn(
							part,
							"w-6.5 rounded-l-md pl-0.5 [&_svg]:size-4 [&_svg]:stroke-[1.6]",
						)}
						onPointerDown={(e) => {
							if (e.button !== 0) return;
							release();
							const state = { opened: false, timer: 0 };
							state.timer = window.setTimeout(() => {
								state.opened = true;
								setOpen(true);
							}, HOLD_MS);
							hold.current = state;
						}}
						onPointerUp={release}
						onPointerLeave={release}
						onClick={() => {
							// A press long enough to open the menu doesn't also switch tools.
							if (hold.current?.opened) {
								hold.current = null;
								return;
							}
							onUse();
						}}
					>
						{icon}
					</button>
				</Tooltip>
				<DropdownMenuTrigger asChild>
					<button
						type="button"
						aria-label={label}
						disabled={disabled}
						className={cn(part, "w-3.5 rounded-r-md pr-0.5")}
					>
						<ChevronDown
							aria-hidden
							strokeWidth={1.75}
							className={cn(
								"size-2.5 transition-colors",
								selected
									? "opacity-75"
									: open
										? "text-foreground"
										: "text-faint group-hover/split:text-muted-foreground",
							)}
						/>
					</button>
				</DropdownMenuTrigger>
			</div>
			{/* Aligned with the whole button, not just the caret it opens from. */}
			<DropdownMenuContent
				align="start"
				alignOffset={-26}
				aria-label={label}
				className="w-50 rounded-lg shadow-lg"
			>
				{children}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** One tool menu row: icon, name and its single-key shortcut. */
export function ToolMenuItem({
	icon,
	label,
	shortcut,
	current = false,
	disabled,
	onSelect,
	testId,
}: {
	icon: ReactNode;
	label: string;
	shortcut?: string;
	current?: boolean;
	disabled?: boolean;
	onSelect: () => void;
	testId?: string;
}) {
	return (
		<DropdownMenuItem
			disabled={disabled}
			onSelect={onSelect}
			aria-keyshortcuts={shortcut}
			data-current={current || undefined}
			data-testid={testId}
			className={cn(
				"h-7 gap-2 rounded-sm py-0 [&_svg]:stroke-[1.6]",
				current ? "bg-surface-3 text-foreground" : "text-foreground-2",
			)}
		>
			{icon}
			<span className="flex-1">{label}</span>
			{shortcut ? (
				<span aria-hidden className="font-mono text-2xs text-faint">
					{shortcut}
				</span>
			) : null}
		</DropdownMenuItem>
	);
}
