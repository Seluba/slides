import { describe, expect, it } from "vitest";
import { defaultTypography, emptyDeck, emptySlide, makeTextElement } from "./defaults";
import { fixtureId } from "./fixtures";

// New decks, slides and text are persisted as built here; these pin the values so a theme
// edit cannot shift them silently.
describe("defaults", () => {
	it("builds body typography bound to the theme tokens", () => {
		expect(defaultTypography(32)).toEqual({
			font: { token: "body", fallbackFontId: "inter" },
			size: 32,
			weight: 400,
			italic: false,
			color: { token: "foreground", fallback: "#111113" },
			lineHeight: 1.2,
			letterSpacing: 0,
			align: "left",
			textTransform: "none",
		});
	});

	it("sizes text by tag", () => {
		const text = (tag: "h1" | "h2" | "p") =>
			makeTextElement(fixtureId(1), "t", tag, fixtureId(2));
		expect(text("h1")).toMatchObject({ typography: defaultTypography(96, 600) });
		expect(text("h2")).toMatchObject({ typography: defaultTypography(64, 600) });
		expect(text("p")).toMatchObject({ typography: defaultTypography(32, 400) });
	});

	it("lays out an empty slide with the theme's spacing and background", () => {
		const slide = emptySlide(fixtureId(1), "s");
		expect(slide.background).toEqual({
			kind: "solid",
			color: { token: "background", fallback: "#ffffff" },
		});
		expect(slide.layout).toEqual({
			kind: "flex",
			direction: "column",
			gap: 32,
			align: "start",
			justify: "start",
		});
		expect(slide.padding).toEqual({ top: 128, right: 128, bottom: 128, left: 128 });
	});

	it("registers the theme's fonts on an empty deck", () => {
		expect(emptyDeck(fixtureId(1)).faces).toEqual([
			{ fontId: "inter", family: "Inter", assetHash: null },
			{ fontId: "ibm-plex-mono", family: "IBM Plex Mono", assetHash: null },
		]);
	});
});
