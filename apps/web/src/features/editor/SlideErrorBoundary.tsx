import { Component, type ReactNode } from "react";

/**
 * Keeps one slide that fails to render from taking down the editor (Claude Slides' held slide):
 * the slide shows a notice instead, with "Ask your agent to fix" when the chat is available. It
 * retries whenever `resetKey` changes, i.e. when the slide itself changes.
 */
export class SlideErrorBoundary extends Component<
	{
		resetKey: unknown;
		/** Short form for thumbnails: no text, just a marked tile. */
		compact?: boolean;
		onAskFix?: (message: string) => void;
		children: ReactNode;
	},
	{ error: Error | null; key: unknown }
> {
	state = { error: null as Error | null, key: this.props.resetKey };

	static getDerivedStateFromError(error: Error) {
		return { error };
	}

	static getDerivedStateFromProps(
		props: { resetKey: unknown },
		state: { error: Error | null; key: unknown },
	) {
		return props.resetKey === state.key ? null : { error: null, key: props.resetKey };
	}

	render() {
		const { error } = this.state;
		if (!error) return this.props.children;
		if (this.props.compact)
			return (
				<div
					className="flex h-full w-full items-center justify-center bg-warning-subtle text-[10px] text-muted-foreground"
					data-testid="slide-render-error"
				>
					!
				</div>
			);
		return (
			<div
				role="alert"
				className="flex h-full w-full flex-col items-center justify-center gap-4 bg-surface-2 p-16 text-center"
				data-testid="slide-render-error"
			>
				<p className="text-4xl text-foreground">This slide can't be shown right now.</p>
				<p className="max-w-[1200px] font-mono text-2xl text-muted-foreground">
					{error.message.slice(0, 200)}
				</p>
				{this.props.onAskFix ? (
					<button
						type="button"
						onClick={() => this.props.onAskFix?.(error.message.slice(0, 300))}
						className="rounded-xl border border-border bg-background px-8 py-4 text-3xl text-foreground hover:bg-accent"
						data-testid="slide-ask-fix"
					>
						Ask your agent to fix
					</button>
				) : null}
			</div>
		);
	}
}
