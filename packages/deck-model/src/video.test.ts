import { describe, expect, it } from "vitest";
import { applyOps } from "./apply";
import { type Element, element } from "./document";
import { defaultStyle } from "./defaults";
import { fixtureId, twoSlideDeck } from "./fixtures";
import { parseSlideHtml } from "./html/parse";
import { serializeSlide } from "./html/serialize";
import { deckOp } from "./operations";
import { slideAssetIds, slideAssetRefs } from "./queries";
import { parseDeckDocument } from "./validation";
import { parseYouTubeUrl } from "./video";

const SLIDE = fixtureId(10);
const UPLOAD = fixtureId(500);
const ASSET = fixtureId(900);

function video(id: string, source: unknown, extra: Record<string, unknown> = {}): Element {
	return {
		id,
		type: "video",
		name: "Demo clip",
		placement: {
			kind: "absolute",
			frame: { x: 100, y: 200, width: 640, height: 360, rotation: 0 },
		},
		style: defaultStyle,
		locked: false,
		visible: true,
		builds: [],
		clips: [],
		source,
		fit: "contain",
		alt: "Product demo",
		...extra,
	} as Element;
}

function deckWith(...els: Element[]) {
	const doc = twoSlideDeck();
	const s = doc.slides[SLIDE]!;
	for (const el of els) {
		s.elements[el.id] = el;
		s.rootIds.push(el.id);
	}
	return doc;
}

describe("video element schema", () => {
	it("accepts upload and youtube sources", () => {
		const doc = deckWith(
			video(UPLOAD, { kind: "upload", assetId: ASSET }),
			video(fixtureId(501), { kind: "youtube", videoId: "dQw4w9WgXcQ" }, { fit: "cover" }),
		);
		expect(parseDeckDocument(doc)).toEqual(doc);
	});

	it("rejects playback config, bad ids, URLs and unknown kinds", () => {
		const bad: Array<[unknown, Record<string, unknown>]> = [
			[{ kind: "youtube", videoId: "short" }, {}],
			[{ kind: "youtube", videoId: "dQw4w9WgXc<" }, {}],
			[{ kind: "youtube", videoId: "https://youtu.be/dQw4w9WgXcQ" }, {}],
			[{ kind: "upload", assetId: "../escape.mp4" }, {}],
			[{ kind: "upload", assetId: "/abs/path.mp4" }, {}],
			[{ kind: "url", url: "https://example.com/a.mp4" }, {}],
			[{ kind: "upload", assetId: ASSET, autoplay: true }, {}],
			[{ kind: "upload", assetId: ASSET }, { autoplay: true }],
			[{ kind: "upload", assetId: ASSET }, { loop: true }],
			[{ kind: "upload", assetId: ASSET }, { muted: true }],
			[{ kind: "upload", assetId: ASSET }, { fit: "fill" }],
		];
		for (const [source, extra] of bad)
			expect(
				element.safeParse(video(UPLOAD, source, extra)).success,
				JSON.stringify([source, extra]),
			).toBe(false);
	});
});

describe("video operations", () => {
	it("inserts, sets source/fit/alt/common fields and undoes", () => {
		const doc = twoSlideDeck();
		const el = video(UPLOAD, { kind: "upload", assetId: ASSET });
		const inserted = applyOps(doc, [
			deckOp.parse({
				type: "element.insert",
				slideId: SLIDE,
				parentId: null,
				beforeId: null,
				element: el,
			}),
		]).doc;
		const set = deckOp.parse({
			type: "element.set",
			slideId: SLIDE,
			elementId: UPLOAD,
			changes: {
				type: "video",
				source: { kind: "youtube", videoId: "dQw4w9WgXcQ" },
				fit: "cover",
				alt: "Talk",
				name: "Keynote",
				visible: false,
			},
		});
		const r = applyOps(inserted, [set]);
		expect(r.doc.slides[SLIDE]!.elements[UPLOAD]).toMatchObject({
			source: { kind: "youtube", videoId: "dQw4w9WgXcQ" },
			fit: "cover",
			alt: "Talk",
			name: "Keynote",
			visible: false,
		});
		expect(applyOps(r.doc, r.inverse).doc).toEqual(inserted);
	});

	it("rejects playback settings and invalid sources in changes", () => {
		const base = { type: "element.set", slideId: SLIDE, elementId: UPLOAD };
		for (const changes of [
			{ type: "video", autoplay: true },
			{ type: "video", muted: true },
			{ type: "video", source: { kind: "youtube", videoId: "bad" } },
			{ type: "video", fit: "fill" },
		])
			expect(deckOp.safeParse({ ...base, changes }).success, JSON.stringify(changes)).toBe(
				false,
			);
	});
});

describe("video asset refs", () => {
	it("returns the nested upload source, rewritable in place; youtube has no ref", () => {
		const doc = deckWith(
			video(UPLOAD, { kind: "upload", assetId: ASSET }),
			video(fixtureId(501), { kind: "youtube", videoId: "dQw4w9WgXcQ" }),
		);
		const slide = doc.slides[SLIDE]!;
		expect([...slideAssetIds([slide])]).toEqual([ASSET]);
		const refs = slideAssetRefs(slide);
		expect(refs).toEqual([{ kind: "upload", assetId: ASSET }]);
		for (const ref of refs) ref.assetId = fixtureId(901);
		expect(slide.elements[UPLOAD]).toMatchObject({
			source: { kind: "upload", assetId: fixtureId(901) },
		});
	});
});

