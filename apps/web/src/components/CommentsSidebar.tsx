import type { DeckDocument } from "@slides/deck-model";
import {
	AlertTriangle,
	Check,
	Copy,
	MessageSquare,
	Pencil,
	RotateCcw,
	Send,
	Trash2,
} from "lucide-react";
import { useState } from "react";
import { anchorLabel } from "~/lib/pins";
import type { CommentThreadView } from "~/lib/schemas";

export function CommentsSidebar({
	doc,
	activeSlideId,
	comments,
	openCommentId,
	onJumpToComment,
	onReply,
	onEdit,
	onResolve,
	onDelete,
	onResendOne,
	onCopyOne,
	onSendSlide,
	onSendAll,
	onCopyAll,
	onStartCommentMode,
}: {
	doc: DeckDocument;
	activeSlideId: string;
	comments: CommentThreadView[];
	openCommentId: string | null;
	onJumpToComment: (thread: CommentThreadView) => void;
	onReply: (id: string, body: string, sendToAgent: boolean) => Promise<void>;
	onEdit: (id: string, body: string, commentVersion: number) => Promise<void>;
	onResolve: (id: string, resolved: boolean) => Promise<void>;
	onDelete: (id: string) => Promise<void>;
	onResendOne: (id: string) => Promise<void>;
	onCopyOne: (id: string) => Promise<void>;
	onSendSlide: () => Promise<void>;
	onSendAll: () => Promise<void>;
	onCopyAll: () => Promise<void>;
	onStartCommentMode: () => void;
}) {
	const [filter, setFilter] = useState<"slide" | "all">("slide");
	const [showResolved, setShowResolved] = useState(false);

	const openAll = comments.filter((c) => c.state === "open");
	const sendableAll = openAll.filter((c) => !c.orphaned);
	const openOnSlide = openAll.filter((c) =>
		c.anchors.some((a) => a.slideId === activeSlideId),
	);
	const sendableOnSlide = openOnSlide.filter((c) => !c.orphaned);
	const resolvedCount = comments.length - openAll.length;

	const visible = comments.filter(
		(c) =>
			(filter === "all" || c.anchors.some((a) => a.slideId === activeSlideId)) &&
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
							Press{" "}
							<kbd className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-[10px]">
								C
							</kbd>{" "}
							to click an element, drop a pin, or drag a region. Press Enter in the composer to post and copy the prompt for your agent.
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
							onEdit={onEdit}
							onResolve={onResolve}
							onDelete={onDelete}
							onResend={() => onResendOne(t.id)}
							onCopy={() => onCopyOne(t.id)}
						/>
					))
				)}
			</div>

			{/* Sticky Hand-off Footer (§16.9 & §13.1: Send all N + Copy button, no ⌘⇧C) */}
			<div className="space-y-1.5 border-t border-border bg-surface-2/60 p-2.5">
				{sendableOnSlide.length > 0 && sendableAll.length > sendableOnSlide.length ? (
					<button
						type="button"
						onClick={() => void onSendSlide()}
						className="flex w-full items-center justify-center gap-1.5 rounded-md border border-border-strong bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-2"
					>
						<Send className="size-3.5" />
						Send slide comments ({sendableOnSlide.length})
					</button>
				) : null}
				<div className="flex items-center gap-1.5">
					<button
						type="button"
						disabled={sendableAll.length === 0}
						onClick={() => void onSendAll()}
						className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground shadow-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
					>
						<Send className="size-3.5" />
						Send all {sendableAll.length}
					</button>
					<button
						type="button"
						disabled={sendableAll.length === 0}
						onClick={() => void onCopyAll()}
						title="Copy formatted comments without recording a submission"
						className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-background px-2.5 py-2 text-xs font-medium text-foreground hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40"
					>
						<Copy className="size-3.5" /> Copy
					</button>
				</div>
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
	onEdit,
	onResolve,
	onDelete,
	onResend,
	onCopy,
}: {
	index: number;
	thread: CommentThreadView;
	doc: DeckDocument;
	active: boolean;
	showSlideBadge: boolean;
	onJump: () => void;
	onReply: (id: string, body: string, sendToAgent: boolean) => Promise<void>;
	onEdit: (id: string, body: string, commentVersion: number) => Promise<void>;
	onResolve: (id: string, resolved: boolean) => Promise<void>;
	onDelete: (id: string) => Promise<void>;
	onResend: () => Promise<void>;
	onCopy: () => Promise<void>;
}) {
	const [reply, setReply] = useState("");
	const [busy, setBusy] = useState(false);
	const [editing, setEditing] = useState(false);
	const [editDraft, setEditDraft] = useState(thread.body);

	const primaryAnchor = thread.anchors[0];
	const slideIdx = primaryAnchor ? doc.slideOrder.indexOf(primaryAnchor.slideId) : -1;
	const targetLabel = primaryAnchor
		? `${anchorLabel(doc, primaryAnchor)}${thread.anchors.length > 1 ? ` +${thread.anchors.length - 1}` : ""}`
		: "Slide";

	const handleReply = async (sendToAgent: boolean) => {
		if (!reply.trim() || busy) return;
		setBusy(true);
		try {
			await onReply(thread.id, reply.trim(), sendToAgent);
			// Lesson A40: clear reply box only after server accepts
			setReply("");
		} finally {
			setBusy(false);
		}
	};

	const handleSaveEdit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!editDraft.trim() || busy) return;
		setBusy(true);
		try {
			await onEdit(thread.id, editDraft.trim(), thread.commentVersion);
			setEditing(false);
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
			<header className="mb-1.5 flex items-center gap-1.5">
				<button
					type="button"
					onClick={onJump}
					className={`flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-semibold text-white ${
						thread.state === "resolved"
							? "bg-faint"
							: thread.answered
								? "bg-success"
								: "bg-brand"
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
				{thread.orphaned ? (
					<span
						title="Target slide or element no longer exists; cannot be sent"
						className="inline-flex shrink-0 items-center gap-0.5 rounded bg-warning-subtle px-1 py-0.5 font-mono text-[9px] font-semibold text-warning uppercase"
					>
						<AlertTriangle className="size-2.5" /> orphan
					</span>
				) : null}
				{thread.sent ? (
					<span className="shrink-0 rounded bg-brand-subtle px-1 py-0.5 font-mono text-[9px] font-semibold text-brand uppercase">
						sent
					</span>
				) : null}
				{thread.answered ? (
					<span className="shrink-0 rounded bg-success-subtle px-1 py-0.5 font-mono text-[9px] font-semibold text-success uppercase">
						answered
					</span>
				) : null}
			</header>

			{primaryAnchor?.animation ? (
				<div className="mb-1 font-mono text-[10px] text-muted-foreground">
					Step {primaryAnchor.animation.step}
					{primaryAnchor.animation.totalSteps
						? `/${primaryAnchor.animation.totalSteps}`
						: ""}{" "}
					· {primaryAnchor.animation.timeMs}ms
				</div>
			) : null}

			{editing ? (
				<form onSubmit={handleSaveEdit} className="space-y-1.5">
					<textarea
						autoFocus
						rows={2}
						value={editDraft}
						onChange={(e) => setEditDraft(e.target.value)}
						className="w-full resize-none rounded border border-input bg-surface-2 px-2 py-1 text-xs text-foreground focus:border-brand focus:outline-none"
					/>
					<div className="flex items-center justify-end gap-1">
						<button
							type="button"
							onClick={() => {
								setEditing(false);
								setEditDraft(thread.body);
							}}
							className="rounded px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-surface-2"
						>
							Cancel
						</button>
						<button
							type="submit"
							disabled={busy || !editDraft.trim()}
							className="rounded bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground"
						>
							Save
						</button>
					</div>
				</form>
			) : (
				<p className="whitespace-pre-wrap text-[13px] text-foreground">{thread.body}</p>
			)}

			{thread.replies.map((r) => (
				<div
					key={r.id}
					className={`mt-1.5 border-l-2 pl-2 text-xs ${
						r.author === "agent" ? "border-success" : "border-border-strong"
					}`}
				>
					<span className="font-mono text-[10px] text-faint uppercase">
						{r.author === "agent" ? "Agent" : "You"}
					</span>
					<p className="whitespace-pre-wrap text-foreground-2">{r.body}</p>
				</div>
			))}

			<form
				onSubmit={(e) => {
					e.preventDefault();
					void handleReply(true);
				}}
				className="mt-2 flex items-center gap-1"
			>
				<input
					type="text"
					value={reply}
					onChange={(e) => setReply(e.target.value)}
					placeholder={
						thread.state === "resolved"
							? "Reply to reopen…"
							: "Reply (Enter sends & copies)…"
					}
					className="min-w-0 flex-1 rounded border border-input bg-surface-2 px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground focus:border-brand focus:outline-none"
				/>
				{reply.trim() ? (
					<button
						type="submit"
						disabled={busy}
						className="rounded bg-primary p-1.5 text-primary-foreground hover:opacity-90"
						title="Reply & copy"
					>
						<Send className="size-3" />
					</button>
				) : null}
			</form>

			<div className="mt-1.5 flex items-center gap-1">
				<button
					type="button"
					disabled={thread.orphaned}
					onClick={() => void onResend()}
					className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-brand hover:bg-brand-subtle disabled:opacity-40"
				>
					<Send className="size-3" /> Resend
				</button>
				<button
					type="button"
					disabled={thread.orphaned}
					onClick={() => void onCopy()}
					className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-40"
				>
					<Copy className="size-3" /> Copy
				</button>
				<button
					type="button"
					onClick={() => {
						setEditDraft(thread.body);
						setEditing((v) => !v);
					}}
					className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-surface-2 hover:text-foreground"
					title="Edit comment"
				>
					<Pencil className="size-3" />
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
