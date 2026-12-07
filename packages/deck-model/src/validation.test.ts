import { describe, expect, it } from "vitest";
import { DeckValidationError, parseClipList, parseDeckDocument } from "./validation";
import { emptyDeck, emptySlide, makeTextElement } from "./defaults";
import { fixtureId, twoSlideDeck } from "./fixtures";

const clone = <T>(v: T): T => structuredClone(v);

describe("parseDeckDocument", () => {
	it("accepts the two-slide fixture", () => {
		const doc = twoSlideDeck();
		expect(parseDeckDocument(doc)).toEqual(doc);
	});

	it("rejects unknown keys", () => {
		const doc = clone(twoSlideDeck()) as Record<string, unknown>;
		doc.extra = 1;
		expect(() => parseDeckDocument(doc)).toThrow(DeckValidationError);
	});

	it("rejects orphans, missing children and cycles", () => {
		const orphan = clone(twoSlideDeck());
		const s = orphan.slides[fixtureId(10)]!;
		s.elements[fixtureId(99)] = makeTextElement(fixtureId(99), "x", "p", fixtureId(98));
		expect(() => parseDeckDocument(orphan)).toThrow(/not reachable/);

		const missing = clone(twoSlideDeck());
		missing.slides[fixtureId(10)]!.rootIds.push(fixtureId(77));
		expect(() => parseDeckDocument(missing)).toThrow(/does not exist/);

		const cyclic = clone(twoSlideDeck());
		const g = cyclic.slides[fixtureId(10)]!;
		g.elements[fixtureId(50)] = {
			id: fixtureId(50),
			type: "group",
			name: "",
			placement: {
				kind: "absolute",
				frame: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
			},
			style: g.elements[fixtureId(15)]!.style,
			locked: false,
			visible: true,
			builds: [],
			clips: [],
			layout: { kind: "free" },
			childIds: [fixtureId(50)],
		};
		g.rootIds.push(fixtureId(50));
		expect(() => parseDeckDocument(cyclic)).toThrow(/more than once/);
	});

	it("rejects duplicate IDs across slides and unlisted slides", () => {
		const dup = clone(twoSlideDeck());
		const el = clone(dup.slides[fixtureId(10)]!.elements[fixtureId(11)]!);
		dup.slides[fixtureId(20)]!.elements[el.id] = el;
		dup.slides[fixtureId(20)]!.rootIds.push(el.id);
		expect(() => parseDeckDocument(dup)).toThrow(/reused across slides/);

		const unlisted = emptyDeck(fixtureId(1));
		unlisted.slides[fixtureId(10)] = emptySlide(fixtureId(10), "a");
		expect(() => parseDeckDocument(unlisted)).toThrow(/missing from slideOrder/);
	});

	it("rejects numeric extremes and flow children in free layout", () => {
		const big = clone(twoSlideDeck());
		big.slides[fixtureId(10)]!.padding.top = 1000;
		expect(() => parseDeckDocument(big)).toThrow(DeckValidationError);

		const free = clone(twoSlideDeck());
		free.slides[fixtureId(10)]!.layout = { kind: "free" };
		expect(() => parseDeckDocument(free)).toThrow(/absolute children/);
	});

	it("rejects a thumbnail that points at a pending slide", () => {
		const doc = clone(twoSlideDeck());
		doc.slides[fixtureId(10)]!.status = "pending";
		expect(() => parseDeckDocument(doc)).toThrow(/ready slide/);
	});

	describe("clips", () => {
		const withClips = (clips: unknown) => {
			const doc = clone(twoSlideDeck());
			(doc.slides[fixtureId(10)]!.elements[fixtureId(15)] as { clips: unknown }).clips =
				clips;
			return doc;
		};
		const kf = (n: number, timeMs: number, value = 0) => ({
			id: fixtureId(n),
			timeMs,
			value,
			easing: "linear",
		});
		const clip = (order: number, tracks: unknown[]) => ({ order, auto: false, tracks });
		const codesOf = (doc: unknown) => {
			try {
				parseDeckDocument(doc);
				return [];
			} catch (e) {
				return (e as DeckValidationError).diagnostics.map((d) => [d.code, d.path]);
			}
		};
		const at = `slides.${fixtureId(10)}.elements.${fixtureId(15)}.clips`;

		it("rejects broken clip structure with specific codes and paths", () => {
			expect(
				codesOf(
					withClips([clip(1, [{ property: "x", keyframes: [kf(1, 500), kf(2, 500)] }])]),
				),
			).toEqual([["KEYFRAME_ORDER", `${at}.0.tracks.0.keyframes.1.timeMs`]]);
			expect(
				codesOf(
					withClips([clip(1, [{ property: "opacity", keyframes: [kf(1, 0, 1.5)] }])]),
				),
			).toEqual([["OUT_OF_RANGE", `${at}.0.tracks.0.keyframes.0.value`]]);
			expect(
				codesOf(
					withClips([
						clip(1, [
							{ property: "y", keyframes: [kf(1, 0)] },
							{ property: "y", keyframes: [kf(1, 10)] },
						]),
					]),
				),
			).toEqual([
				["DUPLICATE_TRACK", `${at}.0.tracks.1`],
				["DUPLICATE_KEYFRAME_ID", `${at}.0.tracks.1.keyframes.0.id`],
			]);
			expect(
				codesOf(
					withClips([
						clip(2, [{ property: "x", keyframes: [kf(1, 0)] }]),
						clip(2, [{ property: "x", keyframes: [kf(1, 0)] }]),
					]),
				),
			).toEqual([["DUPLICATE_CLIP_ORDER", `${at}.1.order`]]);
			expect(
				codesOf(withClips([clip(1, [{ property: "width", keyframes: [kf(1, 0)] }])])),
			).toEqual([["INVALID_VALUE", `${at}.0.tracks.0.property`]]);
			expect(
				codesOf(withClips([clip(1, [{ property: "x", keyframes: [kf(1, 30_001)] }])])),
			).toEqual([["OUT_OF_RANGE", `${at}.0.tracks.0.keyframes.0.timeMs`]]);
			expect(codesOf(withClips([clip(1, [])]))).toEqual([["OUT_OF_RANGE", `${at}.0.tracks`]]);
			// The same keyframe id in different clips is fine; ids are unique per clip.
			expect(
				codesOf(
					withClips([
						clip(1, [{ property: "x", keyframes: [kf(1, 0, 3840)] }]),
						clip(2, [{ property: "rotation", keyframes: [kf(1, 0, -3600)] }]),
					]),
				),
			).toEqual([]);
		});

		it("caps keyframes per slide", () => {
			const track = (base: number) => ({
				property: "x",
				keyframes: Array.from({ length: 64 }, (_, i) => kf(base + i, i)),
			});
			// 8 clips × 4 tracks × 64 = 2048 keyframes on one element.
			const clips = Array.from({ length: 8 }, (_, c) =>
				clip(
					c + 1,
					["x", "y", "scale", "rotation"].map((p, t) => ({
						...track(1000 + c * 256 + t * 64),
						property: p,
					})),
				),
			);
			expect(codesOf(withClips(clips))).toEqual([
				["LIMIT", `slides.${fixtureId(10)}.elements`],
			]);
			expect(codesOf(withClips(clips.slice(0, 7)))).toEqual([]);
		});

		it("parses a bare clip list with the same codes, relative to the list", () => {
			const valid = [clip(1, [{ property: "x", keyframes: [kf(1, 0), kf(2, 400, 120)] }])];
			expect(parseClipList(valid)).toEqual({ ok: true, clips: valid });
			expect(parseClipList(JSON.parse(JSON.stringify(valid)))).toEqual({
				ok: true,
				clips: valid,
			});
			const codes = (input: unknown) => {
				const r = parseClipList(input);
				return r.ok ? [] : r.diagnostics.map((d) => [d.code, d.path, d.severity]);
			};
			expect(
				codes([clip(1, [{ property: "x", keyframes: [kf(1, 500), kf(2, 400)] }])]),
			).toEqual([["KEYFRAME_ORDER", "0.tracks.0.keyframes.1.timeMs", "error"]]);
			expect(codes([clip(1, [{ property: "scale", keyframes: [kf(1, 0, 5)] }])])).toEqual([
				["OUT_OF_RANGE", "0.tracks.0.keyframes.0.value", "error"],
			]);
			expect(
				codes([
					clip(1, [
						{ property: "y", keyframes: [kf(1, 0)] },
						{ property: "y", keyframes: [kf(2, 10)] },
					]),
				]),
			).toEqual([["DUPLICATE_TRACK", "0.tracks.1", "error"]]);
			expect(
				codes([
					clip(1, [
						{ property: "x", keyframes: [kf(1, 0)] },
						{ property: "y", keyframes: [kf(1, 10)] },
					]),
				]),
			).toEqual([["DUPLICATE_KEYFRAME_ID", "0.tracks.1.keyframes.0.id", "error"]]);
			expect(
				codes([
					clip(3, [{ property: "x", keyframes: [kf(1, 0)] }]),
					clip(3, [{ property: "y", keyframes: [kf(2, 0)] }]),
				]),
			).toEqual([["DUPLICATE_CLIP_ORDER", "1.order", "error"]]);
			expect(codes("[]")).toEqual([["INVALID_TYPE", "", "error"]]);
		});
	});
});
