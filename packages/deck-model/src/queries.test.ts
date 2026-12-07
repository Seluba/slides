import { describe, expect, it } from "vitest";
import { emptyDeck, emptySlide } from "./defaults";
import { fixtureId, twoSlideDeck } from "./fixtures";
import { isPresentable, presentableSlideIds, slideAssetIds, slideAssetRefs } from "./queries";

describe("document queries", () => {
	it("finds asset references, including the background image", () => {
		const doc = twoSlideDeck();
		const slide = doc.slides[fixtureId(10)]!;
		slide.backgroundImage = {
			assetId: fixtureId(90),
			fit: "cover",
			focalPoint: { x: 0.5, y: 0.5 },
			opacity: 1,
		};
		// Text elements reference no assets; the background does.
		expect([...slideAssetIds(Object.values(doc.slides))]).toEqual([fixtureId(90)]);
		for (const ref of slideAssetRefs(slide)) ref.assetId = fixtureId(91);
		expect(slide.backgroundImage.assetId).toBe(fixtureId(91));
	});

	it("presents ready, unskipped slides in deck order", () => {
		const doc = emptyDeck(fixtureId(1));
		const ready = emptySlide(fixtureId(10), "a", "ready");
		const pending = emptySlide(fixtureId(20), "b");
		const skipped = { ...emptySlide(fixtureId(30), "c", "ready"), skipped: true };
		doc.slides = { [ready.id]: ready, [pending.id]: pending, [skipped.id]: skipped };
		doc.slideOrder = [skipped.id, pending.id, ready.id];
		expect(presentableSlideIds(doc)).toEqual([ready.id]);
		expect(isPresentable(undefined)).toBe(false);
	});
});
