import { describe, expect, it } from "vitest";
import { applyOps } from "./apply";
import {
	type Build,
	type Clip,
	type ClipKeyframe,
	type DeckDocument,
	type Element,
	type TrackProperty,
	buildEffect,
} from "./document";
import { defaultStyle, emptyDeck, emptySlide, makeTextElement } from "./defaults";
import { fixtureId } from "./fixtures";
import { CODE_CHANGE_MS, CODE_TRANSITION_MS } from "./code";
import { BUILD_EASING_BEZIER, buildPoseAt, cubicBezier } from "./animation";
import {
	buildChannels,
	codeStepsAfter,
	fullPose,
	hiddenAfter,
	isBuildStep,
	nextRestingPoint,
	previousRestingPoint,
	restingAfter,
	restingBoundaries,
	restingValue,
	slideMotion,
	stepPoseAt,
	trackChannel,
} from "./motion";
import { type ClipEdit, editClips, editMotion } from "./motion-edit";

const SLIDE = fixtureId(1);

const build = (phase: Build["phase"], order: number, extra: Partial<Build> = {}): Build => ({
	phase,
	effect: "fade",
	order,
	auto: false,
	durationMs: 300,
	delayMs: 0,
	...extra,
});

function pinned(n: number, name: string, builds: Build[], clips: Clip[] = []): Element {
	return {
		...makeTextElement(fixtureId(n), name, "p", fixtureId(n + 1000)),
		name,
		placement: { kind: "absolute", frame: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } },
		builds,
		clips,
	};
}

function deckWith(elements: Element[]): DeckDocument {
	const doc = emptyDeck(fixtureId(99), "d");
	const slide = emptySlide(SLIDE, "s", "ready");
	slide.layout = { kind: "free" };
	slide.elements = Object.fromEntries(elements.map((e) => [e.id, e]));
	slide.rootIds = elements.map((e) => e.id);
	doc.slides = { [SLIDE]: slide };
	doc.slideOrder = [SLIDE];
	return doc;
}

/** Applies an edit and returns the resulting steps as [trigger, "name:phase"...] rows. */
function edited(doc: DeckDocument, edit: Parameters<typeof editMotion>[1]) {
	const result = editMotion(doc.slides[SLIDE]!, edit);
	if (!result.ok) throw new Error(result.reason);
	const next = applyOps(doc, result.ops).doc;
	return { doc: next, ops: result.ops, rows: rows(next) };
}

function rows(doc: DeckDocument) {
	const slide = doc.slides[SLIDE]!;
	return slideMotion(slide).steps.map((s) => [
		s.trigger,
		...s.items.map((i) => `${slide.elements[i.elementId]!.name}:${i.phase}`),
		...s.clips.map((c) => `${slide.elements[c.elementId]!.name}:clip`),
	]);
}

describe("slideMotion", () => {
	it("groups by order, plays a step for max(delay + duration), and reads its trigger", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 4, { durationMs: 500, delayMs: 100 })]),
			pinned(20, "b", [build("in", 4, { durationMs: 200, delayMs: 300 }), build("out", 9)]),
			pinned(30, "c", [build("in", 7, { auto: true, durationMs: 0 })]),
		]);
		const motion = slideMotion(doc.slides[SLIDE]!);
		expect(motion.steps.map((s) => [s.trigger, s.durationMs, s.items.length])).toEqual([
			["click", 600, 2],
			["after", 0, 1],
			["click", 300, 1],
		]);
		expect(motion.diagnostics).toEqual([]);
	});

	it("plays mixed-trigger steps on click and ignores builds it cannot honour", () => {
		const flow = {
			...makeTextElement(fixtureId(40), "flow", "p", fixtureId(41)),
			name: "flow",
			builds: [build("in", 1)],
		};
		const doc = deckWith([
			pinned(10, "a", [build("in", 1, { auto: true })]),
			pinned(20, "b", [build("in", 1)]),
			pinned(30, "backwards", [build("in", 3), build("out", 2)]),
			flow,
		]);
		const motion = slideMotion(doc.slides[SLIDE]!);
		expect(rows(doc)).toEqual([["click", "a:in", "b:in"]]);
		expect(motion.diagnostics.map((d) => d.code).sort()).toEqual([
			"BUILD_MIXED_TRIGGER",
			"BUILD_ON_FLOW",
			"BUILD_OUT_BEFORE_IN",
		]);
		// Ignored builds leave their elements visible instead of hiding them forever.
		expect([...hiddenAfter(motion, 0)].sort()).toEqual([fixtureId(10), fixtureId(20)]);
	});

	it("hides entering elements until their step and exiting ones from theirs", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1), build("out", 3)]),
			pinned(20, "b", [build("in", 2)]),
			pinned(30, "c", []),
		]);
		const motion = slideMotion(doc.slides[SLIDE]!);
		const hidden = (k: number) => [...hiddenAfter(motion, k)].sort();
		expect(hidden(0)).toEqual([fixtureId(10), fixtureId(20)]);
		expect(hidden(1)).toEqual([fixtureId(20)]);
		expect(hidden(2)).toEqual([]);
		expect(hidden(3)).toEqual([fixtureId(10)]);
	});
});

describe("code highlight steps", () => {
	const code = (n: number, highlights: string[]): Element => ({
		id: fixtureId(n),
		type: "code",
		name: `code${n}`,
		placement: { kind: "absolute", frame: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } },
		style: defaultStyle,
		locked: false,
		visible: true,
		builds: [],
		clips: [],
		code: "a\nb\nc",
		language: "text",
		theme: "github-dark",
		fontSize: 32,
		lineHeight: 1.5,
		padding: { top: 0, right: 0, bottom: 0, left: 0 },
		lineNumbers: false,
		whitespace: false,
		highlights,
		steps: [],
	});
	const first = code(20, ["", "1", "2-3"]);
	const second = code(30, ["2", "3"]);
	const plain = code(40, ["1"]);
	const doc = deckWith([pinned(10, "Title", [build("in", 2)]), first, second, plain]);
	const slide = doc.slides[SLIDE]!;

	it("adds one on-click step per highlight after the first, after the builds, in element order", () => {
		const { steps } = slideMotion(slide);
		expect(steps.map((s) => s.code)).toEqual([
			[],
			[{ elementId: first.id, index: 1 }],
			[{ elementId: first.id, index: 2 }],
			[{ elementId: second.id, index: 1 }],
		]);
		expect(steps.slice(1).map((s) => [s.trigger, s.durationMs, s.items.length])).toEqual([
			["click", CODE_TRANSITION_MS, 0],
			["click", CODE_TRANSITION_MS, 0],
			["click", CODE_TRANSITION_MS, 0],
		]);
	});

	it("plays code steps hunk by hunk after the element's highlights", () => {
		const stepped = { ...code(50, ["", "1"]), steps: [{ title: "Edit", code: "A\nb\nC" }] };
		const { steps } = slideMotion(deckWith([stepped]).slides[SLIDE]!);
		expect(steps.map((s) => [s.code[0]!.index, s.durationMs])).toEqual([
			[1, CODE_TRANSITION_MS],
			[2, CODE_CHANGE_MS],
			[3, CODE_CHANGE_MS],
		]);
	});

	it("reports each code element's highlight after a number of steps", () => {
		const motion = slideMotion(slide);
		expect(codeStepsAfter(motion, 1).size).toBe(0);
		expect([...codeStepsAfter(motion, 3)]).toEqual([[first.id, 2]]);
		expect(Object.fromEntries(codeStepsAfter(motion, Infinity))).toEqual({
			[first.id]: 2,
			[second.id]: 1,
		});
	});

	it("edits build steps only, leaving code steps after them", () => {
		const next = edited(doc, { kind: "add", elementIds: [fixtureId(10)], phase: "out" });
		expect(next.rows).toEqual([
			["click", "Title:in"],
			["click", "Title:out"],
			["click"],
			["click"],
			["click"],
		]);
		expect(editMotion(slide, { kind: "moveStep", step: 0, direction: 1 })).toMatchObject({
			ok: false,
		});
	});
});

