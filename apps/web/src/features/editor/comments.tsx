import type { DeckDocument, Element, Rect, Slide } from "@slides/deck-model";
import { Check, Copy, MessageSquarePlus, Trash2, X } from "lucide-react";
import { type ReactNode, createContext, useContext, useRef, useState } from "react";
import { anchorLabel, moveAnchorBySlideDelta, pinPoint } from "~/lib/pins";
import type { CommentAnchor, CommentThreadView } from "~/lib/schemas";

/**
 * This repo's comments (data format, server fns, clipboard hand-off) wired into slider's
 * editor stage. The route owns the comment data and actions; the stage only draws pins, the
 * open thread's card and the composer, and the inspector's Comments tab shows the sidebar.
 */
export interface CommentsBridge {
	comments: CommentThreadView[];
	create: (anchors: CommentAnchor[], body: string, copyPrompt: boolean) => Promise<void>;
	move: (id: string, anchors: CommentAnchor[]) => Promise<void>;
	resolve: (id: string, resolved: boolean) => Promise<void>;
	remove: (id: string) => Promise<void>;
	copy: (id: string) => Promise<void>;
	/** The comments list for the inspector's Comments tab. */
	panel: () => ReactNode;
	/** Animation step shown on the stage, recorded with new comments when the slide has builds. */
	animation?: { step: number; timeMs: number; totalSteps: number };
}

const Ctx = createContext<CommentsBridge | null>(null);
export const CommentsBridgeProvider = Ctx.Provider;
export function useCommentsBridge(): CommentsBridge | null {
	return useContext(Ctx);
}

/** Numbered pins of the slide's open threads, in zoomed slide pixels (draggable to move). */
export function StageCommentPins({
	slide,
	zoom,
	bounds,
	openId,
	onOpen,
}: {
	slide: Slide;
	zoom: number;
	bounds: (el: Element) => Rect;
	openId: string | null;
	onOpen: (id: string | null) => void;
}) {
	const bridge = useCommentsBridge();
	const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
	const start = useRef<{ x: number; y: number; moved: boolean } | null>(null);
	if (!bridge) return null;
	const open = bridge.comments.filter(
		(c) => c.state === "open" && c.anchors.some((a) => a.slideId === slide.id),
	);
	const active = bridge.comments.find((c) => c.id === openId);
	const activeRect = active ? pinPoint(active, slide, bounds)?.rect : undefined;
	return (
		<>
			{activeRect ? (
				<div
					className="pointer-events-none absolute rounded-sm border-2 border-dashed border-brand bg-brand/8"
					style={{
						left: activeRect.x * zoom,
						top: activeRect.y * zoom,
						width: activeRect.width * zoom,
						height: activeRect.height * zoom,
					}}
				/>
			) : null}
			{open.map((c, idx) => {
				const at = pinPoint(c, slide, bounds);
				if (!at) return null;
				const dragging = drag?.id === c.id;
				const isOpen = c.id === openId;
				return (
					<button
						key={c.id}
						type="button"
						data-testid="comment-pin"
						title={`Comment #${idx + 1}: ${c.body.slice(0, 60)}`}
						onPointerDown={(e) => {
							e.stopPropagation();
							if (e.button !== 0) return;
							start.current = { x: e.clientX, y: e.clientY, moved: false };
							e.currentTarget.setPointerCapture(e.pointerId);
						}}
						onPointerMove={(e) => {
							const s = start.current;
							if (!s) return;
							const dx = e.clientX - s.x;
							const dy = e.clientY - s.y;
							if (!s.moved && Math.hypot(dx, dy) < 4) return;
							s.moved = true;
							setDrag({ id: c.id, dx, dy });
						}}
						onPointerUp={(e) => {
							e.stopPropagation();
							const s = start.current;
							start.current = null;
							if (!s?.moved || !drag) {
								setDrag(null);
								onOpen(isOpen ? null : c.id);
								return;
							}
							const primary = c.anchors[0];
							setDrag(null);
							if (!primary) return;
							const moved = moveAnchorBySlideDelta(
								primary,
								drag.dx / zoom,
								drag.dy / zoom,
								slide,
								bounds,
							);
							void bridge.move(c.id, [moved, ...c.anchors.slice(1)]);
						}}
						onDoubleClick={(e) => e.stopPropagation()}
						className={`pointer-events-auto absolute z-10 flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full font-mono text-[11px] font-semibold text-white shadow-md transition-transform hover:scale-110 ${
							c.answered ? "bg-success" : "bg-brand"
						} ${isOpen ? "ring-2 ring-white ring-offset-2 ring-offset-brand" : ""}`}
						style={{
							left: at.x * zoom + (dragging ? drag.dx : 0),
							top: at.y * zoom + (dragging ? drag.dy : 0),
						}}
					>
						{idx + 1}
					</button>
				);
			})}
		</>
	);
}

