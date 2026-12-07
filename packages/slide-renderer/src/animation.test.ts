import {
	type BezierTuple,
	type Pose,
	type Slide,
	type TrackProperty,
	BUILD_EASING_BEZIER,
	CLIP_SLIDE,
	EASING_BEZIERS,
	POSE_TOLERANCE,
	clipDeck,
	clipDeckWith as deckWith,
	cubicBezier,
	fixtureBuild as build,
	fixtureClip as clip,
	fixtureId,
	fixtureKeyframe as key,
	fullPose,
	hiddenAfter,
	pinnedFixture as pinned,
	restingAfter,
	restingValue,
	slideMotion,
	stepPoseAt,
} from "@slides/deck-model";
import { describe, expect, it } from "vitest";
import {
	type ClipAnimation,
	type CompiledStep,
	bezierParam,
	compileStep,
	compiledStep,
	splitBezier,
} from "./animation";

// ---------- a numeric WAAPI interpreter (offsets, per-interval easings, composite) ----------

function easingFn(css: string): (p: number) => number {
	if (css === "linear") return (p) => p;
	if (css === "steps(1, jump-end)") return (p) => (p >= 1 ? 1 : 0);
	const m = /^cubic-bezier\(([^)]+)\)$/.exec(css);
	if (!m) throw new Error(`unknown easing ${css}`);
	const [x1, y1, x2, y2] = m[1]!.split(",").map(Number) as [number, number, number, number];
	return cubicBezier(x1, y1, x2, y2);
}

const parse = (property: string, value: string | number): number[] =>
	property === "translate"
		? String(value)
				.split(" ")
				.map((v) => Number.parseFloat(v))
		: [Number.parseFloat(String(value))];

/** One animation's value at progress p (WAAPI keyframe interval selection, fill backwards). */
function valueAt(anim: ClipAnimation, p: number): number[] {
	const ks = anim.keyframes;
	let i = 0;
	// The last keyframe at or before p starts the interval (later duplicates win: a jump).
	for (let k = 0; k < ks.length; k++) if ((ks[k]!.offset as number) <= p) i = k;
	const a = ks[i]!;
	const b = ks[i + 1];
	const va = parse(anim.property, a[anim.property] as string | number);
	if (!b) return va;
	const vb = parse(anim.property, b[anim.property] as string | number);
	const span = (b.offset as number) - (a.offset as number);
	const local = span > 0 ? (p - (a.offset as number)) / span : 1;
	const e = easingFn(a.easing as string)(local);
	return va.map((v, j) => v + (vb[j]! - v) * e);
}

/**
 * The pose a browser shows `timeMs` into a step: the base (rest pose after the step, the
 * build hidden state as opacity 0) under the step's compiled animations.
 */
function compiledPose(
	slide: Slide,
	compiled: CompiledStep,
	step: number,
	elementId: string,
	timeMs: number,
): Required<Pose> {
	const motion = slideMotion(slide);
	const pose = fullPose(restingAfter(motion, step + 1), slide.elements[elementId]!);
	if (hiddenAfter(motion, step + 1).has(elementId)) pose.opacity = 0;
	const p = timeMs / compiled.durationMs;
	if (p >= 1) return pose; // finished: fill backwards only
	let translate: number[] | null = null;
	for (const anim of compiled.elements.get(elementId) ?? []) {
		const v = valueAt(anim, p);
		if (anim.property === "translate")
			translate =
				anim.composite === "add" && translate ? translate.map((t, j) => t + v[j]!) : v;
		else if (anim.property === "opacity") pose.opacity = v[0]!;
		else if (anim.property === "scale") pose.scale = v[0]!;
		else pose.rotation = v[0]!;
	}
	if (translate) [pose.x, pose.y] = translate as [number, number];
	return pose;
}

/** stepPoseAt with every property filled (missing ones rest at base). */
function truePose(slide: Slide, step: number, elementId: string, timeMs: number): Required<Pose> {
	return fullPose(
		stepPoseAt(slide, slideMotion(slide), step, timeMs),
		slide.elements[elementId]!,
	);
}