describe("resting points", () => {
	// 1 on click → 2 after previous → 3 on click
	const steps = [{ trigger: "click" }, { trigger: "after" }, { trigger: "click" }] as const;

	it("skips automatic steps going forward and back", () => {
		expect(nextRestingPoint(steps, 0)).toBe(2);
		expect(nextRestingPoint(steps, 2)).toBe(3);
		expect(previousRestingPoint(steps, 2)).toBe(0);
		expect(previousRestingPoint(steps, 2, true)).toBe(2);
		expect(previousRestingPoint(steps, 1, true)).toBe(0);
		expect(previousRestingPoint(steps, 0)).toBeNull();
	});

	it("has no resting point at entry when the first step starts automatically", () => {
		const auto = [{ trigger: "after" }, { trigger: "click" }] as const;
		expect(previousRestingPoint(auto, 1)).toBeNull();
		expect(previousRestingPoint(auto, 2)).toBe(1);
	});
});

describe("editMotion", () => {
	it("adds appearances as a new on-click step at the end, renumbering legacy gaps", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 5)]),
			pinned(20, "b", []),
			pinned(30, "c", []),
		]);
		const { doc: next, rows: r } = edited(doc, {
			kind: "add",
			elementIds: [fixtureId(20), fixtureId(30)],
			phase: "in",
		});
		expect(r).toEqual([
			["click", "a:in"],
			["click", "b:in", "c:in"],
		]);
		expect(next.slides[SLIDE]!.elements[fixtureId(10)]!.builds[0]!.order).toBe(1);
		expect(next.slides[SLIDE]!.elements[fixtureId(20)]!.builds).toEqual([
			{ phase: "in", effect: "fade", order: 2, auto: false, durationMs: 500, delayMs: 0 },
		]);
	});

	it("puts a new appearance before the object's existing disappearance", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(20, "b", [build("out", 2)]),
		]);
		expect(edited(doc, { kind: "add", elementIds: [fixtureId(20)], phase: "in" }).rows).toEqual(
			[
				["click", "a:in"],
				["click", "b:in"],
				["click", "b:out"],
			],
		);
	});

	it("adds into an existing step adopting its trigger, or forces a new step with a trigger at the end", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1, { auto: true })]),
			pinned(20, "b", [build("out", 2)]),
			pinned(30, "c", []),
		]);
		const add = (extra: object) =>
			edited(doc, { kind: "add", elementIds: [fixtureId(20)], phase: "in", ...extra }).rows;
		expect(add({ step: 0 })).toEqual([
			["after", "a:in", "b:in"],
			["click", "b:out"],
		]);
		expect(add({ trigger: "after" })).toEqual([
			["after", "a:in"],
			["after", "b:in"],
			["click", "b:out"],
		]);
		expect(
			edited(doc, { kind: "add", elementIds: [fixtureId(30)], phase: "in", step: "end" })
				.rows,
		).toEqual([
			["after", "a:in"],
			["click", "b:out"],
			["click", "c:in"],
		]);
		// Forced to the end, b's appearance would follow its disappearance.
		expect(
			editMotion(doc.slides[SLIDE]!, {
				kind: "add",
				elementIds: [fixtureId(20)],
				phase: "in",
				step: "end",
			}),
		).toMatchObject({ ok: false, reason: expect.stringContaining("disappear before") });
		expect(
			editMotion(doc.slides[SLIDE]!, {
				kind: "add",
				elementIds: [fixtureId(30)],
				phase: "in",
				step: 2,
			}),
		).toEqual({ ok: false, code: "STEP_GONE", reason: "That step no longer exists." });
	});

	it("refuses flow objects and a second build of the same phase", () => {
		const flow = { ...makeTextElement(fixtureId(40), "flow", "p", fixtureId(41)) };
		const doc = deckWith([pinned(10, "a", [build("in", 1)]), flow]);
		const slide = doc.slides[SLIDE]!;
		expect(
			editMotion(slide, { kind: "add", elementIds: [flow.id], phase: "in" }),
		).toMatchObject({
			ok: false,
			reason: expect.stringContaining("pin"),
		});
		expect(
			editMotion(slide, { kind: "add", elementIds: [fixtureId(10)], phase: "in" }).ok,
		).toBe(false);
	});

	it("gives a step's trigger to every build in it", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(20, "b", [build("in", 1)]),
		]);
		const { doc: next } = edited(doc, { kind: "trigger", step: 0, trigger: "after" });
		const els = next.slides[SLIDE]!.elements;
		expect([els[fixtureId(10)]!.builds[0]!.auto, els[fixtureId(20)]!.builds[0]!.auto]).toEqual([
			true,
			true,
		]);
	});

	it("joins a build into a neighbouring step, dropping the emptied step", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(20, "b", [build("in", 2, { auto: true })]),
			pinned(30, "c", [build("in", 3)]),
		]);
		const { rows: r, doc: next } = edited(doc, {
			kind: "join",
			elementId: fixtureId(20),
			phase: "in",
			direction: 1,
		});
		expect(r).toEqual([
			["click", "a:in"],
			["click", "b:in", "c:in"],
		]);
		// b adopts the destination step's trigger and number.
		expect(next.slides[SLIDE]!.elements[fixtureId(20)]!.builds[0]).toMatchObject({
			order: 2,
			auto: false,
		});
	});

	it("splits a build out of a shared step into its own on-click step after it", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1, { auto: true })]),
			pinned(20, "b", [build("in", 1, { auto: true })]),
			pinned(30, "c", [build("in", 2)]),
		]);
		expect(edited(doc, { kind: "split", elementId: fixtureId(10), phase: "in" }).rows).toEqual([
			["after", "b:in"],
			["click", "a:in"],
			["click", "c:in"],
		]);
	});

	it("rejects edits that would make an object disappear before or as it appears", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1), build("out", 2)]),
			pinned(20, "b", [build("in", 3)]),
		]);
		const slide = doc.slides[SLIDE]!;
		expect(editMotion(slide, { kind: "moveStep", step: 0, direction: 1 })).toEqual({
			ok: false,
			code: "DISAPPEARS_BEFORE_APPEARING",
			object: "“a”",
			reason: "“a” would disappear before it appears.",
		});
		expect(
			editMotion(slide, {
				kind: "join",
				elementId: fixtureId(10),
				phase: "out",
				direction: -1,
			}),
		).toEqual({
			ok: false,
			code: "APPEARS_AND_DISAPPEARS_TOGETHER",
			reason: "An object can't appear and disappear in the same step.",
		});
		// Moving the unrelated step is fine.
		expect(edited(doc, { kind: "moveStep", step: 2, direction: -1 }).rows).toEqual([
			["click", "a:in"],
			["click", "b:in"],
			["click", "a:out"],
		]);
	});

	it("changes one build's effect without renumbering the others", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 4)]),
			pinned(20, "b", [build("in", 9)]),
		]);
		const { ops, doc: next } = edited(doc, {
			kind: "update",
			elementId: fixtureId(20),
			phase: "in",
			changes: { effect: "rise", durationMs: 800 },
		});
		expect(ops).toHaveLength(1);
		expect(next.slides[SLIDE]!.elements[fixtureId(20)]!.builds[0]).toMatchObject({
			effect: "rise",
			durationMs: 800,
			order: 9,
		});
	});

	it("removes a build and closes the gap; clear also removes ignored builds", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(20, "b", [build("in", 2)]),
			pinned(30, "c", [build("in", 3)]),
			pinned(40, "broken", [build("in", 5), build("out", 4)]),
		]);
		const { rows: r, doc: next } = edited(doc, {
			kind: "remove",
			elementId: fixtureId(20),
			phase: "in",
		});
		expect(r).toEqual([
			["click", "a:in"],
			["click", "c:in"],
		]);
		expect(next.slides[SLIDE]!.elements[fixtureId(20)]!.builds).toEqual([]);
		// The ignored pair is left as stored until it is cleared explicitly.
		expect(next.slides[SLIDE]!.elements[fixtureId(40)]!.builds.map((b) => b.order)).toEqual([
			5, 4,
		]);
		const cleared = edited(next, { kind: "clear", elementId: fixtureId(40) }).doc;
		expect(cleared.slides[SLIDE]!.elements[fixtureId(40)]!.builds).toEqual([]);
	});
});

// ---------- keyframe clips ----------

