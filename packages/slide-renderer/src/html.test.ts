import { type Build, type DeckDocument, fixtureId, twoSlideDeck } from "@slides/deck-model";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { renderStaticSlideDocument, renderStaticSlideMarkup } from "./html";
import { SlideView } from "./Slide";

describe("renderStaticSlideDocument", () => {
	it("renders a self-contained document with no scripts or external resources", () => {
		const doc = twoSlideDeck();
		const html = renderStaticSlideDocument({ doc, slideId: fixtureId(10) });
		expect(html).toContain("<!doctype html>");
		expect(html).toContain('data-slide-id="00000000-0000-4000-8000-00000000000a"');
		expect(html).toContain("slider");
		expect(html).toContain("rotate(12deg)");
		expect(html).not.toMatch(/<script/i);
		expect(html).not.toMatch(/https?:\/\//);
		expect(html).toContain("Content-Security-Policy");
	});

	it("is deterministic for the same document", () => {
		const doc = twoSlideDeck();
		expect(renderStaticSlideDocument({ doc, slideId: fixtureId(20) })).toBe(
			renderStaticSlideDocument({ doc, slideId: fixtureId(20) }),
		);
	});
});

describe("step-boundary frames (afterStep)", () => {
	const SHAPE = fixtureId(15);
	const OTHER = fixtureId(16);
	function animated(): DeckDocument {
		const doc = twoSlideDeck();
		const slide = doc.slides[fixtureId(10)]!;
		const shape = slide.elements[SHAPE]!;
		// Step 1: the accent block slides in by keyframes; step 2: a second block fades in.
		shape.clips = [
			{
				order: 1,
				auto: false,
				tracks: [
					{
						property: "x",
						keyframes: [
							{ id: fixtureId(700), timeMs: 0, value: -160, easing: "linear" },
							{ id: fixtureId(701), timeMs: 600, value: 0, easing: "ease-out" },
						],
					},
					{
						property: "opacity",
						keyframes: [
							{ id: fixtureId(702), timeMs: 0, value: 0, easing: "linear" },
							{ id: fixtureId(703), timeMs: 600, value: 1, easing: "ease-out" },
						],
					},
				],
			},
		];
		const other = { ...shape, id: OTHER, clips: [], builds: [] as Build[] };
		other.builds = [
			{ phase: "in", effect: "fade", order: 2, auto: false, durationMs: 300, delayMs: 0 },
		];
		slide.elements[OTHER] = other;
		slide.rootIds.push(OTHER);
		return doc;
	}
	/** The inline style of the element with `id` in rendered markup. */
	const styleOf = (html: string, id: string) =>
		new RegExp(`<[^>]*data-id="${id}"[^>]*>`).exec(html)?.[0].match(/style="([^"]*)"/)?.[1] ??
		"";

	it("leaves the default render byte-identical: the base composition, animation ignored", () => {
		const doc = animated();
		const base = renderStaticSlideDocument({ doc, slideId: fixtureId(10) });
		const stripped = structuredClone(doc);
		for (const el of Object.values(stripped.slides[fixtureId(10)]!.elements)) {
			el.builds = [];
			el.clips = [];
		}
		expect(base).toBe(renderStaticSlideDocument({ doc: stripped, slideId: fixtureId(10) }));
		// Exactly the pre-frame renderer: the plain SlideView markup.
		expect(renderStaticSlideMarkup({ doc, slideId: fixtureId(10) })).toBe(
			renderToStaticMarkup(createElement(SlideView, { doc, slideId: fixtureId(10) })),
		);
		expect(styleOf(base, SHAPE)).not.toContain("translate");
	});

	it("shows hidden objects and keyframe rest poses at each boundary", () => {
		const doc = animated();
		const frame = (afterStep: number) =>
			renderStaticSlideMarkup({ doc, slideId: fixtureId(10), afterStep });
		const entry = frame(0);
		expect(styleOf(entry, SHAPE)).toContain("opacity:0");
		expect(styleOf(entry, SHAPE)).toContain("translate:-160px 0px");
		expect(styleOf(entry, OTHER)).toContain("opacity:0");
		const one = frame(1);
		expect(styleOf(one, SHAPE)).toContain("opacity:1");
		expect(styleOf(one, SHAPE)).toContain("translate:0px 0px");
		expect(styleOf(one, OTHER)).toContain("opacity:0");
		const all = frame(2);
		expect(styleOf(all, OTHER)).not.toContain("opacity:0");
		expect(styleOf(all, SHAPE)).toBe(styleOf(one, SHAPE));
		// The frame rotation stays on transform; the pose uses the individual properties.
		expect(styleOf(entry, SHAPE)).toContain("rotate(12deg)");
	});
});