function expectClose(
	actual: Required<Pose>,
	expected: Required<Pose>,
	where: string,
	only?: TrackProperty[],
) {
	for (const p of only ?? (Object.keys(POSE_TOLERANCE) as TrackProperty[])) {
		const error = Math.abs(actual[p] - expected[p]);
		if (!(error <= POSE_TOLERANCE[p]))
			throw new Error(`${where} ${p}: compiled ${actual[p]} vs stepPoseAt ${expected[p]}`);
	}
}

const anims = (compiled: CompiledStep, n: number) => compiled.elements.get(fixtureId(n)) ?? [];
const frames = (a: ClipAnimation | undefined) =>
	a?.keyframes.map((k) => [k.offset, k[a.property], k.easing]);

// ---------- compiler output ----------

describe("compileStep", () => {
	const slide = clipDeck().slides[CLIP_SLIDE]!;
	const step1 = compileStep(slide, 0);

	it("spans the step with union-free per-property keyframes, easings shifted one back", () => {
		expect(step1.durationMs).toBe(1000);
		const [opacity, x, y, scale, rotate] = anims(step1, 10);
		expect(opacity).toMatchObject({ property: "opacity", composite: "replace" });
		// Explicit 0 ms keyframe: its value starts; the next keyframe's easing shapes [0, 300].
		expect(frames(opacity)).toEqual([
			[0, 0, "cubic-bezier(0, 0, 0.58, 1)"],
			[0.3, 1, "linear"],
			[1, 1, "linear"], // hold to the step's end
		]);
		// x and y come from different keyframes and easings: two animations, y added onto x.
		expect(x).toMatchObject({ property: "translate", composite: "replace" });
		expect(y).toMatchObject({ property: "translate", composite: "add" });
		// Implicit 0 ms keyframe at the rest value carries the first keyframe's easing.
		expect(frames(x)).toEqual([
			[0, "0px 0px", "cubic-bezier(0.42, 0, 1, 1)"],
			[0.4, "120px 0px", "cubic-bezier(0, 0, 0.58, 1)"],
			[1, "300px 0px", "linear"],
		]);
		expect(frames(y)).toEqual([
			[0, "0px 0px", "cubic-bezier(0.42, 0, 0.58, 1)"],
			[0.25, "0px -40px", "steps(1, jump-end)"],
			[0.7, "0px 60px", "linear"],
			[0.9, "0px 0px", "linear"],
			[1, "0px 0px", "linear"],
		]);
		expect(frames(scale)).toEqual([
			[0, "0.5", "cubic-bezier(0.42, 0, 0.58, 1)"],
			[0.6, "1.2", "linear"],
			[1, "1.2", "linear"],
		]);
		expect(frames(rotate)).toEqual([
			[0, "0deg", "cubic-bezier(0, 0, 0.58, 1)"],
			[1, "45deg", "linear"],
		]);
	});

	it("starts an implicit 0 ms keyframe from the previous step's rest pose", () => {
		const [x, rotate] = anims(compileStep(slide, 1), 10);
		expect(frames(x)![0]).toEqual([0, "300px 0px", "cubic-bezier(0.42, 0, 0.58, 1)"]);
		// An explicit 0 ms keyframe jumps (90°) instead of continuing from the rest (45°).
		expect(frames(rotate)![0]).toEqual([0, "90deg", "cubic-bezier(0.42, 0, 1, 1)"]);
	});

	it("keeps a build's other properties when a clip replaces one (rise + y)", () => {
		const [opacity, translate, ...rest] = anims(step1, 30);
		expect(rest).toEqual([]);
		// Build opacity to the authored 0.8 on the build curve; the clip owns y, x rests at 0.
		expect(frames(opacity)).toEqual([
			[0, 0, "cubic-bezier(0.2, 0, 0, 1)"],
			[0.6, 0.8, "linear"],
			[1, 0.8, "linear"],
		]);
		expect(frames(translate)).toEqual([
			[0, "0px 0px", "cubic-bezier(0, 0, 0.58, 1)"],
			[0.4, "0px -80px", "linear"],
			[1, "0px -80px", "linear"],
		]);
	});

	it("keeps the build's y when a clip replaces only x (left + x, step easing first)", () => {
		const step2 = compileStep(slide, 1);
		const [opacity, translate, ...rest] = anims(step2, 40);
		expect(rest).toEqual([]);
		expect(opacity!.keyframes.map((k) => k.offset)).toEqual([0, 0.125, 0.625, 1]);
		expect(frames(translate)).toEqual([
			[0, "0px 0px", "steps(1, jump-end)"],
			[0.25, "10px 0px", "cubic-bezier(0.42, 0, 1, 1)"],
			[1, "50px 0px", "linear"],
		]);
	});

	it("lets an opacity clip replace a fade's opacity entirely", () => {
		expect(anims(step1, 50).map((a) => a.property)).toEqual(["opacity"]);
		expect(frames(anims(step1, 50)[0])).toEqual([
			[0, 0.2, "cubic-bezier(0.42, 0, 0.58, 1)"],
			[0.5, 0.9, "linear"],
			[1, 0.9, "linear"],
		]);
	});

	it("splits pop's curve at its 0.7 keyframe and jumps instant builds at their delay", () => {
		const [opacity, scale] = anims(step1, 20);
		expect(opacity!.keyframes).toHaveLength(5);
		expect(opacity!.keyframes[2]!.opacity).toBeCloseTo(1, 6);
		expect(scale!.keyframes[2]!.scale).toBe("1.05");
		const [instant] = anims(step1, 80);
		expect(frames(instant)).toEqual([
			[0, 0, "linear"],
			[0.25, 0, "linear"],
			[0.25, 1, "linear"],
			[1, 1, "linear"],
		]);
	});

	it("compiles basic builds and keyframes through the same path", () => {
		const step2 = compileStep(slide, 1);
		expect(anims(step2, 60).map((a) => a.property)).toEqual(["opacity", "translate"]);
		expect(anims(step2, 70).map((a) => a.property)).toEqual(["opacity", "translate"]);
		const only = deckWith([
			pinned(10, "a", { builds: [build("in", "rise", 1)] }),
			pinned(20, "b", {
				builds: [build("in", "pop", 1)],
				clips: [clip(2, { rotation: [key(0, 30)] })],
			}),
		]).slides[CLIP_SLIDE]!;
		// A rotated rest pose is fine for a pop: rotations and uniform scales commute.
		expect(compileStep(only, 0).elements.size).toBe(2);
	});

	it("animates builds to the element's own opacity and reverses them for disappearing", () => {
		const s = deckWith([
			pinned(10, "enter", { opacity: 0.4, builds: [build("in", "rise", 1)] }),
			pinned(20, "exit", { builds: [build("out", "pop", 1)] }),
		]).slides[CLIP_SLIDE]!;
		const compiled = compileStep(s, 0);
		const enter = compiled.elements.get(fixtureId(10))!;
		const opacity = enter.find((a) => a.property === "opacity")!.keyframes;
		const translate = enter.find((a) => a.property === "translate")!.keyframes;
		expect(opacity.map((f) => f.opacity)).toEqual([0, 0.4]);
		expect(translate.map((f) => f.translate)).toEqual(["0px 32px", "0px 0px"]);
		const exit = compiled.elements.get(fixtureId(20))!;
		expect(exit.find((a) => a.property === "opacity")!.keyframes.map((f) => f.opacity)).toEqual(
			[1, 0],
		);
	});

	it("caches per slide object and step", () => {
		expect(compiledStep(slide, 0)).toBe(compiledStep(slide, 0));
		const copy = structuredClone(slide);
		expect(compiledStep(copy, 0)).not.toBe(compiledStep(slide, 0));
		expect(compiledStep(copy, 0)).toEqual(compiledStep(slide, 0));
	});
});