let nextKey = 5000;
const key = (timeMs: number, value: number, easing: ClipKeyframe["easing"] = "linear") => ({
	id: fixtureId(nextKey++),
	timeMs,
	value,
	easing,
});
const clip = (
	order: number,
	tracks: Partial<Record<TrackProperty, ClipKeyframe[]>>,
	auto = false,
): Clip => ({
	order,
	auto,
	tracks: Object.entries(tracks).map(([property, keyframes]) => ({
		property: property as TrackProperty,
		keyframes: keyframes!,
	})),
});
const codes = (doc: DeckDocument) =>
	slideMotion(doc.slides[SLIDE]!)
		.diagnostics.map((d) => d.code)
		.sort();

describe("slideMotion with clips", () => {
	it("makes clip-only steps that last until their last keyframe", () => {
		const doc = deckWith([
			pinned(10, "a", [], [clip(2, { x: [key(0, 0), key(800, 200)] }, true)]),
			pinned(20, "b", [build("in", 1)]),
		]);
		const motion = slideMotion(doc.slides[SLIDE]!);
		expect(rows(doc)).toEqual([
			["click", "b:in"],
			["after", "a:clip"],
		]);
		expect(motion.steps.map((s) => s.durationMs)).toEqual([300, 800]);
		expect(motion.steps.every(isBuildStep)).toBe(true);
		expect(motion.diagnostics).toEqual([]);
	});

	it("times a mixed step by its longest build or clip and votes its trigger across both", () => {
		const mixed = deckWith([
			pinned(10, "a", [build("in", 1, { auto: true, delayMs: 100 })]),
			pinned(20, "b", [], [clip(1, { y: [key(0, 0), key(300, 10), key(900, 40)] })]),
		]);
		const motion = slideMotion(mixed.slides[SLIDE]!);
		expect(motion.steps.map((s) => [s.trigger, s.durationMs])).toEqual([["click", 900]]);
		expect(motion.diagnostics.map((d) => [d.code, d.message])).toEqual([
			[
				"BUILD_MIXED_TRIGGER",
				"animations with order 1 mix auto and on-click; the step plays on click",
			],
		]);
		const auto = deckWith([
			pinned(10, "a", [build("in", 1, { auto: true, durationMs: 1200 })]),
			pinned(20, "b", [], [clip(1, { y: [key(0, 0), key(900, 40)] }, true)]),
		]);
		expect(
			slideMotion(auto.slides[SLIDE]!).steps.map((s) => [s.trigger, s.durationMs]),
		).toEqual([["after", 1200]]);
	});

	it("warns when a clip replaces a same-step build on a shared channel only", () => {
		const doc = deckWith([
			// rise moves and fades; y and rotation keyframes: translate overridden, rotate is new.
			pinned(
				10,
				"riser",
				[build("in", 1, { effect: "rise" })],
				[clip(1, { y: [key(0, 0), key(500, -40)], rotation: [key(500, 90)] })],
			),
			// fade + x: different channels, no warning.
			pinned(20, "fader", [build("in", 1)], [clip(1, { x: [key(500, 40)] })]),
			// pop + opacity in the build-out step: both opacity and scale overridden.
			pinned(
				30,
				"popper",
				[build("out", 2, { effect: "pop" })],
				[clip(2, { opacity: [key(500, 0.5)], scale: [key(500, 2)] })],
			),
		]);
		const diagnostics = slideMotion(doc.slides[SLIDE]!).diagnostics;
		expect(diagnostics.map((d) => [d.code, d.elementId, d.message])).toEqual([
			[
				"CLIP_OVERRIDES_BUILD",
				fixtureId(10),
				"keyframes replace the rise build's translate in order 1",
			],
			[
				"CLIP_OVERRIDES_BUILD",
				fixtureId(30),
				"keyframes replace the pop build's opacity, scale in order 2",
			],
		]);
		// Overriding clips still play.
		expect(rows(doc)).toEqual([
			["click", "riser:in", "fader:in", "riser:clip", "fader:clip"],
			["click", "popper:out", "popper:clip"],
		]);
	});

	it("warns when an entrance's explicit-0 opacity hold leaves an earlier appearance invisible", () => {
		const fadeIn = () => ({ opacity: [key(0, 0), key(500, 1)] });
		const doc = deckWith([
			// Appear in step 1, fade-in keyframes in step 2: the appear fades to the held 0.
			pinned(10, "double", [build("in", 1)], [clip(2, fadeIn())]),
			// Appear-by-keyframes alone is how entrances work.
			pinned(20, "keyframes", [], [clip(1, fadeIn())]),
			// The hold is above 0: the appearance shows at the held opacity.
			pinned(30, "dim", [build("in", 1)], [clip(2, { opacity: [key(0, 0.3), key(500, 1)] })]),
			// Keyframes in the build's own step replace its fade (CLIP_OVERRIDES_BUILD only).
			pinned(40, "same", [build("in", 3)], [clip(3, fadeIn())]),
			// No explicit 0 ms keyframe: nothing holds, the clip continues from the build.
			pinned(50, "late", [build("in", 1)], [clip(2, { opacity: [key(500, 0)] })]),
		]);
		const diagnostics = slideMotion(doc.slides[SLIDE]!).diagnostics;
		expect(diagnostics.map((d) => [d.code, d.elementId, d.message])).toEqual([
			[
				"CLIP_OVERRIDES_BUILD",
				fixtureId(40),
				"keyframes replace the fade build's opacity in order 3",
			],
			[
				"BUILD_HIDDEN_BY_CLIP",
				fixtureId(10),
				"its appearance in step 1 stays invisible: keyframes hold its opacity at 0 until step 2; use one entrance (appear or an entrance preset), not both",
			],
		]);
	});

	it("ignores clips while their element is hidden or in flow", () => {
		const flow = {
			...makeTextElement(fixtureId(40), "flow", "p", fixtureId(41)),
			name: "flow",
			clips: [clip(1, { x: [key(500, 40)] })],
		};
		const doc = deckWith([
			pinned(
				10,
				"a",
				[build("in", 3), build("out", 5)],
				[
					clip(1, { x: [key(500, 1)] }), // before it appears
					clip(3, { x: [key(500, 2)] }), // with the appearance
					clip(4, { x: [key(500, 3)] }),
					clip(5, { x: [key(500, 4)] }), // with the disappearance
					clip(6, { x: [key(500, 5)] }), // after it is gone
				],
			),
			flow,
		]);
		const motion = slideMotion(doc.slides[SLIDE]!);
		expect(rows(doc)).toEqual([
			["click", "a:in", "a:clip"],
			["click", "a:clip"],
			["click", "a:out", "a:clip"],
		]);
		expect(
			motion.diagnostics.map((d) => [d.code, d.path.split(".").at(-1), d.message]),
		).toEqual([
			[
				"CLIP_WHILE_HIDDEN",
				"clips",
				"keyframes with order 1 play before the object appears (order 3)",
			],
			[
				"CLIP_WHILE_HIDDEN",
				"clips",
				"keyframes with order 6 play after the object disappears (order 5)",
			],
			["CLIP_ON_FLOW", "clips", "keyframes apply only to pinned objects; pin it first"],
		]);
		// Ignored clips leave no trace in the resting pose either.
		expect(restingAfter(motion, motion.steps.length).get(fixtureId(10))).toEqual({ x: 4 });
		expect(restingAfter(motion, 0).size).toBe(0);
	});

	it("keeps playing the clips of an element whose builds are ignored", () => {
		const doc = deckWith([
			pinned(
				10,
				"broken",
				[build("in", 3), build("out", 2)],
				[clip(1, { x: [key(400, 9)] })],
			),
		]);
		const motion = slideMotion(doc.slides[SLIDE]!);
		expect(codes(doc)).toEqual(["BUILD_OUT_BEFORE_IN"]);
		expect(rows(doc)).toEqual([["click", "broken:clip"]]);
		expect(hiddenAfter(motion, 0).size).toBe(0);
		expect(restingAfter(motion, 1).get(fixtureId(10))).toEqual({ x: 9 });
	});

	it("puts clip steps before code highlight steps", () => {
		const code: Element = {
			id: fixtureId(30),
			type: "code",
			name: "code",
			placement: {
				kind: "absolute",
				frame: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
			},
			style: defaultStyle,
			locked: false,
			visible: true,
			builds: [],
			clips: [clip(1, { y: [key(200, 5)] })],
			code: "a\nb",
			language: "text",
			theme: "github-dark",
			fontSize: 32,
			lineHeight: 1.5,
			padding: { top: 0, right: 0, bottom: 0, left: 0 },
			lineNumbers: false,
			whitespace: false,
			highlights: ["1", "2"],
			steps: [],
		};
		const steps = slideMotion(deckWith([code]).slides[SLIDE]!).steps;
		expect(steps.map((s) => [s.clips.length, s.code.length])).toEqual([
			[1, 0],
			[0, 1],
		]);
	});
});

