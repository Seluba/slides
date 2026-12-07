import { describe, expect, it } from "vitest";
import {
	assetRef,
	emptyDeck,
	fixtureId,
	isAssetPath,
	isAssetUuid,
	parseSlideHtml,
	serializeSlide,
} from "./index";

describe("BASE_LAYER §1: table width tolerance (N1) & assetRef (N2)", () => {
	const doc = emptyDeck(fixtureId(1), "Test");
	const SLIDE_ID = fixtureId(2);

	it("accepts and normalizes 33.33% x 3 table column widths within 0.01 tolerance", () => {
		const html = `<section id="${SLIDE_ID}" data-slider-format="1" style="background:#ffffff;padding:128px;display:flex;flex-direction:column;gap:32px">
  <table style="width:1200px">
    <colgroup><col style="width:33.33%"><col style="width:33.33%"><col style="width:33.33%"></colgroup>
    <tr><td>A</td><td>B</td><td>C</td></tr>
  </table>
  <aside></aside>
</section>`;
		let n = 10;
		const parsed = parseSlideHtml(html, { doc, slideId: SLIDE_ID, newId: () => fixtureId(++n) });
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		const tbl = Object.values(parsed.slide.elements).find((e) => e.type === "table");
		expect(tbl?.type).toBe("table");
		if (tbl?.type === "table") {
			const sum = tbl.columnWidths.reduce((a, b) => a + b, 0);
			expect(Math.abs(sum - 1)).toBeLessThan(1e-9);
		}
		// Round-trip serialize -> parse
		const re = parseSlideHtml(serializeSlide(parsed.slide, { doc }), {
			doc,
			slideId: SLIDE_ID,
			newId: () => fixtureId(++n),
		});
		expect(re.ok).toBe(true);
	});

	it("rejects table column widths further than 0.01 from 100%", () => {
		const html = `<section id="${SLIDE_ID}" data-slider-format="1" style="background:#ffffff;padding:128px">
  <table style="width:1200px">
    <colgroup><col style="width:30%"><col style="width:30%"></colgroup>
    <tr><td>A</td><td>B</td></tr>
  </table>
  <aside></aside>
</section>`;
		let n = 50;
		const parsed = parseSlideHtml(html, { doc, slideId: SLIDE_ID, newId: () => fixtureId(++n) });
		expect(parsed.ok).toBe(false);
	});

	it("validates assetRef for UUIDs and allowlisted case-preserved relative paths", () => {
		const id = fixtureId(99);
		expect(isAssetUuid(id)).toBe(true);
		expect(isAssetPath("charts/Hero_01.PNG")).toBe(true);
		expect(isAssetPath("clips/demo.mp4")).toBe(true);
		expect(isAssetPath("../secret.png")).toBe(false);
		expect(isAssetPath("foo//bar.png")).toBe(false);
		expect(isAssetPath("script.js")).toBe(false);
		expect(isAssetPath("no-ext")).toBe(false);
		expect(assetRef.safeParse(id).success).toBe(true);
		expect(assetRef.safeParse("charts/Hero_01.PNG").success).toBe(true);
		expect(assetRef.safeParse("bad.txt").success).toBe(false);

		const html = `<section id="${SLIDE_ID}" data-slider-format="1" style="background:#ffffff;display:block;padding:0px">
  <img src="asset:Charts/Q3_Rev.png" alt="Chart" style="position:absolute;left:100px;top:100px;width:400px;height:300px;object-fit:contain">
  <x-video data-source="asset:Videos/Demo.mp4" alt="Demo" style="position:absolute;left:600px;top:100px;width:400px;height:300px;object-fit:contain"></x-video>
  <aside></aside>
</section>`;
		let n = 100;
		const parsed = parseSlideHtml(html, { doc, slideId: SLIDE_ID, newId: () => fixtureId(++n) });
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		const img = Object.values(parsed.slide.elements).find((e) => e.type === "image");
		const vid = Object.values(parsed.slide.elements).find((e) => e.type === "video");
		expect(img?.type === "image" && img.assetId).toBe("Charts/Q3_Rev.png");
		expect(vid?.type === "video" && vid.source).toEqual({
			kind: "upload",
			assetId: "Videos/Demo.mp4",
		});
	});
});
