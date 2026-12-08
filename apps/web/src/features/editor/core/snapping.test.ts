import { describe, expect, it } from "vitest";
import { buildSnapContext, snapMove, snapPoint, snapResize } from "./snapping";

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe("snapMove", () => {
	it("aligns a left edge with another object's left edge and draws a segment between them", () => {
		const ctx = buildSnapContext([rect(200, 100, 400, 80)]);
		const r = snapMove(rect(205, 400, 300, 60), ctx, 8);
		expect(r.dx).toBe(-5);
		const g = r.guides.find((g) => g.axis === "x" && g.at === 200)!;
		expect(g.kind).toBe("align");
		expect([g.from, g.to]).toEqual([100, 460]);
	});

	it("snaps to the slide center and content margins", () => {
		const ctx = buildSnapContext([], { top: 128, right: 128, bottom: 128, left: 128 });
		expect(snapMove(rect(860 + 4, 500, 200, 80), ctx, 8).dx).toBe(-4);
		const m = snapMove(rect(133, 131, 200, 80), ctx, 8);
		expect([m.dx, m.dy]).toEqual([-5, -3]);
		expect(m.guides.every((g) => g.kind === "margin")).toBe(true);
	});

	it("centers an object between two neighbours with equal gaps", () => {
		const ctx = buildSnapContext([rect(0, 0, 100, 100), rect(400, 0, 100, 100)]);
		// Equal gaps put the 100-wide box at x=200 (100px each side).
		const r = snapMove(rect(204, 0, 100, 100), ctx, 8);
		expect(r.dx).toBe(-4);
		expect(r.spacing.filter((s) => s.axis === "x")).toHaveLength(2);
	});

	it("matches a gap already used between other objects", () => {
		const ctx = buildSnapContext([rect(100, 300, 100, 50), rect(240, 300, 100, 50)]);
		// The existing gap is 40; dropping a box 43px right of the second one snaps to 40.
		const r = snapMove(rect(383, 900, 100, 50), { ...ctx }, 8);
		expect(r.dx).toBe(0); // different row: no spacing snap
		const r2 = snapMove(rect(383, 305, 100, 50), ctx, 8);
		expect(r2.dx).toBe(-3);
	});

	it("leaves an object alone outside the threshold", () => {
		const ctx = buildSnapContext([rect(200, 100, 400, 80)]);
		const r = snapMove(rect(230, 430, 300, 60), ctx, 8);
		expect([r.dx, r.dy, r.guides.length]).toEqual([0, 0, 0]);
	});
});

describe("snapResize", () => {
	it("snaps only the dragged edge and keeps the opposite edge fixed", () => {
		const ctx = buildSnapContext([rect(600, 0, 100, 100)]);
		const start = rect(100, 300, 300, 100);
		const r = snapResize(rect(100, 300, 495, 100), start, ctx, 8);
		expect(r.rect).toEqual(rect(100, 300, 500, 100));
		const left = snapResize(rect(-5, 300, 405, 100), start, ctx, 8);
		expect(left.rect).toEqual(rect(0, 300, 400, 100));
	});

	it("keeps the aspect ratio when asked", () => {
		const ctx = buildSnapContext([rect(500, 0, 10, 10)]);
		const start = rect(100, 100, 200, 100);
		const r = snapResize(rect(100, 100, 396, 198), start, ctx, 8, true);
		expect(r.rect).toEqual(rect(100, 100, 400, 200));
	});
});

describe("snapPoint", () => {
	it("pulls a connector end onto an object's center line", () => {
		const ctx = buildSnapContext([rect(200, 200, 200, 100)]);
		const p = snapPoint({ x: 297, y: 600 }, ctx, 8);
		expect(p.x).toBe(300);
	});
});
