import { describe, expect, it } from "vitest";
import { fixtureId, twoSlideDeck } from "./fixtures";
import { availableFonts, findFont, fontFamilyOf, fontStack } from "./fonts";
import { parseSlideHtml } from "./html/parse";
import { serializeSlide } from "./html/serialize";

const doc = twoSlideDeck();

describe("bundled fonts", () => {
	it("offers the deck's faces plus every bundled font once", () => {
		expect(availableFonts(doc).map((f) => f.family)).toEqual([
			"Inter",
			"IBM Plex Mono",
			"Geist",
			"IBM Plex Sans",
			"Geist Mono",
			"Paper Mono",
		]);
	});

	it("resolves bundled ids and families without registering them in faces", () => {
		expect(fontFamilyOf(doc, "geist-mono")).toBe("Geist Mono");
		expect(findFont(doc, "paper mono")?.fontId).toBe("paper-mono");
		expect(fontStack(doc, "geist")).toBe(
			'"Geist", "Geist Variable", "Inter", "Inter Variable", system-ui, sans-serif',
		);
		expect(fontStack(doc, "paper-mono")).toBe('"Paper Mono", ui-monospace, monospace');
	});

	it("round-trips a text element set to a bundled font through slider-html", () => {
		const slide = doc.slides[fixtureId(10)]!;
		const id = slide.rootIds.find((e) => slide.elements[e]!.type === "text")!;
		const el = slide.elements[id]!;
		if (el.type !== "text") throw new Error("expected text");
		const edited = {
			...slide,
			elements: {
				...slide.elements,
				[id]: { ...el, typography: { ...el.typography, font: { fontId: "geist" } } },
			},
		};
		const html = serializeSlide(edited, { doc });
		expect(html).toContain("font-family:Geist");
		const r = parseSlideHtml(html, {
			doc,
			slideId: slide.id,
			existing: edited,
			newId: () => fixtureId(9000),
		});
		expect(r.ok, JSON.stringify((r as { diagnostics?: unknown }).diagnostics)).toBe(true);
		if (!r.ok) throw new Error("edited slide rejected");
		expect(r.slide).toEqual(edited);
	});
});