describe("resting poses (D9)", () => {
	// opacity base 0.6; clip A in step 1 moves x 0→200 from an explicit 0 ms key; a build fills
	// step 2; clip B in step 3 fades to 1 at 400 ms with no 0 ms key.
	const doc = (() => {
		const el = pinned(
			10,
			"a",
			[],
			[
				clip(1, { x: [key(0, 0), key(600, 200)] }),
				clip(3, { opacity: [key(400, 1, "linear")] }),
			],
		);
		el.style = { ...el.style, opacity: 0.6 };
		return deckWith([el, pinned(20, "b", [build("in", 2)])]);
	})();
	const slide = doc.slides[SLIDE]!;
	const motion = slideMotion(slide);
	const el = slide.elements[fixtureId(10)]!;
	const pose = (completed: number) => {
		const { x, opacity } = fullPose(restingAfter(motion, completed), el);
		return { x, opacity };
	};

	it("rests at base or an explicit 0 ms key, then at each clip's last keyframes", () => {
		expect(pose(0)).toEqual({ x: 0, opacity: 0.6 }); // entry
		expect(pose(1)).toEqual({ x: 200, opacity: 0.6 }); // after step 1
		expect(pose(2)).toEqual({ x: 200, opacity: 0.6 }); // before step 3
		expect(pose(3)).toEqual({ x: 200, opacity: 1 }); // after step 3
		expect(restingAfter(motion, 0).get(el.id)).toEqual({ x: 0 });
	});

	it("starts a track without a 0 ms key from where the element rests", () => {
		expect(stepPoseAt(slide, motion, 2, 0).get(el.id)).toEqual({ x: 200, opacity: 0.6 });
		expect(stepPoseAt(slide, motion, 2, 200).get(el.id)!.opacity).toBeCloseTo(0.8);
		expect(stepPoseAt(slide, motion, 2, 5000).get(el.id)).toEqual({ x: 200, opacity: 1 });
		expect(stepPoseAt(slide, motion, 0, 300).get(el.id)).toEqual({ x: 100 });
	});

	it("holds an explicit 0 ms key from slide entry so objects can appear by keyframes", () => {
		const appear = deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(20, "ghost", [], [clip(2, { opacity: [key(0, 0), key(500, 1)] })]),
		]);
		const m = slideMotion(appear.slides[SLIDE]!);
		expect(restingAfter(m, 0).get(fixtureId(20))).toEqual({ opacity: 0 });
		expect(restingAfter(m, 1).get(fixtureId(20))).toEqual({ opacity: 0 });
		expect(restingAfter(m, 2).get(fixtureId(20))).toEqual({ opacity: 1 });
	});

	it("jumps at a later clip's explicit 0 ms key rather than holding it from entry", () => {
		const later = deckWith([
			pinned(
				10,
				"a",
				[],
				[clip(1, { x: [key(500, 100)] }), clip(2, { x: [key(0, -50), key(500, 0)] })],
			),
		]);
		const m = slideMotion(later.slides[SLIDE]!);
		expect(restingAfter(m, 0).get(fixtureId(10))).toBeUndefined();
		expect(restingAfter(m, 1).get(fixtureId(10))).toEqual({ x: 100 });
		expect(stepPoseAt(later.slides[SLIDE]!, m, 1, 0).get(fixtureId(10))).toEqual({ x: -50 });
	});
});

describe("editMotion with clips", () => {
	it("moves clips with their step and renumbers them with the builds", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(20, "b", [], [clip(4, { x: [key(500, 1)] }, true)]),
		]);
		const { doc: next, rows: r } = edited(doc, { kind: "moveStep", step: 1, direction: -1 });
		expect(r).toEqual([
			["after", "b:clip"],
			["click", "a:in"],
		]);
		expect(next.slides[SLIDE]!.elements[fixtureId(20)]!.clips![0]).toMatchObject({
			order: 1,
			auto: true,
		});
		expect(next.slides[SLIDE]!.elements[fixtureId(10)]!.builds[0]!.order).toBe(2);
	});

	it("refuses to move keyframes before their object appears or after it disappears", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1), build("out", 3)], [clip(2, { x: [key(500, 1)] })]),
		]);
		const slide = doc.slides[SLIDE]!;
		expect(editMotion(slide, { kind: "moveStep", step: 0, direction: 1 })).toEqual({
			ok: false,
			code: "CLIP_BEFORE_APPEARING",
			object: "“a”",
			reason: "“a” would animate before it appears.",
		});
		expect(editMotion(slide, { kind: "moveStep", step: 1, direction: 1 })).toEqual({
			ok: false,
			code: "CLIP_AFTER_DISAPPEARING",
			object: "“a”",
			reason: "“a” would animate after it disappears.",
		});
	});

	it("joins and splits builds around clips, giving each step's trigger to its clips", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(20, "b", [build("in", 2)]),
			pinned(30, "c", [], [clip(3, { y: [key(500, 1)] }, true)]),
		]);
		const joined = edited(doc, {
			kind: "join",
			elementId: fixtureId(20),
			phase: "in",
			direction: 1,
		});
		expect(joined.rows).toEqual([
			["click", "a:in"],
			["after", "b:in", "c:clip"],
		]);
		expect(joined.doc.slides[SLIDE]!.elements[fixtureId(30)]!.clips![0]).toMatchObject({
			order: 2,
			auto: true,
		});
		const split = edited(joined.doc, { kind: "split", elementId: fixtureId(20), phase: "in" });
		expect(split.rows).toEqual([
			["click", "a:in"],
			["after", "c:clip"],
			["click", "b:in"],
		]);
		const clicked = edited(split.doc, { kind: "trigger", step: 1, trigger: "click" });
		expect(clicked.doc.slides[SLIDE]!.elements[fixtureId(30)]!.clips![0]!.auto).toBe(false);
		expect(slideMotion(clicked.doc.slides[SLIDE]!).diagnostics).toEqual([]);
	});

	it("adds an appearance before the object's first keyframes and closes gaps on removal", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(20, "b", [], [clip(2, { x: [key(500, 1)] }), clip(5, { x: [key(500, 2)] })]),
		]);
		const added = edited(doc, { kind: "add", elementIds: [fixtureId(20)], phase: "in" });
		expect(added.rows).toEqual([
			["click", "a:in"],
			["click", "b:in"],
			["click", "b:clip"],
			["click", "b:clip"],
		]);
		const removed = edited(added.doc, {
			kind: "remove",
			elementId: fixtureId(10),
			phase: "in",
		});
		expect(
			removed.doc.slides[SLIDE]!.elements[fixtureId(20)]!.clips!.map((c) => c.order),
		).toEqual([2, 3]);
	});

	it("renumbers clips of an element whose builds are ignored, leaving the builds alone", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(
				20,
				"broken",
				[build("in", 9), build("out", 8)],
				[clip(4, { x: [key(500, 1)] })],
			),
		]);
		const { doc: next, ops } = edited(doc, {
			kind: "remove",
			elementId: fixtureId(10),
			phase: "in",
		});
		const broken = next.slides[SLIDE]!.elements[fixtureId(20)]!;
		expect(broken.builds.map((b) => b.order)).toEqual([9, 8]);
		expect(broken.clips!.map((c) => c.order)).toEqual([1]);
		expect(
			ops.find((o) => o.type === "element.set" && o.elementId === broken.id),
		).toMatchObject({
			changes: { type: "text", clips: [{ order: 1 }] },
		});
		expect(
			(
				ops.find((o) => o.type === "element.set" && o.elementId === broken.id) as {
					changes: object;
				}
			).changes,
		).not.toHaveProperty("builds");
	});
});

