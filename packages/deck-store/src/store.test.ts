import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { applyOps, parseSlideHtml } from "@slides/deck-model";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lowerAnimateOps } from "./animate";
import { renderChartPng } from "./charts";
import { exportStandaloneHtml } from "./export";
import { DeckStore, formatCommentsForClipboard } from "./store";
import { sanitizeSvg } from "./svg";

describe("DeckStore (local filesystem, assets, comments, clipboard, HTML export)", () => {
	let root: string;
	let store: DeckStore;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "slides-store-"));
		store = new DeckStore(root);
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it("creates, persists, reloads decks with local assets, animations, and clipboard comments", async () => {
		const created = await store.createDeck({ title: "Test Deck", preset: "ink" });
		expect(created.slug).toBe("test-deck");
		expect(created.doc.slideOrder).toHaveLength(1);

		const slideId = created.doc.slideOrder[0]!;
		const chart = await renderChartPng(
			{
				type: "bar",
				labels: ["A", "B"],
				series: [{ name: "Score", values: [10, 20] }],
			},
			created.doc,
		);
		const chartAsset = await store.writeAsset("test-deck", "scores.png", chart.png);
		const svg = sanitizeSvg(
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#3b82f6"/></svg>`,
		);
		const svgAsset = await store.writeAsset("test-deck", "dot.svg", svg.svg);
		// Simulate a local MP4 video file
		await store.writeAsset("test-deck", "clip.mp4", Buffer.from([0, 0, 0, 24]));

		const assets = await store.listAssets("test-deck");
		expect(assets.map((a) => a.assetId)).toEqual(["clip.mp4", "dot.svg", "scores.png"]);
		expect(assets.find((a) => a.assetId === "clip.mp4")?.kind).toBe("video");
		expect(assets.find((a) => a.assetId === "scores.png")?.width).toBe(2400);

		const hId = randomUUID();
		const imgId = randomUUID();
		const vidId = randomUUID();
		const html = `<section id="${slideId}" data-slider-format="1" style="background:#0f0f10;display:block;padding:0px">
  <h1 data-id="${hId}" style="position:absolute;left:128px;top:128px;width:1200px;height:120px;font-size:72px;color:#ededef">Hello Local Slides</h1>
  <img data-id="${imgId}" src="asset:${chartAsset}" alt="Scores" style="position:absolute;left:128px;top:300px;width:800px;height:420px;object-fit:contain">
  <img src="asset:${svgAsset}" alt="Dot" data-svg data-view-box="0 0 100 100" style="position:absolute;left:1500px;top:128px;width:120px;height:120px;object-fit:contain">
  <x-video data-id="${vidId}" data-source="asset:clip.mp4" alt="Demo video" style="position:absolute;left:1000px;top:300px;width:640px;height:360px;object-fit:contain"></x-video>
  <aside>Speaker note line</aside>
</section>`;

		const parsed = parseSlideHtml(html, {
			doc: created.doc,
			slideId,
			newId: () => randomUUID(),
		});
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;

		created.doc.slides[slideId] = { ...parsed.slide, title: "Intro" };
		const animated = lowerAnimateOps(
			created.doc.slides[slideId]!,
			[
				{ kind: "preset", preset: "slide-in-up", elementIds: [hId], durationMs: 500 },
				{ kind: "appear", effect: "fade", elementIds: [imgId], trigger: "click" },
			],
			() => randomUUID(),
		);
		expect(animated.ok).toBe(true);
		if (!animated.ok) return;

		const nextDoc = applyOps(created.doc, animated.ops).doc;
		await store.saveDeck("test-deck", nextDoc);

		// Reload from HTML on disk and verify full lossless round-trip
		const reloaded = await store.loadDeck("test-deck");
		expect(reloaded.doc.slides[slideId]?.title).toBe("Intro");
		expect(reloaded.doc.slides[slideId]?.notes).toBe("Speaker note line");
		expect(reloaded.doc.slides[slideId]?.elements[hId]?.clips).toHaveLength(1);
		expect(reloaded.doc.slides[slideId]?.elements[imgId]?.builds).toHaveLength(1);
		expect(reloaded.doc.slides[slideId]?.elements[vidId]?.type).toBe("video");

		// Comments + formatted clipboard Markdown
		const c1 = await store.addComment("test-deck", {
			anchor: {
				kind: "element",
				slideId,
				elementId: hId,
				pin: { x: 0.5, y: 0.5 },
				animation: { step: 1, totalSteps: 2 },
			},
			body: "Make this title punchier",
		});
		await store.replyComment("test-deck", c1.id, { author: "user", body: "Maybe 5 words max" });
		const threads = await store.loadComments("test-deck");
		const md = formatCommentsForClipboard(reloaded, threads);
		expect(md).toContain("## Slide Comments — Test Deck (`decks/test-deck`)");
		expect(md).toContain(`data-id="${hId}"`);
		expect(md).toContain("Animation step 1/2");
		expect(md).toContain("Make this title punchier");
		expect(md).toContain("Maybe 5 words max");

		// Standalone HTML export with embedded fonts & images + WAAPI runtime
		const assetUrl = await store.embeddedAssetUrls("test-deck", Object.values(reloaded.doc.slides));
		const exported = await exportStandaloneHtml(reloaded.doc, { assetUrl });
		expect(exported.slideCount).toBe(1);
		expect(exported.html).toContain("Hello Local Slides");
		expect(exported.html).toContain("data:image/png;base64,");
		expect(exported.html).toContain("data:image/svg+xml;base64,");
		expect(exported.html).toContain("playStep");
	});
});
