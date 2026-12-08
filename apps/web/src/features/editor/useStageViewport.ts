import { SLIDE_HEIGHT, SLIDE_WIDTH } from "@slides/deck-model";
import { useEffect, useLayoutEffect } from "react";
import { type EditorStore, clampZoom } from "./core/store";

/**
 * Manages the stage viewport: fit-to-window resizing, wheel panning, and trackpad/Ctrl+wheel
 * zooming around the pointer (including Safari's native gesture events).
 */
export function useStageViewport(
	store: EditorStore,
	containerEl: HTMLDivElement | null,
	fit: boolean,
) {
	// Fit-to-window zoom: on resize, and whenever fit is switched back on (zoom % button, ⌘0).
	useLayoutEffect(() => {
		const el = containerEl;
		if (!el || !fit) return;
		const apply = () => {
			if (!store.getState().viewport.fit) return;
			const rect = el.getBoundingClientRect();
			if (rect.width <= 0 || rect.height <= 0) return;
			const pad = rect.width < 640 || rect.height < 420 ? 16 : 64;
			const zoom = clampZoom(
				Math.min((rect.width - pad) / SLIDE_WIDTH, (rect.height - pad) / SLIDE_HEIGHT),
			);
			store.setViewport({
				zoom,
				panX: (rect.width - SLIDE_WIDTH * zoom) / 2,
				panY: (rect.height - SLIDE_HEIGHT * zoom) / 2,
			});
		};
		apply();
		const ro = new ResizeObserver(apply);
		ro.observe(el);
		return () => ro.disconnect();
	}, [store, fit, containerEl]);

	// Wheel pans; pinch (ctrl/meta + wheel, or Safari gesture events) zooms around the pointer.
	// Native non-passive listeners: React's wheel handler is passive, so preventDefault there
	// can't stop the browser from zooming the whole page. Updates coalesce to animation frames
	// so high-frequency trackpad events commit at most once per display frame.
	useEffect(() => {
		const el = containerEl;
		if (!el) return;
		let pending: { zoom: number; panX: number; panY: number } | null = null;
		let raf = 0;
		const flush = () => {
			raf = 0;
			if (!pending) return;
			const next = pending;
			pending = null;
			store.setViewport({ ...next, fit: false });
		};
		const schedule = (next: { zoom: number; panX: number; panY: number }) => {
			pending = next;
			if (!raf) raf = requestAnimationFrame(flush);
		};
		const currentViewport = () => pending ?? store.getState().viewport;
		const zoomAt = (clientX: number, clientY: number, next: (zoom: number) => number) => {
			const viewport = currentViewport();
			const rect = el.getBoundingClientRect();
			const mx = clientX - rect.left;
			const my = clientY - rect.top;
			const zoom = clampZoom(next(viewport.zoom));
			const k = zoom / viewport.zoom;
			schedule({
				zoom,
				panX: mx - (mx - viewport.panX) * k,
				panY: my - (my - viewport.panY) * k,
			});
		};
		const onWheel = (e: WheelEvent) => {
			e.preventDefault();
			if (e.ctrlKey || e.metaKey) {
				// Trackpad pinches send small deltas; clamp mouse-wheel notches to a comparable step.
				const delta = Math.max(-25, Math.min(25, e.deltaY));
				zoomAt(e.clientX, e.clientY, (z) => z * Math.exp(-delta * 0.01));
				return;
			}
			const viewport = currentViewport();
			schedule({
				zoom: viewport.zoom,
				panX: viewport.panX - e.deltaX,
				panY: viewport.panY - e.deltaY,
			});
		};
		// Safari reports trackpad pinches as gesture events (scale relative to gesture start).
		type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };
		let gestureScale = 1;
		const onGestureStart = (e: Event) => {
			e.preventDefault();
			gestureScale = 1;
		};
		const onGestureChange = (e: Event) => {
			e.preventDefault();
			const g = e as GestureEvent;
			const ratio = g.scale / gestureScale;
			gestureScale = g.scale;
			zoomAt(g.clientX, g.clientY, (z) => z * ratio);
		};
		// Two-finger pinch-zoom and pan on touch devices.
		let pinch: { dist: number; cx: number; cy: number } | null = null;
		const touchPair = (touches: TouchList) => {
			const a = touches[0]!;
			const b = touches[1]!;
			return {
				dist: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY),
				cx: (a.clientX + b.clientX) / 2,
				cy: (a.clientY + b.clientY) / 2,
			};
		};
		const onTouchStart = (e: TouchEvent) => {
			if (e.touches.length === 2) {
				e.preventDefault();
				pinch = touchPair(e.touches);
			} else {
				pinch = null;
			}
		};
		const onTouchMove = (e: TouchEvent) => {
			if (e.touches.length !== 2 || !pinch) return;
			e.preventDefault();
			const next = touchPair(e.touches);
			const viewport = currentViewport();
			const rect = el.getBoundingClientRect();
			const ratio = pinch.dist > 0 ? next.dist / pinch.dist : 1;
			const zoom = clampZoom(viewport.zoom * ratio);
			const k = zoom / viewport.zoom;
			const prevX = pinch.cx - rect.left;
			const prevY = pinch.cy - rect.top;
			const nextX = next.cx - rect.left;
			const nextY = next.cy - rect.top;
			schedule({
				zoom,
				panX: nextX - (prevX - viewport.panX) * k,
				panY: nextY - (prevY - viewport.panY) * k,
			});
			pinch = next;
		};
		const onTouchEnd = (e: TouchEvent) => {
			pinch = e.touches.length === 2 ? touchPair(e.touches) : null;
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		el.addEventListener("gesturestart", onGestureStart);
		el.addEventListener("gesturechange", onGestureChange);
		el.addEventListener("gestureend", onGestureStart);
		el.addEventListener("touchstart", onTouchStart, { passive: false });
		el.addEventListener("touchmove", onTouchMove, { passive: false });
		el.addEventListener("touchend", onTouchEnd);
		el.addEventListener("touchcancel", onTouchEnd);
		return () => {
			if (raf) cancelAnimationFrame(raf);
			el.removeEventListener("wheel", onWheel);
			el.removeEventListener("gesturestart", onGestureStart);
			el.removeEventListener("gesturechange", onGestureChange);
			el.removeEventListener("gestureend", onGestureStart);
			el.removeEventListener("touchstart", onTouchStart);
			el.removeEventListener("touchmove", onTouchMove);
			el.removeEventListener("touchend", onTouchEnd);
			el.removeEventListener("touchcancel", onTouchEnd);
		};
	}, [store, containerEl]);
}
