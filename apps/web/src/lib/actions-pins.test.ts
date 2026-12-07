import { type Element, emptySlide, makeTextElement } from "@slides/deck-model";
import { describe, expect, it } from "vitest";
import { ACTION_TABLE, matchPresentAction, matchViewerAction } from "./actions";
import { moveAnchorBySlideDelta, pinPoint, resolveElementBounds } from "./pins";

function fakeKey(
	key: string,
	opts: {
		metaKey?: boolean;
		ctrlKey?: boolean;
		shiftKey?: boolean;
		altKey?: boolean;
		isComposing?: boolean;
		tagName?: string;
	} = {},
): KeyboardEvent {
	return {
		key,
		metaKey: opts.metaKey ?? false,
		ctrlKey: opts.ctrlKey ?? false,
		shiftKey: opts.shiftKey ?? false,
		altKey: opts.altKey ?? false,
		isComposing: opts.isComposing ?? false,
		target: opts.tagName
			? ({ tagName: opts.tagName, isContentEditable: false, closest: () => null } as unknown as EventTarget)
			: null,
	} as KeyboardEvent;
}

describe("Named action table (§13.1, N9)", () => {
	it("omits ⌘⇧C binding for comments.copy and respects IME / text inputs", () => {
		const copyBinding = ACTION_TABLE.find((a) => a.action === "comments.copy");
		expect(copyBinding?.keys).toBeNull();
		expect(matchViewerAction(fakeKey("c", { metaKey: true, shiftKey: true }))).toBeNull();
		expect(matchViewerAction(fakeKey("ArrowRight", { tagName: "TEXTAREA" }))).toBeNull();
		expect(matchViewerAction(fakeKey("c", { isComposing: true }))).toBeNull();
	});

	it("maps viewer navigation, undo/redo, tool shortcuts, and presenter keys including F fullscreen", () => {
		expect(matchViewerAction(fakeKey("ArrowRight"))).toEqual({ action: "slide.next" });
		expect(matchViewerAction(fakeKey("ArrowRight"), { hasSelection: true })).toBeNull();
		expect(matchViewerAction(fakeKey("z", { metaKey: true }))).toEqual({ action: "history.undo" });
		expect(matchViewerAction(fakeKey("z", { ctrlKey: true, shiftKey: true }))).toEqual({
			action: "history.redo",
		});
		expect(matchViewerAction(fakeKey("c"))).toEqual({ action: "tool.comment" });
		expect(matchPresentAction(fakeKey("f"))).toEqual({ action: "present.fullscreen" });
		expect(matchPresentAction(fakeKey("n"))).toEqual({ action: "present.notes" });
		expect(matchPresentAction(fakeKey("b"))).toEqual({ action: "present.blackout" });
		expect(matchPresentAction(fakeKey("3"), { role: "presenter" })).toEqual({
			action: "present.jump",
			index: 2,
		});
		expect(matchPresentAction(fakeKey("3"), { role: "audience" })).toBeNull();
	});
});

describe("Model-frame pin math & anchor move (§4, §17.13d)", () => {
	it("computes element pin from model-frame bounds and preserves region rect size when moved", () => {
		const slideId = "10000000-0000-4000-8000-000000000001";
		const slide = emptySlide(slideId, "Slide 1", "ready");
		const el = {
			...makeTextElement("e1", "Hello", "p", "p1"),
			placement: {
				kind: "absolute" as const,
				frame: { x: 200, y: 100, width: 400, height: 200, rotation: 0 },
			},
		};
		slide.elements[el.id] = el;
		slide.rootIds.push(el.id);

		const bounds = (e: Element) => resolveElementBounds(e);
		const pt = pinPoint(
			{
				anchors: [
					{ kind: "element", slideId, elementId: el.id, pin: { x: 0.5, y: 0.25 } },
				],
			},
			slide,
			bounds,
		);
		expect(pt).toEqual({ x: 400, y: 150, orphan: false });

		// Dragging inside element preserves element anchor kind and updates relative pin
		const movedInside = moveAnchorBySlideDelta(
			{ kind: "element", slideId, elementId: el.id, pin: { x: 0.5, y: 0.5 } },
			40,
			20,
			slide,
			bounds,
		);
		expect(movedInside.kind).toBe("element");
		if (movedInside.kind === "element") {
			expect(movedInside.pin?.x).toBeCloseTo(0.6);
			expect(movedInside.pin?.y).toBeCloseTo(0.6);
		}

		// Dragging a region preserves width & height (never collapses to zero-size rect)
		const movedRegion = moveAnchorBySlideDelta(
			{
				kind: "region",
				slideId,
				rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.25 },
			},
			192,
			108,
			slide,
			bounds,
		);
		expect(movedRegion.kind).toBe("region");
		if (movedRegion.kind === "region") {
			expect(movedRegion.rect.x).toBeCloseTo(0.2);
			expect(movedRegion.rect.y).toBeCloseTo(0.3);
			expect(movedRegion.rect.width).toBeCloseTo(0.3);
			expect(movedRegion.rect.height).toBeCloseTo(0.25);
		}
	});
});
