import { describe, expect, it } from "vitest";
import type { Clip, ClipKeyframe, Element, InlineMarks, Slide, TrackProperty } from "../document";
import { fixtureId, heavyClips, twoSlideDeck } from "../fixtures";
import { LIMITS } from "../primitives";
import { parseClipList } from "../validation";
import { parseSlideHtml } from "./parse";
import { CLIPS_ATTR_MAX_CHARS, SLIDE_CLIPS_HTML_MAX_CHARS } from "./clip-limits";
import { escapeAttr, serializeSlide } from "./serialize";

const doc = twoSlideDeck();
let n = 1000;
const newId = () => fixtureId(n++);

describe("slider-html/1", () => {
	it("parse(serialize(slide)) reproduces the editable tree and notes", () => {
		for (const id of doc.slideOrder) {
			const slide = doc.slides[id]!;
			const html = serializeSlide(slide, { doc });
			const r = parseSlideHtml(html, { doc, slideId: id, existing: slide, newId });
			expect(r.ok, JSON.stringify((r as { diagnostics?: unknown }).diagnostics)).toBe(true);
			if (!r.ok) return;
			expect(r.assignedIds).toEqual([]);
			expect(r.slide).toEqual(slide);
		}
	});

	it("serialize(parse(canonical)) is byte-stable", () => {
		const slide = doc.slides[fixtureId(10)]!;
		const html = serializeSlide(slide, { doc });
		const r = parseSlideHtml(html, { doc, slideId: slide.id, existing: slide, newId });
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(serializeSlide(r.slide, { doc })).toBe(html);
	});

	it("assigns server IDs to new nodes and materializes defaults", () => {
		const html = `<section id="${fixtureId(10)}" data-slider-format="1" style="padding:64px"><h1>Title</h1><div style="display:flex;flex-direction:row;gap:16px"><p>Left</p><p style="font-size:40px;color:#ff0000">Right</p></div><x-shape kind="ellipse" style="position:absolute;left:100px;top:100px;width:50px;height:50px;background:#00ff00"></x-shape><aside>Notes here</aside></section>`;
		const r = parseSlideHtml(html, { doc, slideId: fixtureId(10), newId });
		expect(r.ok, JSON.stringify((r as { diagnostics?: unknown }).diagnostics)).toBe(true);
		if (!r.ok) return;
		expect(r.assignedIds.length).toBeGreaterThanOrEqual(6);
		expect(r.slide.notes).toBe("Notes here");
		expect(r.slide.rootIds).toHaveLength(3);
		const title = r.slide.elements[r.slide.rootIds[0]!]!;
		expect(title.type).toBe("text");
		expect((title as { typography: { size: number } }).typography.size).toBe(32);
		const container = r.slide.elements[r.slide.rootIds[1]!]!;
		expect(container.type).toBe("container");
		expect((container as { layout: { kind: string } }).layout.kind).toBe("flex");
		expect(r.slide.padding).toEqual({ top: 64, right: 64, bottom: 64, left: 64 });
	});

	it("rejects out-of-range padding with a diagnostic and no slide", () => {
		const html = `<section id="${fixtureId(10)}" data-slider-format="1"><p style="padding:200px 1000px 64px 63px">x</p><aside></aside></section>`;
		const r = parseSlideHtml(html, { doc, slideId: fixtureId(10), newId });
		expect(r.ok).toBe(false);
		if (r.ok) return;
		expect(r.diagnostics[0]).toMatchObject({
			code: "OUT_OF_RANGE",
			property: "padding",
			expected: "0..256px",
		});
		expect(r.diagnostics[0]!.suggestion).toMatch(/columns/);
	});

	it("rejects classes, z-index, unknown tags, external images and a missing aside", () => {
		const cases: Array<[string, RegExp]> = [
			[
				`<section id="${fixtureId(10)}" data-slider-format="1"><p class="x">a</p><aside></aside></section>`,
				/class/,
			],
			[
				`<section id="${fixtureId(10)}" data-slider-format="1"><p style="z-index:2">a</p><aside></aside></section>`,
				/z-index/,
			],
			[
				`<section id="${fixtureId(10)}" data-slider-format="1"><iframe></iframe><aside></aside></section>`,
				/iframe/,
			],
			[
				`<section id="${fixtureId(10)}" data-slider-format="1"><img src="https://x/y.png" style="position:absolute;left:0;top:0;width:10px;height:10px"><aside></aside></section>`,
				/asset:/,
			],
			[`<section id="${fixtureId(10)}" data-slider-format="1"><p>a</p></section>`, /aside/],
			[
				`<section id="${fixtureId(10)}" data-slider-format="1"><p style="font-size:2em">a</p><aside></aside></section>`,
				/px/,
			],
			[
				`<section id="${fixtureId(10)}" data-slider-format="1"><div data-fit="shrink"><p>a</p></div><aside></aside></section>`,
				/shrink/,
			],
		];
		for (const [html, re] of cases) {
			const r = parseSlideHtml(html, { doc, slideId: fixtureId(10), newId });
			expect(r.ok, html).toBe(false);
			if (r.ok) throw new Error(`expected rejection: ${html}`);
			expect(r.diagnostics[0]!.message, html).toMatch(re);
		}
	});

	it("round-trips tables, lists, marks, builds and bindings", () => {
		const html = `<section id="${fixtureId(20)}" data-slider-format="1"><div data-text data-build-in="rise 2 auto" data-build-in-ms="500"><ul><li>One <b>bold</b></li><li><a href="https://a.b">link</a></li></ul><p>para<br>two</p></div><table style="position:absolute;left:100px;top:400px;width:800px;height:200px"><colgroup><col style="width:50%"><col style="width:50%"></colgroup><tr><th>H1</th><th>H2</th></tr><tr><td>a</td><td style="background:#eeeeee">b</td></tr></table><aside></aside></section>`;
		const r = parseSlideHtml(html, { doc, slideId: fixtureId(20), newId });
		expect(r.ok, JSON.stringify((r as { diagnostics?: unknown }).diagnostics)).toBe(true);
		if (!r.ok) return;
		const text = r.slide.elements[r.slide.rootIds[0]!]! as {
			text: {
				paragraphs: Array<{ list?: string; runs: Array<{ text: string; marks: object }> }>;
			};
			builds: unknown[];
		};
		expect(text.text.paragraphs).toHaveLength(3);
		expect(text.text.paragraphs[0]!.list).toBe("bullet");
		expect(text.text.paragraphs[0]!.runs).toEqual([
			{ text: "One ", marks: {} },
			{ text: "bold", marks: { bold: true } },
		]);
		expect(text.text.paragraphs[2]!.runs).toEqual([{ text: "para\ntwo", marks: {} }]);
		expect(text.builds).toEqual([
			{ phase: "in", effect: "rise", order: 2, auto: true, durationMs: 500, delayMs: 0 },
		]);
		const table = r.slide.elements[r.slide.rootIds[1]!]! as {
			rows: Array<{ cells: Array<{ header: boolean }> }>;
			columnWidths: number[];
		};
		expect(table.columnWidths).toEqual([0.5, 0.5]);
		expect(table.rows[0]!.cells[0]!.header).toBe(true);
		const again = serializeSlide(r.slide, { doc });
		const r2 = parseSlideHtml(again, { doc, slideId: fixtureId(20), existing: r.slide, newId });
		expect(r2.ok).toBe(true);
		if (!r2.ok) throw new Error("round-tripped slide rejected");
		expect(r2.slide).toEqual(r.slide);
	});

	describe("token-bound run marks", () => {
		const slideId = fixtureId(20);
		const withMarks = (marks: InlineMarks): { slide: Slide; html: string } => {
			const r = parseSlideHtml(
				`<section id="${slideId}" data-slider-format="1"><p>x</p><aside></aside></section>`,
				{ doc, slideId, newId },
			);
			if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
			const el = r.slide.elements[r.slide.rootIds[0]!]! as Extract<Element, { type: "text" }>;
			el.text.paragraphs[0]!.runs = [{ text: "x", marks }];
			return { slide: r.slide, html: serializeSlide(r.slide, { doc }) };
		};
		const reparse = ({ slide, html }: { slide: Slide; html: string }) => {
			const r = parseSlideHtml(html, { doc, slideId, existing: slide, newId });
			if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
			return r.slide;
		};

		it("serializes theme-resolved values and round-trips the tokens", () => {
			const marks: InlineMarks = {
				color: { token: "accent", fallback: "#000000" },
				font: { token: "mono", fallbackFontId: "inter" },
			};
			const out = withMarks(marks);
			expect(out.html).toContain(
				`<span data-bindings="${escapeAttr(JSON.stringify({ "marks.color": { token: "accent", fallback: "#000000" }, "marks.font": { token: "mono", fallback: "inter" } }))}" style="color:${doc.theme.colors.accent};font-family:${doc.theme.fonts.mono}">x</span>`,
			);
			expect(reparse(out)).toEqual(out.slide);
		});

		it("keeps literal marks byte-identical and reads a span without bindings as literal", () => {
			const out = withMarks({ color: { value: "#ff0000" }, font: { fontId: "inter" } });
			expect(out.html).toContain(`<span style="color:#ff0000;font-family:inter">x</span>`);
			expect(reparse(out)).toEqual(out.slide);
		});
	});

	it("keeps free layouts on slides and pinned containers through a round trip", () => {
		const slideId = fixtureId(10);
		const html = `<section id="${slideId}" data-slider-format="1" style="display:block"><div style="display:block;position:absolute;left:10px;top:20px;width:300px;height:200px"><x-shape style="position:absolute;left:0px;top:0px;width:10px;height:10px"></x-shape></div><aside></aside></section>`;
		const first = parseSlideHtml(html, { doc, slideId, newId });
		if (!first.ok) throw new Error(JSON.stringify(first.diagnostics));
		const box = first.slide.elements[first.slide.rootIds[0]!]!;
		expect(first.slide.layout).toEqual({ kind: "free" });
		expect(box).toMatchObject({ type: "container", layout: { kind: "free" } });
		expect(box.placement.kind).toBe("absolute");
		const again = parseSlideHtml(serializeSlide(first.slide, { doc }), {
			doc,
			slideId,
			existing: first.slide,
			newId,
		});
		expect(again).toEqual({
			ok: true,
			slide: first.slide,
			assignedIds: [],
			warnings: [],
			preservedClips: [],
		});
	});
});