/** Clamped top-left for a floating card beside `at` inside the stage container. */
function beside(
	at: { x: number; y: number },
	container: HTMLElement | null,
	size: { width: number; height: number },
) {
	const w = container?.clientWidth ?? 1200;
	const h = container?.clientHeight ?? 800;
	const left = at.x + 16 + size.width > w - 8 ? at.x - 16 - size.width : at.x + 16;
	return {
		left: Math.max(8, Math.min(left, w - size.width - 8)),
		top: Math.max(8, Math.min(at.y - 12, h - size.height - 8)),
	};
}

/** The new-comment composer: Enter saves & copies the prompt, "Save only" keeps it local. */
export function StageCommentComposer({
	doc,
	anchors,
	initialBody,
	at,
	container,
	onClose,
}: {
	doc: DeckDocument;
	anchors: CommentAnchor[];
	initialBody?: string;
	at: { x: number; y: number };
	container: HTMLElement | null;
	onClose: () => void;
}) {
	const bridge = useCommentsBridge();
	const [body, setBody] = useState(initialBody ?? "");
	const [busy, setBusy] = useState(false);
	if (!bridge) return null;
	const label =
		anchors.length > 1
			? `${anchors.length} selected elements`
			: anchors[0]
				? anchorLabel(doc, anchors[0])
				: "Slide";
	const animation = bridge.animation;
	const post = async (copyPrompt: boolean) => {
		if (!body.trim() || busy) return;
		setBusy(true);
		try {
			const withStep = animation
				? anchors.map((a) => ({ ...a, animation: a.animation ?? animation }))
				: anchors;
			await bridge.create(withStep, body.trim(), copyPrompt);
			onClose();
		} finally {
			setBusy(false);
		}
	};
	const pos = beside(at, container, { width: 336, height: 190 });
	return (
		<form
			data-testid="comment-composer"
			onSubmit={(e) => {
				e.preventDefault();
				void post(true);
			}}
			onPointerDown={(e) => e.stopPropagation()}
			onDoubleClick={(e) => e.stopPropagation()}
			className="absolute z-40 w-84 rounded-lg border border-border-strong bg-popover p-3 shadow-lg"
			style={pos}
		>
			<div className="mb-2 flex items-center justify-between gap-2">
				<span className="flex min-w-0 items-center gap-1.5 truncate font-mono text-[11px] font-medium text-brand">
					<MessageSquarePlus className="size-3.5 shrink-0" />
					<span className="truncate">{label}</span>
					{animation ? ` · Step ${animation.step}/${animation.totalSteps}` : ""}
				</span>
				<button
					type="button"
					onClick={onClose}
					aria-label="Cancel comment"
					className="rounded p-0.5 text-muted-foreground hover:bg-surface-2"
				>
					<X className="size-3.5" />
				</button>
			</div>
			<textarea
				// oxlint-disable-next-line jsx-a11y/no-autofocus -- the composer opens to type a comment
				autoFocus
				rows={3}
				value={body}
				onChange={(e) => setBody(e.target.value)}
				onKeyDown={(e) => {
					if (e.nativeEvent.isComposing) return;
					if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
						e.preventDefault();
						void post(true);
					} else if (e.key === "Escape") {
						e.preventDefault();
						onClose();
					}
				}}
				placeholder="Feedback for your agent… (Enter saves & copies, Shift+Enter newline)"
				className="w-full resize-none rounded-md border border-input bg-surface-2 px-2.5 py-2 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-brand focus:outline-none"
			/>
			<div className="mt-2 flex items-center justify-end gap-1.5">
				<button
					type="button"
					onClick={onClose}
					className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-surface-2"
				>
					Cancel
				</button>
				<button
					type="button"
					disabled={!body.trim() || busy}
					onClick={() => void post(false)}
					className="rounded-md border border-border-strong bg-surface-2 px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-3 disabled:opacity-40"
				>
					Save only
				</button>
				<button
					type="submit"
					disabled={!body.trim() || busy}
					className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
				>
					<Copy className="size-3" /> Save &amp; copy
				</button>
			</div>
		</form>
	);
}

