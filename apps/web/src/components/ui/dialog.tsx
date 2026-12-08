import { Dialog as DialogPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { X } from "lucide-react";
import { cn } from "~/lib/utils";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
	className,
	children,
	title,
	description,
	...props
}: ComponentProps<typeof DialogPrimitive.Content> & { title: string; description?: string }) {
	return (
		<DialogPrimitive.Portal>
			<DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40 data-open:animate-in data-open:fade-in-0" />
			<DialogPrimitive.Content
				className={cn(
					"fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-lg outline-none sm:p-5",
					className,
				)}
				{...props}
			>
				<DialogPrimitive.Title className="text-base font-semibold">
					{title}
				</DialogPrimitive.Title>
				{description ? (
					<DialogPrimitive.Description className="mt-1 text-[13px] text-muted-foreground">
						{description}
					</DialogPrimitive.Description>
				) : null}
				<div className="mt-4">{children}</div>
				<DialogPrimitive.Close
					className="absolute top-3 right-3 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
					aria-label="Close"
				>
					<X className="size-4" />
				</DialogPrimitive.Close>
			</DialogPrimitive.Content>
		</DialogPrimitive.Portal>
	);
}

export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
	return <div className={cn("mt-5 flex flex-wrap justify-end gap-2", className)} {...props} />;
}
