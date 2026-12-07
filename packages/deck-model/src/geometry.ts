import type { Slide } from "./document";
import { type Frame, SLIDE_HEIGHT, SLIDE_WIDTH } from "./primitives";

export interface Point {
	x: number;
	y: number;
}
export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Four corners of a rotated frame in its parent's coordinate space. */
export function frameCorners(f: Frame): [Point, Point, Point, Point] {
	const cx = f.x + f.width / 2;
	const cy = f.y + f.height / 2;
	const rad = (f.rotation * Math.PI) / 180;
	const cos = Math.cos(rad);
	const sin = Math.sin(rad);
	const rot = (px: number, py: number): Point => ({
		x: cx + (px - cx) * cos - (py - cy) * sin,
		y: cy + (px - cx) * sin + (py - cy) * cos,
	});
	return [
		rot(f.x, f.y),
		rot(f.x + f.width, f.y),
		rot(f.x + f.width, f.y + f.height),
		rot(f.x, f.y + f.height),
	];
}

export function boundsOfPoints(points: Point[]): Rect {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const p of points) {
		minX = Math.min(minX, p.x);
		minY = Math.min(minY, p.y);
		maxX = Math.max(maxX, p.x);
		maxY = Math.max(maxY, p.y);
	}
	return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Axis-aligned bounds of a rotated frame. */
export function frameBounds(f: Frame): Rect {
	return boundsOfPoints(frameCorners(f));
}

export function unionRects(rects: Rect[]): Rect {
	return boundsOfPoints(
		rects.flatMap((r) => [
			{ x: r.x, y: r.y },
			{ x: r.x + r.width, y: r.y + r.height },
		]),
	);
}

const round = (n: number, step = 0.01) => Math.round(n / step) * step;

export type AlignKind = "left" | "centerX" | "right" | "top" | "centerY" | "bottom";

/** Returns per-id deltas that align the given world-space bounds within `target`. */
export function alignDeltas(
	items: Array<{ id: string; bounds: Rect }>,
	kind: AlignKind,
	target: Rect,
): Map<string, Point> {
	const out = new Map<string, Point>();
	for (const { id, bounds } of items) {
		let dx = 0;
		let dy = 0;
		switch (kind) {
			case "left":
				dx = target.x - bounds.x;
				break;
			case "centerX":
				dx = target.x + target.width / 2 - (bounds.x + bounds.width / 2);
				break;
			case "right":
				dx = target.x + target.width - (bounds.x + bounds.width);
				break;
			case "top":
				dy = target.y - bounds.y;
				break;
			case "centerY":
				dy = target.y + target.height / 2 - (bounds.y + bounds.height / 2);
				break;
			case "bottom":
				dy = target.y + target.height - (bounds.y + bounds.height);
				break;
		}
		out.set(id, { x: round(dx), y: round(dy) });
	}
	return out;
}

/** Evenly distributes items (≥3) along an axis using their world bounds; returns deltas. */
export function distributeDeltas(
	items: Array<{ id: string; bounds: Rect }>,
	axis: "x" | "y",
): Map<string, Point> {
	const out = new Map<string, Point>();
	if (items.length < 3) return out;
	const sorted = [...items].sort((a, b) =>
		axis === "x" ? a.bounds.x - b.bounds.x : a.bounds.y - b.bounds.y,
	);
	const first = sorted[0]!.bounds;
	const last = sorted.at(-1)!.bounds;
	const total = axis === "x" ? last.x + last.width - first.x : last.y + last.height - first.y;
	const sizes = sorted.reduce((s, i) => s + (axis === "x" ? i.bounds.width : i.bounds.height), 0);
	const gap = (total - sizes) / (sorted.length - 1);
	let cursor = axis === "x" ? first.x : first.y;
	for (const item of sorted) {
		const current = axis === "x" ? item.bounds.x : item.bounds.y;
		const delta = round(cursor - current);
		out.set(item.id, axis === "x" ? { x: delta, y: 0 } : { x: 0, y: delta });
		cursor += (axis === "x" ? item.bounds.width : item.bounds.height) + gap;
	}
	return out;
}

export interface SnapResult {
	dx: number;
	dy: number;
	guides: Array<{ axis: "x" | "y"; at: number }>;
}

/** Snaps a moving bounds rect to candidate lines (slide edges/center and other elements). */
export function snapBounds(
	moving: Rect,
	candidates: { x: number[]; y: number[] },
	threshold: number,
): SnapResult {
	const axisSnap = (own: number[], lines: number[]): { delta: number; at: number } | null => {
		let best: { delta: number; at: number } | null = null;
		for (const o of own) {
			for (const l of lines) {
				const d = l - o;
				if (
					Math.abs(d) <= threshold &&
					(best === null || Math.abs(d) < Math.abs(best.delta))
				)
					best = { delta: d, at: l };
			}
		}
		return best;
	};
	const result: SnapResult = { dx: 0, dy: 0, guides: [] };
	const sx = axisSnap(
		[moving.x, moving.x + moving.width / 2, moving.x + moving.width],
		candidates.x,
	);
	if (sx) {
		result.dx = sx.delta;
		result.guides.push({ axis: "x", at: sx.at });
	}
	const sy = axisSnap(
		[moving.y, moving.y + moving.height / 2, moving.y + moving.height],
		candidates.y,
	);
	if (sy) {
		result.dy = sy.delta;
		result.guides.push({ axis: "y", at: sy.at });
	}
	return result;
}

/** Candidate snap lines for a slide: edges, center, and other elements' absolute bounds. */
export function snapCandidates(
	slide: Slide,
	excludeIds: Set<string>,
): { x: number[]; y: number[] } {
	const x = [0, SLIDE_WIDTH / 2, SLIDE_WIDTH];
	const y = [0, SLIDE_HEIGHT / 2, SLIDE_HEIGHT];
	for (const id of slide.rootIds) {
		if (excludeIds.has(id)) continue;
		const el = slide.elements[id];
		if (!el || el.placement.kind !== "absolute" || !el.visible) continue;
		const b = frameBounds(el.placement.frame);
		x.push(b.x, b.x + b.width / 2, b.x + b.width);
		y.push(b.y, b.y + b.height / 2, b.y + b.height);
	}
	return { x, y };
}