/** The open thread's card beside its pin: body, replies, Copy / Resolve / Delete. */
export function StageThreadCard({
	doc,
	thread,
	at,
	container,
	onClose,
}: {
	doc: DeckDocument;
	thread: CommentThreadView;
	at: { x: number; y: number };
	container: HTMLElement | null;
	onClose: () => void;
}) {
	const bridge = useCommentsBridge();
	if (!bridge) return null;
	const pos = beside(at, container, { width: 304, height: 220 });
	return (
		<div
			data-testid="comment-thread-card"
			onPointerDown={(e) => e.stopPropagation()}
			onDoubleClick={(e) => e.stopPropagation()}
			className="absolute z-30 w-76 rounded-lg border border-border-strong bg-popover p-3 text-foreground shadow-lg"
			style={pos}
		>
			<div className="mb-1.5 flex items-center justify-between gap-2">
				<div className="flex min-w-0 items-center gap-1.5">
					<span className="truncate font-mono text-[11px] text-muted-foreground">
						{thread.anchors[0] ? anchorLabel(doc, thread.anchors[0]) : "Slide"}
						{thread.anchors.length > 1 ? ` +${thread.anchors.length - 1}` : ""}
					</span>
					{thread.sent ? (
						<span className="rounded bg-brand-subtle px-1 py-0.5 font-mono text-[9px] font-semibold text-brand uppercase">
							copied
						</span>
					) : null}
					{thread.answered ? (
						<span className="rounded bg-success-subtle px-1 py-0.5 font-mono text-[9px] font-semibold text-success uppercase">
							answered
						</span>
					) : null}
				</div>
				<button
					type="button"
					aria-label="Close comment"
					onClick={onClose}
					className="rounded p-0.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
				>
					<X className="size-3.5" />
				</button>
			</div>
			<p className="whitespace-pre-wrap text-[13px] text-foreground">{thread.body}</p>
			{thread.replies.length > 0 ? (
				<div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto border-t border-border pt-2">
					{thread.replies.map((r) => (
						<div key={r.id} className="border-l-2 border-border-strong pl-2 text-xs">
							<span className="font-mono text-[10px] text-faint uppercase">
								{r.author === "agent" ? "Agent" : "You"}
							</span>
							<p className="whitespace-pre-wrap text-foreground-2">{r.body}</p>
						</div>
					))}
				</div>
			) : null}
			<div className="mt-2.5 flex items-center gap-1 border-t border-border pt-2">
				<button
					type="button"
					disabled={thread.orphaned}
					onClick={() => void bridge.copy(thread.id)}
					className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-brand hover:bg-brand-subtle disabled:opacity-40"
				>
					<Copy className="size-3" /> Copy
				</button>
				<button
					type="button"
					onClick={() => void bridge.resolve(thread.id, thread.state !== "resolved")}
					className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-foreground-2 hover:bg-surface-2"
				>
					<Check className="size-3" /> {thread.state === "resolved" ? "Reopen" : "Resolve"}
				</button>
				<button
					type="button"
					onClick={() => void bridge.remove(thread.id).then(onClose)}
					className="ml-auto inline-flex items-center rounded p-1 text-destructive hover:bg-destructive-subtle"
					title="Delete comment"
					aria-label="Delete comment"
				>
					<Trash2 className="size-3.5" />
				</button>
			</div>
		</div>
	);
}