describe("editClips", () => {
	const ids = () => {
		let n = 9000;
		return () => fixtureId(n++);
	};
	const clipped = (doc: DeckDocument, edit: ClipEdit, newId = ids()) => {
		const result = editClips(doc.slides[SLIDE]!, edit, newId);
		if (!result.ok) throw new Error(result.reason);
		return { doc: applyOps(doc, result.ops).doc, result };
	};
	const clipsOf = (doc: DeckDocument, n: number) =>
		doc.slides[SLIDE]!.elements[fixtureId(n)]!.clips!;
	const reason = (doc: DeckDocument, edit: ClipEdit) => {
		const r = editClips(doc.slides[SLIDE]!, edit, ids());
		return r.ok ? "ok" : r.reason;
	};
	const base = () =>
		deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(20, "b", [build("in", 2, { auto: true })]),
		]);

	it("adds a clip as a new step, or into a step adopting its trigger", () => {
		const fresh = clipped(base(), {
			kind: "addClip",
			elementIds: [fixtureId(10)],
			tracks: [
				{
					property: "x",
					keyframes: [
						{ timeMs: 600, value: 100 },
						{ timeMs: 0, value: 0 },
					],
				},
			],
			trigger: "after",
		});
		expect(clipsOf(fresh.doc, 10)).toEqual([
			{
				order: 3,
				auto: true,
				tracks: [
					{
						property: "x",
						keyframes: [
							{ id: fixtureId(9001), timeMs: 0, value: 0, easing: "ease-out" },
							{ id: fixtureId(9000), timeMs: 600, value: 100, easing: "ease-out" },
						],
					},
				],
			},
		]);
		const joined = clipped(base(), {
			kind: "addClip",
			elementIds: [fixtureId(10), fixtureId(20)],
			tracks: [{ property: "opacity", keyframes: [{ timeMs: 300, value: 0.5 }] }],
			step: 1,
		});
		expect(rows(joined.doc)).toEqual([
			["click", "a:in"],
			["after", "b:in", "a:clip", "b:clip"],
		]);
		expect(clipsOf(joined.doc, 10)[0]).toMatchObject({ order: 2, auto: true });
		// Each element gets its own keyframe ids.
		expect(clipsOf(joined.doc, 20)[0]!.tracks[0]!.keyframes[0]!.id).not.toBe(
			clipsOf(joined.doc, 10)[0]!.tracks[0]!.keyframes[0]!.id,
		);
	});

	it("inserts a clip directly at a step index", () => {
		const doc = base();
		const edit: ClipEdit = {
			kind: "addClip",
			elementIds: [fixtureId(10)],
			step: 1,
			newStep: true,
			trigger: "click",
			tracks: [
				{
					property: "x",
					keyframes: [
						{ timeMs: 500, value: 100 },
						{ timeMs: 0, value: 0 },
					],
				},
			],
		};
		const inserted = clipped(doc, edit);
		expect(rows(inserted.doc)).toEqual([
			["click", "a:in"],
			["click", "a:clip"],
			["after", "b:in"],
		]);
		expect(rows(clipped(doc, { ...edit, step: 2 }).doc).at(-1)).toEqual(["click", "a:clip"]);
		for (const step of [-1, 0.5, 3])
			expect(reason(doc, { ...edit, step })).toBe("That step no longer exists.");
	});

	it("rejects flow objects, bad values, a second clip in a step and too many clips", () => {
		const flow = { ...makeTextElement(fixtureId(40), "flow", "p", fixtureId(41)) };
		const doc = deckWith([pinned(10, "a", [], [clip(1, { x: [key(100, 1)] })]), flow]);
		const add = (
			elementId: string,
			extra: Partial<Extract<ClipEdit, { kind: "addClip" }>> = {},
		) =>
			reason(doc, {
				kind: "addClip",
				elementIds: [elementId],
				tracks: [{ property: "x", keyframes: [{ timeMs: 0, value: 1 }] }],
				...extra,
			});
		expect(add(flow.id)).toContain("pin");
		expect(add(fixtureId(10), { step: 0 })).toBe(
			"“a” can't have two keyframe clips in one step.",
		);
		expect(
			add(fixtureId(10), {
				tracks: [{ property: "opacity", keyframes: [{ timeMs: 0, value: 2 }] }],
			}),
		).toBe("Opacity must be between 0 and 1.");
		expect(
			add(fixtureId(10), {
				tracks: [{ property: "x", keyframes: [{ timeMs: 30_001, value: 0 }] }],
			}),
		).toBe("Keyframe times must be between 0 and 30 s.");
		expect(
			add(fixtureId(10), {
				tracks: [
					{ property: "x", keyframes: [{ timeMs: 0, value: 0 }] },
					{ property: "x", keyframes: [{ timeMs: 10, value: 0 }] },
				],
			}),
		).toBe("Only one X track per clip.");
		const full = deckWith([
			pinned(
				10,
				"a",
				[],
				Array.from({ length: 8 }, (_, i) => clip(i + 1, { x: [key(100, i)] })),
			),
		]);
		expect(
			reason(full, {
				kind: "addClip",
				elementIds: [fixtureId(10)],
				tracks: [{ property: "x", keyframes: [{ timeMs: 0, value: 1 }] }],
			}),
		).toBe("An object can have at most 8 keyframe clips.");
	});

	it("upserts exact-time keyframes, preserving identity and easing and creating missing tracks", () => {
		const first = key(0, 0);
		const last = { ...key(500, 100), easing: "ease-in-out" as const };
		const doc = deckWith([pinned(10, "a", [], [clip(1, { x: [first, last] })])]);
		const at = { elementId: fixtureId(10), order: 1 };
		const newId = ids();
		const set = (
			on: DeckDocument,
			property: "x" | "scale",
			timeMs: number,
			value: number,
			easing?: ClipKeyframe["easing"],
		) => clipped(on, { kind: "setKeyframe", ...at, property, timeMs, value, easing }, newId);
		const updated = set(doc, "x", 500, 120);
		expect(clipsOf(updated.doc, 10)[0]!.tracks[0]!.keyframes).toEqual([
			first,
			{ ...last, value: 120 },
		]);
		const eased = set(updated.doc, "x", 500, 130, "step");
		expect(clipsOf(eased.doc, 10)[0]!.tracks[0]!.keyframes[1]).toEqual({
			...last,
			value: 130,
			easing: "step",
		});
		const inserted = set(eased.doc, "x", 501, 140);
		expect(
			clipsOf(inserted.doc, 10)[0]!.tracks[0]!.keyframes.map((k) => [k.timeMs, k.value]),
		).toEqual([
			[0, 0],
			[500, 130],
			[501, 140],
		]);
		const scaled = set(inserted.doc, "scale", 100, 2);
		expect(clipsOf(scaled.doc, 10)[0]!.tracks.map((t) => t.property)).toEqual(["x", "scale"]);
		expect(
			reason(doc, { kind: "setKeyframe", ...at, property: "x", timeMs: 0, value: 4000 }),
		).toBe("X must be between -3840 and 3840.");
	});

	it("enforces keyframe limits per track and per slide", () => {
		const many = (n: number) => Array.from({ length: n }, (_, i) => key(i * 10, 0));
		const track = deckWith([pinned(10, "a", [], [clip(1, { x: many(64) })])]);
		expect(
			reason(track, {
				kind: "setKeyframe",
				elementId: fixtureId(10),
				order: 1,
				property: "x",
				timeMs: 5000,
				value: 1,
			}),
		).toBe("A track can have at most 64 keyframes.");
		// 31 × 64 + 16 = 2000 keyframes: full.
		const els = Array.from({ length: 31 }, (_, i) =>
			pinned(100 + i, `e${i}`, [], [clip(1, { x: many(64) })]),
		);
		const slideFull = deckWith([...els, pinned(10, "a", [], [clip(1, { x: many(16) })])]);
		expect(
			reason(slideFull, {
				kind: "setKeyframe",
				elementId: fixtureId(10),
				order: 1,
				property: "y",
				timeMs: 0,
				value: 1,
			}),
		).toBe("A slide can have at most 2000 keyframes.");
		expect(
			reason(slideFull, {
				kind: "addClip",
				elementIds: [fixtureId(10)],
				tracks: [{ property: "x", keyframes: [{ timeMs: 0, value: 1 }] }],
			}),
		).toBe("A slide can have at most 2000 keyframes.");
	});

	it("moves, removes and clears clips, renumbering the steps", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(20, "b", [], [clip(2, { x: [key(500, 1)] }), clip(3, { x: [key(500, 2)] })]),
		]);
		const moved = clipped(doc, {
			kind: "moveClipToStep",
			elementId: fixtureId(20),
			order: 3,
			step: 0,
		});
		expect(rows(moved.doc)).toEqual([
			["click", "a:in", "b:clip"],
			["click", "b:clip"],
		]);
		expect(clipsOf(moved.doc, 20).map((c) => c.order)).toEqual([1, 2]);
		expect(
			reason(moved.doc, {
				kind: "moveClipToStep",
				elementId: fixtureId(20),
				order: 2,
				step: 0,
			}),
		).toBe("“b” can't have two keyframe clips in one step.");
		const newStep = clipped(doc, {
			kind: "moveClipToStep",
			elementId: fixtureId(20),
			order: 3,
			step: 0,
			newStep: true,
		});
		expect(rows(newStep.doc)).toEqual([
			["click", "b:clip"],
			["click", "a:in"],
			["click", "b:clip"],
		]);
		const removed = clipped(doc, { kind: "removeClip", elementId: fixtureId(20), order: 2 });
		expect(clipsOf(removed.doc, 20)).toMatchObject([{ order: 2 }]);
		const cleared = clipped(doc, { kind: "clearClips", elementId: fixtureId(20) });
		expect(clipsOf(cleared.doc, 20)).toEqual([]);
		expect(rows(cleared.doc)).toEqual([["click", "a:in"]]);
	});

	it("keeps clips ignored while hidden ignored when the steps renumber", () => {
		// b's clip at order 1 plays before b appears (order 2) and is ignored.
		const doc = deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(20, "b", [build("in", 2)], [clip(1, { x: [key(0, 40), key(500, 1)] })]),
		]);
		expect(codes(doc)).toEqual(["CLIP_WHILE_HIDDEN"]);
		// Removing a's step leaves b's appearance at order 2, after the stored clip, so the clip
		// stays ignored: no step gains it and its explicit 0 ms key rests nothing.
		const removed = edited(doc, { kind: "remove", elementId: fixtureId(10), phase: "in" });
		expect(clipsOf(removed.doc, 20)).toMatchObject([{ order: 1 }]);
		expect(removed.doc.slides[SLIDE]!.elements[fixtureId(20)]!.builds).toMatchObject([
			{ phase: "in", order: 2 },
		]);
		expect(rows(removed.doc)).toEqual([["click", "b:in"]]);
		expect(codes(removed.doc)).toEqual(["CLIP_WHILE_HIDDEN"]);
		expect(restingAfter(slideMotion(removed.doc.slides[SLIDE]!), 0).get(fixtureId(20))).toBe(
			undefined,
		);
		// Moving the ignored clip after the appearance fixes it.
		const fixed = clipped(doc, {
			kind: "moveClipToStep",
			elementId: fixtureId(20),
			order: 1,
			step: 1,
		});
		expect(codes(fixed.doc)).toEqual([]);
		expect(clipsOf(fixed.doc, 20)).toMatchObject([{ order: 2, auto: false }]);
	});

	it("inserts between neighboring millisecond keyframes and leaves both unchanged", () => {
		const before = key(100, 1);
		const after = key(102, 3);
		const doc = deckWith([pinned(10, "a", [], [clip(1, { x: [before, after] })])]);
		const inserted = clipped(doc, {
			kind: "setKeyframe",
			elementId: fixtureId(10),
			order: 1,
			property: "x",
			timeMs: 101,
			value: 2,
		});
		expect(clipsOf(inserted.doc, 10)[0]!.tracks[0]!.keyframes).toEqual([
			before,
			expect.objectContaining({ timeMs: 101, value: 2 }),
			after,
		]);
	});

	it("rejects keyframe times that are not whole milliseconds in range, never rounding", () => {
		const k = key(100, 1);
		const doc = deckWith([pinned(10, "a", [], [clip(1, { x: [k] })])]);
		const at = { elementId: fixtureId(10), order: 1 };
		const whole = "Keyframe times must be whole milliseconds.";
		for (const timeMs of [-0.4, 30_000.4, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(
				reason(doc, { kind: "setKeyframe", ...at, property: "x", timeMs, value: 0 }),
			).toBe(whole);
			expect(
				reason(doc, {
					kind: "addClip",
					elementIds: [fixtureId(10)],
					tracks: [{ property: "y", keyframes: [{ timeMs, value: 0 }] }],
				}),
			).toBe(whole);
		}
		for (const timeMs of [-1, 30_001])
			expect(
				reason(doc, { kind: "setKeyframe", ...at, property: "x", timeMs, value: 0 }),
			).toBe("Keyframe times must be between 0 and 30 s.");
		expect(
			reason(doc, { kind: "setKeyframe", ...at, property: "x", timeMs: 30_000, value: 0 }),
		).toBe("ok");
		expect(reason(doc, { kind: "moveClipToStep", ...at, step: 0.5, newStep: true })).toBe(
			"That step no longer exists.",
		);
	});
});