// ---------- keyframe clips (docs/ANIMATION-PLAN.md D2) ----------

let nextKey = 7000;
const key = (timeMs: number, value: number, easing: ClipKeyframe["easing"] = "linear") => ({
	id: fixtureId(nextKey++),
	timeMs,
	value,
	easing,
});
const clip = (
	order: number,
	tracks: Partial<Record<TrackProperty, ClipKeyframe[]>>,
	extra: Partial<Clip> = {},
): Clip => ({
	order,
	auto: false,
	tracks: Object.entries(tracks).map(([property, keyframes]) => ({
		property: property as TrackProperty,
		keyframes: keyframes!,
	})),
	...extra,
});

const COVER = fixtureId(10);
const SHAPE = fixtureId(15);
const BADGE = fixtureId(16);
const TITLE = fixtureId(11);

/** The cover slide with clips on the pinned shape, a second pinned shape and the flow title. */
function clipSlide(): Slide {
	const base = doc.slides[COVER]!;
	const shape = base.elements[SHAPE]!;
	const badge: Element = {
		...shape,
		id: BADGE,
		name: "badge",
		placement: {
			kind: "absolute",
			frame: { x: 100, y: 800, width: 200, height: 100, rotation: 0 },
		},
		builds: [
			{ phase: "in", effect: "fade", order: 1, auto: false, durationMs: 300, delayMs: 0 },
		],
		clips: [
			clip(
				2,
				{ scale: [key(0, 1), key(400, 1.5, "ease-out"), key(800, 1, "ease-in-out")] },
				{
					auto: true,
					name: `O'Brien "quoted" <b>&amp;`,
				},
			),
		],
	};
	return {
		...base,
		rootIds: [...base.rootIds, BADGE],
		elements: {
			...base.elements,
			[SHAPE]: {
				...shape,
				clips: [
					clip(1, {
						opacity: [key(0, 0), key(300, 1, "ease-in")],
						x: [key(0, -400), key(600, 0, "ease-out")],
						rotation: [key(600, 360, "step")],
					}),
					clip(3, { y: [key(500, -120.5)] }),
				],
			},
			[BADGE]: badge,
			[TITLE]: { ...base.elements[TITLE]!, clips: [clip(4, { opacity: [key(200, 0.25)] })] },
		},
	};
}

