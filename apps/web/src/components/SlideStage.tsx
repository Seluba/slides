import {
	type DeckDocument,
	type Element,
	type Rect,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
} from "@slides/deck-model";
import {
	Check,
	Copy,
	MessageSquarePlus,
	Send,
	Trash2,
	X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	MIN_REGION_SLIDE_PX,
	anchorLabel,
	elementLabel,
	moveAnchorBySlideDelta,
	normalizeElementPin,
	pinPoint,
	resolveElementBounds,
} from "~/lib/pins";
import type { ActiveEffect } from "~/lib/playback";
import type { CommentAnchor, CommentThreadView } from "~/lib/schemas";
import { FittedSlide } from "./FittedSlide";

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export interface DraftComment {
	anchors: CommentAnchor[];
	pinX: number; // screen px relative to fitted slide
	pinY: number;
	label: string;
}

export function SlideStage({
	doc,
	slideId,
	step,
	totalSteps,
	effect,
	animate,
	assetUrl,
	commentMode,
	selection,
	onChangeSelection,
	comments,
	openCommentId,
	draft,
	onDraftChange,
	onSelectComment,
	onCreateComment,
	onMoveComment,
	onResolveComment,
	onDeleteComment,
	onResendComment,
	onCopyComment,
	onCommentOnSelection,
	onExitCommentMode,
}: {
	doc: DeckDocument;
	slideId: string;
	step: number;
	totalSteps: number;
	effect: ActiveEffect | null;
	animate: boolean;
	assetUrl: (assetId: string) => string | null;
	commentMode: boolean;
	selection: string[];
	onChangeSelection: (ids: string[]) => void;
	comments: CommentThreadView[];
	openCommentId: string | null;
	draft: DraftComment | null;
	onDraftChange: (draft: DraftComment | null) => void;
	onSelectComment: (id: string | null) => void;
	onCreateComment: (anchors: CommentAnchor[], body: string, sendToAgent: boolean) => Promise<void>;
	onMoveComment: (id: string, anchors: CommentAnchor[]) => Promise<void>;
	onResolveComment: (id: string, resolved: boolean) => Promise<void>;
	onDeleteComment: (id: string) => Promise<void>;
	onResendComment: (id: string) => Promise<void>;
	onCopyComment: (id: string) => Promise<void>;
	onCommentOnSelection: () => void;
	onExitCommentMode: () => void;
}) {
	const stageWrapRef = useRef<HTMLDivElement>(null);
	const [slideBox, setSlideBox] = useState({ width: 0, height: 0, scale: 0 });
	const [draftBody, setDraftBody] = useState("");
	const [submitting, setSubmitting] = useState(false);

	const [drawRect, setDrawRect] = useState<{
		x0: number;
		y0: number;
		x1: number;
		y1: number;
		elementId?: string;
	} | null>(null);
	const [hoveredEl, setHoveredEl] = useState<{
		id: string;
		rect: { left: number; top: number; width: number; height: number };
		label: string;
	} | null>(null);
	const [pinDrag, setPinDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
	const pinStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
	const [pinCoords, setPinCoords] = useState<
		Record<
			string,
			{
				x: number;
				y: number;
				orphan: boolean;
				rect?: { x: number; y: number; w: number; h: number };
			}
		>
	>({});
	const [selectionRects, setSelectionRects] = useState<
		Array<{ id: string; left: number; top: number; width: number; height: number }>
	>([]);

	const slide = doc.slides[slideId];
	const slideComments = comments.filter((c) =>
		c.anchors.some((a) => a.slideId === slideId),
	);

	const measureDomBounds = useCallback(
		(elementId: string): Rect | null => {
			const fitted = stageWrapRef.current?.querySelector<HTMLElement>(
				'[data-testid="fitted-slide"]',
			);
			if (!fitted || slideBox.scale <= 0) return null;
			const node = fitted.querySelector<HTMLElement>(
				`[data-id="${CSS.escape(elementId)}"]`,
			);
			if (!node) return null;
			const fRect = fitted.getBoundingClientRect();
			const nRect = node.getBoundingClientRect();
			return {
				x: (nRect.left - fRect.left) / slideBox.scale,
				y: (nRect.top - fRect.top) / slideBox.scale,
				width: nRect.width / slideBox.scale,
				height: nRect.height / slideBox.scale,
			};
		},
		[slideBox.scale],
	);

	const elementBounds = useCallback(
		(el: Element): Rect => resolveElementBounds(el, measureDomBounds),
		[measureDomBounds],
	);

	const recomputeOverlays = useCallback(() => {
		if (!slide || slideBox.scale <= 0) return;
		const scale = slideBox.scale;
		const nextPins: typeof pinCoords = {};
		for (const c of slideComments) {
			const pt = pinPoint(c, slide, elementBounds);
			if (!pt) continue;
			nextPins[c.id] = {
				x: pt.x * scale,
				y: pt.y * scale,
				orphan: pt.orphan,
				...(pt.rect
					? {
							rect: {
								x: pt.rect.x * scale,
								y: pt.rect.y * scale,
								w: pt.rect.width * scale,
								h: pt.rect.height * scale,
							},
						}
					: {}),
			};
		}
		setPinCoords(nextPins);

		const nextSel: typeof selectionRects = [];
		for (const elId of selection) {
			const el = slide.elements[elId];
			if (!el) continue;
			const b = elementBounds(el);
			nextSel.push({
				id: elId,
				left: b.x * scale,
				top: b.y * scale,
				width: b.width * scale,
				height: b.height * scale,
			});
		}
		setSelectionRects(nextSel);
	}, [slide, slideBox.scale, slideComments, selection, elementBounds]);

	useEffect(() => {
		const id = requestAnimationFrame(recomputeOverlays);
		return () => cancelAnimationFrame(id);
	}, [recomputeOverlays, slideId, doc, step]);

	useEffect(() => {
		setDraftBody("");
		setHoveredEl(null);
	}, [slideId]);

	const getSlideRelativePoint = (clientX: number, clientY: number) => {
		const fitted = stageWrapRef.current?.querySelector<HTMLElement>(
			'[data-testid="fitted-slide"]',
		);
		if (!fitted) return null;
		const r = fitted.getBoundingClientRect();
		return {
			x: Math.max(0, Math.min(r.width, clientX - r.left)),
			y: Math.max(0, Math.min(r.height, clientY - r.top)),
			rect: r,
		};
	};

	const findElementAtPoint = (clientX: number, clientY: number) => {
		const fitted = stageWrapRef.current?.querySelector<HTMLElement>(
			'[data-testid="fitted-slide"]',
		);
		if (!fitted || !slide) return null;
		const fRect = fitted.getBoundingClientRect();
		const hits = document.elementsFromPoint(clientX, clientY);
		for (const el of hits) {
			if (!(el instanceof HTMLElement)) continue;
			if (!fitted.contains(el)) continue;
			const target = el.closest<HTMLElement>("[data-id]");
			if (target && fitted.contains(target) && target.dataset.id) {
				const id = target.dataset.id;
				const modelEl = slide.elements[id];
				if (!modelEl) continue;
				const nr = target.getBoundingClientRect();
				return {
					id,
					rect: {
						left: nr.left - fRect.left,
						top: nr.top - fRect.top,
						width: nr.width,
						height: nr.height,
					},
					label: elementLabel(modelEl),
				};
			}
		}
		return null;
	};

	const animationCtx =
		totalSteps > 0
			? { step: Math.min(step, totalSteps), timeMs: 0, totalSteps }
			: undefined;

	const handleSelectClick = (e: React.MouseEvent<HTMLDivElement>) => {
		if (commentMode) return;
		const target = e.target as HTMLElement;
		if (target.closest("button, textarea, input, a, video")) return;
		const hit = findElementAtPoint(e.clientX, e.clientY);
		onSelectComment(null);
		if (!hit) {
			onChangeSelection([]);
			return;
		}
		if (e.shiftKey || e.metaKey || e.ctrlKey) {
			if (selection.includes(hit.id)) {
				onChangeSelection(selection.filter((id) => id !== hit.id));
			} else {
				onChangeSelection([...selection, hit.id].slice(0, 20));
			}
		} else {
			onChangeSelection([hit.id]);
		}
	};

	const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
		if (!commentMode) return;
		const pt = getSlideRelativePoint(e.clientX, e.clientY);
		if (!pt) return;
		if (drawRect) {
			setDrawRect((prev) => (prev ? { ...prev, x1: pt.x, y1: pt.y } : null));
			return;
		}
		setHoveredEl(findElementAtPoint(e.clientX, e.clientY));
	};

	const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (!commentMode || e.button !== 0) return;
		const pt = getSlideRelativePoint(e.clientX, e.clientY);
		if (!pt) return;
		e.currentTarget.setPointerCapture(e.pointerId);
		const hit = findElementAtPoint(e.clientX, e.clientY);
		onDraftChange(null);
		setDrawRect({ x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y, elementId: hit?.id });
	};

	const handleOverlayPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
		if (!commentMode || !drawRect || slideBox.width === 0 || slideBox.scale === 0) return;
		const pt = getSlideRelativePoint(e.clientX, e.clientY);
		const x1 = pt ? pt.x : drawRect.x1;
		const y1 = pt ? pt.y : drawRect.y1;
		const dx = Math.abs(x1 - drawRect.x0);
		const dy = Math.abs(y1 - drawRect.y0);
		const dxSlide = dx / slideBox.scale;
		const dySlide = dy / slideBox.scale;
		const prev = drawRect;
		setDrawRect(null);

		// BASE_LAYER §13.1: drag ≥ 16×16 slide px -> region anchor
		if (dxSlide >= MIN_REGION_SLIDE_PX && dySlide >= MIN_REGION_SLIDE_PX) {
			const left = Math.min(prev.x0, x1);
			const top = Math.min(prev.y0, y1);
			const anchor: CommentAnchor = {
				kind: "region",
				slideId,
				rect: {
					x: clamp01(left / slideBox.width),
					y: clamp01(top / slideBox.height),
					width: clamp01(dx / slideBox.width),
					height: clamp01(dy / slideBox.height),
				},
				...(animationCtx ? { animation: animationCtx } : {}),
			};
			onDraftChange({
				anchors: [anchor],
				pinX: left + dx,
				pinY: top,
				label: `Region (${Math.round(dxSlide)}×${Math.round(dySlide)}px)`,
			});
			setDraftBody("");
			return;
		}

		// Click an element -> element + pin in 0..1 of model-frame bounds (§4)
		if (prev.elementId && slide?.elements[prev.elementId]) {
			const el = slide.elements[prev.elementId]!;
			const b = elementBounds(el);
			const pin = normalizeElementPin(x1 / slideBox.scale, y1 / slideBox.scale, b);
			const anchor: CommentAnchor = {
				kind: "element",
				slideId,
				elementId: prev.elementId,
				pin,
				...(animationCtx ? { animation: animationCtx } : {}),
			};
			onDraftChange({
				anchors: [anchor],
				pinX: x1,
				pinY: y1,
				label: elementLabel(el),
			});
			setDraftBody("");
			return;
		}

		// Click empty space -> zero-size region anchor
		const anchor: CommentAnchor = {
			kind: "region",
			slideId,
			rect: {
				x: clamp01(x1 / slideBox.width),
				y: clamp01(y1 / slideBox.height),
				width: 0,
				height: 0,
			},
			...(animationCtx ? { animation: animationCtx } : {}),
		};
		onDraftChange({
			anchors: [anchor],
			pinX: x1,
			pinY: y1,
			label: `Point (${Math.round(x1 / slideBox.scale)}, ${Math.round(y1 / slideBox.scale)})`,
		});
		setDraftBody("");
	};

	const postDraft = async (sendToAgent: boolean) => {
		if (!draft || !draftBody.trim() || submitting) return;
		setSubmitting(true);
		try {
			await onCreateComment(draft.anchors, draftBody.trim(), sendToAgent);
			onDraftChange(null);
			setDraftBody("");
		} finally {
			setSubmitting(false);
		}
	};

	const openComments = slideComments.filter((c) => c.state === "open");
	const activeThread = slideComments.find((c) => c.id === openCommentId);
	const activeCoord = activeThread ? pinCoords[activeThread.id] : undefined;

	return (
		<div
			ref={stageWrapRef}
			className="relative flex flex-1 items-center justify-center overflow-hidden bg-canvas p-6 select-none"
			onClick={handleSelectClick}
		>
			<div className="relative flex h-full w-full items-center justify-center">
				<FittedSlide
					doc={doc}
					slideId={slideId}
					step={step}
					effect={effect}
					animate={animate}
					mediaPlayback={!commentMode}
					assetUrl={assetUrl}
					onSize={setSlideBox}
				/>

				{/* Overlay aligned strictly over the 1920x1080 fitted slide box */}
				{slideBox.width > 0 ? (
					<div
						className="pointer-events-none absolute"
						style={{ width: slideBox.width, height: slideBox.height }}
					>
						{/* Viewer element selection outlines (§17.13e) */}
						{!commentMode
							? selectionRects.map((sr) => (
									<div
										key={sr.id}
										className="pointer-events-none absolute rounded-[2px] border-2 border-brand bg-brand/6"
										style={{
											left: sr.left,
											top: sr.top,
											width: sr.width,
											height: sr.height,
										}}
									/>
								))
							: null}

						{/* Active comment's drawn region outline */}
						{activeCoord?.rect ? (
							<div
								className="pointer-events-none absolute rounded-sm border-2 border-dashed border-brand bg-brand/8"
								style={{
									left: activeCoord.rect.x,
									top: activeCoord.rect.y,
									width: activeCoord.rect.w,
									height: activeCoord.rect.h,
								}}
							/>
						) : null}

						{/* Interactive capture layer in Comment Mode */}
						{commentMode ? (
							<div
								className="pointer-events-auto absolute inset-0 cursor-crosshair"
								onPointerMove={handleOverlayPointerMove}
								onPointerLeave={() => setHoveredEl(null)}
								onPointerDown={handleOverlayPointerDown}
								onPointerUp={handleOverlayPointerUp}
							>
								{hoveredEl && !drawRect ? (
									<div
										className="pointer-events-none absolute rounded-[3px] border-2 border-brand bg-brand/6 transition-all duration-75"
										style={{
											left: hoveredEl.rect.left,
											top: hoveredEl.rect.top,
											width: hoveredEl.rect.width,
											height: hoveredEl.rect.height,
										}}
									>
										<span className="absolute -top-5 left-0 max-w-60 truncate rounded bg-brand px-1.5 py-0.5 font-mono text-[10px] font-medium text-white shadow-sm">
											{hoveredEl.label}
										</span>
									</div>
								) : null}
								{drawRect ? (
									<div
										className="pointer-events-none absolute rounded-sm border-2 border-dashed border-brand bg-brand/10"
										style={{
											left: Math.min(drawRect.x0, drawRect.x1),
											top: Math.min(drawRect.y0, drawRect.y1),
											width: Math.abs(drawRect.x1 - drawRect.x0),
											height: Math.abs(drawRect.y1 - drawRect.y0),
										}}
									/>
								) : null}
							</div>
						) : null}

						{/* Numbered comment pins */}
						{openComments.map((c, idx) => {
							const coord = pinCoords[c.id];
							if (!coord) return null;
							const isDragging = pinDrag?.id === c.id;
							const isOpen = c.id === openCommentId;
							return (
								<button
									key={c.id}
									type="button"
									title={`Comment #${idx + 1}: ${c.body.slice(0, 60)}`}
									onPointerDown={(e) => {
										e.stopPropagation();
										if (e.button !== 0) return;
										pinStartRef.current = {
											x: e.clientX,
											y: e.clientY,
											moved: false,
										};
										e.currentTarget.setPointerCapture(e.pointerId);
									}}
									onPointerMove={(e) => {
										const s = pinStartRef.current;
										if (!s) return;
										const dx = e.clientX - s.x;
										const dy = e.clientY - s.y;
										if (!s.moved && Math.hypot(dx, dy) < 4) return;
										s.moved = true;
										setPinDrag({ id: c.id, dx, dy });
									}}
									onPointerUp={() => {
										const s = pinStartRef.current;
										pinStartRef.current = null;
										if (!s?.moved || !pinDrag || !slide || slideBox.scale === 0) {
											setPinDrag(null);
											return;
										}
										const dxSlide = pinDrag.dx / slideBox.scale;
										const dySlide = pinDrag.dy / slideBox.scale;
										setPinDrag(null);
										const primary = c.anchors[0];
										if (!primary) return;
										const moved = moveAnchorBySlideDelta(
											primary,
											dxSlide,
											dySlide,
											slide,
											elementBounds,
										);
										void onMoveComment(c.id, [moved, ...c.anchors.slice(1)]);
									}}
									onClick={(e) => {
										e.stopPropagation();
										if (isDragging) return;
										onSelectComment(isOpen ? null : c.id);
									}}
									className={`pointer-events-auto absolute flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full font-mono text-[11px] font-semibold text-white shadow-md transition-transform hover:scale-110 ${
										c.answered ? "bg-success" : "bg-brand"
									} ${isOpen ? "ring-2 ring-white ring-offset-2 ring-offset-brand" : ""}`}
									style={{
										left: coord.x + (isDragging ? pinDrag.dx : 0),
										top: coord.y + (isDragging ? pinDrag.dy : 0),
									}}
								>
									{idx + 1}
								</button>
							);
						})}

						{/* Floating Popover for the selected comment pin */}
						{activeThread && activeCoord ? (
							<div
								onClick={(e) => e.stopPropagation()}
								className="pointer-events-auto absolute z-30 w-76 rounded-lg border border-border-strong bg-popover p-3 text-foreground shadow-lg"
								style={{
									left: Math.min(
										Math.max(12, activeCoord.x + 16),
										Math.max(12, slideBox.width - 320),
									),
									top: Math.min(
										Math.max(12, activeCoord.y - 12),
										Math.max(12, slideBox.height - 220),
									),
								}}
							>
								<div className="mb-1.5 flex items-center justify-between gap-2">
									<div className="flex min-w-0 items-center gap-1.5">
										<span className="truncate font-mono text-[11px] text-muted-foreground">
											{activeThread.anchors[0]
												? anchorLabel(doc, activeThread.anchors[0])
												: "Slide"}
											{activeThread.anchors.length > 1
												? ` +${activeThread.anchors.length - 1}`
												: ""}
										</span>
										{activeThread.sent ? (
											<span className="rounded bg-brand-subtle px-1 py-0.5 font-mono text-[9px] font-semibold text-brand uppercase">
												sent
											</span>
										) : null}
										{activeThread.answered ? (
											<span className="rounded bg-success-subtle px-1 py-0.5 font-mono text-[9px] font-semibold text-success uppercase">
												answered
											</span>
										) : null}
									</div>
									<button
										type="button"
										onClick={() => onSelectComment(null)}
										className="rounded p-0.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
									>
										<X className="size-3.5" />
									</button>
								</div>
								<p className="whitespace-pre-wrap text-[13px] text-foreground">
									{activeThread.body}
								</p>
								{activeThread.replies.length > 0 ? (
									<div className="mt-2 space-y-1.5 border-t border-border pt-2">
										{activeThread.replies.map((r) => (
											<div
												key={r.id}
												className="border-l-2 border-border-strong pl-2 text-xs"
											>
												<span className="font-mono text-[10px] text-faint uppercase">
													{r.author === "agent" ? "Agent" : "You"}
												</span>
												<p className="whitespace-pre-wrap text-foreground-2">
													{r.body}
												</p>
											</div>
										))}
									</div>
								) : null}
								<div className="mt-2.5 flex items-center gap-1 border-t border-border pt-2">
									<button
										type="button"
										disabled={activeThread.orphaned}
										onClick={() => void onResendComment(activeThread.id)}
										className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-brand hover:bg-brand-subtle disabled:opacity-40"
									>
										<Send className="size-3" /> Resend
									</button>
									<button
										type="button"
										disabled={activeThread.orphaned}
										onClick={() => void onCopyComment(activeThread.id)}
										className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-foreground-2 hover:bg-surface-2 disabled:opacity-40"
									>
										<Copy className="size-3" /> Copy
									</button>
									<button
										type="button"
										onClick={() =>
											void onResolveComment(
												activeThread.id,
												activeThread.state !== "resolved",
											)
										}
										className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-foreground-2 hover:bg-surface-2"
									>
										<Check className="size-3" />{" "}
										{activeThread.state === "resolved" ? "Reopen" : "Resolve"}
									</button>
									<button
										type="button"
										onClick={() => void onDeleteComment(activeThread.id)}
										className="ml-auto inline-flex items-center rounded p-1 text-destructive hover:bg-destructive-subtle"
										title="Delete comment"
									>
										<Trash2 className="size-3.5" />
									</button>
								</div>
							</div>
						) : null}

						{/* Floating New Comment Composer (§16.9: Enter posts & copies; Save only button; Shift+Enter newline) */}
						{draft ? (
							<form
								onSubmit={(e) => {
									e.preventDefault();
									void postDraft(true);
								}}
								onClick={(e) => e.stopPropagation()}
								className="pointer-events-auto absolute z-40 w-84 rounded-lg border border-border-strong bg-popover p-3 shadow-lg"
								style={{
									left: Math.min(
										Math.max(12, draft.pinX + 12),
										Math.max(12, slideBox.width - 348),
									),
									top: Math.min(
										Math.max(12, draft.pinY - 12),
										Math.max(12, slideBox.height - 210),
									),
								}}
							>
								<div className="mb-2 flex items-center justify-between gap-2">
									<span className="flex items-center gap-1.5 truncate font-mono text-[11px] font-medium text-brand">
										<MessageSquarePlus className="size-3.5 shrink-0" />
										{draft.label}
										{animationCtx
											? ` · Step ${animationCtx.step}/${animationCtx.totalSteps}`
											: ""}
									</span>
									<button
										type="button"
										onClick={() => onDraftChange(null)}
										className="rounded p-0.5 text-muted-foreground hover:bg-surface-2"
									>
										<X className="size-3.5" />
									</button>
								</div>
								<textarea
									autoFocus
									rows={3}
									value={draftBody}
									onChange={(e) => setDraftBody(e.target.value)}
									onKeyDown={(e) => {
										if (e.nativeEvent.isComposing) return;
										if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
											e.preventDefault();
											void postDraft(true);
										} else if (e.key === "Escape") {
											e.preventDefault();
											onDraftChange(null);
										}
									}}
									placeholder="Feedback for your agent… (Enter posts & copies, Shift+Enter newline)"
									className="w-full resize-none rounded-md border border-input bg-surface-2 px-2.5 py-2 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-brand focus:outline-none"
								/>
								<div className="mt-2 flex items-center justify-end gap-1.5">
									<button
										type="button"
										onClick={() => onDraftChange(null)}
										className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-surface-2"
									>
										Cancel
									</button>
									<button
										type="button"
										disabled={!draftBody.trim() || submitting}
										onClick={() => void postDraft(false)}
										className="rounded-md border border-border-strong bg-surface-2 px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-3 disabled:opacity-40"
									>
										Save only
									</button>
									<button
										type="submit"
										disabled={!draftBody.trim() || submitting}
										className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
									>
										<Send className="size-3" /> Post &amp; copy
									</button>
								</div>
							</form>
						) : null}
					</div>
				) : null}
			</div>

			{/* Selection action bar (§17.13e: comment on selected elements) */}
			{!commentMode && selection.length > 0 && !draft ? (
				<div
					onClick={(e) => e.stopPropagation()}
					className="pointer-events-auto absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-border-strong bg-popover px-3.5 py-1.5 text-xs font-medium text-foreground shadow-md"
				>
					<span className="font-mono text-[11px] text-muted-foreground">
						{selection.length === 1 && slide?.elements[selection[0]!]
							? elementLabel(slide.elements[selection[0]!])
							: `${selection.length} elements selected`}
					</span>
					<button
						type="button"
						onClick={onCommentOnSelection}
						className="inline-flex items-center gap-1 rounded-full bg-brand px-2.5 py-0.5 text-[11px] font-medium text-white hover:opacity-90"
					>
						<MessageSquarePlus className="size-3" /> Comment (C)
					</button>
					<button
						type="button"
						onClick={() => onChangeSelection([])}
						className="rounded p-0.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
						title="Clear selection (Esc)"
					>
						<X className="size-3.5" />
					</button>
				</div>
			) : null}

			{/* Subtle Comment Mode Banner */}
			{commentMode ? (
				<div className="pointer-events-auto absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-brand/30 bg-popover px-3.5 py-1.5 text-xs font-medium text-foreground shadow-md">
					<span className="size-2 rounded-full bg-brand" />
					Click an element, drop a pin, or drag a region (≥16px) to comment
					<button
						type="button"
						onClick={onExitCommentMode}
						className="ml-1 rounded px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-surface-2 hover:text-foreground"
					>
						Esc
					</button>
				</div>
			) : null}
		</div>
	);
}
