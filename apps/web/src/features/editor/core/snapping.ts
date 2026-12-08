import { type Rect, SLIDE_HEIGHT, SLIDE_WIDTH } from "@slides/deck-model";

/**
 * Smart guides: while an object is moved or resized, its edges and center snap to the
 * slide's edges/center, the slide's content margins, and the edges/centers of every other
 * visible object (flow-laid text included); moves also snap to equal spacing between
 * neighbours. All coordinates are slide pixels; the threshold is converted from screen px
 * by the caller so the pull feels the same at every zoom.
 */

export type Axis = "x" | "y";

/** One line an anchor can snap to. `source` is the object it came from (none for slide lines). */
interface SnapLine {
	at: number;
	kind: "slide" | "margin" | "element";
	source?: Rect;
}

export interface SnapContext {
	x: SnapLine[];
	y: SnapLine[];
	/** Other objects' bounds, for equal-spacing snaps. */
	rects: Rect[];
}

/** A guide line drawn on the stage, spanning `from`→`to` along the other axis. */
export interface Guide {
	axis: Axis;
	at: number;
	from: number;
	to: number;
	kind: "align" | "margin" | "slide";
}

/** A measured gap (shown as a bracket with its size) along `axis`, at `cross` on the other axis. */
export interface SpacingMark {
	axis: Axis;
	from: number;
	to: number;
	cross: number;
}

export interface SnapFeedback {
	guides: Guide[];
	spacing: SpacingMark[];
}

export const NO_FEEDBACK: SnapFeedback = { guides: [], spacing: [] };

const EPS = 0.5;

interface Insets {
	top: number;
	right: number;
	bottom: number;
	left: number;
}

export function buildSnapContext(rects: Rect[], margins?: Insets | null): SnapContext {
	const x: SnapLine[] = [
		{ at: 0, kind: "slide" },
		{ at: SLIDE_WIDTH / 2, kind: "slide" },
		{ at: SLIDE_WIDTH, kind: "slide" },
	];
	const y: SnapLine[] = [
		{ at: 0, kind: "slide" },
		{ at: SLIDE_HEIGHT / 2, kind: "slide" },
		{ at: SLIDE_HEIGHT, kind: "slide" },
	];
	if (margins) {
		if (margins.left > 0) x.push({ at: margins.left, kind: "margin" });
		if (margins.right > 0) x.push({ at: SLIDE_WIDTH - margins.right, kind: "margin" });
		if (margins.top > 0) y.push({ at: margins.top, kind: "margin" });
		if (margins.bottom > 0) y.push({ at: SLIDE_HEIGHT - margins.bottom, kind: "margin" });
	}
	const kept = rects.filter((r) => r.width > 0 || r.height > 0);
	for (const r of kept) {
		x.push(
			{ at: r.x, kind: "element", source: r },
			{ at: r.x + r.width / 2, kind: "element", source: r },
			{ at: r.x + r.width, kind: "element", source: r },
		);
		y.push(
			{ at: r.y, kind: "element", source: r },
			{ at: r.y + r.height / 2, kind: "element", source: r },
			{ at: r.y + r.height, kind: "element", source: r },
		);
	}
	return { x, y, rects: kept };
}

const start = (r: Rect, a: Axis) => (a === "x" ? r.x : r.y);
const size = (r: Rect, a: Axis) => (a === "x" ? r.width : r.height);
const end = (r: Rect, a: Axis) => start(r, a) + size(r, a);
const other = (a: Axis): Axis => (a === "x" ? "y" : "x");
const overlaps = (a: Rect, b: Rect, axis: Axis) =>
	start(a, axis) < end(b, axis) - EPS && start(b, axis) < end(a, axis) - EPS;

function nearestLine(anchors: number[], lines: SnapLine[], threshold: number) {
	let best: number | null = null;
	for (const a of anchors) {
		for (const l of lines) {
			const d = l.at - a;
			if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
		}
	}
	return best;
}

