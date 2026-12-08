import { DropdownMenu as Primitive } from "radix-ui";
import { Check } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";

export const DropdownMenu = Primitive.Root;
export const DropdownMenuTrigger = Primitive.Trigger;
export const DropdownMenuRadioGroup = Primitive.RadioGroup;

export function DropdownMenuContent({
	className,
	sideOffset = 4,
	...props
}: ComponentProps<typeof Primitive.Content>) {
	return (
		<Primitive.Portal>
			<Primitive.Content
				sideOffset={sideOffset}
				className={cn(
					"z-50 max-h-(--radix-dropdown-menu-content-available-height) max-w-[calc(100vw-1rem)] min-w-40 overflow-y-auto rounded-md border border-border bg-popover p-1 text-[13px] text-popover-foreground shadow-md outline-none",
					className,
				)}
				{...props}
			/>
		</Primitive.Portal>
	);
}

export function DropdownMenuItem({
	className,
	destructive,
	...props
}: ComponentProps<typeof Primitive.Item> & { destructive?: boolean }) {
	return (
		<Primitive.Item
			className={cn(
				"flex cursor-default items-center gap-2 rounded-[4px] px-2 py-1.5 outline-none select-none data-disabled:opacity-50 data-highlighted:bg-accent [&_svg]:size-3.5 [&_svg]:text-muted-foreground",
				destructive && "text-destructive data-highlighted:bg-destructive-subtle",
				className,
			)}
			{...props}
		/>
	);
}

export function DropdownMenuSeparator({
	className,
	...props
}: ComponentProps<typeof Primitive.Separator>) {
	return <Primitive.Separator className={cn("my-1 h-px bg-border", className)} {...props} />;
}

export function DropdownMenuRadioItem({
	className,
	children,
	...props
}: ComponentProps<typeof Primitive.RadioItem>) {
	return (
		<Primitive.RadioItem
			className={cn(
				"relative flex cursor-default items-center rounded-sm py-1.5 pr-2 pl-7 outline-none select-none data-disabled:opacity-50 data-highlighted:bg-accent",
				className,
			)}
			{...props}
		>
			<Primitive.ItemIndicator className="absolute left-2">
				<Check aria-hidden className="size-3.5" />
			</Primitive.ItemIndicator>
			{children}
		</Primitive.RadioItem>
	);
}

export function DropdownMenuLabel({ className, ...props }: ComponentProps<typeof Primitive.Label>) {
	return (
		<Primitive.Label
			className={cn("px-2 py-1 text-xs text-muted-foreground", className)}
			{...props}
		/>
	);
}