describe("renumbering around clips ignored while hidden", () => {
	const triggers = (doc: DeckDocument) =>
		slideMotion(doc.slides[SLIDE]!).steps.map((s) => s.trigger);
	const clipOrders = (doc: DeckDocument, n: number) =>
		doc.slides[SLIDE]!.elements[fixtureId(n)]!.clips!.map((c) => c.order);
	const buildOrders = (doc: DeckDocument, n: number) =>
		doc.slides[SLIDE]!.elements[fixtureId(n)]!.builds.map((b) => b.order);
	const failure = (doc: DeckDocument, edit: Parameters<typeof editMotion>[1]) => {
		const r = editMotion(doc.slides[SLIDE]!, edit);
		return r.ok ? "ok" : r.reason;
	};

	it("flips a trigger without activating a hidden clip on the step's new number", () => {
		// Build-in at 5; the on-click clip at 1 (with an explicit 0 ms key) is ignored.
		const doc = deckWith([
			pinned(20, "b", [build("in", 5)], [clip(1, { opacity: [key(0, 0.2), key(500, 1)] })]),
		]);
		expect(codes(doc)).toEqual(["CLIP_WHILE_HIDDEN"]);
		const flipped = edited(doc, { kind: "trigger", step: 0, trigger: "after" });
		expect(flipped.rows).toEqual([["after", "b:in"]]);
		expect(triggers(flipped.doc)).toEqual(["after"]);
		expect(codes(flipped.doc)).toEqual(["CLIP_WHILE_HIDDEN"]);
		// The step leaves order 1 to the clip; the clip keeps its stored values.
		expect(buildOrders(flipped.doc, 20)).toEqual([2]);
		expect(flipped.doc.slides[SLIDE]!.elements[fixtureId(20)]!.clips).toEqual(
			doc.slides[SLIDE]!.elements[fixtureId(20)]!.clips,
		);
		expect(restingAfter(slideMotion(flipped.doc.slides[SLIDE]!), 0).get(fixtureId(20))).toBe(
			undefined,
		);
	});

	it("never moves a live clip onto a hidden clip's order", () => {
		// Build-in 5, hidden clip 2, live clip 8.
		const doc = deckWith([
			pinned(
				20,
				"b",
				[build("in", 5)],
				[clip(2, { x: [key(0, 50), key(500, 0)] }), clip(8, { x: [key(500, 100)] })],
			),
		]);
		expect(codes(doc)).toEqual(["CLIP_WHILE_HIDDEN"]);
		const flipped = edited(doc, { kind: "trigger", step: 0, trigger: "after" });
		expect(flipped.rows).toEqual([
			["after", "b:in"],
			["click", "b:clip"],
		]);
		expect(triggers(flipped.doc)).toEqual(["after", "click"]);
		expect(codes(flipped.doc)).toEqual(["CLIP_WHILE_HIDDEN"]);
		// The hidden clip moves just before the appearance; the live clip follows it.
		expect(buildOrders(flipped.doc, 20)).toEqual([2]);
		expect(clipOrders(flipped.doc, 20)).toEqual([1, 3]);
		expect(restingAfter(slideMotion(flipped.doc.slides[SLIDE]!), 0).get(fixtureId(20))).toBe(
			undefined,
		);
	});

	it("flips the trigger of a step that keeps mixing builds and clips", () => {
		// Step 2 mixes a's build (auto) and b's clip (on click): stored mixed triggers.
		const doc = deckWith([
			pinned(10, "a", [build("in", 3, { auto: true })]),
			pinned(
				20,
				"b",
				[build("in", 2)],
				[clip(1, { x: [key(500, 9)] }), clip(3, { y: [key(500, 9)] })],
			),
		]);
		expect(codes(doc)).toEqual(["BUILD_MIXED_TRIGGER", "CLIP_WHILE_HIDDEN"]);
		expect(triggers(doc)).toEqual(["click", "click"]);
		const after = edited(doc, { kind: "trigger", step: 1, trigger: "after" });
		expect(after.rows).toEqual([
			["click", "b:in"],
			["after", "a:in", "b:clip"],
		]);
		expect(triggers(after.doc)).toEqual(["click", "after"]);
		expect(codes(after.doc)).toEqual(["CLIP_WHILE_HIDDEN"]);
		const click = edited(after.doc, { kind: "trigger", step: 1, trigger: "click" });
		expect(click.rows).toEqual([
			["click", "b:in"],
			["click", "a:in", "b:clip"],
		]);
		expect(triggers(click.doc)).toEqual(["click", "click"]);
		const first = edited(after.doc, { kind: "trigger", step: 0, trigger: "after" });
		expect(triggers(first.doc)).toEqual(["after", "after"]);
		expect(clipOrders(first.doc, 20)).toEqual([1, 3]);
	});

	it("keeps clips hidden after a disappearance after it when the step moves", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1)]),
			pinned(20, "b", [build("in", 2), build("out", 3)], [clip(4, { x: [key(500, 9)] })]),
			pinned(30, "c", [build("in", 4)]),
		]);
		expect(codes(doc)).toEqual(["CLIP_WHILE_HIDDEN"]);
		const moved = edited(doc, { kind: "moveStep", step: 2, direction: 1 });
		expect(moved.rows).toEqual([
			["click", "a:in"],
			["click", "b:in"],
			["click", "c:in"],
			["click", "b:out"],
		]);
		expect(buildOrders(moved.doc, 20)).toEqual([2, 4]);
		expect(clipOrders(moved.doc, 20)).toEqual([5]);
		expect(codes(moved.doc)).toEqual(["CLIP_WHILE_HIDDEN"]);
	});

	it("refuses edits that would make a hidden clip play", () => {
		// Without b's appearance the clip before it would play.
		const alone = deckWith([
			pinned(20, "b", [build("in", 2)], [clip(1, { x: [key(500, 9)] })]),
		]);
		const broken = "“b” has a broken keyframe clip in step 1; fix or remove it first.";
		expect(failure(alone, { kind: "remove", elementId: fixtureId(20), phase: "in" })).toBe(
			broken,
		);
		expect(failure(alone, { kind: "clear", elementId: fixtureId(20) })).toBe(broken);
		// With a live clip renumbered onto the hidden clip's order, the collision names the
		// broken clip rather than a second clip in one step.
		const crowded = deckWith([
			pinned(
				20,
				"b",
				[build("in", 2)],
				[clip(1, { x: [key(500, 9)] }), clip(3, { y: [key(500, 9)] })],
			),
		]);
		expect(failure(crowded, { kind: "remove", elementId: fixtureId(20), phase: "in" })).toBe(
			broken,
		);
		// Removing the broken clip first makes the edit possible.
		const r = editClips(crowded.slides[SLIDE]!, {
			kind: "removeClip",
			elementId: fixtureId(20),
			order: 1,
		});
		if (!r.ok) throw new Error(r.reason);
		const fixed = edited(applyOps(crowded, r.ops).doc, {
			kind: "remove",
			elementId: fixtureId(20),
			phase: "in",
		});
		expect(fixed.rows).toEqual([["click", "b:clip"]]);
	});
});

