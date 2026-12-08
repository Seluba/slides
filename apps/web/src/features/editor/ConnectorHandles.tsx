import type { ElementOf, Slide } from "@slides/deck-model";
import { connectorPath } from "@slides/slide-renderer";
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { cancelOnEscape } from "./core/cancelGesture";
import { useEditorStore } from "./core/EditorContext";
import {
	type Point,
	connectorEndpointChanges,
	connectorEndpoints,
	connectorGeometry,
	constrainAngle,
} from "./core/elements";
import { NO_FEEDBACK, type SnapContext, type SnapFeedback, snapPoint } from "./core/snapping";

/**
 * Endpoint handles for a selected line or arrow (§5.2): drag either end to re-route it. The
 * frame follows the endpoints, Shift snaps the angle to 15°, and the end snaps to slide edges
 * and other elements like a moved box does. The live preview mutates the rendered SVG the way
 * the transform handles do; one command is committed on release.
 */
export function ConnectorHandles({
	slide,
	element: el,
	target,
	zoom,
	toSlide,
	snapThreshold,
	snapContext,
	onGuides,
	onGesture,
}: {
	slide: Slide;
	element: ElementOf<"connector">;
	/** The connector's rendered `<svg>`; null while it is not in the DOM yet. */
	target: HTMLElement | null;
	zoom: number;
	toSlide: (clientX: number, clientY: number) => Point;
	snapThreshold: number;
	/** Smart-guide lines for this gesture; null when snapping is off. */
	snapContext: () => SnapContext | null;
	onGuides: (feedback: SnapFeedback) => void;
	onGesture: (active: boolean) => void;
}) {
	const store = useEditorStore();
	const [draft, setDraft] = useState<{ a: Point; b: Point } | null>(null);
	const dragging = useRef<"a" | "b" | null>(null);
	const snapCtx = useRef<SnapContext | null>(null);
	const stopEscape = useRef<(() => void) | null>(null);
	const cancelRef = useRef<() => void>(() => {});
	useEffect(() => () => cancelRef.current(), []);
	const ends = connectorEndpoints(el);
	if (!ends || !target) return null;
	const shown = draft ?? ends;

	const preview = (a: Point, b: Point) => {
		const g = connectorGeometry(a, b);
		// oxlint-disable-next-line react/immutability -- live gesture preview writes the DOM directly
		target.style.left = `${g.frame.x}px`;
		target.style.top = `${g.frame.y}px`;
		target.style.width = `${g.frame.width}px`;
		target.style.height = `${g.frame.height}px`;
		target
			.querySelector(":scope > path")
			?.setAttribute("d", connectorPath(g.x1, g.y1, g.x2, g.y2, el.route));
	};
	const restore = () => {
		if (el.placement.kind !== "absolute") return;
		const fr = el.placement.frame;
		// oxlint-disable-next-line react/immutability -- undo the live preview on cancel
		target.style.left = `${fr.x}px`;
		target.style.top = `${fr.y}px`;
		target.style.width = `${fr.width}px`;
		target.style.height = `${fr.height}px`;
		target
			.querySelector(":scope > path")
			?.setAttribute("d", connectorPath(el.x1, el.y1, el.x2, el.y2, el.route));
	};

	const onDown = (end: "a" | "b") => (e: ReactPointerEvent<HTMLButtonElement>) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		e.preventDefault();
		dragging.current = end;
		snapCtx.current = snapContext();
		e.currentTarget.setPointerCapture(e.pointerId);
		setDraft({ a: ends.a, b: ends.b });
		onGesture(true);
		stopEscape.current = cancelOnEscape(() => cancelRef.current());
	};
	cancelRef.current = () => {
		if (!dragging.current) return;
		dragging.current = null;
		snapCtx.current = null;
		stopEscape.current?.();
		stopEscape.current = null;
		onGuides(NO_FEEDBACK);
		onGesture(false);
		setDraft(null);
		restore();
	};
	const onMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
		const end = dragging.current;
		if (!end) return;
		e.stopPropagation();
		const fixed = end === "a" ? ends.b : ends.a;
		let p = toSlide(e.clientX, e.clientY);
		if (e.shiftKey) p = constrainAngle(fixed, p);
		if (!e.altKey && snapCtx.current) {
			const snap = snapPoint(p, snapCtx.current, snapThreshold);
			p = { x: snap.x, y: snap.y };
			onGuides(snap);
		} else onGuides(NO_FEEDBACK);
		const next = end === "a" ? { a: p, b: fixed } : { a: fixed, b: p };
		setDraft(next);
		preview(next.a, next.b);
	};
	const onUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
		const end = dragging.current;
		if (!end) return;
		e.stopPropagation();
		dragging.current = null;
		snapCtx.current = null;
		stopEscape.current?.();
		stopEscape.current = null;
		onGuides(NO_FEEDBACK);
		onGesture(false);
		const next = draft;
		setDraft(null);
		if (!next) return;
		const moved =
			next.a.x !== ends.a.x ||
			next.a.y !== ends.a.y ||
			next.b.x !== ends.b.x ||
			next.b.y !== ends.b.y;
		if (!moved) return;
		void store
			.commit(
				[
					{
						type: "element.set",
						slideId: slide.id,
						elementId: el.id,
						changes: connectorEndpointChanges(next.a, next.b),
					},
				],
				el.headStart === "none" && el.headEnd === "none"
					? "Move line end"
					: "Move arrow end",
			)
			.then((ok) => {
				if (!ok) restore();
			});
	};

	return (
		<>
			{(["a", "b"] as const).map((end) => {
				const p = shown[end];
				return (
					<button
						key={end}
						type="button"
						aria-label={end === "a" ? "Start point" : "End point"}
						data-connector-handle={end}
						className="pointer-events-auto absolute size-3 -translate-x-1/2 -translate-y-1/2 cursor-move rounded-full border-2 border-brand bg-background"
						style={{ left: p.x * zoom, top: p.y * zoom }}
						onPointerDown={onDown(end)}
						onPointerMove={onMove}
						onPointerUp={onUp}
						onPointerCancel={onUp}
					/>
				);
			})}
		</>
	);
}
