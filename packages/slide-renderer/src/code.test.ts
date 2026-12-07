import {
	CODE_LANGUAGES,
	CODE_THEMES,
	type DeckDocument,
	type Element,
	defaultStyle,
	fixtureId,
	twoSlideDeck,
} from "@slides/deck-model";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { codeLines, codePalette, preloadCodeSyntax, preloadDeckCodeSyntax } from "./code";
import { SlideView } from "./Slide";

const SLIDE = fixtureId(10);
const CODE = fixtureId(600);

function deck(extra: Partial<Extract<Element, { type: "code" }>> = {}): DeckDocument {
	const doc = twoSlideDeck();
	const s = doc.slides[SLIDE]!;
	s.elements[CODE] = {
		id: CODE,
		type: "code",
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
		code: "const a = 1;\nconst b = 2;\n\tif (a) {}",
		language: "typescript",
		theme: "github-dark",
		fontSize: 30,
		lineHeight: 1.5,
		padding: { top: 24, right: 24, bottom: 24, left: 24 },
		lineNumbers: true,
		whitespace: false,
		highlights: ["", "2", "1,3"],
		steps: [],
		...extra,
	};
	s.rootIds.push(CODE);
	return doc;
}

const render = (doc: DeckDocument, step?: number) =>
	renderToStaticMarkup(createElement(SlideView, { doc, slideId: SLIDE, codeStep: () => step }));

/** Emphasized line numbers in rendered markup. */
const emphasized = (html: string) =>
	[...html.matchAll(/data-code-line="(\d+)" data-emphasized=""/g)].map((m) => Number(m[1]));

describe("code block rendering", () => {
	beforeAll(async () => {
		await preloadCodeSyntax(CODE_LANGUAGES, CODE_THEMES);
	});

	it("highlights every supported language and theme", () => {
		for (const lang of CODE_LANGUAGES)
			expect(codeLines("let x = 1 // note", lang, "github-dark").length, lang).toBe(1);
		for (const theme of CODE_THEMES) expect(codePalette(theme).background, theme).toMatch(/^#/);
		const [line] = codeLines("const a = 1;", "typescript", "github-dark");
		expect(new Set(line!.map((t) => t.color)).size).toBeGreaterThan(1);
	});

	it("preloads code syntax from a deck without failing on slides without code", async () => {
		await expect(preloadDeckCodeSyntax(twoSlideDeck())).resolves.toBeUndefined();
		await expect(preloadDeckCodeSyntax(deck(), [SLIDE])).resolves.toBeUndefined();
	});

	it("draws the theme background, line numbers and colored tokens", () => {
		const html = render(deck());
		expect(html).toContain(`background:${codePalette("github-dark").background}`);
		expect(html).toContain('data-code-line="3"');
		expect(html).toMatch(/<span aria-hidden="true"[^>]*>3<\/span>/);
		expect(html).toContain("color:#F97583"); // github-dark keyword
		expect(render(deck({ lineNumbers: false }))).not.toMatch(/<span aria-hidden="true"/);
	});

	it("shows the emphasis for the requested step, clamped, defaulting to the first", () => {
		const doc = deck();
		expect(emphasized(render(doc))).toEqual([]);
		expect(emphasized(render(doc, 1))).toEqual([2]);
		expect(emphasized(render(doc, 2))).toEqual([1, 3]);
		expect(emphasized(render(doc, 99))).toEqual([1, 3]);
		expect(render(doc, 1)).toContain("opacity:0.32");
		expect(emphasized(render(deck({ highlights: ["2-3"] })))).toEqual([2, 3]);
	});

	it("draws a code step's frame at rest, tinting the lines it changed", () => {
		const doc = deck({
			highlights: [],
			steps: [{ title: "Edit", code: "const a = 1;\nconst b = 3;\n\tif (a) {}\ndone();" }],
		});
		const changed = (html: string) =>
			[...html.matchAll(/data-code-line="(\d+)" data-code-changed=""/g)].map((m) =>
				Number(m[1]),
			);
		expect(changed(render(doc))).toEqual([]);
		expect(changed(render(doc, 1))).toEqual([2]);
		const last = render(doc, 2);
		expect(changed(last)).toEqual([2, 4]);
		expect(last).toContain('data-code-line="4"');
		// Static markup never animates: no ghost lines, no entrance.
		expect(last).not.toContain("data-code-removed");
		expect(last).not.toContain("slider-code-grow");
	});

	it("marks spaces and tabs when whitespace is shown", () => {
		const html = render(deck({ whitespace: true }));
		expect(html).toContain("→   ");
		expect(html).toContain("·");
		expect(render(deck())).not.toContain("·");
	});

	it("scrolls long code so the emphasized lines are in view", () => {
		const code = Array.from({ length: 60 }, (_, i) => `line(${i + 1});`).join("\n");
		const html = render(deck({ code, highlights: ["", "50"] }), 1);
		expect(html).toMatch(/data-code-scroll="" style="transform:translateY\(-\d+(\.\d+)?px\)/);
		expect(render(deck({ code, highlights: ["", "50"] }), 0)).not.toContain("translateY");
	});
});