describe("builds and clips in one step (D3)", () => {
	const curve = cubicBezier(...BUILD_EASING_BEZIER);
	const poseOf = (els: Element[], step: number, timeMs: number, n = 10) => {
		const slide = deckWith(els).slides[SLIDE]!;
		return stepPoseAt(slide, slideMotion(slide), step, timeMs).get(fixtureId(n))!;
	};
	const faded = (el: Element, opacity = 0.8) => ({ ...el, style: { ...el.style, opacity } });

	it("follows the build's opacity and the clip's y", () => {
		const el = faded(
			pinned(
				10,
				"a",
				[build("in", 1, { effect: "rise", durationMs: 500 })],
				[clip(1, { y: [key(1000, -100)] })],
			),
		);
		const pose = poseOf([el], 0, 250);
		expect(pose.opacity).toBeCloseTo(0.8 * curve(0.5));
		expect(pose.y).toBeCloseTo(-25);
	});

	it("keeps a rise's y motion under an x clip: replacement is per property", () => {
		const el = faded(
			pinned(
				10,
				"a",
				[build("in", 1, { effect: "rise", durationMs: 500 })],
				[clip(1, { x: [key(1000, 200)] })],
			),
		);
		const pose = poseOf([el], 0, 250);
		expect(pose.x).toBeCloseTo(50);
		expect(pose.y).toBeCloseTo(32 * (1 - curve(0.5)));
		expect(pose.opacity).toBeCloseTo(0.8 * curve(0.5));
	});

	it("lets a clip's opacity replace a fade's", () => {
		const el = faded(
			pinned(
				10,
				"a",
				[build("in", 1, { durationMs: 1000 })],
				[clip(1, { opacity: [key(0, 0.2), key(1000, 0.6)] })],
			),
		);
		expect(poseOf([el], 0, 500).opacity).toBeCloseTo(0.4);
		expect(poseOf([el], 0, 1000).opacity).toBeCloseTo(0.6);
	});

	it("lets a clip's scale replace a pop's, keeping the pop's opacity", () => {
		const el = faded(
			pinned(
				10,
				"a",
				[build("in", 1, { effect: "pop", durationMs: 400 })],
				[clip(1, { scale: [key(0, 2), key(400, 3)] })],
			),
		);
		const pose = poseOf([el], 0, 100);
		expect(pose.scale).toBeCloseTo(2.25);
		expect(pose.opacity).toBeCloseTo(buildPoseAt(el.builds[0]!, 100, 0.8).opacity!);
		expect(pose.opacity).toBeLessThan(0.8);
	});

	it("samples a build-only step exactly like buildPoseAt", () => {
		for (const effect of ["fade", "rise", "drop", "left", "right", "scale", "pop"] as const)
			for (const phase of ["in", "out"] as const) {
				const b = build(phase, 1, { effect, delayMs: 200, durationMs: 400 });
				const el = faded(pinned(10, "a", [b]));
				for (const t of [0, 100, 199, 200, 250, 400, 599, 600, 1000])
					expect(poseOf([el], 0, t)).toEqual(buildPoseAt(b, t, el.style.opacity));
			}
	});

	it("composes build offsets with where earlier clips left the element", () => {
		const el = faded(
			pinned(
				10,
				"a",
				[build("out", 2, { effect: "left", durationMs: 400 })],
				[clip(1, { x: [key(500, 100)], scale: [key(500, 2)] })],
			),
		);
		expect(poseOf([el], 1, 0)).toEqual({ x: 100, scale: 2, opacity: 0.8 });
		const pose = poseOf([el], 1, 200);
		const e = curve(0.5);
		expect(pose.x).toBeCloseTo(100 - 32 * e);
		expect(pose.opacity).toBeCloseTo(0.8 * (1 - e));
		expect(pose.scale).toBe(2);
	});
});

