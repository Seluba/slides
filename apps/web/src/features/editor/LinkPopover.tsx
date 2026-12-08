import { isAllowedLink } from "@slides/deck-model";
import { Link2, Unlink } from "lucide-react";
import { Popover } from "radix-ui";
import { useId, useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Tooltip } from "~/components/ui/tooltip";

/**
 * Inline link editor popover for the selection toolbar. Replaces browser `window.prompt`,
 * which is jarring in the web app and unsupported in the Electron desktop shell.
 */
export function LinkPopover({
	current,
	active,
	disabled,
	buttonClassName,
	onApply,
}: {
	current: string | undefined;
	active: boolean;
	disabled: boolean;
	buttonClassName: string;
	/** Passes the validated `https://` or `mailto:` URL, or `""` to remove the link. */
	onApply: (href: string) => void;
}) {
	const inputId = useId();
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState("");
	const [error, setError] = useState<string | null>(null);

	const onOpenChange = (next: boolean) => {
		if (next) {
			setDraft(current ?? "https://");
			setError(null);
		}
		setOpen(next);
	};

	const submit = (e: React.FormEvent) => {
		e.preventDefault();
		const href = draft.trim();
		if (href && !isAllowedLink(href)) {
			setError("Links must start with https:// or mailto:");
			return;
		}
		onApply(href);
		setOpen(false);
	};

	return (
		<Popover.Root open={open} onOpenChange={onOpenChange}>
			<Tooltip label="Link">
				<Popover.Trigger asChild disabled={disabled}>
					<button
						type="button"
						aria-label="Link"
						aria-pressed={active}
						disabled={disabled}
						className={buttonClassName}
					>
						<Link2 />
					</button>
				</Popover.Trigger>
			</Tooltip>
			<Popover.Portal>
				<Popover.Content
					sideOffset={8}
					onCloseAutoFocus={(e) => e.preventDefault()}
					onPointerDown={(e) => e.stopPropagation()}
					className="z-50 w-72 rounded-lg border border-border bg-popover p-2.5 text-popover-foreground shadow-md"
					data-testid="link-popover"
				>
					<form onSubmit={submit} className="flex flex-col gap-2">
						<div className="flex flex-col gap-1">
							<label
								htmlFor={inputId}
								className="text-[11px] font-medium text-muted-foreground"
							>
								Link URL
							</label>
							<Input
								id={inputId}
								// oxlint-disable-next-line jsx-a11y/no-autofocus -- opens on explicit Link click
								autoFocus
								value={draft}
								placeholder="https://example.com"
								onChange={(e) => {
									setDraft(e.target.value);
									setError(null);
								}}
								className="h-7 text-xs"
							/>
						</div>
						{error ? (
							<p role="alert" className="text-xs text-destructive">
								{error}
							</p>
						) : null}
						<div className="flex items-center justify-end gap-1.5">
							{current ? (
								<Button
									type="button"
									size="sm"
									variant="ghost"
									onClick={() => {
										onApply("");
										setOpen(false);
									}}
									className="mr-auto text-muted-foreground"
								>
									<Unlink /> Remove
								</Button>
							) : null}
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => setOpen(false)}
							>
								Cancel
							</Button>
							<Button type="submit" size="sm" variant="primary">
								Apply
							</Button>
						</div>
					</form>
				</Popover.Content>
			</Popover.Portal>
		</Popover.Root>
	);
}
