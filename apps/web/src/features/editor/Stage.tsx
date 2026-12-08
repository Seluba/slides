import {
	type DeckOp,
	type Element,
	type ElementOf,
	type Frame,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	type Slide,
	frameBounds,
	parentOf,
	unionRects,
} from "@slides/deck-model";
import { SlideStyles, SlideView } from "@slides/slide-renderer";
import {
	type PointerEvent as ReactPointerEvent,
	Suspense,
	lazy,
	memo,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Button } from "~/components/ui/button";
import { useEditor, useEditorStore, useReadOnly } from "./core/EditorContext";
import { assetUrl } from "~/lib/asset-url";
import { addSlide, insertElement } from "./core/commands";
import {
	constrainAngle,
	frameChanges,
	newConnectorBetween,
	newShapeElement,
	newTextElement,
	round2,
} from "./core/elements";
import { ConnectorHandles } from "./ConnectorHandles";
import { pinPoint } from "~/lib/pins";
import {
	StageCommentComposer,
	StageCommentPins,
	StageThreadCard,
	useCommentsBridge,
} from "./comments";
import type { Editor as TipTapEditor } from "@tiptap/react";
import { StageContextMenu } from "./StageContextMenu";
import { SlideErrorBoundary } from "./SlideErrorBoundary";
import { SelectionToolbar } from "./SelectionToolbar";
import { MotionBadges } from "./MotionBadges";
import { type RubberBand, StageOverlays, bandRect, isConnectorTool } from "./StageOverlays";
import { useStageImageImport } from "./useStageImageImport";
import { useStageViewport } from "./useStageViewport";
import { isTextInput } from "~/lib/textInput";
import { clamp01 } from "~/lib/utils";
import { cancelOnEscape } from "./core/cancelGesture";
import { activeSlide, selectedElements } from "./core/store";
import {
	NO_FEEDBACK,
	type SnapContext,
	type SnapFeedback,
	buildSnapContext,
	snapMove,
	snapResize,
} from "./core/snapping";
import { useSnappingEnabled } from "./core/useSnapping";
import type { TransformGesture } from "./transform/TransformController";

const loadTransformController = () => import("./transform/TransformController");
const loadTextEditor = () => import("./TextEditor");
const loadTableCellEditor = () => import("./TableCellEditor");

const TransformController = lazy(() =>
	loadTransformController().then((m) => ({ default: m.TransformController })),
);
const TextEditor = lazy(() => loadTextEditor().then((m) => ({ default: m.TextEditor })));
const TableCellEditor = lazy(() =>
	loadTableCellEditor().then((m) => ({ default: m.TableCellEditor })),
);
const MotionPreview = lazy(() =>
	import("./MotionPreview").then((m) => ({ default: m.MotionPreview })),
);

const SNAP_SCREEN_PX = 8;
const COMPOSER_WIDTH = 320;
const COMPOSER_HEIGHT = 150;

/**
 * Editing stage (§5.1): viewport transform over the 1920×1080 slide, pointer mapping
 * through the inverse matrix, overlays in screen pixels, image drop/paste, and the
 * transform adapter.
 */
