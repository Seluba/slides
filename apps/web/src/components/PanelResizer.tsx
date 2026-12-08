import {
	type PointerEvent as ReactPointerEvent,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";

interface PanelResizerProps {
	/**
	 * Which outer edge of the panel the handle sits on. Dragging away from the
	 * panel (left on the right pane, right on the left pane) widens it.
	 */
	edge: "left" | "right";
	/** localStorage key the width is persisted under. */
	storageKey: string;
	fallbackWidth: number;
	min: number;
	max: number;
	label: string;
}

/**
 * Panel width with a 4px edge handle (DESIGN_SYSTEM "Panel"): invisible, shows
 * `border-strong` on hover and the accent while dragging. The width is clamped
 * so at least ~640px stay for the canvas and the inspector, and persisted to
 * localStorage when the drag ends.
 */
export function usePanelResizer({
	edge,
	storageKey,
	fallbackWidth,
	min,
	max,
	label,
}: PanelResizerProps) {
	const [width, setWidth] = useState(fallbackWidth);
	const [dragging, setDragging] = useState(false);
	const drag = useRef<{ startX: number; startWidth: number } | null>(null);

	useEffect(() => {
		const stored = Number(window.localStorage.getItem(storageKey));
		// oxlint-disable-next-line react/set-state-in-effect -- localStorage is read after hydration so SSR markup matches
		if (stored >= min && stored <= max) setWidth(stored);
	}, [storageKey, min, max]);

	const clamp = (w: number) => {
		const room = Math.max(min, window.innerWidth - 640);
		return Math.round(Math.min(Math.max(w, min), Math.min(max, room)));
	};
	const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
		e.currentTarget.setPointerCapture(e.pointerId);
		drag.current = { startX: e.clientX, startWidth: width };
		setDragging(true);
		document.body.style.userSelect = "none";
	};
	const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (!drag.current) return;
		const delta =
			edge === "right" ? e.clientX - drag.current.startX : drag.current.startX - e.clientX;
		setWidth(clamp(drag.current.startWidth + delta));
	};
	const onPointerUp = () => {
		if (!drag.current) return;
		drag.current = null;
		setDragging(false);
		document.body.style.userSelect = "";
		window.localStorage.setItem(storageKey, String(width));
	};

	const handle = (
		<div
			// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an interactive splitter, not a thematic break
			role="separator"
			aria-orientation="vertical"
			aria-label={label}
			className={`absolute inset-y-0 z-20 w-1 cursor-col-resize touch-none transition-colors duration-150 ${
				edge === "left" ? "-left-0.5" : "-right-0.5"
			} ${dragging ? "bg-brand" : "hover:bg-border-strong"}`}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
		/>
	);
	return { width, handle };
}

interface RowResizerProps {
	/** localStorage key the height is persisted under. */
	storageKey: string;
	fallbackHeight: number;
	min: number;
	label: string;
}

/** Height the stage keeps above the panels docked below it (Tailwind `min-h-40`). */
const STAGE_MIN_HEIGHT = 160;

/**
 * Height of a panel docked below the stage (speaker notes) with a
 * handle on its top edge: dragging up grows it. All docked panels together leave the stage
 * (the parent's `data-row-fill` child) at least STAGE_MIN_HEIGHT of their parent, when
 * dragged and when a persisted height is restored into a smaller window; the panel's
 * `shrink` with its `min` keeps that when the window shrinks later. Persisted to
 * localStorage when the drag ends. Attach `ref` and `style` to the panel.
 */
export function useRowResizer({ storageKey, fallbackHeight, min, label }: RowResizerProps) {
	const ref = useRef<HTMLElement>(null);
	const [height, setHeight] = useState(fallbackHeight);
	const [dragging, setDragging] = useState(false);
	const drag = useRef<{ startY: number; startHeight: number } | null>(null);

	const clamp = (h: number) => clampRow(ref.current, min, h);

	useLayoutEffect(() => {
		const stored = Number(window.localStorage.getItem(storageKey));
		// Measured once on mount; later the drag clamps, and `shrink` follows the window.
		if (stored >= min) setHeight(clampRow(ref.current, min, stored));
	}, [storageKey, min]);

	const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
		e.currentTarget.setPointerCapture(e.pointerId);
		// From the height on screen, which `shrink` may have reduced below the stored one.
		drag.current = { startY: e.clientY, startHeight: ref.current?.offsetHeight ?? height };
		setDragging(true);
		document.body.style.userSelect = "none";
	};
	const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (!drag.current) return;
		setHeight(clamp(drag.current.startHeight + (drag.current.startY - e.clientY)));
	};
	const onPointerUp = () => {
		if (!drag.current) return;
		drag.current = null;
		setDragging(false);
		document.body.style.userSelect = "";
		window.localStorage.setItem(storageKey, String(height));
	};

	const handle = (
		<div
			// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an interactive splitter, not a thematic break
			role="separator"
			aria-orientation="horizontal"
			aria-label={label}
			className={`absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize touch-none select-none ${
				dragging ? "bg-brand" : "hover:bg-border-strong"
			}`}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onLostPointerCapture={onPointerUp}
		/>
	);
	return { ref, handle, style: { height, minHeight: min } };
}

/** `h` within `min` and the room the parent has besides the stage and the other rows. */
function clampRow(el: HTMLElement | null, min: number, h: number): number {
	const parent = el?.parentElement;
	let max = Infinity;
	if (el && parent) {
		let others = 0;
		for (const child of parent.children)
			if (child !== el && !child.hasAttribute("data-row-fill"))
				others += (child as HTMLElement).offsetHeight;
		max = parent.clientHeight - STAGE_MIN_HEIGHT - others;
	}
	return Math.round(Math.max(min, Math.min(max, h)));
}
