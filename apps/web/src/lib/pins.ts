import {
	type DeckDocument,
	type Element,
	type Rect,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	frameBounds,
} from "@slides/deck-model";
import type { CommentAnchor, CommentThreadView } from "./schemas";

export const MIN_REGION_SLIDE_PX = 16;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function elementLabel(el: Element | undefined): string {
	if (!el) return "Element";
	if (el.type === "text") {
		const txt = el.text.paragraphs
			.map((p) => p.runs.map((r) => r.text).join(""))
			.join(" ")
			.trim();
		const tag = el.text.paragraphs[0]?.tag ?? "p";
		return txt ? `${tag} "${txt.slice(0, 34)}${txt.length > 34 ? "…" : ""}"` : tag;
	}
	return el.name ? `${el.type} "${el.name}"` : el.type;
}

/** Model-frame bounds for pinned elements, falling back to measured slide-px DOM bounds for flow elements. */
export function resolveElementBounds(
	el: Element,
	domBounds?: (id: string) => Rect | null,
): Rect {
	if (el.placement.kind === "absolute") {
		return frameBounds(el.placement.frame);
	}
	const measured = domBounds?.(el.id);
	if (measured) return measured;
	return { x: 0, y: 0, width: SLIDE_WIDTH, height: SLIDE_HEIGHT };
}

/**
 * Ported from slider's `features/comments/pins.ts` (BASE_LAYER §4):
 * Computes pin position in slide pixels (1920x1080 space).
 * `node` anchors render as a pin on their parent element.
 */
export function pinPoint(
	thread: Pick<CommentThreadView, "anchors">,
	slide: { id: string; elements: Record<string, Element> },
	bounds: (el: Element) => Rect,
): { x: number; y: number; orphan: boolean; rect?: Rect } | null {
	for (const a of thread.anchors) {
		if (a.slideId !== slide.id) continue;
		if (a.kind === "element" || a.kind === "node") {
			const el = slide.elements[a.elementId];
			if (!el) return { x: 24, y: 24, orphan: true };
			const b = bounds(el);
			const pin = a.kind === "element" && a.pin ? a.pin : { x: 1, y: 0 };
			return {
				x: b.x + pin.x * b.width,
				y: b.y + pin.y * b.height,
				orphan: false,
			};
		}
		if (a.kind === "region") {
			const rx = a.rect.x * SLIDE_WIDTH;
			const ry = a.rect.y * SLIDE_HEIGHT;
			const rw = a.rect.width * SLIDE_WIDTH;
			const rh = a.rect.height * SLIDE_HEIGHT;
			return {
				x: rx + rw,
				y: ry,
				orphan: false,
				...(rw > 0 && rh > 0 ? { rect: { x: rx, y: ry, width: rw, height: rh } } : {}),
			};
		}
		return { x: SLIDE_WIDTH - 28, y: 28, orphan: false };
	}
	return null;
}

export function anchorLabel(doc: DeckDocument, anchor: CommentAnchor): string {
	const slide = doc.slides[anchor.slideId];
	if (anchor.kind === "element" || anchor.kind === "node") {
		const el = slide?.elements[anchor.elementId];
		return el ? elementLabel(el) : `Slide ${doc.slideOrder.indexOf(anchor.slideId) + 1}`;
	}
	if (anchor.kind === "region") {
		const r = anchor.rect;
		if (r.width > 0 && r.height > 0) {
			return `Region ${Math.round(r.width * SLIDE_WIDTH)}×${Math.round(r.height * SLIDE_HEIGHT)}`;
		}
		return `Pin (${Math.round(r.x * SLIDE_WIDTH)}, ${Math.round(r.y * SLIDE_HEIGHT)})`;
	}
	return `Slide ${doc.slideOrder.indexOf(anchor.slideId) + 1}`;
}

export function normalizeElementPin(
	slideX: number,
	slideY: number,
	bounds: Rect,
): { x: number; y: number } {
	const x = bounds.width > 0 ? clamp01((slideX - bounds.x) / bounds.width) : 0.5;
	const y = bounds.height > 0 ? clamp01((slideY - bounds.y) / bounds.height) : 0.5;
	return { x, y };
}

/**
 * Translates an anchor when the user drags its pin (BASE_LAYER §17.13d):
 * - If it's a `region`, preserves width & height (clamping x/y so the box stays inside [0,1]).
 * - If it's an `element` (or `node`) and stays over its element bounds, updates `pin` in 0..1 of element bounds;
 *   if dragged off the element onto slide space, converts cleanly to a zero-size region pin while keeping animation context.
 */
export function moveAnchorBySlideDelta(
	anchor: CommentAnchor,
	dxSlide: number,
	dySlide: number,
	slide: { id: string; elements: Record<string, Element> },
	bounds: (el: Element) => Rect,
): CommentAnchor {
	if (anchor.kind === "region") {
		const w = anchor.rect.width;
		const h = anchor.rect.height;
		const maxX = Math.max(0, 1 - w);
		const maxY = Math.max(0, 1 - h);
		return {
			...anchor,
			rect: {
				x: Math.max(0, Math.min(maxX, anchor.rect.x + dxSlide / SLIDE_WIDTH)),
				y: Math.max(0, Math.min(maxY, anchor.rect.y + dySlide / SLIDE_HEIGHT)),
				width: w,
				height: h,
			},
		};
	}

	if (anchor.kind === "element" || anchor.kind === "node") {
		const el = slide.elements[anchor.elementId];
		if (el) {
			const b = bounds(el);
			const curPin = anchor.kind === "element" && anchor.pin ? anchor.pin : { x: 1, y: 0 };
			const nextX = b.x + curPin.x * b.width + dxSlide;
			const nextY = b.y + curPin.y * b.height + dySlide;
			const inside =
				nextX >= b.x &&
				nextX <= b.x + b.width &&
				nextY >= b.y &&
				nextY <= b.y + b.height;
			if (inside) {
				if (anchor.kind === "element") {
					return {
						...anchor,
						pin: normalizeElementPin(nextX, nextY, b),
					};
				}
				return {
					kind: "element",
					slideId: anchor.slideId,
					elementId: anchor.elementId,
					pin: normalizeElementPin(nextX, nextY, b),
					...(anchor.animation ? { animation: anchor.animation } : {}),
				};
			}
			return {
				kind: "region",
				slideId: anchor.slideId,
				rect: {
					x: clamp01(nextX / SLIDE_WIDTH),
					y: clamp01(nextY / SLIDE_HEIGHT),
					width: 0,
					height: 0,
				},
				...(anchor.animation ? { animation: anchor.animation } : {}),
			};
		}
	}

	const baseX = SLIDE_WIDTH - 28 + dxSlide;
	const baseY = 28 + dySlide;
	return {
		kind: "region",
		slideId: anchor.slideId,
		rect: {
			x: clamp01(baseX / SLIDE_WIDTH),
			y: clamp01(baseY / SLIDE_HEIGHT),
			width: 0,
			height: 0,
		},
		...(anchor.animation ? { animation: anchor.animation } : {}),
	};
}
