import { describe, expect, it } from "vitest";
import { applyOps } from "./apply";
import { normalizeLineRanges, parseLineRanges } from "./code";
import { type Element, element } from "./document";
import { defaultStyle } from "./defaults";
import { fixtureId, twoSlideDeck } from "./fixtures";
import { parseSlideHtml } from "./html/parse";
import { serializeSlide } from "./html/serialize";
import { deckOp } from "./operations";
import { parseDeckDocument } from "./validation";

const SLIDE = fixtureId(10);
const CODE = fixtureId(600);

function code(extra: Record<string, unknown> = {}): Element {
	return {
		id: CODE,
		type: "code",
		name: "Snippet",
		placement: {
			kind: "absolute",
			frame: { x: 120, y: 160, width: 1000, height: 600, rotation: 0 },
		},
		style: {
			...defaultStyle,
			radius: { topLeft: 16, topRight: 16, bottomRight: 16, bottomLeft: 16 },
		},
		locked: false,
		visible: true,
		builds: [],
		clips: [],
		code: 'function greet(name) {\n\treturn `Hi ${name} <3 & "bye"`;\n}\n',
		language: "javascript",
		theme: "github-dark",
		fontSize: 30,
		lineHeight: 1.5,
		padding: { top: 32, right: 40, bottom: 32, left: 40 },
		lineNumbers: true,
		whitespace: true,
		highlights: ["", "1", "2-3", "1,3"],
		steps: [],
		...extra,
	} as Element;
}

function deckWith(el: Element) {
	const doc = twoSlideDeck();
	const s = doc.slides[SLIDE]!;
	s.elements[el.id] = el;
	s.rootIds.push(el.id);
	return doc;
}

describe("line ranges", () => {
	it("parses single lines, ranges and lists, clamped to the line count", () => {
		expect([...parseLineRanges("3")]).toEqual([3]);
		expect([...parseLineRanges("1,4-6,5")].sort()).toEqual([1, 4, 5, 6]);
		expect([...parseLineRanges("2-9", 4)]).toEqual([2, 3, 4]);
		expect(parseLineRanges("").size).toBe(0);
	});

	it("normalizes loose input and rejects garbage", () => {
		expect(normalizeLineRanges(" 1, 3 - 5 ,")).toBe("1,3-5");
		expect(normalizeLineRanges("")).toBe("");
		for (const bad of ["a", "5-2", "0", "1;2", "1--2", "-3"])
			expect(normalizeLineRanges(bad), bad).toBeNull();
	});
});

describe("code element schema", () => {
	it("accepts a code block", () => {
		const doc = deckWith(code());
		expect(parseDeckDocument(doc)).toEqual(doc);
	});

	it("rejects unknown languages and themes, bad ranges and a lone empty step", () => {
		const bad = [
			{ language: "brainfuck" },
			{ theme: "neon" },
			{ highlights: ["1-"] },
			{ highlights: [""] },
			{ highlights: Array.from({ length: 21 }, () => "1") },
			{ fontSize: 2 },
			{ code: "x".repeat(20_001) },
		];
		for (const extra of bad)
			expect(element.safeParse(code(extra)).success, JSON.stringify(extra).slice(0, 80)).toBe(
				false,
			);
	});
});

describe("code operations", () => {
	it("sets code fields and undoes", () => {
		const doc = deckWith(code());
		const { doc: next, inverse } = applyOps(doc, [
			deckOp.parse({
				type: "element.set",
				slideId: SLIDE,
				elementId: CODE,
				changes: { type: "code", theme: "nord", highlights: ["2"], lineNumbers: false },
			}),
		]);
		const changed = next.slides[SLIDE]!.elements[CODE] as Extract<Element, { type: "code" }>;
		expect([changed.theme, changed.highlights, changed.lineNumbers]).toEqual([
			"nord",
			["2"],
			false,
		]);
		expect(applyOps(next, inverse).doc).toEqual(doc);
	});
});

describe("x-code html", () => {
	it("round-trips code, whitespace and options exactly", () => {
		for (const el of [
			code(),
			code({ code: "\n\n  leading and trailing  \n\n", highlights: [], whitespace: false }),
			code({ code: "", lineNumbers: false, highlights: ["2"] }),
			code({
				steps: [
					{
						title: 'Say "hi" & <wave>',
						code: "function greet() {\n\treturn '\u0001';\n}",
					},
					{ title: "", code: "" },
				],
			}),
		]) {
			const doc = deckWith(el);
			const html = serializeSlide(doc.slides[SLIDE]!, { doc });
			expect(html).toContain("<x-code");
			const parsed = parseSlideHtml(html, {
				doc,
				slideId: SLIDE,
				existing: doc.slides[SLIDE],
			});
			if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
			expect(parsed.slide.elements[CODE]).toEqual(el);
		}
	});

	it("keeps an existing block's steps when a rewrite omits data-steps, and clears on an empty one", () => {
		const steps = [{ title: "Next", code: "b" }];
		const doc = deckWith(code({ steps }));
		const html = serializeSlide(doc.slides[SLIDE]!, { doc });
		const without = html.replace(/ data-steps="[^"]*"/, "");
		expect(without).not.toBe(html);
		const read = (markup: string, replacing = true) => {
			const existing = replacing ? doc.slides[SLIDE] : undefined;
			const parsed = parseSlideHtml(markup, { doc, slideId: SLIDE, existing });
			if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
			return (parsed.slide.elements[CODE] as Extract<Element, { type: "code" }>).steps;
		};
		expect(read(without)).toEqual(steps);
		expect(read(without, false)).toEqual([]);
		expect(read(without.replace("<x-code", '<x-code data-steps=""'))).toEqual([]);
	});

	it("reads hand-written markup with aliases, defaults and indentation around the code", () => {
		const doc = twoSlideDeck();
		const html = `<section data-slider-format="1" style="display:block">
      <x-code language="ts" data-highlights="|2 | 1,3" style="position:absolute;left:0;top:0;width:800px;height:400px">
const a = 1;
const b = a &lt; 2;
      </x-code>
      <aside></aside>
    </section>`;
		const parsed = parseSlideHtml(html, { doc, slideId: SLIDE });
		if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
		const el = Object.values(parsed.slide.elements)[0] as Extract<Element, { type: "code" }>;
		expect(el).toMatchObject({
			type: "code",
			language: "typescript",
			theme: "github-dark",
			code: "const a = 1;\nconst b = a < 2;",
			highlights: ["", "2", "1,3"],
			lineNumbers: false,
			whitespace: false,
			fontSize: 28,
		});
	});

	it("rejects child elements, unknown languages and bad ranges with a diagnostic", () => {
		const doc = twoSlideDeck();
		const wrap = (inner: string) =>
			`<section data-slider-format="1" style="display:block">${inner}<aside></aside></section>`;
		const pos = 'style="position:absolute;left:0;top:0;width:800px;height:400px"';
		for (const [inner, path] of [
			[`<x-code ${pos}><b>x</b></x-code>`, ""],
			[`<x-code language="cobol" ${pos}>x</x-code>`, "@language"],
			[`<x-code data-highlights="1|x" ${pos}>x</x-code>`, "@data-highlights"],
			[`<x-code data-steps='[{"title":1}]' ${pos}>x</x-code>`, "@data-steps"],
		] as const) {
			expect(parseSlideHtml(wrap(inner), { doc, slideId: SLIDE }), inner).toMatchObject({
				ok: false,
				diagnostics: [expect.objectContaining({ path: expect.stringContaining(path) })],
			});
		}
	});
});
