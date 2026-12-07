import { type DeckDocument, SLIDE_HEIGHT, SLIDE_WIDTH } from "@slides/deck-model";
import type { CommentThread } from "@slides/deck-store";
import { Check, ClipboardCopy, Copy, MessageSquare, RotateCcw, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { describeElement } from "./SlideStage";

export function CommentsSidebar({
	doc,
	activeSlideId,
	comments,
	openCommentId,
	onJumpToComment,
	onReply,
	onResolve,
	onDelete,
	onCopyOne,
	onCopySlide,
	onCopyAll,
	onStartCommentMode,
}: {
	doc: DeckDocument;
	activeSlideId: string;
	comments: CommentThread[];
	openCommentId: string | null;
	onJumpToComment: (thread: CommentThread) => void;
	onReply: (id: string, body: string) => Promise<void>;
	onResolve: (id: string, resolved: boolean) => Promise<void>;
	onDelete: (id: string) => Promise<void>;
	onCopyOne: (id: string) => Promise<void>;
	onCopySlide: () => Promise<void>;
	onCopyAll: () => Promise<void>;
	onStartCommentMode: () => void;
}) {
	const [filter, setFilter] = useState<"slide" | "all">("slide");
	const [showResolved, setShowResolved] = useState(false);

	const openAll = comments.filter((c) => c.state === "open");
	const openOnSlide = openAll.filter((c) => c.anchor.slideId === activeSlideId);
	const resolvedCount = comments.length - openAll.length;

	const visible = comments.filter(
		(c) =>
			(filter === "all" || c.anchor.slideId === activeSlideId) &&
			(showResolved || c.state === "open"),
	);

	return (
		<aside className="flex w-80 shrink-0 flex-col border-l border-border bg-background">
			<div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
				<div className="inline-flex rounded-md bg-surface-2 p-0.5 text-xs">
					<button
						type="button"
						onClick={() => setFilter("slide")}
						className={`rounded px-2.5 py-1 font-medium transition-colors ${
							filter === "slide"
								? "bg-background text-foreground shadow-sm"
								: "text-muted-foreground hover:text-foreground"
						}`}
					>
						This slide ({openOnSlide.length})
					</button>
					<button
						type="button"
						onClick={() => setFilter("all")}
						className={`rounded px-2.5 py-1 font-medium transition-colors ${
							filter === "all"
								? "bg-background text-foreground shadow-sm"
								: "text-muted-foreground hover:text-foreground"
						}`}
					>
						All ({openAll.length})
					</button>
				</div>
				{resolvedCount > 0 ? (
					<button
						type="button"
						onClick={() => setShowResolved((v) => !v)}
						className="text-[11px] text-muted-foreground hover:text-foreground"
					>
						{showResolved ? "Hide resolved" : `${resolvedCount} resolved`}
					</button>
				) : null}
			</div>

			<div className="flex-1 overflow-y-auto">
				{visible.length === 0 ? (
					<div className="flex flex-col items-start gap-2.5 p-4 text-muted-foreground">
						<div className="flex items-center gap-2 text-foreground">
							<MessageSquare className="size-4 text-muted-foreground" />
							<span className="text-xs font-medium">
								No {showResolved ? "" : "open "}comments{" "}
								{filter === "slide" ? "on this slide" : "in this deck"}
							</span>
						</div>
						<p className="text-xs leading-relaxed">
							Press <kbd className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-[10px]">C</kbd>{" "}
							to click an element, drop a pin, or drag a box. Then copy comments straight to your clipboard for your coding agent.
						</p>
						<button
							type="button"
							onClick={onStartCommentMode}
							className="mt-1 rounded-md border border-border-strong bg-surface-2 px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-3"
						>
							Add comment
						</button>
					</div>
				) : (
					visible.map((t, i) => (
						<CommentCard
							key={t.id}
							index={i + 1}
							thread={t}
							doc={doc}
							active={t.id === openCommentId}
							showSlideBadge={filter === "all"}
							onJump={() => onJumpToComment(t)}
							onReply={onReply}
							onResolve={onResolve}
							onDelete={onDelete}
							onCopy={() => onCopyOne(t.id)}
						/>
					))
				)}
			</div>

			{/* Sticky Clipboard Export Footer */}
			<div className="space-y-1.5 border-t border-border bg-surface-2/60 p-2.5">
				{openOnSlide.length > 0 && openAll.length > openOnSlide.length ? (
					<button
						type="button"
						onClick={() => void onCopySlide()}
						className="flex w-full items-center justify-center gap-1.5 rounded-md border border-border-strong bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-2"
					>
						<Copy className="size-3.5" />
						Copy slide comments ({openOnSlide.length})
					</button>
				) : null}
				<button
					type="button"
					disabled={openAll.length === 0}
					onClick={() => void onCopyAll()}
					className="flex w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground shadow-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
				>
					<ClipboardCopy className="size-3.5" />
					Copy all open comments ({openAll.length})
					<kbd className="ml-auto rounded bg-white/15 px-1 py-0.5 font-mono text-[10px]">
						⌘⇧C
					</kbd>
				</button>
			</div>
		</aside>
	);
}

function CommentCard({
	index,
	thread,
	doc,
	active,
	showSlideBadge,
	onJump,
	onReply,
	onResolve,
	onDelete,
	onCopy,
}: {
	index: number;
	thread: CommentThread;
	doc: DeckDocument;
	active: boolean;
	showSlideBadge: boolean;
	onJump: () => void;
	onReply: (id: string, body: string) => Promise<void>;
	onResolve: (id: string, resolved: boolean) => Promise<void>;
	onDelete: (id: string) => Promise<void>;
	onCopy: () => Promise<void>;
}) {
	const [reply, setReply] = useState("");
	const [busy, setBusy] = useState(false);

	const slideIdx = doc.slideOrder.indexOf(thread.anchor.slideId);
	const slide = doc.slides[thread.anchor.slideId];
	let targetLabel = "Slide";
	if (thread.anchor.kind === "element") {
		targetLabel = describeElement(slide?.elements[thread.anchor.elementId]);
	} else if (thread.anchor.kind === "region") {
		const r = thread.anchor.rect;
		if (r.width > 0 && r.height > 0) {
			targetLabel = `Region ${Math.round(r.width * SLIDE_WIDTH)}×${Math.round(r.height * SLIDE_HEIGHT)}`;
		} else {
			targetLabel = `Pin (${Math.round(r.x * SLIDE_WIDTH)}, ${Math.round(r.y * SLIDE_HEIGHT)})`;
		}
	}

	const handleReply = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!reply.trim() || busy) return;
		setBusy(true);
		try {
			await onReply(thread.id, reply.trim());
			setReply("");
		} finally {
			setBusy(false);
		}
	};

	return (
		<article
			className={`border-b border-border px-3 py-2.5 transition-colors ${
				thread.state === "resolved" ? "opacity-65" : ""
			} ${active ? "bg-brand-subtle/40" : "hover:bg-surface-2/40"}`}
		>
			<header className="mb-1.5 flex items-center gap-2">
				<button
					type="button"
					onClick={onJump}
					className={`flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-semibold text-white ${
						thread.state === "resolved" ? "bg-faint" : "bg-brand"
					}`}
					title="Jump to pin"
				>
					{thread.state === "resolved" ? <Check className="size-3" /> : index}
				</button>
				<button
					type="button"
					onClick={onJump}
					className="min-w-0 flex-1 truncate text-left font-mono text-[11px] text-muted-foreground hover:text-foreground"
				>
					{showSlideBadge && slideIdx >= 0 ? `S${slideIdx + 1} · ` : ""}
					{targetLabel}
				</button>
				{thread.anchor.animation ? (
					<span className="shrink-0 rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-foreground-2">
						Step {thread.anchor.animation.step}/{thread.anchor.animation.totalSteps}
					</span>
				) : null}
			</header>

			<p className="whitespace-pre-wrap text-[13px] text-foreground">{thread.body}</p>

			{thread.replies.map((r) => (
				<div
					key={r.id}
					className={`mt-1.5 border-l-2 pl-2 text-xs ${
						r.author === "agent" ? "border-brand" : "border-border-strong"
					}`}
				>
					<span className="font-mono text-[10px] text-faint uppercase">
						{r.author === "agent" ? "Agent" : "You"}
					</span>
					<p className="whitespace-pre-wrap text-foreground-2">{r.body}</p>
				</div>
			))}

			<form onSubmit={handleReply} className="mt-2 flex items-center gap-1">
				<input
					type="text"
					value={reply}
					onChange={(e) => setReply(e.target.value)}
					placeholder="Add follow-up…"
					className="min-w-0 flex-1 rounded border border-input bg-surface-2 px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground focus:border-brand focus:outline-none"
				/>
				{reply.trim() ? (
					<button
						type="submit"
						disabled={busy}
						className="rounded bg-primary p-1.5 text-primary-foreground hover:opacity-90"
						title="Send reply"
					>
						<Send className="size-3" />
					</button>
				) : null}
			</form>

			<div className="mt-1.5 flex items-center gap-1">
				<button
					type="button"
					onClick={() => void onCopy()}
					className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-brand hover:bg-brand-subtle"
				>
					<Copy className="size-3" /> Copy
				</button>
				<button
					type="button"
					onClick={() => void onResolve(thread.id, thread.state !== "resolved")}
					className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-surface-2 hover:text-foreground"
				>
					{thread.state === "resolved" ? (
						<>
							<RotateCcw className="size-3" /> Reopen
						</>
					) : (
						<>
							<Check className="size-3" /> Resolve
						</>
					)}
				</button>
				<button
					type="button"
					onClick={() => void onDelete(thread.id)}
					className="ml-auto rounded p-1 text-muted-foreground hover:bg-destructive-subtle hover:text-destructive"
					title="Delete comment"
				>
					<Trash2 className="size-3" />
				</button>
			</div>
		</article>
	);
}
