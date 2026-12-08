import { type VariantProps, cva } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";

/**
 * Ink-on-paper button per docs/DESIGN_SYSTEM.md: 1px borders, no shadows, no
 * gradients, no accent edges. The blue accent is reserved for focus rings.
 */
const buttonVariants = cva(
	"inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border text-[13px] font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
	{
		variants: {
			variant: {
				primary: "border-primary bg-primary text-primary-foreground hover:bg-primary-hover",
				secondary: "border-border bg-background text-foreground hover:bg-accent",
				ghost: "border-transparent bg-transparent text-foreground hover:bg-accent",
				destructive: "border-destructive bg-destructive text-white hover:opacity-90",
				link: "border-transparent bg-transparent text-brand underline-offset-4 hover:underline",
			},
			size: {
				sm: "h-7 px-2.5",
				md: "h-8 px-3",
				"icon-sm": "size-7",
			},
		},
		defaultVariants: { variant: "secondary", size: "md" },
	},
);

export interface ButtonProps
	extends ComponentProps<"button">, VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
	return (
		<button
			type={type}
			data-slot="button"
			className={cn(buttonVariants({ variant, size }), className)}
			{...props}
		/>
	);
}

export { buttonVariants };
