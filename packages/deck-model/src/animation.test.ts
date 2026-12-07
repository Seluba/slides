import { describe, expect, it } from "vitest";
import {
	BUILD_EASING_BEZIER,
	EASING_BEZIERS,
	applyEasing,
	buildPoseAt,
	clipDurationMs,
	clipValuesAt,
	cubicBezier,
	easingCss,
	propertyBase,
	trackValueAt,
} from "./animation";
import { type Build, type ClipKeyframe, type ClipTrack, easingName } from "./document";
import { defaultStyle } from "./defaults";
import { fixtureId } from "./fixtures";

// Ported from the timeline tests of the removed dev prototype (/dev/animations), against the
// persisted model: bezier easings, the implicit 0 ms keyframe and no width/height.

let n = 0;
const kf = (timeMs: number, value: number, easing: ClipKeyframe["easing"] = "ease-out") => ({
	id: fixtureId(++n),
	timeMs,
	value,
	easing,
});
const track = (property: ClipTrack["property"], keyframes: ClipKeyframe[]): ClipTrack => ({
	property,
	keyframes,
});

describe("easing", () => {
	it("fixes the endpoints and clamps outside [0,1]", () => {
		for (const name of easingName.options) {
			expect(applyEasing(name, 0)).toBe(0);
			expect(applyEasing(name, 1)).toBe(1);
			expect(applyEasing(name, -1)).toBe(0);
			expect(applyEasing(name, 2)).toBe(1);
		}
	});

	it("is monotonic and shaped like its CSS curve", () => {
		for (const name of Object.keys(EASING_BEZIERS) as (keyof typeof EASING_BEZIERS)[]) {
			let prev = 0;
			for (let i = 1; i <= 200; i++) {
				const v = applyEasing(name, i / 200);
				expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
				prev = v;
			}
		}
		expect(applyEasing("linear", 0.3)).toBe(0.3);
		expect(applyEasing("ease-in", 0.5)).toBeLessThan(0.5);
		expect(applyEasing("ease-out", 0.5)).toBeGreaterThan(0.5);
		expect(applyEasing("ease-in-out", 0.5)).toBeCloseTo(0.5, 6);
		expect(applyEasing("ease-in-out", 0.25) + applyEasing("ease-in-out", 0.75)).toBeCloseTo(
			1,
			6,
		);
		// CSS `ease` (0.25, 0.1, 0.25, 1) at 0.5 is 0.8024…: the solver matches browsers.
		expect(cubicBezier(0.25, 0.1, 0.25, 1)(0.5)).toBeCloseTo(0.8024, 4);
	});

	it("steps at the end of the segment", () => {
		expect(applyEasing("step", 0.999)).toBe(0);
		expect(easingCss("step")).toBe("steps(1, jump-end)");
		expect(easingCss("ease-out")).toBe("cubic-bezier(0, 0, 0.58, 1)");
	});
});

describe("trackValueAt", () => {
	it("holds endpoints and interpolates using the destination easing", () => {
		const t = track("opacity", [kf(0, 0), kf(500, 1)]);
		expect(trackValueAt(t, -100, 0.4)).toBe(0);
		expect(trackValueAt(t, 250, 0.4)).toBeCloseTo(applyEasing("ease-out", 0.5));
		expect(trackValueAt(t, 500, 0.4)).toBe(1);
		expect(trackValueAt(t, 1000, 0.4)).toBe(1);
	});

	it("eases each segment by the keyframe that ends it", () => {
		const t = track("x", [kf(0, 0), kf(100, 100, "linear"), kf(200, 0, "ease-in")]);
		expect(trackValueAt(t, 50, 0)).toBeCloseTo(50);
		expect(trackValueAt(t, 150, 0)).toBeCloseTo(100 - 100 * applyEasing("ease-in", 0.5));
		const stepped = track("x", [kf(0, 0), kf(100, 100, "step")]);
		expect(trackValueAt(stepped, 99, 0)).toBe(0);
		expect(trackValueAt(stepped, 100, 0)).toBe(100);
	});

	it("starts from the resting value when there is no 0 ms keyframe", () => {
		const t = track("opacity", [kf(400, 1, "linear"), kf(800, 0.2, "linear")]);
		expect(trackValueAt(t, 0, 0.6)).toBe(0.6);
		expect(trackValueAt(t, 200, 0.6)).toBeCloseTo(0.8);
		expect(trackValueAt(t, 600, 0.6)).toBeCloseTo(0.6);
		expect(trackValueAt(t, 900, 0.6)).toBe(0.2);
	});

	it("returns the destination value across a zero-length segment instead of NaN", () => {
		// Unsaved drafts may hold equal times; this track would fail the schema.
		const draft = track("x", [
			kf(100, 10, "linear"),
			kf(100, 20, "linear"),
			kf(200, 30, "linear"),
		]);
		for (const [t, v] of [
			[50, 5],
			[100, 20],
			[150, 25],
			[250, 30],
		] as const)
			expect(trackValueAt(draft, t, 0)).toBeCloseTo(v);
		const zero = track("x", [kf(0, 10, "linear"), kf(0, 20, "linear"), kf(100, 30, "linear")]);
		for (const t of [0, 1, 50, 100])
			expect(Number.isFinite(trackValueAt(zero, t, 0))).toBe(true);
		expect(trackValueAt(zero, 50, 0)).toBeCloseTo(25);
	});
});

