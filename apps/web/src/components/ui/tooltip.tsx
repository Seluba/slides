import { Tooltip as Primitive } from "radix-ui";
import type { ReactNode } from "react";

/** App-wide provider: a short delay, and instant hand-off between neighbouring triggers. */
export function TooltipProvider({ children }: { children: ReactNode }) {
	return (
		<Primitive.Provider delayDuration={400} skipDelayDuration={200}>
			{children}
		</Primitive.Provider>
	);
}

/**
 * Hover/focus label for icon-only controls (DESIGN_SYSTEM "Icons"): `popover` surface, 1px
 * border, `shadow-md`, 12px text with an optional mono shortcut hint.
 */
export function Tooltip({
	label,
	shortcut,
	side = "bottom",
	children,
}: {
	label: ReactNode;
	shortcut?: string;
	side?: "top" | "bottom" | "left" | "right";
	children: ReactNode;
}) {
	return (
		<Primitive.Root>
			<Primitive.Trigger asChild>{children}</Primitive.Trigger>
			<Primitive.Portal>
				<Primitive.Content
					side={side}
					sideOffset={6}
					collisionPadding={8}
					className="z-50 flex items-center gap-2 rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md select-none"
				>
					{label}
					{shortcut ? (
						<kbd className="rounded-xs border border-border bg-surface-2 px-1 font-mono text-2xs text-muted-foreground">
							{shortcut}
						</kbd>
					) : null}
				</Primitive.Content>
			</Primitive.Portal>
		</Primitive.Root>
	);
}