const parse = (html: string, existing?: Slide) =>
	parseSlideHtml(html, { doc, slideId: COVER, existing, newId });

/** Sets one element's `data-clips` attribute (or removes it with `null`) in serialized HTML. */
function withClipsAttr(html: string, id: string, value: string | null): string {
	const tag = new RegExp(`<[a-z-]+ data-id="${id}"[^>]*>`).exec(html)?.[0];
	if (!tag) throw new Error(`no element ${id}`);
	let next = tag.replace(/ data-clips="[^"]*"/, "");
	if (value !== null) {
		const escaped = value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
		next = next.replace(` data-id="${id}"`, (m) => `${m} data-clips="${escaped}"`);
	}
	return html.replace(tag, () => next);
}

describe("slider-html/1 data-clips", () => {
	it("round-trips multi-element, multi-track clips beside builds, byte-stable", () => {
		const slide = clipSlide();
		const html = serializeSlide(slide, { doc });
		expect(html).toContain(
			`data-id="${BADGE}" data-name="badge" data-build-in="fade" data-clips="`,
		);
		expect(html).toContain("O'Brien \\&quot;quoted\\&quot; &lt;b&gt;&amp;amp;");
		// No existing slide: the clips come from the attributes alone (the title lives outside).
		const r = parse(html);
		expect(r.ok, JSON.stringify((r as { diagnostics?: unknown }).diagnostics)).toBe(true);
		if (!r.ok) return;
		expect(r.slide).toEqual({ ...slide, title: "" });
		expect(r.preservedClips).toEqual([]);
		expect(serializeSlide(r.slide, { doc })).toBe(html);
		// Clip warnings ride the parse warnings: the title is in flow.
		expect(r.warnings.map((w) => w.code)).toEqual(["CLIP_ON_FLOW"]);
	});

	it("serializes canonically regardless of the input's key order", () => {
		const slide = clipSlide();
		const shape = slide.elements[SHAPE]!;
		const shuffled = shape.clips!.map(({ tracks, auto, order }) => ({
			tracks: tracks.map(({ keyframes, property }) => ({
				keyframes: keyframes.map(({ easing, value, timeMs, id }) => ({
					easing,
					value,
					timeMs,
					id,
				})),
				property,
			})),
			auto,
			order,
		})) as Clip[];
		const reordered = {
			...slide,
			elements: { ...slide.elements, [SHAPE]: { ...shape, clips: shuffled } },
		};
		expect(serializeSlide(reordered, { doc })).toBe(serializeSlide(slide, { doc }));
	});

	it("omits the attribute when an element has no clips", () => {
		const html = serializeSlide(doc.slides[COVER]!, { doc });
		expect(html).not.toContain("data-clips");
	});

	it('clears clips with data-clips="" even when the existing slide has them', () => {
		const slide = clipSlide();
		const html = withClipsAttr(serializeSlide(slide, { doc }), SHAPE, "");
		expect(html).toContain('data-clips=""');
		const r = parse(html, slide);
		if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
		expect(r.slide.elements[SHAPE]!.clips).toEqual([]);
		expect(r.slide.elements[BADGE]!.clips).toEqual(slide.elements[BADGE]!.clips);
		expect(r.preservedClips).toEqual([]);
	});

	it("a present attribute replaces the existing element's clips", () => {
		const slide = clipSlide();
		const replacement = [clip(2, { y: [key(100, 50)] })];
		const html = withClipsAttr(
			serializeSlide(slide, { doc }),
			SHAPE,
			JSON.stringify(replacement),
		);
		const r = parse(html, slide);
		if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
		expect(r.slide.elements[SHAPE]!.clips).toEqual(replacement);
		expect(r.preservedClips).toEqual([]);
	});

	it("reattaches the existing element's clips by id when the attribute is absent", () => {
		const slide = clipSlide();
		let html = serializeSlide(slide, { doc });
		for (const id of [SHAPE, BADGE, TITLE]) html = withClipsAttr(html, id, null);
		expect(html).not.toContain("data-clips");
		const r = parse(html, slide);
		if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
		expect(r.slide).toEqual(slide);
		expect(r.preservedClips).toEqual([TITLE, SHAPE, BADGE]);
		// Reattached clips are validated and warned about like supplied ones.
		expect(r.warnings.map((w) => w.code)).toEqual(["CLIP_ON_FLOW"]);
		// Without an existing slide the same HTML has no clips.
		const fresh = parse(html);
		if (!fresh.ok) throw new Error(JSON.stringify(fresh.diagnostics));
		for (const id of [SHAPE, BADGE, TITLE]) expect(fresh.slide.elements[id]!.clips).toEqual([]);
		expect(fresh.preservedClips).toEqual([]);
	});

	it("gives new elements no clips and only reattaches on a matching id", () => {
		const slide = clipSlide();
		const html = `<section id="${COVER}" data-slider-format="1" style="display:block"><x-shape style="position:absolute;left:0px;top:0px;width:10px;height:10px"></x-shape><x-shape data-id="${fixtureId(99)}" style="position:absolute;left:0px;top:0px;width:10px;height:10px"></x-shape><x-shape data-id="${SHAPE}" style="position:absolute;left:0px;top:0px;width:10px;height:10px"></x-shape><aside></aside></section>`;
		const r = parse(html, slide);
		if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
		const [fresh, unknown, kept] = r.slide.rootIds.map((id) => r.slide.elements[id]!);
		expect(fresh!.clips).toEqual([]);
		expect(unknown!.clips).toEqual([]);
		expect(kept!.clips).toEqual(slide.elements[SHAPE]!.clips);
		expect(r.preservedClips).toEqual([SHAPE]);
	});

	it("validates reattached clips like supplied ones", () => {
		const slide = clipSlide();
		// The id now names a flow text element: the reattached clips warn CLIP_ON_FLOW.
		const flow = `<section id="${COVER}" data-slider-format="1"><p data-id="${SHAPE}">x</p><aside></aside></section>`;
		const r = parse(flow, slide);
		if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
		expect(r.preservedClips).toEqual([SHAPE]);
		// The rewrite also deletes the animated title and badge, which warns CLIPS_DROPPED.
		expect(r.warnings.map((w) => w.code)).toEqual([
			"CLIP_ON_FLOW",
			"CLIPS_DROPPED",
			"CLIPS_DROPPED",
		]);
		// Reattached and supplied keyframes count together against the per-slide limit.
		const full = (from: number, clips: number): Clip[] =>
			Array.from({ length: clips }, (_, c) =>
				clip(
					from + c,
					Object.fromEntries(
						(["opacity", "x", "y", "scale", "rotation"] as const).map((p) => [
							p,
							Array.from({ length: 64 }, (_, i) => key(i * 10, 0.5)),
						]),
					),
				),
			);
		const heavy = {
			...slide,
			elements: {
				...slide.elements,
				[SHAPE]: { ...slide.elements[SHAPE]!, clips: full(1, 5) },
			},
		};
		const html = withClipsAttr(
			withClipsAttr(serializeSlide(heavy, { doc }), SHAPE, null),
			BADGE,
			JSON.stringify(full(1, 2)),
		);
		expect(parse(html, heavy)).toMatchObject({
			ok: false,
			diagnostics: [{ code: "LIMIT", slideId: COVER }],
		});
	});

	it("rejects malformed and invalid data-clips with coded errors at path@data-clips", () => {
		const html = serializeSlide(clipSlide(), { doc });
		const t = (n: number) => ({ id: fixtureId(8000 + n), easing: "linear" });
		const cases: Array<[string, string, RegExp]> = [
			["[{", "INVALID_VALUE", /must be a JSON array/],
			["{}", "INVALID_TYPE", /array/],
			[
				JSON.stringify([
					{
						order: 1,
						auto: false,
						tracks: [
							{
								property: "x",
								keyframes: [
									{ ...t(1), timeMs: 500, value: 0 },
									{ ...t(2), timeMs: 500, value: 1 },
								],
							},
						],
					},
				]),
				"KEYFRAME_ORDER",
				/clip 0\.tracks\.0\.keyframes\.1\.timeMs: keyframe times must strictly increase/,
			],
			[
				JSON.stringify([
					{
						order: 1,
						auto: false,
						tracks: [
							{ property: "opacity", keyframes: [{ ...t(1), timeMs: 0, value: 2 }] },
						],
					},
				]),
				"OUT_OF_RANGE",
				/opacity values must be within 0\.\.1/,
			],
			[
				JSON.stringify([
					{
						order: 1,
						auto: false,
						tracks: [
							{ property: "x", keyframes: [{ ...t(1), timeMs: 0, value: 0 }] },
							{ property: "x", keyframes: [{ ...t(2), timeMs: 10, value: 0 }] },
						],
					},
				]),
				"DUPLICATE_TRACK",
				/more than one x track/,
			],
			[
				JSON.stringify([
					{
						order: 1,
						auto: false,
						tracks: [
							{ property: "x", keyframes: [{ ...t(1), timeMs: 0, value: 0 }] },
							{ property: "y", keyframes: [{ ...t(1), timeMs: 10, value: 0 }] },
						],
					},
				]),
				"DUPLICATE_KEYFRAME_ID",
				/used twice/,
			],
			[
				JSON.stringify([
					{
						order: 2,
						auto: false,
						tracks: [{ property: "x", keyframes: [{ ...t(1), timeMs: 0, value: 0 }] }],
					},
					{
						order: 2,
						auto: true,
						tracks: [{ property: "y", keyframes: [{ ...t(2), timeMs: 0, value: 0 }] }],
					},
				]),
				"DUPLICATE_CLIP_ORDER",
				/more than one clip with order 2/,
			],
			[
				JSON.stringify([
					{
						order: 1,
						auto: false,
						bogus: 1,
						tracks: [{ property: "x", keyframes: [{ ...t(1), timeMs: 0, value: 0 }] }],
					},
				]),
				"INVALID_VALUE",
				/bogus/,
			],
			[
				JSON.stringify([
					{
						order: 1,
						auto: false,
						tracks: [
							{
								property: "x",
								keyframes: [{ ...t(1), timeMs: 0, value: 0, ease: "x" }],
							},
						],
					},
				]),
				"INVALID_VALUE",
				/ease/,
			],
		];
		for (const [value, code, message] of cases) {
			const r = parse(withClipsAttr(html, SHAPE, value), clipSlide());
			expect(r.ok, value).toBe(false);
			if (r.ok) continue;
			expect(r.diagnostics, value).toHaveLength(1);
			expect(r.diagnostics[0], value).toMatchObject({
				code,
				slideId: COVER,
				path: `section > x-shape#${SHAPE.slice(0, 8)}@data-clips`,
			});
			expect(r.diagnostics[0]!.message, value).toMatch(message);
		}
	});

	it("serializeSlide output (slides_read) of a clip slide re-parses to the same document", () => {
		// What slides_read returns, parsed both as a replacement and from scratch.
		const slide = clipSlide();
		const read = serializeSlide(slide, { doc });
		for (const existing of [slide, undefined]) {
			const r = parse(read, existing);
			if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
			// The title is metadata outside the HTML, kept from the existing slide.
			expect(r.slide).toEqual(existing ? slide : { ...slide, title: "" });
			expect(r.assignedIds).toEqual([]);
			expect(r.preservedClips).toEqual([]);
		}
	});
});

