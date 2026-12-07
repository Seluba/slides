import { describe, expect, it } from "vitest";
import { applyOps, OpError } from "./apply";
import { emptySlide, makeTextElement } from "./defaults";
import { fixtureId, twoSlideDeck } from "./fixtures";
import { type DeckOp, deckOp } from "./operations";
import { parseDeckDocument } from "./validation";
import type { Element } from "./document";

const roundTrip = (ops: DeckOp[]) => {
	const doc = twoSlideDeck();
	const forward = applyOps(doc, ops);
	const back = applyOps(forward.doc, forward.inverse);
	expect(back.doc).toEqual(doc);
	return forward;
};

describe("applyOps", () => {
	it("deck.set / slide.set record previous values", () => {
		const r = roundTrip([
			{ type: "deck.set", changes: { title: "New" } },
			{ type: "slide.set", slideId: fixtureId(10), changes: { notes: "n", skipped: true } },
		]);
		expect(r.doc.title).toBe("New");
		expect(r.changedSlideIds).toEqual([fixtureId(10)]);
	});

	it("keeps untouched slides, theme and faces by reference", () => {
		const doc = twoSlideDeck();
		const [first, second] = doc.slideOrder as [string, string];
		const r = applyOps(doc, [{ type: "slide.set", slideId: first, changes: { notes: "n" } }]);
		expect(r.doc.slides[first]).not.toBe(doc.slides[first]);
		expect(r.doc.slides[second]).toBe(doc.slides[second]);
		expect(r.doc.theme).toBe(doc.theme);
		expect(r.doc.faces).toBe(doc.faces);
		const themed = applyOps(doc, [{ type: "deck.set", changes: { theme: doc.theme } }]);
		expect(themed.doc.theme).not.toBe(doc.theme);
	});

	it("insert/remove slide keeps order and repairs sections and thumbnail", () => {
		const doc = twoSlideDeck();
		doc.sections = [
			{ id: fixtureId(500), title: "Intro", description: "", startSlideId: fixtureId(10) },
		];
		const removed = applyOps(doc, [{ type: "slide.remove", slideId: fixtureId(10) }]);
		expect(removed.doc.slideOrder).toEqual([fixtureId(20)]);
		expect(removed.doc.sections[0]?.startSlideId).toBe(fixtureId(20));
		expect(removed.doc.thumbnailSlideId).toBe(fixtureId(20));
		const restored = applyOps(removed.doc, removed.inverse);
		expect(restored.doc).toEqual(doc);
		const inserted = applyOps(doc, [
			{
				type: "slide.insert",
				slide: emptySlide(fixtureId(30), "New"),
				beforeId: fixtureId(20),
			},
		]);
		expect(inserted.doc.slideOrder).toEqual([fixtureId(10), fixtureId(30), fixtureId(20)]);
		expect(applyOps(inserted.doc, inserted.inverse).doc).toEqual(doc);
	});

	it("slides.order sorts sections and rejects non-permutations", () => {
		const r = roundTrip([{ type: "slides.order", ids: [fixtureId(20), fixtureId(10)] }]);
		expect(r.doc.slideOrder).toEqual([fixtureId(20), fixtureId(10)]);
		expect(() =>
			applyOps(twoSlideDeck(), [{ type: "slides.order", ids: [fixtureId(10)] }]),
		).toThrow(OpError);
	});

	it("compound delete of a group restores the whole subtree with order", () => {
		const doc = twoSlideDeck();
		const slideId = fixtureId(10);
		const group: Element = {
			id: fixtureId(60),
			type: "group",
			name: "g",
			placement: {
				kind: "absolute",
				frame: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
			},
			style: doc.slides[slideId]!.elements[fixtureId(15)]!.style,
			locked: false,
			visible: true,
			builds: [],
			clips: [],
			layout: { kind: "free" },
			childIds: [],
		};
		const a = {
			...makeTextElement(fixtureId(61), "a", "p", fixtureId(62)),
			placement: {
				kind: "absolute" as const,
				frame: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
			},
		};
		const b = {
			...makeTextElement(fixtureId(63), "b", "p", fixtureId(64)),
			placement: {
				kind: "absolute" as const,
				frame: { x: 10, y: 10, width: 100, height: 50, rotation: 0 },
			},
		};
		const built = applyOps(doc, [
			{
				type: "element.insert",
				slideId,
				parentId: null,
				beforeId: fixtureId(15),
				element: group,
			},
			{ type: "element.insert", slideId, parentId: group.id, beforeId: null, element: a },
			{ type: "element.insert", slideId, parentId: group.id, beforeId: null, element: b },
		]);
		const s = built.doc.slides[slideId]!;
		expect(s.rootIds).toEqual([fixtureId(11), fixtureId(13), group.id, fixtureId(15)]);
		expect((s.elements[group.id] as { childIds: string[] }).childIds).toEqual([a.id, b.id]);
		const removed = applyOps(built.doc, [
			{ type: "element.remove", slideId, elementId: group.id },
		]);
		expect(Object.keys(removed.doc.slides[slideId]!.elements)).toHaveLength(3);
		const restored = applyOps(removed.doc, removed.inverse);
		expect(restored.doc).toEqual(built.doc);
		expect(applyOps(built.doc, built.inverse).doc).toEqual(doc);
	});

	it("element.set validates type and rejects invalid padding without mutating", () => {
		const doc = twoSlideDeck();
		expect(() =>
			applyOps(doc, [
				{
					type: "element.set",
					slideId: fixtureId(10),
					elementId: fixtureId(11),
					changes: { type: "shape", shape: "ellipse" },
				},
			]),
		).toThrow(/is a text/);
		expect(() =>
			applyOps(doc, [
				{
					type: "element.set",
					slideId: fixtureId(10),
					elementId: fixtureId(11),
					changes: { type: "text", padding: { top: 1000, right: 0, bottom: 0, left: 0 } },
				},
			]),
		).toThrow(/validation/i);
		expect(doc.slides[fixtureId(10)]!.elements[fixtureId(11)]).toMatchObject({
			padding: { top: 0 },
		});
		const r = roundTrip([
			{
				type: "element.set",
				slideId: fixtureId(10),
				elementId: fixtureId(11),
				changes: { type: "text", motionKey: "hero", locked: true },
			},
		]);
		expect(r.doc.slides[fixtureId(10)]!.elements[fixtureId(11)]).toMatchObject({
			motionKey: "hero",
			locked: true,
		});
	});

	it("undo of a first sketch removes it again, even after a JSON round trip", () => {
		const slideId = fixtureId(10);
		const connector: Element = {
			id: fixtureId(61),
			type: "connector",
			name: "",
			placement: {
				kind: "absolute",
				frame: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
			},
			style: twoSlideDeck().slides[slideId]!.elements[fixtureId(15)]!.style,
			locked: false,
			visible: true,
			builds: [],
			clips: [],
			x1: 0,
			y1: 0,
			x2: 100,
			y2: 100,
			route: "straight",
			headStart: "none",
			headEnd: "filled",
		};
		const doc = applyOps(twoSlideDeck(), [
			{ type: "element.insert", slideId, parentId: null, beforeId: null, element: connector },
		]).doc;
		const forward = applyOps(doc, [
			{
				type: "element.set",
				slideId,
				elementId: connector.id,
				changes: { type: "connector", sketch: "artist" },
			},
		]);
		expect(forward.inverse).toEqual([
			{
				type: "element.set",
				slideId,
				elementId: connector.id,
				changes: { type: "connector", sketch: null },
			},
		]);
		const stored = (JSON.parse(JSON.stringify(forward.inverse)) as unknown[]).map((op) =>
			deckOp.parse(op),
		);
		const back = applyOps(forward.doc, stored);
		expect(back.doc.slides[slideId]!.elements[connector.id]).not.toHaveProperty("sketch");
		expect(back.doc).toEqual(doc);
	});

	it("reparent pins a flow child, refuses cycles, and undo restores flow placement", () => {
		const doc = twoSlideDeck();
		const slideId = fixtureId(10);
		const r = roundTrip([
			{
				type: "element.reparent",
				slideId,
				elementId: fixtureId(13),
				parentId: null,
				beforeId: null,
				placement: {
					kind: "absolute",
					frame: { x: 100, y: 300, width: 800, height: 60, rotation: 0 },
				},
			},
		]);
		const s = r.doc.slides[slideId]!;
		expect(s.rootIds).toEqual([fixtureId(11), fixtureId(15), fixtureId(13)]);
		expect(s.elements[fixtureId(13)]!.placement.kind).toBe("absolute");
		const group: Element = {
			id: fixtureId(60),
			type: "group",
			name: "",
			placement: {
				kind: "absolute",
				frame: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
			},
			style: s.elements[fixtureId(15)]!.style,
			locked: false,
			visible: true,
			builds: [],
			clips: [],
			layout: { kind: "free" },
			childIds: [],
		};
		const withGroup = applyOps(doc, [
			{ type: "element.insert", slideId, parentId: null, beforeId: null, element: group },
		]);
		expect(() =>
			applyOps(withGroup.doc, [
				{
					type: "element.reparent",
					slideId,
					elementId: group.id,
					parentId: group.id,
					beforeId: null,
					placement: group.placement,
				},
			]),
		).toThrow(/own subtree/);
	});

	it("elements.order is a permutation check with an exact inverse", () => {
		const r = roundTrip([
			{
				type: "elements.order",
				slideId: fixtureId(10),
				parentId: null,
				ids: [fixtureId(15), fixtureId(11), fixtureId(13)],
			},
		]);
		expect(r.doc.slides[fixtureId(10)]!.rootIds[0]).toBe(fixtureId(15));
		expect(() =>
			applyOps(twoSlideDeck(), [
				{
					type: "elements.order",
					slideId: fixtureId(10),
					parentId: null,
					ids: [fixtureId(11)],
				},
			]),
		).toThrow(/permutation/);
	});

	describe("clips", () => {
		const slideId = fixtureId(10);
		const elementId = fixtureId(15); // the pinned shape
		const clips = [
			{
				order: 1,
				auto: false,
				tracks: [
					{
						property: "x" as const,
						keyframes: [
							{ id: fixtureId(70), timeMs: 0, value: 0, easing: "linear" as const },
						],
					},
				],
			},
		];
		const setClips: DeckOp = {
			type: "element.set",
			slideId,
			elementId,
			changes: { type: "shape", clips },
		};
		const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

		it("leaves clips alone on an unrelated element.set, even after a JSON round trip", () => {
			const withClips = applyOps(twoSlideDeck(), [setClips]).doc;
			const unrelated = deckOp.parse(
				json({
					type: "element.set",
					slideId,
					elementId,
					changes: { type: "shape", name: "n" },
				}),
			);
			expect(unrelated.type === "element.set" && unrelated.changes).not.toHaveProperty(
				"clips",
			);
			const r = applyOps(withClips, [unrelated]);
			expect(r.doc.slides[slideId]!.elements[elementId]!.clips).toEqual(clips);
			expect(r.inverse[0]).toMatchObject({
				changes: { type: "shape", name: "accent block" },
			});
			expect((r.inverse[0] as { changes: object }).changes).not.toHaveProperty("clips");
		});

		it("undoes added clips through persisted JSON inverse ops, even from an unparsed element", () => {
			const doc = twoSlideDeck();
			const forward = applyOps(doc, [setClips]);
			const back = applyOps(
				forward.doc,
				json(forward.inverse).map((op) => deckOp.parse(op)),
			);
			expect(back.doc.slides[slideId]!.elements[elementId]!.clips).toEqual([]);
			expect(back.doc).toEqual(doc);
			// A literal that never went through the schema has no `clips` key at all.
			const raw = twoSlideDeck();
			delete (raw.slides[slideId]!.elements[elementId] as { clips?: unknown }).clips;
			const rawForward = applyOps(raw, [setClips]);
			expect(rawForward.inverse).toEqual([
				{ ...setClips, changes: { type: "shape", clips: [] } },
			]);
			const rawBack = applyOps(rawForward.doc, json(rawForward.inverse));
			expect(rawBack.doc.slides[slideId]!.elements[elementId]!.clips).toEqual([]);
			// Clearing is an explicit [].
			const cleared = applyOps(forward.doc, [
				{ ...setClips, changes: { type: "shape", clips: [] } },
			]);
			expect(cleared.doc.slides[slideId]!.elements[elementId]!.clips).toEqual([]);
		});

		it("parses stored decks without clips unchanged apart from the [] default", () => {
			const raw = twoSlideDeck();
			for (const el of Object.values(raw.slides[slideId]!.elements))
				delete (el as { clips?: unknown }).clips;
			expect(parseDeckDocument(raw)).toEqual(twoSlideDeck());
		});

		it("treats an undefined change as no change, so it can't clear clips", () => {
			const withClips = applyOps(twoSlideDeck(), [setClips]).doc;
			const r = applyOps(withClips, [
				{
					type: "element.set",
					slideId,
					elementId,
					changes: { type: "shape", clips: undefined, name: "n" },
				},
			]);
			const el = r.doc.slides[slideId]!.elements[elementId]!;
			expect(el.clips).toEqual(clips);
			expect(el.name).toBe("n");
			expect((r.inverse[0] as { changes: object }).changes).not.toHaveProperty("clips");
		});

		it("rejects structurally invalid clips in element.set", () => {
			const bad = structuredClone(clips);
			bad[0]!.tracks[0]!.keyframes.push({
				...bad[0]!.tracks[0]!.keyframes[0]!,
				id: fixtureId(71),
			});
			expect(() =>
				applyOps(twoSlideDeck(), [{ ...setClips, changes: { type: "shape", clips: bad } }]),
			).toThrow(/strictly increase/);
		});
	});
});