describe("buildPoseAt", () => {
	const curve = cubicBezier(...BUILD_EASING_BEZIER);
	// The shown opacity is the target the caller passes: the resting opacity before the step.
	const b = (effect: Build["effect"], phase: Build["phase"] = "in"): Build => ({
		phase,
		effect,
		order: 1,
		auto: false,
		durationMs: 400,
		delayMs: 200,
	});

	it("holds the start pose through the delay and the end pose from the end on", () => {
		for (const t of [-50, 0, 199, 200])
			expect(buildPoseAt(b("rise"), t, 0.8)).toEqual({ opacity: 0, y: 32 });
		for (const t of [600, 5000])
			expect(buildPoseAt(b("rise"), t, 0.8)).toEqual({ opacity: 0.8, y: 0 });
		expect(buildPoseAt(b("rise", "out"), 0, 0.8)).toEqual({ opacity: 0.8, y: 0 });
		expect(buildPoseAt(b("rise", "out"), 600, 0.8)).toEqual({ opacity: 0, y: 32 });
		// A zero-length build is at its end from its delay on, like the Web Animation.
		expect(buildPoseAt({ ...b("fade"), durationMs: 0 }, 199, 0.8)).toEqual({ opacity: 0 });
		expect(buildPoseAt({ ...b("fade"), durationMs: 0 }, 200, 0.8)).toEqual({ opacity: 0.8 });
	});

	it("eases the whole effect with the presenter's build curve", () => {
		const e = curve(0.25); // 100 ms into a 400 ms build
		expect(e).toBeGreaterThan(0.25);
		const at = (effect: Build["effect"], phase: Build["phase"] = "in") =>
			buildPoseAt(b(effect, phase), 300, 0.8);
		expect(at("fade").opacity).toBeCloseTo(0.8 * e);
		expect(at("fade", "out").opacity).toBeCloseTo(0.8 * (1 - e));
		expect(at("rise")).toEqual({
			opacity: expect.closeTo(0.8 * e),
			y: expect.closeTo(32 * (1 - e)),
		});
		expect(at("drop").y).toBeCloseTo(-32 * (1 - e));
		expect(at("left")).toEqual({
			opacity: expect.closeTo(0.8 * e),
			x: expect.closeTo(-32 * (1 - e)),
		});
		expect(at("right").x).toBeCloseTo(32 * (1 - e));
		expect(at("right", "out").x).toBeCloseTo(32 * e);
		expect(at("scale").scale).toBeCloseTo(0.9 + 0.1 * e);
		expect(at("pop", "out")).toEqual({
			opacity: expect.closeTo(0.8 * (1 - e)),
			scale: expect.closeTo(1 - 0.2 * e),
		});
	});

	it("pops in through 1.05 at eased progress 0.7", () => {
		// Linear progress where the eased curve crosses 0.7, found by bisection.
		let lo = 0;
		let hi = 1;
		for (let i = 0; i < 60; i++) {
			const mid = (lo + hi) / 2;
			if (curve(mid) < 0.7) lo = mid;
			else hi = mid;
		}
		const peak = 200 + 400 * lo;
		expect(buildPoseAt(b("pop"), peak, 0.8)).toEqual({
			opacity: expect.closeTo(0.8, 6),
			scale: expect.closeTo(1.05, 6),
		});
		const early = buildPoseAt(b("pop"), 250, 0.8);
		const e = curve(50 / 400);
		expect(early.opacity).toBeCloseTo((0.8 * e) / 0.7);
		expect(early.scale).toBeCloseTo(0.8 + (0.25 * e) / 0.7);
		const late = buildPoseAt(b("pop"), 550, 0.8);
		const l = curve(350 / 400);
		expect(late).toEqual({
			opacity: 0.8,
			scale: expect.closeTo(1.05 - (0.05 * (l - 0.7)) / 0.3),
		});
		expect(buildPoseAt(b("pop"), 600, 0.8)).toEqual({ opacity: 0.8, scale: 1 });
	});
});

describe("clips", () => {
	const clip = {
		order: 1,
		auto: false,
		tracks: [track("opacity", [kf(400, 1, "linear")]), track("y", [kf(0, 48), kf(900, 0)])],
	};

	it("samples every track over the resting pose, falling back to base", () => {
		const el = { style: { ...defaultStyle, opacity: 0.5 } };
		expect(clipValuesAt(el, clip, 0)).toEqual({ opacity: 0.5, y: 48 });
		expect(clipValuesAt(el, clip, 200, { opacity: 0 })).toEqual({
			opacity: 0.5,
			y: 48 - 48 * applyEasing("ease-out", 200 / 900),
		});
		expect(clipDurationMs(clip)).toBe(900);
	});

	it("rests each property at its base: the element's opacity, no offset, unit scale", () => {
		const el = { style: { ...defaultStyle, opacity: 0.3 } };
		expect(
			["opacity", "x", "y", "scale", "rotation"].map((p) => propertyBase(el, p as never)),
		).toEqual([0.3, 0, 0, 1, 0]);
	});
});
