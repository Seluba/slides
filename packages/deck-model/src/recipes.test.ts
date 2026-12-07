import { describe, expect, it } from "vitest";
import { type Clip, type Element, type TrackProperty, clip as clipSchema } from "./document";
import { defaultStyle, emptySlide, makeTextElement } from "./defaults";
import { fixtureId } from "./fixtures";
import { restingAfter, restingValue, slideMotion } from "./motion";
import { editClips } from "./motion-edit";
import { LIMITS } from "./primitives";
import {
	PRESETS,
	PRESET_MIN_DURATION_MS,
	PRESET_NAMES,
	type PresetName,
	type PresetParams,
	presetClipEdit,
	presetParamError,
} from "./recipes";

const ids = () => {
	let n = 0;
	return () => fixtureId(5_000 + n++);
};

/** A slide with one pinned element at `opacity`; `rest` gives it a first step it rests at. */
function slideWith(opacity: number, rest?: Partial<Record<TrackProperty, number>>) {
	const el: Element = {
		...makeTextElement(fixtureId(2), "t", "p", fixtureId(3)),
		placement: { kind: "absolute", frame: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } },
		style: { ...defaultStyle, opacity },
		clips: rest
			? [
					{
						order: 1,
						auto: false,
						tracks: Object.entries(rest).map(([property, value], i) => ({
							property: property as TrackProperty,
							keyframes: [
								{ id: fixtureId(900 + i), timeMs: 100, value, easing: "linear" },
							],
						})),
					},
				]
			: [],
	};
	const slide = emptySlide(fixtureId(1), "s", "ready");
	slide.elements = { [el.id]: el };
	slide.rootIds = [el.id];
	return { slide, el };
}

/** `presetClipEdit`'s addClip edit, placed in a new step `step` when given. */
function presetEdit(
	{ slide, el }: ReturnType<typeof slideWith>,
	preset: PresetName,
	params: PresetParams,
	step?: number,
) {
	const result = presetClipEdit(
		slide,
		el,
		preset,
		params,
		step === undefined ? {} : { step, newStep: true },
	);
	if (!result.ok) throw new Error(result.reason);
	if (result.edit.kind !== "addClip") throw new Error("expected addClip");
	return { edit: result.edit, resting: result.resting };
}

/** The clips `editClips` stores for an edit. */
function storedClips(
	slide: ReturnType<typeof slideWith>["slide"],
	edit: Parameters<typeof editClips>[1],
) {
	const result = editClips(slide, edit, ids());
	if (!result.ok) throw new Error(result.reason);
	const op = result.ops[0]!;
	if (op.type !== "element.set") throw new Error("expected element.set");
	return (op.changes as { clips: Clip[] }).clips;
}

/** The preset as stored on an element at `opacity`: `presetClipEdit` through `editClips`. */
const clipOf = (preset: PresetName, params: PresetParams, opacity = 1): Clip => {
	const target = slideWith(opacity);
	return storedClips(target.slide, presetEdit(target, preset, params).edit)[0]!;
};

const last = (c: Clip, property: string) =>
	c.tracks.find((t) => t.property === property)?.keyframes.at(-1)?.value;
const first = (c: Clip, property: string) =>
	c.tracks.find((t) => t.property === property)?.keyframes[0];

/** Every combination the tests sweep: defaults and both ends of each parameter. */
function extremes(preset: PresetName): PresetParams[] {
	const info = PRESETS[preset];
	const max = info.axis === "x" ? 3840 : 2160;
	const out: PresetParams[] = [
		{},
		{ durationMs: PRESET_MIN_DURATION_MS },
		{ durationMs: LIMITS.clipTimeMs },
		{ durationMs: PRESET_MIN_DURATION_MS, delayMs: LIMITS.clipTimeMs - PRESET_MIN_DURATION_MS },
		{ delayMs: 1 },
	];
	if (info.axis) out.push({ distance: 0.5 }, { distance: max }, { distance: max, delayMs: 7 });
	return out;
}