export function Stage() {
	const store = useEditorStore();
	const doc = useEditor((s) => s.doc);
	const activeSlideId = useEditor((s) => s.activeSlideId);
	const selection = useEditor((s) => s.selection);
	const codePreview = useEditor((s) => s.codePreview);
	const mode = useEditor((s) => s.mode);
	const viewport = useEditor((s) => s.viewport);
	const readOnly = useReadOnly();
	const commentDraft = useEditor((s) => s.commentDraft);
	const openCommentId = useEditor((s) => s.openCommentId);
	const motionPreview = useEditor((s) => s.motionPreview);
	const showMotion = useEditor(
		(s) => s.rightTab === "animate" && s.inspectorOpen && !s.motionPreview,
	);
	const commentsBridge = useCommentsBridge();
	const openThread = openCommentId
		? commentsBridge?.comments.find((c) => c.id === openCommentId)
		: undefined;
	// Held in state (not refs) because render reads them to measure flow-placed elements and
	// place overlays; setting them re-renders once the stage mounts.
	const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
	const [slideEl, setSlideEl] = useState<HTMLDivElement | null>(null);
	const [targets, setTargets] = useState<Map<string, HTMLElement>>(new Map());
	const [guides, setGuides] = useState<SnapFeedback>(NO_FEEDBACK);
	const snapping = useSnappingEnabled();
	/** Smart-guide lines for the running resize, measured once when it starts. */
	const resizeSnap = useRef<SnapContext | null>(null);
	const [band, setBand] = useState<RubberBand | null>(null);
	const [hoverId, setHoverId] = useState<string | null>(null);
	const [transforming, setTransforming] = useState(false);
	/**
	 * Move gesture (replaces react-moveable's drag): the grabbed point stays under the pointer.
	 * Armed on pointer-down over a selected object, it starts after a 3px move. The preview is a
	 * CSS `translate` of the delta in slide pixels on each dragged element, which works the same
	 * for pinned and flow objects and composes with rotation; pointer-up commits once.
	 */
	const moveGesture = useRef<{
		pointerId: number;
		startClient: { x: number; y: number };
		ids: string[];
		starts: Map<string, Frame>;
		nodes: HTMLElement[];
		bounds: Frame;
		snapPool: SnapContext;
		delta: { x: number; y: number };
		active: boolean;
		stopEscape?: () => void;
	} | null>(null);
	/** Start frames of a running move, for the overlays (the DOM already carries the offset). */
	const [moveStart, setMoveStart] = useState<{
		starts: Map<string, Frame>;
		bounds: Frame;
	} | null>(null);
	const moving = moveStart !== null;
	/** The selection outlines; a move translates them with the dragged objects. */
	const selectionLayer = useRef<HTMLDivElement>(null);
	const [tiptap, setTiptap] = useState<TipTapEditor | null>(null);
	const [endpointDragging, setEndpointDragging] = useState(false);
	const pan = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);
	const spaceDown = useRef(false);

	const slide = activeSlide({ doc, activeSlideId });

	useStageViewport(store, containerEl, viewport.fit);

	useEffect(() => {
		const root = slideEl;
		if (!root) return;
		const next = new Map<string, HTMLElement>();
		for (const id of selection) {
			const el = root.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
			if (el) next.set(id, el);
		}
		// The rendered nodes only exist after commit, so they are read here, not during render.
		// oxlint-disable-next-line react/set-state-in-effect
		setTargets(next);
	}, [selection, doc, activeSlideId, slideEl]);

	useEffect(() => {
		const down = (e: KeyboardEvent) => {
			if (e.code === "Space" && !isTextInput(e.target)) spaceDown.current = true;
		};
		const up = (e: KeyboardEvent) => {
			if (e.code === "Space") spaceDown.current = false;
		};
		window.addEventListener("keydown", down);
		window.addEventListener("keyup", up);
		return () => {
			window.removeEventListener("keydown", down);
			window.removeEventListener("keyup", up);
		};
	}, []);

	// Prefetch selection handles once the stage is idle so the first element click feels instant.
	useEffect(() => {
		if (readOnly) return;
		const timer = window.setTimeout(() => void loadTransformController(), 250);
		return () => window.clearTimeout(timer);
	}, [readOnly]);

	const toSlide = (clientX: number, clientY: number) => {
		const rect = containerEl!.getBoundingClientRect();
		return {
			x: (clientX - rect.left - viewport.panX) / viewport.zoom,
			y: (clientY - rect.top - viewport.panY) / viewport.zoom,
		};
	};

	const {
		dragOver: imageDragOver,
		onDragOver,
		onDragLeave,
		onDrop,
	} = useStageImageImport({ store, readOnly, hasSlide: !!slide, toSlide });

	/** The object a click at `target` selects: the slide element under it, resolved to its group. */
	const selectableAt = (target: HTMLElement) => {
		const hit = target.closest<HTMLElement>("[data-id]");
		return slide && hit && slideEl?.contains(hit)
			? resolveSelectable(slide, hit.dataset.id!)
			: null;
	};

	const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (!slide) return;
		if (e.button === 1 || spaceDown.current || mode.kind === "pan") {
			pan.current = {
				startX: e.clientX,
				startY: e.clientY,
				panX: viewport.panX,
				panY: viewport.panY,
			};
			e.currentTarget.setPointerCapture(e.pointerId);
			return;
		}
		if (e.button !== 0) return;
		// Unresolved threads stay visible while editing; resolved cards can be dismissed outside.
		if (openThread?.state === "resolved") store.closeCommentThread();
		const p = toSlide(e.clientX, e.clientY);
		if (mode.kind === "insert") {
			setBand({ kind: "insert", tool: mode.tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y });
			e.currentTarget.setPointerCapture(e.pointerId);
			return;
		}
		if (mode.kind === "comment") {
			if (readOnly) return;
			// Drop a comment where the user clicked: on the element under the pointer, else on the slide.
			// Keep focus in the composer instead of letting the click focus the stage.
			e.preventDefault();
			if (p.x < 0 || p.y < 0 || p.x > SLIDE_WIDTH || p.y > SLIDE_HEIGHT) {
				store.closeCommentComposer();
				return;
			}
			const id = selectableAt(e.target as HTMLElement);
			const el = id ? slide.elements[id] : undefined;
			if (el) {
				const b = frameBounds(measuredFrame(el));
				store.openCommentComposer(
					{
						kind: "element",
						slideId: slide.id,
						elementId: el.id,
						pin: {
							x: clamp01((p.x - b.x) / b.width),
							y: clamp01((p.y - b.y) / b.height),
						},
					},
					p,
				);
			} else {
				// Empty space: a click drops a pin there, a drag draws an area (decided on release).
				store.closeCommentComposer();
				setBand({ kind: "comment", x0: p.x, y0: p.y, x1: p.x, y1: p.y });
				e.currentTarget.setPointerCapture(e.pointerId);
			}
			return;
		}
		if ((e.target as HTMLElement).closest(".moveable-control-box, [data-connector-handle]"))
			return;
		const target = (e.target as HTMLElement).closest<HTMLElement>("[data-id]");
		if (target && slideEl?.contains(target)) {
			void loadTransformController();
			const targetType = target.dataset.type;
			if (targetType === "text") void loadTextEditor();
			else if (targetType === "table") void loadTableCellEditor();
			if (mode.kind === "text" || mode.kind === "tableCell")
				store.setMode({ kind: "select" });
			const leafId = target.dataset.id!;
			// Keep a deep-selected group child selected when clicking directly on it.
			const id = selection.includes(leafId) ? leafId : resolveSelectable(slide, leafId);
			if (!id) return;
			const additive = e.shiftKey || e.metaKey || e.ctrlKey;
			if (additive) store.toggleSelection(id);
			else if (!selection.includes(id)) store.setSelection([id]);
			const ids = additive ? [] : selection.includes(id) ? selection : [id];
			const movable = ids
				.map((x) => slide.elements[x])
				.filter((el): el is Element => !!el && !el.locked);
			if (
				mode.kind === "select" &&
				!readOnly &&
				movable.length === ids.length &&
				ids.length
			) {
				const starts = new Map(movable.map((el) => [el.id, measuredFrame(el)]));
				const nodes = movable.flatMap((el) => {
					const node = slideEl?.querySelector<HTMLElement>(
						`[data-id="${CSS.escape(el.id)}"]`,
					);
					return node ? [node] : [];
				});
				const union = unionRects([...starts.values()].map((f) => frameBounds(f)));
				moveGesture.current = {
					pointerId: e.pointerId,
					startClient: { x: e.clientX, y: e.clientY },
					ids,
					starts,
					nodes,
					bounds: { ...union, rotation: 0 },
					snapPool: snapContextFor(ids),
					delta: { x: 0, y: 0 },
					active: false,
				};
				// No pointer capture yet: a plain click or double-click must still reach the object.
			}
			return;
		}
		if (mode.kind === "text" || mode.kind === "tableCell") store.setMode({ kind: "select" });
		store.setSelection([]);
		setBand({ kind: "marquee", x0: p.x, y0: p.y, x1: p.x, y1: p.y });
		e.currentTarget.setPointerCapture(e.pointerId);
	};

	const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (pan.current) {
			store.setViewport({
				panX: pan.current.panX + (e.clientX - pan.current.startX),
				panY: pan.current.panY + (e.clientY - pan.current.startY),
				fit: false,
			});
			return;
		}
		const g = moveGesture.current;
		if (g && g.pointerId === e.pointerId) {
			// A release the stage never saw (off-stage, over a portal) leaves a stale gesture.
			if (!(e.buttons & 1)) {
				endMove(false);
				return;
			}
			const dxScreen = e.clientX - g.startClient.x;
			const dyScreen = e.clientY - g.startClient.y;
			if (!g.active) {
				if (Math.hypot(dxScreen, dyScreen) < 3) return;
				g.active = true;
				e.currentTarget.setPointerCapture(e.pointerId);
				g.stopEscape = cancelOnEscape(() => endMove(false));
				setMoveStart({ starts: g.starts, bounds: g.bounds });
				setHoverId(null);
			}
			let raw = { x: dxScreen / viewport.zoom, y: dyScreen / viewport.zoom };
			// Shift locks movement to the dominant horizontal or vertical axis.
			if (e.shiftKey) {
				raw = Math.abs(raw.x) >= Math.abs(raw.y) ? { x: raw.x, y: 0 } : { x: 0, y: raw.y };
			}
			// Snap the moved selection's bounds; Alt moves freely.
			const moved = previewFrame(
				{ ...g.bounds, x: g.bounds.x + raw.x, y: g.bounds.y + raw.y },
				e.altKey,
				g.snapPool,
			);
			g.delta = { x: moved.x - g.bounds.x, y: moved.y - g.bounds.y };
			for (const node of g.nodes) node.style.translate = `${g.delta.x}px ${g.delta.y}px`;
			if (selectionLayer.current)
				selectionLayer.current.style.translate = `${g.delta.x * viewport.zoom}px ${g.delta.y * viewport.zoom}px`;
			return;
		}
		const p = toSlide(e.clientX, e.clientY);
		if (band?.kind === "insert") {
			// Shift constrains a line or arrow to 15° steps.
			const q =
				e.shiftKey && isConnectorTool(band.tool)
					? constrainAngle({ x: band.x0, y: band.y0 }, p)
					: p;
			setBand({ ...band, x1: q.x, y1: q.y });
		} else if (band?.kind === "comment")
			setBand({
				...band,
				x1: Math.min(SLIDE_WIDTH, Math.max(0, p.x)),
				y1: Math.min(SLIDE_HEIGHT, Math.max(0, p.y)),
			});
		else if (band?.kind === "marquee") setBand({ ...band, x1: p.x, y1: p.y });
		else if (slide && mode.kind !== "insert" && !transforming) {
			// Hover outline: the element a click would select.
			const id = selectableAt(e.target as HTMLElement);
			if (id !== hoverId) setHoverId(id);
		}
	};

	const endMove = (commit: boolean) => {
		const g = moveGesture.current;
		moveGesture.current = null;
		if (!g) return;
		g.stopEscape?.();
		for (const node of g.nodes) node.style.translate = "";
		if (selectionLayer.current) selectionLayer.current.style.translate = "";
		updateGuides(NO_FEEDBACK);
		if (!g.active) return;
		setMoveStart(null);
		if (!commit || !slide || (!g.delta.x && !g.delta.y)) return;
		const ops: DeckOp[] = [];
		let pinned = 0;
		for (const id of g.ids) {
			const el = slide.elements[id];
			const start = g.starts.get(id);
			if (!el || !start) continue;
			const frame = {
				...start,
				x: round2(start.x + g.delta.x),
				y: round2(start.y + g.delta.y),
			};
			if (el.placement.kind !== "absolute") pinned += 1;
			ops.push(frameOp(slide.id, el, frame));
		}
		if (ops.length)
			void store.commit(
				ops,
				pinned
					? pinned === 1
						? "Pin element"
						: `Pin ${pinned} elements`
					: g.ids.length === 1
						? "Move element"
						: `Move ${g.ids.length} elements`,
			);
	};

	const onPointerUp = () => {
		if (pan.current) {
			pan.current = null;
			return;
		}
		if (moveGesture.current) {
			endMove(true);
			return;
		}
		if (band?.kind === "insert" && slide) {
			const tool = band.tool;
			let element: Element;
			if (isConnectorTool(tool)) {
				// Lines and arrows are drawn point to point; a click drops a default horizontal one.
				const a = { x: Math.round(band.x0), y: Math.round(band.y0) };
				let b = { x: Math.round(band.x1), y: Math.round(band.y1) };
				if (Math.hypot(b.x - a.x, b.y - a.y) < 8) b = { x: a.x + 400, y: a.y };
				element = newConnectorBetween(
					a,
					b,
					tool === "line"
						? { start: "none", end: "none" }
						: { start: "none", end: "filled" },
				);
			} else {
				const r = bandRect(band);
				if (r.width < 8 || r.height < 8) {
					r.width = tool === "text" ? 600 : 240;
					r.height = tool === "text" ? 80 : 240;
				}
				const frame: Frame = {
					x: Math.round(r.x),
					y: Math.round(r.y),
					width: Math.round(r.width),
					height: Math.round(r.height),
					rotation: 0,
				};
				element = tool === "text" ? newTextElement(frame) : newShapeElement(frame, tool);
			}
			void insertElement(
				store,
				slide.id,
				element,
				`Insert ${tool === "connector" ? "arrow" : tool}`,
			).then((ok) => {
				if (ok) {
					if (tool === "text") store.setMode({ kind: "text", elementId: element.id });
					else store.setMode({ kind: "select" });
				}
			});
			setBand(null);
			if (tool !== "text") store.setMode({ kind: "select" });
			return;
		}
		if (band?.kind === "comment" && slide) {
			const { x, y, width: w, height: h } = bandRect(band);
			const drawn = w >= 16 && h >= 16;
			store.openCommentComposer(
				{
					kind: "region",
					slideId: slide.id,
					rect: {
						x: x / SLIDE_WIDTH,
						y: y / SLIDE_HEIGHT,
						width: drawn ? w / SLIDE_WIDTH : 0,
						height: drawn ? h / SLIDE_HEIGHT : 0,
					},
				},
				drawn ? { x: x + w, y } : { x: band.x0, y: band.y0 },
			);
			setBand(null);
			return;
		}
		if (band?.kind === "marquee" && slide) {
			const rect = bandRect(band);
			if (rect.width > 4 && rect.height > 4) {
				const hits = slide.rootIds.filter((id) => {
					const el = slide.elements[id];
					if (!el || el.placement.kind !== "absolute" || !el.visible || el.locked)
						return false;
					const b = frameBounds(el.placement.frame);
					return (
						b.x < rect.x + rect.width &&
						b.x + b.width > rect.x &&
						b.y < rect.y + rect.height &&
						b.y + b.height > rect.y
					);
				});
				store.setSelection(hits);
			}
			setBand(null);
		}
	};

	const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
		if (!slide || readOnly) return;
		const hit = e.target as HTMLElement;
		const target = hit.closest<HTMLElement>("[data-id]");
		if (!target || !slideEl?.contains(target)) return;
		const leafId = target.dataset.id!;
		const leaf = slide.elements[leafId];
		if (!leaf) return;

		// Double-clicking a table cell enters in-place cell editing.
		if (leaf.type === "table" && !leaf.locked) {
			const cellNode = hit.closest<HTMLElement>("td[data-node-id], th[data-node-id]");
			const cellId = cellNode?.dataset.nodeId ?? leaf.rows[0]?.cells[0]?.id;
			if (cellId) {
				store.setSelection([leaf.id]);
				store.setMode({ kind: "tableCell", elementId: leaf.id, cellId });
			}
			return;
		}

		// Double-clicking inside a group steps into the clicked child (and edits text right away).
		const topId = resolveSelectable(slide, leafId);
		if (topId && topId !== leafId) {
			const groupEl = slide.elements[topId];
			if (groupEl?.locked) return;
			store.setSelection([leaf.id]);
			if (leaf.type === "text" && !leaf.locked)
				store.setMode({ kind: "text", elementId: leaf.id });
			return;
		}

		if (leaf.type === "text" && !leaf.locked) {
			store.setSelection([leaf.id]);
			store.setMode({ kind: "text", elementId: leaf.id });
		}
	};

	const commitFrame = (id: string, frame: Frame) => {
		if (!slide) return;
		const el = slide.elements[id];
		if (!el) return;
		const rounded = {
			x: round2(frame.x),
			y: round2(frame.y),
			width: Math.max(1, round2(frame.width)),
			height: Math.max(1, round2(frame.height)),
			rotation: round2(frame.rotation),
		};
		void store.commit(
			[frameOp(slide.id, el, rounded)],
			el.placement.kind === "absolute" ? "Transform" : "Pin element",
		);
		updateGuides(NO_FEEDBACK);
	};

	const updateGuides = useCallback((next: SnapFeedback) => {
		setGuides((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
	}, []);

	const snapThreshold = SNAP_SCREEN_PX / viewport.zoom;

	/**
	 * Smart-guide lines for moving `ids`: every other visible object on the slide (measured from
	 * the DOM, so flow-laid text counts too) plus the slide's edges, center and content margins.
	 * The moved objects, their children and the containers holding them are left out.
	 */
	const snapContextFor = (ids: string[]): SnapContext => {
		if (!slide) return buildSnapContext([]);
		const moving = new Set(ids);
		const ancestors = new Set<string>();
		for (const id of ids)
			for (let cur = parentOf(slide, id); cur; cur = parentOf(slide, cur)) ancestors.add(cur);
		const insideMoving = (id: string) => {
			for (let cur = parentOf(slide, id); cur; cur = parentOf(slide, cur))
				if (moving.has(cur)) return true;
			return false;
		};
		const rects = [];
		for (const el of Object.values(slide.elements)) {
			if (!el.visible || moving.has(el.id) || ancestors.has(el.id) || insideMoving(el.id))
				continue;
			const b = frameBounds(measuredFrame(el));
			// Full-bleed backgrounds only repeat the slide edges.
			if (b.width >= SLIDE_WIDTH - 1 && b.height >= SLIDE_HEIGHT - 1) continue;
			rects.push(b);
		}
		return buildSnapContext(rects, slide.padding);
	};

	const previewFrame = (frame: Frame, altKey: boolean, pool?: SnapContext) => {
		if (!slide || altKey || !snapping) {
			updateGuides(NO_FEEDBACK);
			return frame;
		}
		const snap = snapMove(frameBounds(frame), pool ?? snapContextFor(selection), snapThreshold);
		updateGuides(snap);
		return snap.dx || snap.dy
			? { ...frame, x: frame.x + snap.dx, y: frame.y + snap.dy }
			: frame;
	};

	/** Resize preview: the dragged edges follow the guides. Rotation and rotated boxes don't snap. */
	const previewTransform = (frame: Frame, gesture: TransformGesture): Frame => {
		if (
			!slide ||
			!snapping ||
			gesture.free ||
			gesture.kind !== "resize" ||
			frame.rotation ||
			gesture.start.rotation
		) {
			updateGuides(NO_FEEDBACK);
			return frame;
		}
		resizeSnap.current ??= snapContextFor(selection);
		const snap = snapResize(
			frame,
			gesture.start,
			resizeSnap.current,
			snapThreshold,
			gesture.keepRatio,
		);
		updateGuides(snap);
		return { ...frame, ...snap.rect };
	};

	const askFix = useCallback(
		(message: string) => {
			const s = store.getState();
			const cur = activeSlide(s);
			if (!cur) return;
			store.prefillChat(
				`Slide ${s.doc.slideOrder.indexOf(cur.id) + 1} ("${cur.title || "Untitled"}") can't be shown in the editor: ${message}. Please fix it without changing what it says.`,
			);
		},
		[store],
	);
	const editingTextId = mode.kind === "text" ? mode.elementId : null;

	if (!slide)
		return doc.slideOrder.length === 0 ? (
			<div
				className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground"
				data-testid="stage-empty"
			>
				<p>This presentation has no slides yet. Add one, or ask your coding agent to add some.</p>
				{readOnly ? null : (
					<div className="flex gap-2">
						<Button size="sm" onClick={() => addSlide(store, null)}>
							Add first slide
						</Button>
					</div>
				)}
			</div>
		) : (
			<div className="flex flex-1 items-center justify-center text-muted-foreground">
				No slide selected
			</div>
		);

	const single = selection.length === 1 ? slide.elements[selection[0]!] : undefined;
	const singleTarget = single ? (targets.get(single.id) ?? null) : null;
	const measuredFrame = (el: Element): Frame => {
		if (el.placement.kind === "absolute") {
			let x = el.placement.frame.x;
			let y = el.placement.frame.y;
			let rotation = el.placement.frame.rotation;
			let curId: string | null | undefined = parentOf(slide, el.id);
			let allAbsolute = true;
			while (curId) {
				const parent: Element | undefined = slide.elements[curId];
				if (!parent || parent.placement.kind !== "absolute") {
					allAbsolute = false;
					break;
				}
				x += parent.placement.frame.x;
				y += parent.placement.frame.y;
				rotation += parent.placement.frame.rotation;
				curId = parentOf(slide, curId);
			}
			if (allAbsolute) return { ...el.placement.frame, x, y, rotation };
		}
		const dom =
			targets.get(el.id) ??
			slideEl?.querySelector<HTMLElement>(`[data-id="${CSS.escape(el.id)}"]`);
		const root = slideEl;
		if (!dom || !root) {
			return el.placement.kind === "absolute"
				? el.placement.frame
				: { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
		}
		const r = dom.getBoundingClientRect();
		const rr = root.getBoundingClientRect();
		return {
			x: (r.left - rr.left) / viewport.zoom,
			y: (r.top - rr.top) / viewport.zoom,
			width: r.width / viewport.zoom,
			height: r.height / viewport.zoom,
			rotation: 0,
		};
	};
	const showTransform =
		!moving &&
		!!single &&
		!!singleTarget &&
		mode.kind === "select" &&
		!single.locked &&
		!readOnly &&
		!motionPreview;
	const selected = selectedElements({ doc, activeSlideId, selection });
	const multiBounds =
		selection.length > 1
			? unionRects(selected.map((el) => frameBounds(measuredFrame(el))))
			: null;

	const anchorBounds =
		mode.kind === "text" || mode.kind === "select"
			? (multiBounds ?? (single ? frameBounds(measuredFrame(single)) : null))
			: null;
	const toolbarAnchor = anchorBounds
		? {
				left: viewport.panX + anchorBounds.x * viewport.zoom,
				top: viewport.panY + anchorBounds.y * viewport.zoom,
				width: anchorBounds.width * viewport.zoom,
				height: anchorBounds.height * viewport.zoom,
			}
		: null;

	// Comment on the selection (floating toolbar and context menu), beside its top-right corner.
	const commentOnSelection =
		slide && anchorBounds && !readOnly && selected.length
			? () =>
					store.openCommentComposer(
						selected.slice(0, 20).map((el) => ({
							kind: "element" as const,
							slideId: slide.id,
							elementId: el.id,
							pin: null,
						})),
						{ x: anchorBounds.x + anchorBounds.width, y: anchorBounds.y },
					)
			: undefined;

	const askClaude = readOnly ? undefined : () => store.prefillChat("");

	return (
		<StageContextMenu
			onComment={commentOnSelection}
			onAskClaude={askClaude}
			onTarget={(t) => {
				if (!slide || !(t instanceof HTMLElement)) return;
				const id = selectableAt(t);
				if (id && !store.getState().selection.includes(id)) store.setSelection([id]);
				if (!id) store.setSelection([]);
			}}
		>
			<div
				ref={setContainerEl}
				data-testid="stage"
				// Marks the canvas for the shortcuts that act only while it has focus.
				data-stage
				// Notes docked below leave it at least STAGE_MIN_HEIGHT.
				data-row-fill
				className="relative isolate min-h-24 flex-1 touch-none overflow-hidden bg-canvas outline-none select-none md:min-h-40"
				style={{
					cursor:
						mode.kind === "insert" || mode.kind === "comment"
							? "crosshair"
							: mode.kind === "pan"
								? "grab"
								: undefined,
				}}
				// Focusable so the canvas holds keyboard focus for editor shortcuts after a click.
				// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
				tabIndex={0}
				onDragOver={onDragOver}
				onDragLeave={onDragLeave}
				onDrop={onDrop}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				onPointerLeave={() => {
					setHoverId(null);
					// Armed but not yet moving: leaving the stage without capture disarms it.
					if (moveGesture.current && !moveGesture.current.active) endMove(false);
				}}
				onPointerCancel={() => {
					endMove(false);
					pan.current = null;
					setBand(null);
				}}
				onDoubleClick={onDoubleClick}
			>
				<SlideStyles />
				<div
					style={{
						position: "absolute",
						left: viewport.panX,
						top: viewport.panY,
						width: SLIDE_WIDTH * viewport.zoom,
						height: SLIDE_HEIGHT * viewport.zoom,
						boxShadow: "var(--slide-shadow)",
					}}
				>
					<div
						ref={setSlideEl}
						style={{
							transform: `scale(${viewport.zoom})`,
							transformOrigin: "0 0",
							width: SLIDE_WIDTH,
							height: SLIDE_HEIGHT,
						}}
					>
						<StageSlideCanvas
							doc={doc}
							slide={slide}
							selection={selection}
							editingTextId={editingTextId}
							codePreview={codePreview}
							onAskFix={readOnly ? undefined : askFix}
						/>
						{mode.kind === "text" && slide.elements[mode.elementId]?.type === "text" ? (
							<Suspense fallback={null}>
								<TextEditor
									key={mode.elementId}
									slide={slide}
									elementId={mode.elementId}
									frame={measuredFrame(slide.elements[mode.elementId]!)}
									onEditor={setTiptap}
								/>
							</Suspense>
						) : null}
						{mode.kind === "tableCell" &&
						slide.elements[mode.elementId]?.type === "table" ? (
							<Suspense fallback={null}>
								<TableCellEditor
									key={`${mode.elementId}:${mode.cellId}`}
									slide={slide}
									elementId={mode.elementId}
									cellId={mode.cellId}
									slideEl={slideEl}
									zoom={viewport.zoom}
								/>
							</Suspense>
						) : null}
					</div>
					<div className="pointer-events-none absolute inset-0">
						{showMotion ? (
							<MotionBadges
								slide={slide}
								zoom={viewport.zoom}
								bounds={(el) => frameBounds(measuredFrame(el))}
							/>
						) : null}
						{!readOnly ? (
							<StageCommentPins
								slide={slide}
								zoom={viewport.zoom}
								bounds={(el) => frameBounds(measuredFrame(el))}
								openId={openCommentId}
								onOpen={(id) =>
									id ? store.openCommentThread(id) : store.closeCommentThread()
								}
							/>
						) : null}
						{commentDraft ? (
							<div
								data-testid="comment-draft-pin"
								className="absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-brand shadow-sm"
								style={{
									left: commentDraft.at.x * viewport.zoom,
									top: commentDraft.at.y * viewport.zoom,
								}}
							/>
						) : null}
						<StageOverlays
							slide={slide}
							zoom={viewport.zoom}
							selection={selection}
							singleId={single?.id}
							showTransform={showTransform}
							hoverId={hoverId}
							transforming={transforming}
							moveStart={moveStart}
							multiBounds={multiBounds}
							selectionLayer={selectionLayer}
							guides={guides}
							band={band}
							measuredFrame={measuredFrame}
						/>
						{showTransform && single!.type === "connector" && !transforming ? (
							<ConnectorHandles
								key={single!.id}
								slide={slide}
								element={single! as ElementOf<"connector">}
								target={singleTarget}
								zoom={viewport.zoom}
								toSlide={toSlide}
								snapThreshold={snapThreshold}
								snapContext={() => (snapping ? snapContextFor([single!.id]) : null)}
								onGuides={updateGuides}
								onGesture={setEndpointDragging}
							/>
						) : null}
					</div>
				</div>
				{showTransform ? (
					<Suspense fallback={null}>
						<TransformController
							key={single!.id}
							target={singleTarget}
							frame={measuredFrame(single!)}
							zoom={viewport.zoom}
							rotatable={single!.type !== "connector"}
							// Connectors are reshaped from their endpoint handles, not a resize box.
							resizable={single!.type !== "connector"}
							keepRatio={single!.type === "group"}
							onPreview={previewTransform}
							onCommit={(f) => commitFrame(single!.id, f)}
							onGesture={(active) => {
								resizeSnap.current = null;
								if (!active) updateGuides(NO_FEEDBACK);
								setTransforming(active);
							}}
						/>
					</Suspense>
				) : null}
				{toolbarAnchor &&
				!transforming &&
				!endpointDragging &&
				band?.kind !== "marquee" &&
				!commentDraft &&
				!openThread &&
				!motionPreview ? (
					<SelectionToolbar
						slide={slide}
						elements={selected}
						anchor={toolbarAnchor}
						containerWidth={containerEl?.clientWidth ?? 0}
						containerHeight={containerEl?.clientHeight ?? 0}
						tiptap={mode.kind === "text" ? tiptap : null}
						onComment={commentOnSelection}
						onAskClaude={askClaude}
					/>
				) : null}
				{commentDraft ? (
					<StageCommentComposer
						key={JSON.stringify(commentDraft.anchors)}
						doc={doc}
						anchors={commentDraft.anchors}
						initialBody={commentDraft.body}
						at={{
							x: viewport.panX + commentDraft.at.x * viewport.zoom,
							y: viewport.panY + commentDraft.at.y * viewport.zoom,
						}}
						container={containerEl}
						onClose={() => store.closeCommentComposer()}
					/>
				) : null}
				{openThread && !commentDraft && !readOnly
					? (() => {
							const at = pinPoint(openThread, slide, (el) =>
								frameBounds(measuredFrame(el)),
							);
							if (!at) return null;
							return (
								<StageThreadCard
									key={openThread.id}
									doc={doc}
									thread={openThread}
									at={{
										x: viewport.panX + at.x * viewport.zoom,
										y: viewport.panY + at.y * viewport.zoom,
									}}
									container={containerEl}
									onClose={() => store.closeCommentThread()}
								/>
							);
						})()
					: null}
				{motionPreview?.slideId === slide.id ? (
					<Suspense fallback={null}>
						<MotionPreview preview={motionPreview} />
					</Suspense>
				) : null}
				{imageDragOver ? (
					<div
						className="pointer-events-none absolute inset-4 z-30 flex items-center justify-center rounded-xl border-2 border-dashed border-brand bg-background/70 text-sm font-medium text-foreground backdrop-blur-[1px]"
						data-testid="stage-drop-overlay"
					>
						Drop image to place on slide
					</div>
				) : null}
			</div>
		</StageContextMenu>
	);
}

/** Moves an object to `frame`; a flow object leaves its layout and is pinned there (§3.3). */
function frameOp(slideId: string, el: Element, frame: Frame): DeckOp {
	return el.placement.kind === "absolute"
		? { type: "element.set", slideId, elementId: el.id, changes: frameChanges(el, frame) }
		: {
				type: "element.reparent",
				slideId,
				elementId: el.id,
				parentId: null,
				beforeId: null,
				placement: { kind: "absolute", frame },
			};
}

/** Click selects the leaf, except an explicit group selects as one (§5.2). */
function resolveSelectable(slide: Slide, leafId: string): string | null {
	if (!slide.elements[leafId]) return null;
	let id = leafId;
	for (;;) {
		const parentId = parentOf(slide, id);
		if (!parentId || slide.elements[parentId]!.type !== "group") return id;
		id = parentId;
	}
}

/**
 * Isolated slide DOM: skips re-renders during hover, pan/zoom, snap guides, marquee
 * drags and comment popovers when neither the slide, theme/faces, selection nor inline
 * text/code preview changed.
 */
const StageSlideCanvas = memo(function StageSlideCanvas({
	doc,
	slide,
	selection,
	editingTextId,
	codePreview,
	onAskFix,
}: {
	doc: Parameters<typeof SlideView>[0]["doc"];
	slide: Slide;
	selection: readonly string[];
	editingTextId: string | null;
	codePreview: { elementId: string; step: number } | null;
	onAskFix?: (message: string) => void;
}) {
	const selectedSet = useMemo(() => new Set(selection), [selection]);
	return (
		<SlideErrorBoundary resetKey={slide} onAskFix={onAskFix}>
			<SlideView
				doc={doc}
				slideId={slide.id}
				assetUrl={assetUrl}
				dataAttributes={(el) => ({
					"data-selected": selectedSet.has(el.id) ? "1" : "",
				})}
				elementStyle={(el) =>
					editingTextId === el.id ? { visibility: "hidden" } : undefined
				}
				codeStep={(el) => (codePreview?.elementId === el.id ? codePreview.step : undefined)}
			/>
		</SlideErrorBoundary>
	);
});