describe("builds against the resting pose (D9, D4)", () => {
	const curve = cubicBezier(...BUILD_EASING_BEZIER);
	const withOpacity = (el: Element, opacity: number): Element => ({
		...el,
		style: { ...el.style, opacity },
	});
	/** Builds and clips across four steps, touching every channel and both build phases. */
	const choreography = () =>
		deckWith([
			// Fade-in, then an explicit-0 opacity clip two steps later: rests at 0.3 from entry.
			pinned(
				10,
				"a",
				[build("in", 1, { durationMs: 500 })],
				[clip(3, { opacity: [key(0, 0.3), key(500, 1)] })],
			),
			// A clip lowers opacity, then a fade-out leaves from there.
			pinned(
				20,
				"b",
				[build("out", 2, { durationMs: 400 })],
				[clip(1, { opacity: [key(500, 0.4)] })],
			),
			// Rise-in under a y clip, scaled and moved later, then a left-out with a delay.
			withOpacity(
				pinned(
					30,
					"c",
					[
						build("in", 1, { effect: "rise", durationMs: 600 }),
						build("out", 4, { effect: "left", durationMs: 300, delayMs: 100 }),
					],
					[
						clip(1, { y: [key(400, -80, "ease-out")] }),
						clip(2, { x: [key(500, 120)], scale: [key(0, 2), key(400, 1.5)] }),
					],
				),
				0.8,
			),
			// Pop-in over an explicit-0 scale hold, with an opacity clip after it.
			pinned(
				40,
				"d",
				[build("in", 2, { effect: "pop", durationMs: 500, delayMs: 50 })],
				[clip(3, { scale: [key(0, 2), key(300, 1)], opacity: [key(600, 0.5, "ease-in")] })],
			),
			// Rotated by a clip, then a right-out.
			withOpacity(
				pinned(
					50,
					"e",
					[build("out", 4, { effect: "right", durationMs: 200 })],
					[clip(1, { rotation: [key(800, 45)] })],
				),
				0.6,
			),
			// A right-in over an explicit-0 rotation hold, then a scale-out.
			pinned(
				70,
				"g",
				[
					build("in", 2, { effect: "right", durationMs: 200 }),
					build("out", 4, { effect: "scale", durationMs: 200 }),
				],
				[clip(3, { rotation: [key(0, 30), key(400, 0)] })],
			),
			// Clip-only across steps, implicit and explicit 0 ms keyframes.
			pinned(
				60,
				"f",
				[],
				[
					clip(1, { x: [key(300, 50)] }),
					clip(3, {
						x: [key(0, -20), key(200, 10, "ease-in-out")],
						opacity: [key(100, 0.2)],
					}),
				],
			),
		]);

	it("ends every step at the next boundary's rest pose for every visible element", () => {
		const slide = choreography().slides[SLIDE]!;
		const motion = slideMotion(slide);
		expect(motion.diagnostics.map((d) => d.code)).toEqual(["CLIP_OVERRIDES_BUILD"]);
		expect(motion.steps).toHaveLength(4);
		let checked = 0;
		for (const [k, step] of motion.steps.entries()) {
			const end = stepPoseAt(slide, motion, k, step.durationMs);
			const after = restingAfter(motion, k + 1);
			// Elements a build-out has just hidden are excluded: their build ends at its hidden
			// pose (a left-out 32 px off, a scale-out at 0.9) while the rest pose has no build
			// offset. Invisible either way; `hiddenAfter` decides that they do not show.
			const hidden = hiddenAfter(motion, k + 1);
			for (const el of Object.values(slide.elements)) {
				if (hidden.has(el.id)) continue;
				const actual = fullPose(end, el);
				const expected = fullPose(after, el);
				for (const p of Object.keys(expected) as TrackProperty[])
					expect(actual[p], `step ${k + 1} ${el.name} ${p}`).toBeCloseTo(expected[p], 9);
				checked++;
			}
		}
		// a b c e f; a c d e f g; a c d e f g; a d f (hidden ones skipped).
		expect(checked).toBe(20);
	});

	it("fades in to an explicit-0 opacity hold instead of snapping to style.opacity", () => {
		const doc = deckWith([
			pinned(10, "a", [build("in", 1, { durationMs: 500 })]),
			pinned(20, "b", [build("in", 2)]),
			pinned(
				30,
				"fades",
				[build("in", 1, { durationMs: 500 })],
				[clip(3, { opacity: [key(0, 0.3), key(500, 1)] })],
			),
		]);
		const slide = doc.slides[SLIDE]!;
		const motion = slideMotion(slide);
		const el = slide.elements[fixtureId(30)]!;
		const opacity = (step: number, t: number) =>
			stepPoseAt(slide, motion, step, t).get(el.id)!.opacity;
		expect(el.style.opacity).toBe(1);
		expect(opacity(0, 0)).toBe(0);
		expect(opacity(0, 250)).toBeCloseTo(0.3 * curve(0.5));
		// Step 1 ends where the element then rests, through step 2, until step 3's clip.
		expect(opacity(0, 500)).toBe(0.3);
		expect(restingValue(restingAfter(motion, 1), el, "opacity")).toBe(0.3);
		expect(restingValue(restingAfter(motion, 2), el, "opacity")).toBe(0.3);
		expect(opacity(1, 300)).toBe(0.3);
		expect(opacity(2, 0)).toBe(0.3);
		expect(opacity(2, 500)).toBe(1);
	});

	it("fades out from the opacity a clip left, not from style.opacity", () => {
		const doc = deckWith([
			pinned(
				10,
				"dims",
				[build("out", 2, { durationMs: 400 })],
				[clip(1, { opacity: [key(500, 0.4)] })],
			),
		]);
		const slide = doc.slides[SLIDE]!;
		const motion = slideMotion(slide);
		const opacity = (t: number) => stepPoseAt(slide, motion, 1, t).get(fixtureId(10))!.opacity;
		expect(stepPoseAt(slide, motion, 0, 500).get(fixtureId(10))!.opacity).toBe(0.4);
		expect(opacity(0)).toBe(0.4);
		expect(opacity(200)).toBeCloseTo(0.4 * (1 - curve(0.5)));
		expect(opacity(400)).toBe(0);
	});

	it("targets style.opacity in clip-free decks, the shipped builds", () => {
		// With no clips the resting opacity is `style.opacity` at every boundary, so every
		// build samples exactly as before (the literal values in animation.test.ts and
		// "samples a build-only step exactly like buildPoseAt" below pin the outputs).
		const effects = ["fade", "rise", "drop", "left", "right", "scale", "pop"] as const;
		const doc = deckWith(
			effects.map((effect, i) =>
				withOpacity(
					pinned(10 + i, effect, [
						build("in", i + 1, { effect, durationMs: 400, delayMs: 100 }),
						build("out", i + 2, { effect, durationMs: 300 }),
					]),
					0.2 + i / 10,
				),
			),
		);
		const slide = doc.slides[SLIDE]!;
		const motion = slideMotion(slide);
		for (const [k, step] of motion.steps.entries()) {
			for (const el of Object.values(slide.elements))
				expect(restingValue(restingAfter(motion, k), el, "opacity")).toBe(el.style.opacity);
			for (const { elementId, build: b } of step.items) {
				const el = slide.elements[elementId]!;
				for (const t of [0, 99, 100, 250, 400, 500, 1000])
					expect(stepPoseAt(slide, motion, k, t).get(elementId)).toEqual(
						buildPoseAt(b, t, el.style.opacity),
					);
			}
		}
	});

	it("restingBoundaries equals restingAfter at every boundary", () => {
		const motion = slideMotion(choreography().slides[SLIDE]!);
		const all = restingBoundaries(motion);
		expect(all).toHaveLength(motion.steps.length + 1);
		for (let k = 0; k <= motion.steps.length; k++)
			expect(all[k]).toEqual(restingAfter(motion, k));
		// Past the end restingAfter holds the last boundary; each boundary is its own copy.
		expect(restingAfter(motion, Infinity)).toEqual(all.at(-1));
		all[0]!.get(fixtureId(10))!.opacity = 99;
		expect(all[1]!.get(fixtureId(10))!.opacity).toBe(0.3);
		expect(restingBoundaries(slideMotion(deckWith([]).slides[SLIDE]!))).toEqual([new Map()]);
	});

	it("fullPose fills every property, falling back to base", () => {
		const el = withOpacity(pinned(10, "a", []), 0.7);
		expect(fullPose(new Map(), el)).toEqual({
			opacity: 0.7,
			x: 0,
			y: 0,
			scale: 1,
			rotation: 0,
		});
		expect(fullPose(new Map([[el.id, { x: 5, scale: 2 }]]), el)).toEqual({
			opacity: 0.7,
			x: 5,
			y: 0,
			scale: 2,
			rotation: 0,
		});
	});
});

describe("buildChannels", () => {
	it("lists the channels each effect's sampled pose moves, in either phase", () => {
		for (const effect of buildEffect.options)
			for (const phase of ["in", "out"] as const) {
				const pose = buildPoseAt(build(phase, 1, { effect }), 150, 1);
				const sampled = new Set(
					Object.keys(pose).map((p) => trackChannel(p as TrackProperty)),
				);
				expect([...sampled], `${effect} ${phase}`).toEqual(buildChannels(effect));
			}
	});
});
