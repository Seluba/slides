import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import Moveable, {
	type OnResize,
	type OnResizeEnd,
	type OnRotate,
	type OnRotateEnd,
} from "react-moveable";
import type { Frame } from "@slides/deck-model";
import { cancelOnEscape } from "../core/cancelGesture";

const ROTATION_SNAP_DEG = 15;

/** What the gesture being previewed is: snapping treats resizes and rotations differently. */
export interface TransformGesture {
	kind: "resize" | "rotate";
	/** The frame when the gesture started. */
	start: Frame;
	keepRatio: boolean;
	/** Alt held: move freely, no snapping. */
	free: boolean;
}

/**
 * Transform adapter (§5.1/§5.2): wraps react-moveable behind a small interface so
 * it can be replaced by custom handles without touching geometry or the stage.
 * Gestures are buffered locally and committed once on pointer-up.
 */
interface TransformControllerProps {
	target: HTMLElement | null;
	frame: Frame;
	/** Stage zoom; updates handle geometry in place without remounting Moveable. */
	zoom?: number;
	rotatable?: boolean;
	resizable?: boolean;
	keepRatio?: boolean;
	/** Called during gestures; may return an adjusted (snapped) frame to apply instead. */
	onPreview?: (frame: Frame, gesture: TransformGesture) => Frame | void;
	onCommit: (frame: Frame) => void;
	/** Called when a resize/rotate gesture starts (true) and ends (false). */
	onGesture?: (active: boolean) => void;
}

interface ActiveGesture {
	target: HTMLElement | null;
	style: string;
	cancelled: boolean;
	onGesture?: (active: boolean) => void;
	stopEscape: () => void;
}

function restorePreview(g: ActiveGesture) {
	if (g.target) g.target.style.cssText = g.style;
}

export function TransformController({
	target,
	frame,
	zoom,
	rotatable = true,
	resizable = true,
	keepRatio = false,
	onPreview,
	onCommit,
	onGesture,
}: TransformControllerProps): ReactNode {
	const moveableRef = useRef<Moveable>(null);
	const draft = useRef<Frame>(frame);
	const gestureStart = useRef<Frame>(frame);
	const [shiftHeld, setShiftHeld] = useState(false);
	const active = useRef<ActiveGesture | null>(null);
	// Not mid-gesture: a re-render (snap guides) would reset the draft and drop the resize.
	useEffect(() => {
		if (!active.current) draft.current = frame;
	}, [frame.x, frame.y, frame.width, frame.height, frame.rotation]);
	useLayoutEffect(() => {
		moveableRef.current?.updateRect();
	}, [zoom, frame.x, frame.y, frame.width, frame.height, frame.rotation]);
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Shift") setShiftHeld(e.type === "keydown");
		};
		const clear = () => setShiftHeld(false);
		window.addEventListener("keydown", onKey);
		window.addEventListener("keyup", onKey);
		window.addEventListener("blur", clear);
		return () => {
			window.removeEventListener("keydown", onKey);
			window.removeEventListener("keyup", onKey);
			window.removeEventListener("blur", clear);
		};
	}, []);
	const sameFrame = (a: Frame, b: Frame) =>
		a.x === b.x &&
		a.y === b.y &&
		a.width === b.width &&
		a.height === b.height &&
		a.rotation === b.rotation;
	// Unmounted mid-gesture: drop the uncommitted preview.
	useEffect(
		() => () => {
			const g = active.current;
			if (!g) return;
			active.current = null;
			g.stopEscape();
			restorePreview(g);
			g.onGesture?.(false);
		},
		[],
	);
	const begin = () => {
		onGesture?.(true);
		gestureStart.current = draft.current;
		const g: ActiveGesture = {
			target,
			style: target?.style.cssText ?? "",
			cancelled: false,
			onGesture,
			stopEscape: () => {},
		};
		g.stopEscape = cancelOnEscape(() => {
			g.cancelled = true;
			// stopDrag fires no onResizeEnd / onRotateEnd.
			moveableRef.current?.stopDrag();
			if (active.current === g) finish();
		});
		active.current = g;
	};
	/** A click without movement produces no command (keeps redo history intact). */
	const finish = () => {
		const g = active.current;
		active.current = null;
		g?.stopEscape();
		onGesture?.(false);
		if (g?.cancelled) {
			restorePreview(g);
			draft.current = gestureStart.current;
			moveableRef.current?.updateRect();
			return;
		}
		if (!sameFrame(draft.current, gestureStart.current)) onCommit(draft.current);
	};
	// Refs are null during SSR, so the handle library never renders on the server.
	if (!target) return null;

	const apply = (next: Partial<Frame>, kind: TransformGesture["kind"], input?: Event | null) => {
		draft.current = { ...draft.current, ...next };
		const adjusted = onPreview?.(draft.current, {
			kind,
			start: gestureStart.current,
			keepRatio: keepRatio || shiftHeld,
			free: Boolean((input as MouseEvent | null | undefined)?.altKey),
		});
		if (adjusted) draft.current = adjusted;
		const f = draft.current;
		// The live preview writes the target's DOM directly during a gesture (no re-render per
		// frame); the committed frame re-renders it from the document.
		// oxlint-disable-next-line react/immutability
		target.style.left = `${f.x}px`;
		target.style.top = `${f.y}px`;
		target.style.width = `${f.width}px`;
		target.style.height = `${f.height}px`;
		target.style.transform = f.rotation ? `rotate(${f.rotation}deg)` : "";
	};

	return (
		<Moveable
			ref={moveableRef}
			target={target}
			className="slider-moveable"
			resizable={resizable}
			rotatable={rotatable}
			keepRatio={keepRatio || shiftHeld}
			origin={false}
			throttleDrag={0}
			throttleResize={0}
			throttleRotate={0}
			// Claude-style chrome: corner squares, resizable edges, rotate by dragging just outside a corner.
			rotationPosition="none"
			rotateAroundControls={rotatable}
			edge={resizable}
			linePadding={resizable ? 8 : 0}
			controlPadding={rotatable ? 28 : 0}
			renderDirections={resizable ? ["nw", "ne", "sw", "se"] : []}
			onResizeStart={(e) => {
				begin();
				e.setOrigin(["%", "%"]);
				if (e.dragStart) e.dragStart.set([draft.current.x, draft.current.y]);
			}}
			onResize={(e: OnResize) =>
				apply(
					{
						width: e.width,
						height: e.height,
						x: e.drag.beforeTranslate[0]!,
						y: e.drag.beforeTranslate[1]!,
					},
					"resize",
					e.inputEvent,
				)
			}
			onResizeEnd={(_e: OnResizeEnd) => finish()}
			onRotateStart={(e) => {
				begin();
				e.set(draft.current.rotation);
			}}
			onRotate={(e: OnRotate) => {
				const raw = e.beforeRotation;
				const snapped =
					(e.inputEvent as MouseEvent | PointerEvent | undefined)?.shiftKey || shiftHeld
						? Math.round(raw / ROTATION_SNAP_DEG) * ROTATION_SNAP_DEG
						: raw;
				apply({ rotation: snapped }, "rotate", e.inputEvent);
			}}
			onRotateEnd={(_e: OnRotateEnd) => finish()}
		/>
	);
}