/** Equal-spacing candidates for a rect moving along `axis`: centered between neighbours, or matching an existing gap. */
function spacingSnap(moving: Rect, rects: Rect[], axis: Axis, threshold: number) {
	const cross = other(axis);
	const row = rects.filter((r) => overlaps(r, moving, cross));
	const before = row
		.filter((r) => end(r, axis) <= start(moving, axis) + threshold)
		.sort((a, b) => end(b, axis) - end(a, axis))[0];
	const after = row
		.filter((r) => start(r, axis) >= end(moving, axis) - threshold)
		.sort((a, b) => start(a, axis) - start(b, axis))[0];
	let best: { delta: number; gap: number } | null = null;
	const consider = (delta: number, gap: number) => {
		if (gap <= 0 || Math.abs(delta) > threshold) return;
		if (!best || Math.abs(delta) < Math.abs(best.delta)) best = { delta, gap };
	};
	if (before && after) {
		const gap = (start(after, axis) - end(before, axis) - size(moving, axis)) / 2;
		consider(end(before, axis) + gap - start(moving, axis), gap);
	}
	// Gaps already used between other objects that line up on the cross axis.
	const gaps: number[] = [];
	const sorted = [...rects].sort((a, b) => start(a, axis) - start(b, axis));
	for (let i = 0; i < sorted.length; i++) {
		for (let j = i + 1; j < sorted.length; j++) {
			const a = sorted[i]!;
			const b = sorted[j]!;
			if (!overlaps(a, b, cross)) continue;
			const g = start(b, axis) - end(a, axis);
			if (g > 0) gaps.push(g);
			break;
		}
	}
	for (const g of gaps) {
		if (before) consider(end(before, axis) + g - start(moving, axis), g);
		if (after) consider(start(after, axis) - g - end(moving, axis), g);
	}
	return best as { delta: number; gap: number } | null;
}

/** Gap marks for every pair of row neighbours spaced exactly `gap` apart (including the moved rect). */
function spacingMarks(moving: Rect, rects: Rect[], axis: Axis, gap: number): SpacingMark[] {
	const cross = other(axis);
	const all = [...rects, moving];
	const marks: SpacingMark[] = [];
	const sorted = [...all].sort((a, b) => start(a, axis) - start(b, axis));
	for (let i = 0; i < sorted.length; i++) {
		for (let j = i + 1; j < sorted.length; j++) {
			const a = sorted[i]!;
			const b = sorted[j]!;
			if (!overlaps(a, b, cross)) continue;
			const g = start(b, axis) - end(a, axis);
			if (Math.abs(g - gap) < EPS) {
				const lo = Math.max(start(a, cross), start(b, cross));
				const hi = Math.min(end(a, cross), end(b, cross));
				marks.push({ axis, from: end(a, axis), to: start(b, axis), cross: (lo + hi) / 2 });
			}
			break;
		}
	}
	// Only keep marks when the moved rect takes part in the pattern.
	return marks.some((m) => m.from === end(moving, axis) || m.to === start(moving, axis))
		? marks
		: [];
}

/** Guide lines for every snap line the rect's anchors now sit on. */
function guidesFor(rect: Rect, ctx: SnapContext, axes: { x: number[]; y: number[] }): Guide[] {
	const guides: Guide[] = [];
	for (const axis of ["x", "y"] as const) {
		const cross = other(axis);
		const hits = new Map<number, SnapLine[]>();
		for (const a of axes[axis]) {
			for (const l of ctx[axis]) {
				if (Math.abs(l.at - a) < EPS) hits.set(l.at, [...(hits.get(l.at) ?? []), l]);
			}
		}
		for (const [at, lines] of hits) {
			const fullLength = lines.some((l) => !l.source);
			const kind = lines.some((l) => l.kind === "element")
				? "align"
				: lines.some((l) => l.kind === "margin")
					? "margin"
					: "slide";
			if (fullLength && kind !== "align") {
				guides.push({ axis, at, from: 0, to: cross === "x" ? SLIDE_WIDTH : SLIDE_HEIGHT, kind });
				continue;
			}
			let from = start(rect, cross);
			let to = end(rect, cross);
			for (const l of lines) {
				if (!l.source) continue;
				from = Math.min(from, start(l.source, cross));
				to = Math.max(to, end(l.source, cross));
			}
			guides.push({ axis, at, from, to, kind });
		}
	}
	return guides;
}

const anchorsOf = (r: Rect, a: Axis) => [start(r, a), start(r, a) + size(r, a) / 2, end(r, a)];

