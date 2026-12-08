import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";

/** Keyboard hint: mono 11px on `surface-2`, 1px border, radius xs. */
export function Kbd({ className, ...props }: ComponentProps<"kbd">) {
	return (
		<kbd
			className={cn(
				"inline-flex items-center rounded-xs border border-border bg-surface-2 px-1.25 py-0.5 font-mono text-2xs leading-none text-muted-foreground",
				className,
			)}
			{...props}
		/>
	);
}
