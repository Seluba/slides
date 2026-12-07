import { describe, expect, it } from "vitest";
import {
	roughLinePath,
	roughPolygonPaths,
	roughPolylinePath,
	seededRandom,
	sketchOptions,
} from "./rough";

describe("rough strokes", () => {
	it("draws the same wobble for the same seed", () => {
		const a = roughLinePath(0, 0, 300, 120, { seed: "el-1" });
		expect(a).toBe(roughLinePath(0, 0, 300, 120, { seed: "el-1" }));
		expect(a).not.toBe(roughLinePath(0, 0, 300, 120, { seed: "el-2" }));
		const r1 = seededRandom("x");
		const r2 = seededRandom("x");
		expect([r1(), r1(), r1()]).toEqual([r2(), r2(), r2()]);
	});

	it("draws every segment twice and stays close to the clean line", () => {
		const d = roughPolylinePath(
			[
				{ x: 0, y: 0 },
				{ x: 200, y: 0 },
				{ x: 200, y: 100 },
			],
			{ seed: "s", ...sketchOptions("cartoonist") },
		);
		expect(d.match(/M /g)).toHaveLength(4);
		const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
		const xs = nums.filter((_, i) => i % 2 === 0);
		const ys = nums.filter((_, i) => i % 2 === 1);
		expect(Math.min(...xs)).toBeGreaterThan(-30);
		expect(Math.max(...xs)).toBeLessThan(230);
		expect(Math.min(...ys)).toBeGreaterThan(-30);
		expect(Math.max(...ys)).toBeLessThan(130);
	});

	it("is a clean cubic for architect sloppiness", () => {
		const d = roughLinePath(0, 0, 100, 0, { seed: 1, ...sketchOptions("architect") });
		expect(d.startsWith("M 0 0 C ")).toBe(true);
		expect(d.endsWith(" 100 0")).toBe(true);
	});

	it("closes a polygon with a fill outline and a sketched edge", () => {
		const tri = [
			{ x: 0, y: 0 },
			{ x: 20, y: 10 },
			{ x: 0, y: 20 },
		];
		const { fill, stroke } = roughPolygonPaths(tri, { seed: "head" });
		expect(fill.endsWith(" Z")).toBe(true);
		expect(stroke.match(/M /g)).toHaveLength(6);
	});
});