/** Snaps a moving rect (the selection's bounds) by translation. */
export function snapMove(
	moving: Rect,
	ctx: SnapContext,
	threshold: number,
): { dx: number; dy: number } & SnapFeedback {
	const delta = { x: 0, y: 0 };
	const spacingGap: { x: number | null; y: number | null } = { x: null, y: null };
	for (const axis of ["x", "y"] as const) {
		const align = nearestLine(anchorsOf(moving, axis), ctx[axis], threshold);
		const spacing = spacingSnap(moving, ctx.rects, axis, threshold);
		if (align !== null && (!spacing || Math.abs(align) <= Math.abs(spacing.delta))) {
			delta[axis] = align;
		} else if (spacing) {
			delta[axis] = spacing.delta;
			spacingGap[axis] = spacing.gap;
		}
	}
	const snapped = { ...moving, x: moving.x + delta.x, y: moving.y + delta.y };
	const guides = guidesFor(snapped, ctx, { x: anchorsOf(snapped, "x"), y: anchorsOf(snapped, "y") });
	const spacing: SpacingMark[] = [];
	for (const axis of ["x", "y"] as const) {
		const gap = spacingGap[axis];
		if (gap !== null) spacing.push(...spacingMarks(snapped, ctx.rects, axis, gap));
	}
	return { dx: delta.x, dy: delta.y, guides, spacing };
}

/**
 * Snaps a resize: only the edges that moved since the gesture started follow the guides, so
 * the opposite edge stays put. With `keepRatio` the closer of the two snaps wins and the other
 * side follows the aspect ratio.
 */
export function snapResize(
	rect: Rect,
	startRect: Rect,
	ctx: SnapContext,
	threshold: number,
	keepRatio = false,
): { rect: Rect } & SnapFeedback {
	const moved = {
		left: Math.abs(rect.x - startRect.x) > 0.01,
		right: Math.abs(end(rect, "x") - end(startRect, "x")) > 0.01,
		top: Math.abs(rect.y - startRect.y) > 0.01,
		bottom: Math.abs(end(rect, "y") - end(startRect, "y")) > 0.01,
	};
	// A centered resize moves both edges; leave it alone rather than skew it.
	const xEdge = moved.left && !moved.right ? "left" : moved.right && !moved.left ? "right" : null;
	const yEdge = moved.top && !moved.bottom ? "top" : moved.bottom && !moved.top ? "bottom" : null;
	const xAt = xEdge === "left" ? rect.x : xEdge === "right" ? end(rect, "x") : null;
	const yAt = yEdge === "top" ? rect.y : yEdge === "bottom" ? end(rect, "y") : null;
	let dx = xAt === null ? null : nearestLine([xAt], ctx.x, threshold);
	let dy = yAt === null ? null : nearestLine([yAt], ctx.y, threshold);
	if (keepRatio && dx !== null && dy !== null) {
		if (Math.abs(dx) <= Math.abs(dy)) dy = null;
		else dx = null;
	}
	const out = { ...rect };
	const ratio = startRect.height > 0 ? startRect.width / startRect.height : 1;
	if (dx !== null) {
		if (xEdge === "left") {
			out.x += dx;
			out.width -= dx;
		} else out.width += dx;
		if (keepRatio && yEdge) {
			const h = out.width / ratio;
			if (yEdge === "top") out.y = end(rect, "y") - h;
			out.height = h;
		}
	}
	if (dy !== null) {
		if (yEdge === "top") {
			out.y += dy;
			out.height -= dy;
		} else out.height += dy;
		if (keepRatio && xEdge) {
			const w = out.height * ratio;
			if (xEdge === "left") out.x = end(rect, "x") - w;
			out.width = w;
		}
	}
	if (out.width < 1 || out.height < 1) return { rect, ...NO_FEEDBACK };
	const xs = xEdge === "left" ? [out.x] : xEdge === "right" ? [end(out, "x")] : [];
	const ys = yEdge === "top" ? [out.y] : yEdge === "bottom" ? [end(out, "y")] : [];
	return { rect: out, guides: guidesFor(out, ctx, { x: xs, y: ys }), spacing: [] };
}

/** Snaps a single point (a connector endpoint). */
export function snapPoint(
	p: { x: number; y: number },
	ctx: SnapContext,
	threshold: number,
): { x: number; y: number } & SnapFeedback {
	const dx = nearestLine([p.x], ctx.x, threshold) ?? 0;
	const dy = nearestLine([p.y], ctx.y, threshold) ?? 0;
	const q = { x: p.x + dx, y: p.y + dy };
	const r = { x: q.x, y: q.y, width: 0, height: 0 };
	return { ...q, guides: guidesFor(r, ctx, { x: [q.x], y: [q.y] }), spacing: [] };
}

const STORAGE_KEY = "slides.editor.snapping";

export function readSnappingPreference(): boolean {
	if (typeof localStorage === "undefined") return true;
	return localStorage.getItem(STORAGE_KEY) !== "off";
}

export function writeSnappingPreference(on: boolean) {
	if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
}
