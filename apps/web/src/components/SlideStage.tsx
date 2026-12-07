import {
	type DeckDocument,
	type Element,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
} from "@slides/deck-model";
import type { CommentAnchor, CommentThread } from "@slides/deck-store";
import { Check, Copy, MessageSquarePlus, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ActiveEffect } from "../lib/playback";
import { FittedSlide } from "./FittedSlide";

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

interface DraftComment {
	anchor: CommentAnchor;
	pinX: number;
	pinY: number;
	label: string;
}

export function describeElement(el: Element | undefined): string {
	if (!el) return "Element";
	if (el.type === "text") {
		const txt = el.text.paragraphs
			.map((p) => p.runs.map((r) => r.text).join(""))
			.join(" ")
			.trim();
		const tag = el.text.paragraphs[0]?.tag ?? "p";
		return txt ? `${tag} "${txt.slice(0, 34)}${txt.length > 34 ? "…" : ""}"` : tag;
	}
	return el.name ? `${el.type} "${el.name}"` : el.type;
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
	comments,
	openCommentId,
	onSelectComment,
	onCreateComment,
	onMoveComment,
	onResolveComment,
	onDeleteComment,
	onCopyComment,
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
	comments: CommentThread[];
	openCommentId: string | null;
	onSelectComment: (id: string | null) => void;
	onCreateComment: (anchor: CommentAnchor, body: string) => Promise<void>;
	onMoveComment: (id: string, anchor: CommentAnchor) => Promise<void>;
	onResolveComment: (id: string, resolved: boolean) => Promise<void>;
	onDeleteComment: (id: string) => Promise<void>;
	onCopyComment: (id: string) => Promise<void>;
	onExitCommentMode: () => void;
}) {
	const stageWrapRef = useRef<HTMLDivElement>(null);
	const [slideBox, setSlideBox] = useState({ width: 0, height: 0, scale: 0 });
	const [draft, setDraft] = useState<DraftComment | null>(null);
	const [draftBody, setDraftBody] = useState("");
	const [submitting, setSubmitting] = useState(false);

	// Drag-to-draw region state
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
		Record<string, { x: number; y: number; rect?: { x: number; y: number; w: number; h: number } }>
	>({});

	const slide = doc.slides[slideId];
	const slideComments = comments.filter((c) => c.anchor.slideId === slideId);

	// Compute pin coordinates from DOM elements (works for both flow and pinned elements!)
	const recomputePins = useCallback(() => {
		const wrap = stageWrapRef.current;
		const fitted = wrap?.querySelector<HTMLElement>('[data-testid="fitted-slide"]');
		if (!fitted || slideBox.width === 0) return;
		const fRect = fitted.getBoundingClientRect();
		const next: Record<
			string,
			{ x: number; y: number; rect?: { x: number; y: number; w: number; h: number } }
		> = {};
		for (const c of slideComments) {
			if (c.anchor.kind === "element") {
				const node = fitted.querySelector<HTMLElement>(
					`[data-id="${CSS.escape(c.anchor.elementId)}"]`,
				);
				if (node) {
					const nr = node.getBoundingClientRect();
					const px = c.anchor.pin?.x ?? 0.5;
					const py = c.anchor.pin?.y ?? 0.5;
					next[c.id] = {
						x: nr.left - fRect.left + nr.width * px,
						y: nr.top - fRect.top + nr.height * py,
					};
				} else {
					next[c.id] = { x: 24, y: 24 };
				}
			} else if (c.anchor.kind === "region") {
				const r = c.anchor.rect;
				const x = r.x * slideBox.width;
				const y = r.y * slideBox.height;
				const w = r.width * slideBox.width;
				const h = r.height * slideBox.height;
				next[c.id] = {
					x: w > 0 ? x + w : x,
					y: h > 0 ? y : y,
					...(w > 0 && h > 0 ? { rect: { x, y, w, h } } : {}),
				};
			} else {
				next[c.id] = { x: slideBox.width - 28, y: 28 };
			}
		}
		setPinCoords(next);
	}, [slideComments, slideBox.width, slideBox.height]);

	useEffect(() => {
		const id = requestAnimationFrame(recomputePins);
		return () => cancelAnimationFrame(id);
	}, [recomputePins, slideId, doc, step]);

	useEffect(() => {
		setDraft(null);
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
				const nr = target.getBoundingClientRect();
				return {
					id,
					rect: {
						left: nr.left - fRect.left,
						top: nr.top - fRect.top,
						width: nr.width,
						height: nr.height,
					},
					label: describeElement(slide.elements[id]),
				};
			}
		}
		return null;
	};

	const animationCtx = totalSteps > 0 ? { step: Math.min(step, totalSteps), totalSteps } : undefined;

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
		setDraft(null);
		setDrawRect({ x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y, elementId: hit?.id });
	};

	const handleOverlayPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
		if (!commentMode || !drawRect || slideBox.width === 0) return;
		const pt = getSlideRelativePoint(e.clientX, e.clientY);
		const x1 = pt ? pt.x : drawRect.x1;
		const y1 = pt ? pt.y : drawRect.y1;
		const dx = Math.abs(x1 - drawRect.x0);
		const dy = Math.abs(y1 - drawRect.y0);
		const prev = drawRect;
		setDrawRect(null);

		if (dx > 12 && dy > 12) {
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
			const pxW = Math.round((dx / slideBox.width) * SLIDE_WIDTH);
			const pxH = Math.round((dy / slideBox.height) * SLIDE_HEIGHT);
			setDraft({
				anchor,
				pinX: left + dx,
				pinY: top,
				label: `Region (${pxW}×${pxH}px)`,
			});
			setDraftBody("");
			return;
		}

		if (prev.elementId && slide?.elements[prev.elementId]) {
			const hit = findElementAtPoint(e.clientX, e.clientY);
			const nr = hit?.id === prev.elementId ? hit.rect : null;
			const pinXNorm = nr && nr.width > 0 ? clamp01((x1 - nr.left) / nr.width) : 0.5;
			const pinYNorm = nr && nr.height > 0 ? clamp01((y1 - nr.top) / nr.height) : 0.5;
			const anchor: CommentAnchor = {
				kind: "element",
				slideId,
				elementId: prev.elementId,
				pin: { x: pinXNorm, y: pinYNorm },
				...(animationCtx ? { animation: animationCtx } : {}),
			};
			setDraft({
				anchor,
				pinX: x1,
				pinY: y1,
				label: describeElement(slide.elements[prev.elementId]),
			});
			setDraftBody("");
			return;
		}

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
		setDraft({
			anchor,
			pinX: x1,
			pinY: y1,
			label: `Point (${Math.round((x1 / slideBox.width) * SLIDE_WIDTH)}, ${Math.round((y1 / slideBox.height) * SLIDE_HEIGHT)})`,
		});
		setDraftBody("");
	};

	const submitDraft = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!draft || !draftBody.trim() || submitting) return;
		setSubmitting(true);
		try {
			await onCreateComment(draft.anchor, draftBody.trim());
			setDraft(null);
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
			onClick={() => {
				if (!commentMode) onSelectComment(null);
			}}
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
										if (!s?.moved || !pinDrag) {
											setPinDrag(null);
											return;
										}
										const nx = clamp01((coord.x + pinDrag.dx) / slideBox.width);
										const ny = clamp01((coord.y + pinDrag.dy) / slideBox.height);
										setPinDrag(null);
										const nextAnchor: CommentAnchor = {
											kind: "region",
											slideId,
											rect: { x: nx, y: ny, width: 0, height: 0 },
											...(c.anchor.animation
												? { animation: c.anchor.animation }
												: {}),
										};
										void onMoveComment(c.id, nextAnchor);
									}}
									onClick={(e) => {
										e.stopPropagation();
										if (isDragging) return;
										onSelectComment(isOpen ? null : c.id);
									}}
									className={`pointer-events-auto absolute flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-brand font-mono text-[11px] font-semibold text-white shadow-md transition-transform hover:scale-110 ${
										isOpen ? "ring-2 ring-white ring-offset-2 ring-offset-brand" : ""
									}`}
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
								className="pointer-events-auto absolute z-30 w-72 rounded-lg border border-border-strong bg-popover p-3 text-foreground shadow-lg"
								style={{
									left: Math.min(
										Math.max(12, activeCoord.x + 16),
										Math.max(12, slideBox.width - 300),
									),
									top: Math.min(
										Math.max(12, activeCoord.y - 12),
										Math.max(12, slideBox.height - 200),
									),
								}}
							>
								<div className="mb-1.5 flex items-center justify-between gap-2">
									<span className="truncate font-mono text-[11px] text-muted-foreground">
										{activeThread.anchor.kind === "element"
											? describeElement(
													slide?.elements[activeThread.anchor.elementId],
												)
											: activeThread.anchor.kind === "region"
												? activeThread.anchor.rect.width > 0
													? "Region"
													: "Point pin"
												: "Slide"}
										{activeThread.anchor.animation
											? ` · Step ${activeThread.anchor.animation.step}/${activeThread.anchor.animation.totalSteps}`
											: ""}
									</span>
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
										onClick={() => void onCopyComment(activeThread.id)}
										className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-brand hover:bg-brand-subtle"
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

						{/* Floating New Comment Composer */}
						{draft ? (
							<form
								onSubmit={submitDraft}
								onClick={(e) => e.stopPropagation()}
								className="pointer-events-auto absolute z-40 w-80 rounded-lg border border-border-strong bg-popover p-3 shadow-lg"
								style={{
									left: Math.min(
										Math.max(12, draft.pinX + 12),
										Math.max(12, slideBox.width - 332),
									),
									top: Math.min(
										Math.max(12, draft.pinY - 12),
										Math.max(12, slideBox.height - 190),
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
										onClick={() => setDraft(null)}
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
										if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
											e.preventDefault();
											void submitDraft(e);
										} else if (e.key === "Escape") {
											setDraft(null);
										}
									}}
									placeholder="Leave feedback for your agent… (⌘Enter to save)"
									className="w-full resize-none rounded-md border border-input bg-surface-2 px-2.5 py-2 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-brand focus:outline-none"
								/>
								<div className="mt-2 flex items-center justify-end gap-1.5">
									<button
										type="button"
										onClick={() => setDraft(null)}
										className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-surface-2"
									>
										Cancel
									</button>
									<button
										type="submit"
										disabled={!draftBody.trim() || submitting}
										className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
									>
										Add comment
									</button>
								</div>
							</form>
						) : null}
					</div>
				) : null}
			</div>

			{/* Subtle Comment Mode Banner */}
			{commentMode ? (
				<div className="pointer-events-auto absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-brand/30 bg-popover px-3.5 py-1.5 text-xs font-medium text-foreground shadow-md">
					<span className="size-2 rounded-full bg-brand" />
					Click an element, drop a pin, or drag a region to comment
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
