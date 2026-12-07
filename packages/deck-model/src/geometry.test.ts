import { describe, expect, it } from "vitest";
import { alignDeltas, distributeDeltas, frameBounds, frameCorners, snapBounds } from "./geometry";

describe("geometry", () => {
	it("rotated frame bounds enclose all corners", () => {
		const b = frameBounds({ x: 100, y: 100, width: 200, height: 100, rotation: 90 });
		expect(Math.round(b.width)).toBe(100);
		expect(Math.round(b.height)).toBe(200);
		expect(Math.round(b.x)).toBe(150);
		const corners = frameCorners({ x: 0, y: 0, width: 10, height: 10, rotation: 0 });
		expect(corners[2]).toEqual({ x: 10, y: 10 });
	});

	it("aligns and distributes using world bounds", () => {
		const items = [
			{ id: "a", bounds: { x: 0, y: 0, width: 100, height: 50 } },
			{ id: "b", bounds: { x: 300, y: 20, width: 100, height: 50 } },
			{ id: "c", bounds: { x: 900, y: 40, width: 100, height: 50 } },
		];
		expect(
			alignDeltas(items, "right", { x: 0, y: 0, width: 1920, height: 1080 }).get("a"),
		).toEqual({ x: 1820, y: 0 });
		const d = distributeDeltas(items, "x");
		expect(d.get("a")).toEqual({ x: 0, y: 0 });
		expect(d.get("b")).toEqual({ x: 150, y: 0 });
		expect(d.get("c")).toEqual({ x: 0, y: 0 });
	});

	it("snaps within threshold on each axis independently", () => {
		const r = snapBounds({ x: 955, y: 10, width: 10, height: 10 }, { x: [950], y: [500] }, 8);
		expect(r.dx).toBe(-5); // left edge snaps to 950
		expect(r.dy).toBe(0);
		expect(r.guides).toEqual([{ axis: "x", at: 950 }]);
		expect(
			snapBounds({ x: 955, y: 10, width: 10, height: 10 }, { x: [960], y: [] }, 8).dx,
		).toBe(0); // centre already on the line
	});
});