describe("presets", () => {
	it("compile to schema-valid clips at defaults and at every parameter extreme", () => {
		for (const preset of PRESET_NAMES)
			for (const params of extremes(preset)) {
				expect(
					presetParamError(preset, params),
					`${preset} ${JSON.stringify(params)}`,
				).toBe(null);
				for (const opacity of [1, 0.4, 0]) {
					const c = clipOf(preset, params, opacity);
					const parsed = clipSchema.safeParse(c);
					expect(parsed.success, `${preset} ${JSON.stringify(params)}`).toBe(true);
					for (const t of c.tracks) {
						expect(t.keyframes.length).toBeLessThanOrEqual(LIMITS.keyframesPerTrack);
						expect(t.keyframes.at(-1)!.timeMs).toBe(
							(params.delayMs ?? 0) +
								(params.durationMs ?? PRESETS[preset].durationMs),
						);
						for (const k of t.keyframes) expect(Number.isInteger(k.timeMs)).toBe(true);
					}
				}
			}
	});

	it("open every track with an explicit 0 ms keyframe; entrances hold both opacity 0 and the offset", () => {
		for (const preset of PRESET_NAMES)
			for (const t of clipOf(preset, {}, 0.8).tracks) expect(t.keyframes[0]!.timeMs).toBe(0);
		const entrances = PRESET_NAMES.filter((p) => PRESETS[p].kind === "entrance");
		// Every entrance starts invisible, and every one that moves starts displaced.
		expect(entrances.map((p) => first(clipOf(p, {}, 0.8), "opacity")!.value)).toEqual(
			entrances.map(() => 0),
		);
		const starts = entrances.map((p) =>
			clipOf(p, {}, 0.8)
				.tracks.filter((t) => t.property !== "opacity")
				.map((t) => [t.property, t.keyframes[0]!.value]),
		);
		expect(starts).toEqual([
			[["x", -160]],
			[["x", 160]],
			[["y", 120]],
			[["y", -120]],
			[["scale", 0.6]],
			[],
		]);
	});

	it("end entrances and emphasis at the neutral pose with the authored opacity, exits at opacity 0", () => {
		const neutral = (property: string) =>
			property === "opacity" ? 0.8 : property === "scale" ? 1 : 0;
		const ends = (kind: string) =>
			PRESET_NAMES.filter((p) => PRESETS[p].kind === kind).flatMap((p) =>
				clipOf(p, { delayMs: 250 }, 0.8).tracks.map((t) => ({
					property: t.property,
					start: t.keyframes[0]!.value,
					end: t.keyframes.at(-1)!.value,
				})),
			);
		for (const t of [...ends("entrance"), ...ends("emphasis")])
			expect(t.end).toBe(neutral(t.property));
		// Exits start at the neutral pose and end invisible and moved away.
		for (const t of ends("exit")) {
			expect(t.start).toBe(neutral(t.property));
			expect(t.end).not.toBe(neutral(t.property));
		}
		expect(
			ends("exit")
				.filter((t) => t.property === "opacity")
				.map((t) => t.end),
		).toEqual([0, 0, 0, 0, 0, 0]);
		expect(last(clipOf("fly-out-left", { distance: 300 }), "x")).toBe(-300);
		expect(last(clipOf("fly-out-down", {}), "y")).toBe(PRESETS["fly-out-down"].distance);
		expect(first(clipOf("slide-in-up", {}), "y")!.value).toBe(PRESETS["slide-in-up"].distance);
	});

	it("start emphasis and exits at the resting pose, emphasis returning there, entrances absolute", () => {
		// Step 1 leaves the element (authored at opacity 0.8) here; each preset joins after it.
		const resting = { opacity: 0.5, x: 400, y: -30, scale: 2, rotation: 45 };
		const moved = slideWith(0.8, resting);
		expect(presetEdit(moved, "shake", {}, 1).resting).toEqual(resting);
		const of = (preset: PresetName) => presetEdit(moved, preset, {}, 1).edit.tracks;
		const span = (preset: PresetName, property: string) => {
			const t = of(preset).find((tr) => tr.property === property)!;
			return [t.keyframes[0]!.value, t.keyframes.at(-1)!.value];
		};
		// A shake after a move to x 400 shakes around 400 instead of snapping back to 0.
		expect(span("shake", "x")).toEqual([400, 400]);
		const shake = of("shake")[0]!.keyframes.map((k) => k.value);
		expect(Math.min(...shake)).toBe(400 - 12);
		expect(Math.max(...shake)).toBe(400 + 12);
		// A fade-out after a clip lowered opacity to 0.5 starts at 0.5, not 1.
		expect(span("fade-out", "opacity")).toEqual([0.5, 0]);
		expect(span("fly-out-left", "x")).toEqual([400, 400 - 480]);
		expect(span("fly-out-up", "y")).toEqual([-30, -30 - 320]);
		expect(span("zoom-out", "scale")).toEqual([2, 2 * 0.6]);
		expect(span("pulse", "scale")).toEqual([2, 2]);
		expect(Math.max(...of("pulse")[0]!.keyframes.map((k) => k.value))).toBeCloseTo(2.16, 9);
		expect(span("emphasize", "scale")).toEqual([2, 2]);
		expect(span("spin", "rotation")).toEqual([45 - 360, 45]);
		expect(span("float", "y")).toEqual([-30, -30]);
		// Entrances keep their absolute start and end at the designed layout.
		expect(span("slide-in-left", "x")).toEqual([-160, 0]);
		expect(span("fade-in", "opacity")).toEqual([0, 0.8]);
		expect(span("zoom-in", "scale")).toEqual([0.6, 1]);
	});

	it("hold the start value through the delay", () => {
		const c = clipOf("slide-in-right", { delayMs: 400, durationMs: 600, distance: 90 });
		expect(
			c.tracks.find((t) => t.property === "x")!.keyframes.map((k) => [k.timeMs, k.value]),
		).toEqual([
			[0, 90],
			[400, 90],
			[1000, 0],
		]);
	});

	it("mint keyframe ids in order from the injected newId", () => {
		const c = clipOf("fade-in", { delayMs: 10 });
		expect(c.tracks[0]!.keyframes.map((k) => k.id)).toEqual(
			[0, 1, 2].map((n) => fixtureId(5_000 + n)),
		);
	});

	it("reject out-of-range parameters with the accepted range, never clamping", () => {
		expect(presetParamError("fade-in", { durationMs: 99 })).toMatch(/at least 100/);
		expect(presetParamError("fade-in", { durationMs: 250.5 })).toMatch(/whole number/);
		expect(presetParamError("fade-in", { delayMs: -1 })).toMatch(/0 or more/);
		expect(presetParamError("fade-in", { delayMs: 29_950, durationMs: 100 })).toMatch(/30000/);
		expect(presetParamError("zoom-in", { distance: 10 })).toMatch(/has no distance/);
		expect(presetParamError("slide-in-up", { distance: 2161 })).toMatch(/at most 2160/);
		expect(presetParamError("slide-in-left", { distance: 0 })).toMatch(/greater than 0/);
	});

	it("add as one clip through editClips, ending where the element rests by design", () => {
		const target = slideWith(0.5);
		const { slide, el } = target;
		const clips = storedClips(slide, presetEdit(target, "slide-in-left", {}).edit);
		expect(clips).toEqual([
			{ order: 1, auto: false, name: "slide-in-left", tracks: expect.any(Array) },
		]);
		const next = { ...slide, elements: { [el.id]: { ...el, clips } } };
		const motion = slideMotion(next);
		// Before the step the explicit-0 keys hold it off-stage and invisible; after, at rest.
		expect(restingValue(restingAfter(motion, 0), el, "opacity")).toBe(0);
		expect(restingValue(restingAfter(motion, 0), el, "x")).toBe(-160);
		expect(restingValue(restingAfter(motion, 1), el, "opacity")).toBe(0.5);
		expect(restingValue(restingAfter(motion, 1), el, "x")).toBe(0);
	});
});
