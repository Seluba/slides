import {
	type DeckDocument,
	defaultStyle,
	fixtureId,
	parseSlideHtml,
	serializeSlide,
	twoSlideDeck,
} from "@slides/deck-model";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { checkDiagramSource, preloadDeckDiagrams } from "./diagram";
import { SlideView } from "./Slide";

const SLIDE = fixtureId(10);
const DIAGRAM = fixtureId(700);
const FLOW = "flowchart LR\n  A[Draft] -->|ok| B{Review <now>}\n  B --> C[Ship & tell]";

function deck(source = FLOW): DeckDocument {
	const doc = twoSlideDeck();
	const s = doc.slides[SLIDE]!;
	s.elements[DIAGRAM] = {
		id: DIAGRAM,
		type: "diagram",
		name: "",
		placement: {
			kind: "absolute",
			frame: { x: 0, y: 0, width: 900, height: 600, rotation: 0 },
		},
		style: defaultStyle,
		locked: false,
		visible: true,
		builds: [],
		clips: [],
		source,
		padding: { top: 24, right: 24, bottom: 24, left: 24 },
	};
	s.rootIds.push(DIAGRAM);
	return doc;
}

const render = (doc: DeckDocument) =>
	renderToStaticMarkup(createElement(SlideView, { doc, slideId: SLIDE }));
const diagramMarkup = (html: string) =>
	/<div data-id="[^"]*" data-type="diagram"[\s\S]*?<\/svg><\/div>/.exec(html)?.[0] ?? "";

describe("diagram rendering", () => {
	it("draws nothing until the diagram type is loaded, then an SVG that fills the box", async () => {
		const doc = deck();
		expect(render(doc)).not.toContain("<svg");
		await preloadDeckDiagrams(doc, [SLIDE]);
		const html = diagramMarkup(render(doc));
		expect(html).toContain('class="pele pele-flowchart"');
		expect(html).toMatch(/<svg[^>]* width="100%" height="100%"/);
		expect(html).toContain("--pele-fg:");
		expect(html).toContain("Draft");
		// Diagram text is escaped and nothing active is emitted.
		expect(html).toContain("Review &lt;now&gt;");
		expect(html).not.toMatch(/<script|<style|<foreignObject|<image|<a[\s>]|\son\w+=/i);
	});

	it("ignores links and images in the source", async () => {
		const doc = deck(
			'flowchart LR\n  A[Docs] --> B@{ img: "https://example.com/x.png", label: "Pic" }\n  click A "https://example.com"',
		);
		await preloadDeckDiagrams(doc);
		expect(render(doc)).not.toContain("example.com");
	});

	it("shows the parser's message in place of a broken diagram", async () => {
		const doc = deck("flowchart LR\n  A[ --> ");
		await preloadDeckDiagrams(doc);
		const html = render(doc);
		expect(html).toContain("data-diagram-error");
		expect(html).toContain("Diagram error (line 2)");
		expect(html).not.toContain("<svg");
	});

	it("reports what is wrong with a source, or null", async () => {
		expect(await checkDiagramSource(FLOW)).toBeNull();
		expect(await checkDiagramSource("sequenceDiagram\n  A->>B: hi")).toBeNull();
		expect(await checkDiagramSource("flowchart LR\n  A[ --> ")).toMatchObject({ line: 2 });
		expect((await checkDiagramSource("just some words"))?.message).toContain(
			"No diagram type found",
		);
	});

	it("round-trips through slider-html/1 with the source escaped", () => {
		const doc = deck();
		const slide = doc.slides[SLIDE]!;
		const html = serializeSlide(slide, { doc });
		expect(html).toContain("<x-diagram");
		expect(html).toContain("B{Review &lt;now&gt;}");
		expect(html).toContain("Ship &amp; tell");
		const parsed = parseSlideHtml(html, { doc, slideId: SLIDE, existing: slide, newId: () => "" });
		expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.slide.elements[DIAGRAM]).toEqual(slide.elements[DIAGRAM]);
		expect(serializeSlide(parsed.slide, { doc })).toBe(html);
	});

	it("rejects markup, attributes and an empty body in <x-diagram>", () => {
		const doc = twoSlideDeck();
		const parse = (inner: string) =>
			parseSlideHtml(
				`<section id="${SLIDE}" data-slider-format="1" style="background:#ffffff;display:block;padding:0px">${inner}<aside></aside></section>`,
				{ doc, slideId: SLIDE, existing: doc.slides[SLIDE]!, newId: () => fixtureId(701) },
			);
		const box = "position:absolute;left:0px;top:0px;width:800px;height:400px";
		expect(parse(`<x-diagram style="${box}">\nflowchart LR\n  A --&gt; B\n</x-diagram>`).ok).toBe(true);
		expect(parse(`<x-diagram style="${box}">flowchart LR\n A[<b>x</b>]</x-diagram>`).ok).toBe(false);
		expect(parse(`<x-diagram theme="dark" style="${box}">flowchart LR\n A</x-diagram>`).ok).toBe(false);
		expect(parse(`<x-diagram style="${box}">\n</x-diagram>`).ok).toBe(false);
		expect(parse(`<x-diagram style="${box};font-size:20px">flowchart LR\n A</x-diagram>`).ok).toBe(false);
	});
});