describe("parseYouTubeUrl", () => {
	const ID = "dQw4w9WgXcQ";
	it("accepts standard https links", () => {
		for (const url of [
			`https://www.youtube.com/watch?v=${ID}`,
			`https://youtube.com/watch?v=${ID}&t=42s`,
			`https://m.youtube.com/watch?feature=share&v=${ID}`,
			`https://music.youtube.com/watch?v=${ID}&list=RD`,
			`https://www.youtube.com/shorts/${ID}`,
			`https://www.youtube.com/embed/${ID}?start=3`,
			`https://www.youtube.com/live/${ID}/`,
			`https://youtu.be/${ID}?si=abc`,
			`  https://WWW.YouTube.com/watch?v=${ID}  `,
			`https://www.youtube.com:443/watch?v=${ID}`,
		])
			expect(parseYouTubeUrl(url), url).toBe(ID);
	});

	it("rejects everything else", () => {
		for (const url of [
			`http://www.youtube.com/watch?v=${ID}`,
			`https://user:pw@www.youtube.com/watch?v=${ID}`,
			`https://user@youtu.be/${ID}`,
			`https://www.youtube.com:8443/watch?v=${ID}`,
			`https://evil.com/watch?v=${ID}`,
			`https://youtube.com.evil.com/watch?v=${ID}`,
			`https://evilyoutube.com/watch?v=${ID}`,
			`https://gaming.youtube.com/watch?v=${ID}`,
			`https://www.youtube-nocookie.com/embed/${ID}`,
			`https://www.youtube.com/watch?v=${ID}x`,
			`https://www.youtube.com/watch?v=short`,
			`https://www.youtube.com/watch?v=dQw4w9WgX%3CQ`,
			`https://www.youtube.com/watch`,
			`https://www.youtube.com/shorts/${ID}/extra`,
			`https://www.youtube.com/channel/${ID}`,
			`https://youtu.be/`,
			`https://youtu.be/${ID}/x`,
			`javascript:alert(1)//youtu.be/${ID}`,
			ID,
			"",
		])
			expect(parseYouTubeUrl(url), url).toBeNull();
	});
});

describe("x-video in slider-html/1", () => {
	const newId = (() => {
		let n = 2000;
		return () => fixtureId(n++);
	})();

	it("round-trips upload and youtube videos as x-video data-source, byte-stable", () => {
		const doc = deckWith(
			video(UPLOAD, { kind: "upload", assetId: ASSET }),
			video(
				fixtureId(501),
				{ kind: "youtube", videoId: "a-b_c1234XY" },
				{ fit: "cover", visible: false },
			),
		);
		const slide = doc.slides[SLIDE]!;
		const html = serializeSlide(slide, { doc });
		expect(html).toContain(
			`<x-video data-id="${UPLOAD}" data-name="Demo clip" data-source="asset:${ASSET}" alt="Product demo" style="`,
		);
		expect(html).toContain('data-source="youtube:a-b_c1234XY"');
		expect(html).toContain("object-fit:contain");
		expect(html).not.toMatch(/iframe|<video|https?:/);
		const r = parseSlideHtml(html, { doc, slideId: SLIDE, existing: slide, newId });
		if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
		expect(r.slide).toEqual(slide);
		expect(serializeSlide(r.slide, { doc })).toBe(html);
	});

	it("defaults fit to contain and rejects URLs, iframes and extra attributes", () => {
		const wrap = (inner: string) =>
			`<section id="${SLIDE}" data-slider-format="1">${inner}<aside></aside></section>`;
		const pos = 'style="position:absolute;left:0px;top:0px;width:320px;height:180px"';
		const ok = parseSlideHtml(
			wrap(`<x-video data-source="youtube:dQw4w9WgXcQ" ${pos}></x-video>`),
			{
				doc: twoSlideDeck(),
				slideId: SLIDE,
				newId,
			},
		);
		if (!ok.ok) throw new Error(JSON.stringify(ok.diagnostics));
		expect(ok.slide.elements[ok.slide.rootIds[0]!]).toMatchObject({
			type: "video",
			source: { kind: "youtube", videoId: "dQw4w9WgXcQ" },
			fit: "contain",
			alt: "",
		});
		for (const [inner, re] of [
			[
				`<x-video data-source="https://www.youtube.com/watch?v=dQw4w9WgXcQ" ${pos}></x-video>`,
				/data-source/,
			],
			[`<x-video data-source="youtube:dQw4w9WgXc" ${pos}></x-video>`, /data-source/],
			[
				`<x-video data-source="asset:${ASSET}" src="https://x.test/a.mp4" ${pos}></x-video>`,
				/src/,
			],
			[`<x-video data-source="asset:${ASSET}" autoplay ${pos}></x-video>`, /autoplay/],
			[`<x-video data-source="asset:${ASSET}" ${pos}><script>x</script></x-video>`, /empty/],
			[
				`<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"></iframe>`,
				/iframe/,
			],
			[`<video src="asset:${ASSET}"></video>`, /video/],
		] as const) {
			const r = parseSlideHtml(wrap(inner), { doc: twoSlideDeck(), slideId: SLIDE, newId });
			expect(r.ok, inner).toBe(false);
			if (r.ok) throw new Error(`expected rejection: ${inner}`);
			expect(r.diagnostics[0]!.message, inner).toMatch(re);
		}
	});
});
