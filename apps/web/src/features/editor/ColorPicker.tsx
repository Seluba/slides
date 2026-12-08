import { type PaintColor, resolveColor } from "@slides/deck-model";
import { Popover } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "~/lib/utils";
import { useEditor } from "./core/EditorContext";
import { THEME_SWATCHES } from "./core/properties";

/**
 * Theme-token swatches plus a custom hex picker inside a popover. Shared by the floating
 * selection toolbar and the inspector so both surfaces can bind colours to theme tokens.
 */
export function ColorPopover({
	label,
	value,
	disabled,
	onPick,
	children,
}: {
	label: string;
	value: PaintColor;
	disabled?: boolean;
	/** `scrub` marks the custom picker's continuous input; swatch clicks are discrete steps. */
	onPick: (color: PaintColor, scrub?: boolean) => void;
	children: ReactNode;
}) {
	const colors = useEditor((s) => s.doc.theme.colors);
	const hex = resolveColor({ colors }, value);
	return (
		<Popover.Root>
			<Popover.Trigger asChild disabled={disabled}>
				{children}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Content
					sideOffset={8}
					onOpenAutoFocus={(e) => e.preventDefault()}
					onCloseAutoFocus={(e) => e.preventDefault()}
					className="z-50 w-48 rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-md"
				>
					<div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
						Theme
					</div>
					<div className="mb-2 flex flex-wrap gap-1.5">
						{THEME_SWATCHES.map((token) => (
							<Popover.Close asChild key={token}>
								<button
									type="button"
									title={token}
									aria-label={`Theme color ${token}`}
									className={cn(
										"size-6 rounded-md border border-border",
										"token" in value &&
											value.token === token &&
											"ring-2 ring-ring ring-offset-1",
									)}
									style={{ background: colors[token] }}
									onClick={() => onPick({ token, fallback: colors[token] })}
								/>
							</Popover.Close>
						))}
					</div>
					<label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
						Custom
						<input
							type="color"
							aria-label={`Custom ${label.toLowerCase()}`}
							value={hex.slice(0, 7)}
							onChange={(e) => onPick({ value: e.target.value }, true)}
							className="h-6 w-10 cursor-pointer rounded border border-border bg-transparent p-0"
						/>
					</label>
				</Popover.Content>
			</Popover.Portal>
		</Popover.Root>
	);
}