describe("slider-html/1 data-clips ownership and limits", () => {
	const pinned = "position:absolute;left:0px;top:0px;width:100px;height:100px";
	const clipsAttr = (clips: Clip[]) => ` data-clips="${escapeAttr(JSON.stringify(clips))}"`;
	const section = (body: string, attrs = "") =>
		`<section id="${COVER}" data-slider-format="1" style="display:block"${attrs}>${body}<aside></aside></section>`;
	const one = () => [clip(1, { x: [key(0, -100), key(400, 0)] })];

	it("rejects data-clips on the section root", () => {
		const html = section(
			`<x-shape data-id="${SHAPE}" style="${pinned}"></x-shape>`,
			clipsAttr(one()),
		);
		expect(parse(html, clipSlide())).toMatchObject({
			ok: false,
			diagnostics: [{ code: "UNSUPPORTED", slideId: COVER, path: "section@data-clips" }],
		});
	});

	it("rejects data-clips on paragraphs and list items inside text", () => {
		const TEXT = fixtureId(9100);
		// The paragraph reuses an animated element's id: before, its clips were silently lost.
		const paragraph = section(
			`<div data-id="${TEXT}" style="${pinned}"><p data-id="${SHAPE}"${clipsAttr(one())}>x</p></div>`,
		);
		expect(parse(paragraph, clipSlide())).toMatchObject({
			ok: false,
			diagnostics: [
				{ code: "UNSUPPORTED", path: `section > div#${TEXT.slice(0, 8)} > p@data-clips` },
			],
		});
		const item = section(
			`<ul data-id="${TEXT}" style="${pinned}"><li${clipsAttr(one())}>x</li></ul>`,
		);
		expect(parse(item, clipSlide())).toMatchObject({
			ok: false,
			diagnostics: [
				{ code: "UNSUPPORTED", path: `section > ul#${TEXT.slice(0, 8)} > li@data-clips` },
			],
		});
	});

	it("accepts data-clips on text objects and shapes nested in a container", () => {
		const [BOX, TEXT, INNER] = [fixtureId(9200), fixtureId(9201), fixtureId(9202)];
		const [textClips, shapeClips] = [one(), [clip(2, { opacity: [key(0, 0), key(300, 1)] })]];
		const html = section(
			`<div data-id="${BOX}" style="${pinned};display:flex">` +
				`<div data-id="${TEXT}"${clipsAttr(textClips)}><p>hi</p></div>` +
				`<x-shape data-id="${INNER}"${clipsAttr(shapeClips)}></x-shape></div>`,
		);
		const r = parse(html);
		if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
		expect(r.slide.elements[BOX]!.type).toBe("container");
		expect(r.slide.elements[TEXT]!.clips).toEqual(textClips);
		expect(r.slide.elements[INNER]!.clips).toEqual(shapeClips);
	});

	it("reports one LIMIT for an over-long clip list instead of validating every item", () => {
		const amplified = `[${"0,".repeat(49_999)}0]`;
		expect(amplified).toHaveLength(100_001);
		const direct = parseClipList(JSON.parse(amplified));
		expect(direct).toEqual({
			ok: false,
			diagnostics: [
				{
					code: "LIMIT",
					severity: "error",
					path: "",
					message: "more than 8 clips on an element",
				},
			],
		});
		const html = withClipsAttr(serializeSlide(clipSlide(), { doc }), SHAPE, amplified);
		expect(parse(html, clipSlide())).toEqual({
			ok: false,
			diagnostics: [
				{
					code: "LIMIT",
					severity: "error",
					slideId: COVER,
					path: `section > x-shape#${SHAPE.slice(0, 8)}@data-clips`,
					message: "more than 8 clips on an element",
				},
			],
		});
	});

	it("short-circuits over-long track and keyframe arrays", () => {
		const junk = (n: number) => Array.from({ length: n }, () => 0);
		const tracks = parseClipList([
			{
				order: 1,
				auto: false,
				tracks: junk(6).map(() => ({ property: "x", keyframes: junk(1000) })),
			},
		]);
		expect(tracks).toMatchObject({
			ok: false,
			diagnostics: [
				{ code: "LIMIT", path: "0.tracks", message: "more than 5 tracks in a clip" },
			],
		});
		expect(tracks.ok || tracks.diagnostics).toHaveLength(1);
		const keyframes = parseClipList([
			{
				order: 1,
				auto: false,
				tracks: [
					{ property: "x", keyframes: junk(65) },
					{ property: "y", keyframes: [0] },
					{ property: "rotation", keyframes: junk(1000) },
				],
			},
		]);
		expect(keyframes).toEqual({
			ok: false,
			diagnostics: [0, 2].map((j) => ({
				code: "LIMIT",
				severity: "error",
				path: `0.tracks.${j}.keyframes`,
				message: "more than 64 keyframes in a track",
			})),
		});
	});

	it("rejects a data-clips value longer than any valid clip list before parsing it", () => {
		const html = withClipsAttr(
			serializeSlide(clipSlide(), { doc }),
			SHAPE,
			`[${"0".repeat(CLIPS_ATTR_MAX_CHARS)}]`,
		);
		expect(parse(html, clipSlide())).toMatchObject({
			ok: false,
			diagnostics: [
				{ code: "LIMIT", message: `data-clips exceeds ${CLIPS_ATTR_MAX_CHARS} characters` },
			],
		});
	});

	it("admits the largest valid clip list on one element, within CLIPS_ATTR_MAX_CHARS", () => {
		const base = doc.slides[COVER]!;
		// 8 clips × 5 tracks × 50 keyframes: the per-slide keyframe cap on a single element.
		const heavy = heavyClips(10_000, LIMITS.clipsPerElement, 5, 50);
		expect(heavy.flatMap((c) => c.tracks.flatMap((t) => t.keyframes))).toHaveLength(
			LIMITS.keyframesPerSlide,
		);
		const slide = {
			...base,
			elements: { ...base.elements, [SHAPE]: { ...base.elements[SHAPE]!, clips: heavy } },
		};
		const html = serializeSlide(slide, { doc });
		const r = parse(html, slide);
		if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
		expect(r.slide).toEqual(slide);
		expect(serializeSlide(r.slide, { doc })).toBe(html);
		const value = JSON.stringify(heavy).length;
		expect(value).toBeLessThanOrEqual(CLIPS_ATTR_MAX_CHARS);
		expect(value).toBeGreaterThan(CLIPS_ATTR_MAX_CHARS * 0.95);
	});

	it("keeps the clip HTML of a slide at every clip limit within SLIDE_CLIPS_HTML_MAX_CHARS", () => {
		// 200 shapes × 8 clips; 50 of them with two tracks so tracks and keyframes reach 2,000.
		const base = doc.slides[COVER]!;
		const shape = base.elements[SHAPE]!;
		const ids = Array.from({ length: LIMITS.elementsPerSlide }, (_, i) =>
			fixtureId(20_000 + i),
		);
		const elements = Object.fromEntries(
			ids.map((id, i) => [
				id,
				{ ...shape, id, clips: heavyClips(30_000 + i * 16, 8, i < 50 ? 2 : 1, 1) },
			]),
		);
		const slide: Slide = { ...base, rootIds: ids, elements };
		const html = serializeSlide(slide, { doc });
		const clipHtml = [...html.matchAll(/ data-clips="[^"]*"/g)].reduce(
			(n, m) => n + m[0].length,
			0,
		);
		expect(clipHtml).toBeLessThanOrEqual(SLIDE_CLIPS_HTML_MAX_CHARS);
		expect(clipHtml).toBeGreaterThan(SLIDE_CLIPS_HTML_MAX_CHARS * 0.95);
		const r = parse(html, slide);
		if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
		expect(r.slide).toEqual(slide);
	});

	describe("CLIPS_DROPPED", () => {
		const dropped = (warnings: { code: string; elementId?: string }[]) =>
			warnings.filter((w) => w.code === "CLIPS_DROPPED").map((w) => w.elementId);

		it("warns when a rewrite drops an animated element's data-id", () => {
			const slide = clipSlide();
			const html = withClipsAttr(serializeSlide(slide, { doc }), SHAPE, null).replace(
				` data-id="${SHAPE}"`,
				"",
			);
			const r = parse(html, slide);
			if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
			expect(r.preservedClips).toEqual([]);
			expect(r.warnings.find((w) => w.code === "CLIPS_DROPPED")).toEqual({
				code: "CLIPS_DROPPED",
				severity: "warning",
				slideId: COVER,
				elementId: SHAPE,
				path: `slides.${COVER}.elements.${SHAPE}.clips`,
				message: expect.stringMatching(/2 clip\(s\).*dropped.*omitting only data-clips/),
			});
			expect(dropped(r.warnings)).toEqual([SHAPE]);
		});

		it("stays quiet when the id survives without data-clips", () => {
			const slide = clipSlide();
			const r = parse(withClipsAttr(serializeSlide(slide, { doc }), SHAPE, null), slide);
			if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
			expect(r.preservedClips).toEqual([SHAPE]);
			expect(dropped(r.warnings)).toEqual([]);
		});

		it("warns for a deliberately deleted animated element", () => {
			const slide = clipSlide();
			const html = serializeSlide(slide, { doc }).replace(
				new RegExp(`\\s*<x-shape data-id="${BADGE}"[^>]*></x-shape>`),
				"",
			);
			expect(html).not.toContain(BADGE);
			const r = parse(html, slide);
			if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
			expect(dropped(r.warnings)).toEqual([BADGE]);
		});

		it("never fires without an existing slide", () => {
			const html = withClipsAttr(serializeSlide(clipSlide(), { doc }), SHAPE, null).replace(
				` data-id="${SHAPE}"`,
				"",
			);
			const r = parse(html);
			if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
			expect(dropped(r.warnings)).toEqual([]);
		});
	});
});
