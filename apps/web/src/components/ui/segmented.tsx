import type { ReactNode } from "react";
import { cn } from "~/lib/utils";

interface SegmentedOption<T extends string> {
	value: T;
	label: string;
	icon?: ReactNode;
	testId?: string;
}

interface SegmentedProps<T extends string> {
	value: T;
	onChange: (value: T) => void;
	options: ReadonlyArray<SegmentedOption<T>>;
	"aria-label": string;
	className?: string;
}

/** Segmented control: a single-selection radio group styled as joined buttons. */
export function Segmented<T extends string>({
	value,
	onChange,
	options,
	className,
	...rest
}: SegmentedProps<T>) {
	return (
		<div
			role="radiogroup"
			aria-label={rest["aria-label"]}
			className={cn(
				"inline-flex h-8 max-w-full items-stretch rounded-md border border-border bg-surface-2 p-0.5",
				className,
			)}
		>
			{options.map((option) => {
				const selected = option.value === value;
				return (
					<button
						key={option.value}
						type="button"
						// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ARIA radio-group pattern on styled buttons
						role="radio"
						aria-checked={selected}
						onClick={() => onChange(option.value)}
						data-testid={option.testId}
						className={cn(
							"inline-flex shrink-0 items-center gap-1.5 rounded-[4px] px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5",
							selected
								? "bg-background text-foreground shadow-none ring-1 ring-border"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{option.icon}
						<span>{option.label}</span>
					</button>
				);
			})}
		</div>
	);
}
