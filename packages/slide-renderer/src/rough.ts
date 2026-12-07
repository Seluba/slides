import type { Point, Sketch } from "@slides/deck-model";

/**
 * Hand-drawn strokes (Excalidraw's "sloppiness", after rough.js): every segment is drawn
 * twice with small, seeded offsets and a sideways bow. The jitter comes from a deterministic
 * generator seeded by the element id, so a sketched element looks the same on every render,
 * in thumbnails and in exports.
 */

/** Small deterministic PRNG (mulberry32) over a string or number seed. */
export function seededRandom(seed: string | number): () => number {
	let h = 1779033703 ^ String(seed).length;
	for (const ch of String(seed)) {
		h = Math.imul(h ^ ch.charCodeAt(0), 3432918353);
		h = (h << 13) | (h >>> 19);
	}
	let a = h >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export interface RoughOptions {
	/** Anything stable for the drawn thing (the element id); the same seed draws the same wobble. */
	seed: string | number;
	/** 0 is a clean line, 1 is rough.js's default ("artist"), 2+ is "cartoonist". */
	roughness?: number;
	/** Side bulge of each stroke; 1 is rough.js's default. */
	bowing?: number;
}

/**
 * Roughness and bowing per sloppiness level. Excalidraw uses 0 / 1 / 2 at 100% zoom on small
 * shapes; slides are 1920px wide and usually shown at a third of that, so the levels are
 * scaled up to read the same on the canvas and in exports.
 */
export function sketchOptions(sketch: Sketch | undefined): { roughness: number; bowing: number } {
	switch (sketch) {
		case "artist":
			return { roughness: 3, bowing: 3 };
		case "cartoonist":
			return { roughness: 6, bowing: 5 };
		default:
			return { roughness: 0, bowing: 0 };
	}
}

const f = (n: number) => Math.round(n * 100) / 100;

function roughSegment(
	x1: number,
	y1: number,
	x2: number,
	y2: number,
	rand: () => number,
	roughness: number,
	bowing: number,
): string {
	const lengthSq = (x1 - x2) ** 2 + (y1 - y2) ** 2;
	const length = Math.sqrt(lengthSq);
	// rough.js `_line`: short strokes wobble less; long ones cap at a 2px base offset.
	let maxOffset = 2;
	if (lengthSq < 200 * 200) maxOffset = length / 100;
	if (maxOffset > 2) maxOffset = 2;
	const halfOffset = maxOffset / 2;
	const diverge = 0.2 + rand() * 0.2;
	const midDispX = (bowing * maxOffset * (y2 - y1)) / 200;
	const midDispY = (bowing * maxOffset * (x1 - x2)) / 200;
	const off = (amount: number) => (rand() * 2 - 1) * amount * roughness;
	const stroke = (o: number) => {
		const sx = x1 + off(o);
		const sy = y1 + off(o);
		const c1x = midDispX + x1 + (x2 - x1) * diverge + off(o);
		const c1y = midDispY + y1 + (y2 - y1) * diverge + off(o);
		const c2x = midDispX + x1 + 2 * (x2 - x1) * diverge + off(o);
		const c2y = midDispY + y1 + 2 * (y2 - y1) * diverge + off(o);
		const ex = x2 + off(o);
		const ey = y2 + off(o);
		return `M ${f(sx)} ${f(sy)} C ${f(c1x)} ${f(c1y)} ${f(c2x)} ${f(c2y)} ${f(ex)} ${f(ey)}`;
	};
	return `${stroke(maxOffset)} ${stroke(halfOffset)}`;
}

/** One hand-drawn segment as two overlapping cubic strokes. */
export function roughLinePath(
	x1: number,
	y1: number,
	x2: number,
	y2: number,
	options: RoughOptions,
): string {
	return roughPolylinePath(
		[
			{ x: x1, y: y1 },
			{ x: x2, y: y2 },
		],
		options,
	);
}

/** A hand-drawn open polyline: every segment drawn twice, sharing one random stream. */
export function roughPolylinePath(points: Point[], options: RoughOptions): string {
	const rand = seededRandom(options.seed);
	const roughness = options.roughness ?? 1;
	const bowing = options.bowing ?? 1;
	const parts: string[] = [];
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1]!;
		const b = points[i]!;
		parts.push(roughSegment(a.x, a.y, b.x, b.y, rand, roughness, bowing));
	}
	return parts.join(" ");
}

/**
 * A hand-drawn closed polygon: a slightly jittered fill outline plus the sketched edges.
 * Returns the two paths separately so the fill can be drawn under the stroke.
 */
export function roughPolygonPaths(
	points: Point[],
	options: RoughOptions,
): { fill: string; stroke: string } {
	const rand = seededRandom(`${options.seed}:fill`);
	const roughness = options.roughness ?? 1;
	const jitter = (n: number) => f(n + (rand() * 2 - 1) * roughness * 0.6);
	const fill = `M ${points.map((p) => `${jitter(p.x)} ${jitter(p.y)}`).join(" L ")} Z`;
	const closed = [...points, points[0]!];
	return { fill, stroke: roughPolylinePath(closed, options) };
}