// ---------- golden parity: compiled keyframes vs stepPoseAt ----------

describe("golden parity with stepPoseAt", () => {
	const slide = clipDeck().slides[CLIP_SLIDE]!;
	const motion = slideMotion(slide);
	for (const step of motion.steps.keys()) {
		it(`step ${step + 1}: every animated element at 101 times`, () => {
			const compiled = compileStep(slide, step);
			const ids = compiled.elements.keys();
			expect(compiled.elements.size).toBeGreaterThan(0);
			for (const id of ids)
				for (let i = 0; i <= 100; i++) {
					// Off-grid times, the step's end, and every keyframe boundary's neighbourhood.
					const t =
						i === 100 ? compiled.durationMs : (compiled.durationMs * (i + 0.37)) / 100;
					// Once a build-out has finished its element is hidden; only its opacity shows.
					const gone = i === 100 && hiddenAfter(motion, step + 1).has(id);
					expectClose(
						compiledPose(slide, compiled, step, id, t),
						truePose(slide, step, id, t),
						`step ${step + 1} ${slide.elements[id]!.name} @${t.toFixed(1)}ms`,
						gone ? ["opacity"] : undefined,
					);
				}
		});
	}

	it("ends basic builds at the resting opacity a clip holds or left", () => {
		const i = slide.elements[fixtureId(90)]!;
		const j = slide.elements[fixtureId(100)]!;
		const [step1, step2, step3] = motion.steps;
		expect(compileStep(slide, 0).elements.has(i.id)).toBe(true);
		expect(compileStep(slide, 1).elements.has(j.id)).toBe(true);
		expect(truePose(slide, 0, i.id, 500).opacity).toBe(0.3);
		expect(truePose(slide, 0, i.id, step1!.durationMs).opacity).toBe(0.3);
		expect(restingValue(restingAfter(motion, 2), i, "opacity")).toBe(0.3);
		expect(truePose(slide, 2, i.id, 0).opacity).toBe(0.3);
		expect(truePose(slide, 2, i.id, step3!.durationMs).opacity).toBe(1);
		expect(truePose(slide, 1, j.id, 0).opacity).toBe(0.4);
		expect(truePose(slide, 1, j.id, step2!.durationMs).opacity).toBe(0);
	});

	it("holds for every easing on both axes, split at interleaved times", () => {
		const easings = Object.keys(EASING_BEZIERS).concat("step") as Array<
			"linear" | "ease-in" | "ease-out" | "ease-in-out" | "step"
		>;
		let checked = 0;
		for (const ex of easings)
			for (const ey of easings) {
				const s = deckWith([
					pinned(10, "a", {
						clips: [
							clip(1, {
								x: [key(1000, 400, ex), key(1700, -200, ey)],
								y: [key(500, 300, ey), key(1300, -50, ex)],
							}),
						],
					}),
				]).slides[CLIP_SLIDE]!;
				const compiled = compileStep(s, 0);
				for (let i = 0; i <= 170; i++)
					expectClose(
						compiledPose(s, compiled, 0, fixtureId(10), i * 10 + 3),
						truePose(s, 0, fixtureId(10), i * 10 + 3),
						`${ex}/${ey} @${i * 10 + 3}ms`,
					);
				checked += 171;
			}
		expect(checked).toBe(easings.length ** 2 * 171);
	});
});

describe("splitBezier", () => {
	it("halves reproduce the curve exactly for every named easing and the build curve", () => {
		const curves: BezierTuple[] = [...Object.values(EASING_BEZIERS), BUILD_EASING_BEZIER];
		for (const curve of curves) {
			const whole = cubicBezier(...curve);
			for (const target of [0.05, 0.3, 0.5, 0.7, 0.93]) {
				const u = bezierParam(curve, 0, target);
				const { at, left, right } = splitBezier(curve, u);
				for (const c of [left, right]) {
					expect(c[0]).toBeGreaterThanOrEqual(0);
					expect(c[2]).toBeLessThanOrEqual(1);
				}
				const l = cubicBezier(...left);
				const r = cubicBezier(...right);
				for (let i = 0; i <= 50; i++) {
					const x = i / 50;
					const split =
						x <= at[0]
							? at[1] * l(x / at[0])
							: at[1] + (1 - at[1]) * r((x - at[0]) / (1 - at[0]));
					expect(Math.abs(split - whole(x))).toBeLessThan(1e-6);
				}
			}
		}
	});
});
