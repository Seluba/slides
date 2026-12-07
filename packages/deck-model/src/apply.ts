import {
	type DeckDocument,
	type Element,
	type Section,
	type Slide,
	ELEMENT_FIELD_DEFAULTS,
} from "./document";
import type { DeckOp } from "./operations";
import { isParentElement, isPresentable, parentOf, walkElements } from "./queries";
import { parseDeckDocumentIncremental } from "./validation";

export class OpError extends Error {
	constructor(
		public readonly code: "NOT_FOUND" | "INVALID" | "CYCLE",
		message: string,
	) {
		super(message);
		this.name = "OpError";
	}
}

export interface ApplyResult {
	doc: DeckDocument;
	/** Inverse ops in the order they must be executed to undo (already reversed). */
	inverse: DeckOp[];
	changedSlideIds: string[];
}

/**
 * Pure reducer: applies ops in order, generating authoritative inverse ops from
 * the pre-state (never inferred from the new document). The result is fully
 * re-validated; any failure leaves the input untouched. Slides, theme and faces the
 * ops did not touch keep their input identity, so consumers can memoise by reference.
 */
export function applyOps(doc: DeckDocument, ops: DeckOp[]): ApplyResult {
	let current: DeckDocument = {
		...doc,
		slides: { ...doc.slides },
		slideOrder: [...doc.slideOrder],
		sections: [...doc.sections],
	};
	const clonedSlides = new Set<string>();
	const ensureClonedSlide = (slideId: string) => {
		if (clonedSlides.has(slideId)) return;
		const existing = current.slides[slideId];
		if (!existing) return;
		current.slides[slideId] = structuredClone(existing);
		clonedSlides.add(slideId);
	};
	const inverse: DeckOp[] = [];
	const changed = new Set<string>();
	const deckKeys = new Set<string>();
	for (const op of ops) {
		if (op.type === "deck.set") {
			for (const k of Object.keys(op.changes)) deckKeys.add(k);
		} else if ("slideId" in op && op.type !== "slide.remove") {
			ensureClonedSlide(op.slideId);
		}
		const r = applyOne(current, op);
		current = r.doc;
		inverse.push(...r.inverse);
		for (const id of r.changedSlideIds) changed.add(id);
	}
	const validated = parseDeckDocumentIncremental(current, changed);
	// Validation rebuilds changed metadata objects; preserve untouched references from input.
	for (const id of validated.slideOrder) {
		const prev = doc.slides[id];
		if (prev && !changed.has(id)) validated.slides[id] = prev;
	}
	if (!deckKeys.has("theme")) validated.theme = doc.theme;
	if (!deckKeys.has("faces")) validated.faces = doc.faces;
	return { doc: validated, inverse: inverse.reverse(), changedSlideIds: [...changed] };
}

function requireSlide(doc: DeckDocument, slideId: string): Slide {
	const s = doc.slides[slideId];
	if (!s) throw new OpError("NOT_FOUND", `slide ${slideId} not found`);
	return s;
}

function requireElement(slide: Slide, elementId: string): Element {
	const el = slide.elements[elementId];
	if (!el) throw new OpError("NOT_FOUND", `element ${elementId} not found on slide ${slide.id}`);
	return el;
}

function siblings(slide: Slide, parentId: string | null): string[] {
	if (parentId === null) return slide.rootIds;
	const parent = requireElement(slide, parentId);
	if (!isParentElement(parent))
		throw new OpError("INVALID", `element ${parentId} cannot hold children`);
	return parent.childIds;
}

function setSiblings(slide: Slide, parentId: string | null, ids: string[]): void {
	if (parentId === null) slide.rootIds = ids;
	else (requireElement(slide, parentId) as Element & { childIds: string[] }).childIds = ids;
}

function findParent(slide: Slide, elementId: string): string | null {
	const parentId = parentOf(slide, elementId);
	if (parentId === undefined)
		throw new OpError("NOT_FOUND", `element ${elementId} is not attached`);
	return parentId;
}

function subtreeIds(slide: Slide, rootId: string): string[] {
	const out: string[] = [];
	walkElements(slide, [rootId], (_el, id) => {
		out.push(id);
	});
	return out;
}

function isDescendant(slide: Slide, ancestorId: string, id: string): boolean {
	return subtreeIds(slide, ancestorId).includes(id);
}

function insertAt(list: string[], id: string, beforeId: string | null): string[] {
	if (beforeId === null) return [...list, id];
	const idx = list.indexOf(beforeId);
	if (idx < 0) throw new OpError("NOT_FOUND", `beforeId ${beforeId} not among siblings`);
	return [...list.slice(0, idx), id, ...list.slice(idx)];
}

function pick<T extends object>(obj: T, keys: string[]): Partial<T> {
	const out: Record<string, unknown> = {};
	for (const k of keys) out[k] = (obj as Record<string, unknown>)[k];
	return out as Partial<T>;
}

/** Sections whose start slide disappears move to the next remaining ordered slide, or are dropped. */
function repairSections(
	sections: Section[],
	order: string[],
	removedId: string,
	removedIndex: number,
): Section[] {
	const next = order[removedIndex] ?? null;
	return sections.flatMap((sec) => {
		if (sec.startSlideId !== removedId) return [sec];
		if (next && !sections.some((o) => o.startSlideId === next))
			return [{ ...sec, startSlideId: next }];
		return [];
	});
}

function applyOne(doc: DeckDocument, op: DeckOp): ApplyResult {
	switch (op.type) {
		case "deck.set": {
			const keys = Object.keys(op.changes);
			const prev = structuredClone(pick(doc, keys)) as typeof op.changes;
			Object.assign(doc, structuredClone(op.changes));
			return { doc, inverse: [{ type: "deck.set", changes: prev }], changedSlideIds: [] };
		}
		case "slide.insert": {
			if (doc.slides[op.slide.id])
				throw new OpError("INVALID", `slide ${op.slide.id} already exists`);
			doc.slides[op.slide.id] = structuredClone(op.slide);
			doc.slideOrder = insertAt(doc.slideOrder, op.slide.id, op.beforeId);
			return {
				doc,
				inverse: [{ type: "slide.remove", slideId: op.slide.id }],
				changedSlideIds: [op.slide.id],
			};
		}
		case "slide.remove": {
			const s = requireSlide(doc, op.slideId);
			const index = doc.slideOrder.indexOf(op.slideId);
			const beforeId = doc.slideOrder[index + 1] ?? null;
			const prevSections = structuredClone(doc.sections);
			const prevThumb = doc.thumbnailSlideId;
			const inverse: DeckOp[] = [
				{ type: "slide.insert", slide: structuredClone(s), beforeId },
			];
			delete doc.slides[op.slideId];
			doc.slideOrder = doc.slideOrder.filter((id) => id !== op.slideId);
			doc.sections = repairSections(doc.sections, doc.slideOrder, op.slideId, index);
			if (doc.thumbnailSlideId === op.slideId) {
				doc.thumbnailSlideId =
					doc.slideOrder.find((id) => isPresentable(doc.slides[id])) ?? null;
			}
			const deckChanges: { sections?: Section[]; thumbnailSlideId?: string | null } = {};
			if (JSON.stringify(prevSections) !== JSON.stringify(doc.sections))
				deckChanges.sections = prevSections;
			if (prevThumb !== doc.thumbnailSlideId) deckChanges.thumbnailSlideId = prevThumb;
			if (Object.keys(deckChanges).length)
				inverse.push({ type: "deck.set", changes: deckChanges });
			return { doc, inverse, changedSlideIds: [op.slideId] };
		}
		case "slides.order": {
			const prev = [...doc.slideOrder];
			if (
				op.ids.length !== prev.length ||
				new Set(op.ids).size !== prev.length ||
				op.ids.some((id) => !doc.slides[id])
			) {
				throw new OpError("INVALID", "slides.order must list every slide exactly once");
			}
			doc.slideOrder = [...op.ids];
			doc.sections = [...doc.sections].sort(
				(a, b) =>
					doc.slideOrder.indexOf(a.startSlideId) - doc.slideOrder.indexOf(b.startSlideId),
			);
			return { doc, inverse: [{ type: "slides.order", ids: prev }], changedSlideIds: [] };
		}
		case "slide.set": {
			const s = requireSlide(doc, op.slideId);
			const prev = pick(s, Object.keys(op.changes)) as typeof op.changes;
			Object.assign(s, structuredClone(op.changes));
			return {
				doc,
				inverse: [{ type: "slide.set", slideId: op.slideId, changes: prev }],
				changedSlideIds: [op.slideId],
			};
		}
		case "element.insert": {
			const s = requireSlide(doc, op.slideId);
			if (s.elements[op.element.id])
				throw new OpError("INVALID", `element ${op.element.id} already exists`);
			for (const other of Object.values(doc.slides))
				if (other.elements[op.element.id])
					throw new OpError(
						"INVALID",
						`element id ${op.element.id} is used on another slide`,
					);
			const el = structuredClone(op.element);
			if (isParentElement(el) && el.childIds.length)
				throw new OpError("INVALID", "insert containers empty, then reparent children");
			s.elements[el.id] = el;
			setSiblings(s, op.parentId, insertAt(siblings(s, op.parentId), el.id, op.beforeId));
			return {
				doc,
				inverse: [{ type: "element.remove", slideId: op.slideId, elementId: el.id }],
				changedSlideIds: [op.slideId],
			};
		}
		case "element.set": {
			const s = requireSlide(doc, op.slideId);
			const el = requireElement(s, op.elementId);
			if (el.type !== op.changes.type)
				throw new OpError(
					"INVALID",
					`element ${op.elementId} is a ${el.type}, not ${op.changes.type}`,
				);
			const { type: _t, ...changes } = op.changes;
			// An undefined value is no change: an in-memory `{ clips: undefined }` must not clear clips.
			const keys = Object.keys(changes).filter(
				(k) => (changes as Record<string, unknown>)[k] !== undefined,
			);
			const prev = pick(el, keys) as Record<string, unknown>;
			for (const k of keys) {
				const v = (changes as Record<string, unknown>)[k];
				// Only fields the element may omit (motionKey, sketch) accept null: it removes them.
				if (v === null) delete (el as Record<string, unknown>)[k];
				else (el as Record<string, unknown>)[k] = structuredClone(v);
			}
			const prevChanges: Record<string, unknown> = { type: el.type };
			// Absent fields need a value undo can write back: a defaulted field's (clips, steps) is
			// its schema default, an optional field's (motionKey, sketch) is null.
			for (const k of keys)
				prevChanges[k] =
					prev[k] !== undefined
						? prev[k]
						: k in ELEMENT_FIELD_DEFAULTS
							? structuredClone(ELEMENT_FIELD_DEFAULTS[k])
							: null;
			return {
				doc,
				inverse: [
					{
						type: "element.set",
						slideId: op.slideId,
						elementId: op.elementId,
						changes: prevChanges as typeof op.changes,
					},
				],
				changedSlideIds: [op.slideId],
			};
		}
		case "table.cell.set": {
			const s = requireSlide(doc, op.slideId);
			const el = requireElement(s, op.elementId);
			if (el.type !== "table")
				throw new OpError("INVALID", `element ${op.elementId} is not a table`);
			for (const row of el.rows) {
				const cell = row.cells.find((c) => c.id === op.cellId);
				if (!cell) continue;
				const keys = Object.keys(op.changes);
				const prev = pick(cell, keys) as typeof op.changes;
				Object.assign(cell, structuredClone(op.changes));
				return {
					doc,
					inverse: [
						{
							type: "table.cell.set",
							slideId: op.slideId,
							elementId: op.elementId,
							cellId: op.cellId,
							changes: prev,
						},
					],
					changedSlideIds: [op.slideId],
				};
			}
			throw new OpError("NOT_FOUND", `cell ${op.cellId} not found`);
		}
		case "element.remove": {
			const s = requireSlide(doc, op.slideId);
			requireElement(s, op.elementId);
			const parentId = findParent(s, op.elementId);
			const sibs = siblings(s, parentId);
			const idx = sibs.indexOf(op.elementId);
			const beforeId = sibs[idx + 1] ?? null;
			const ids = subtreeIds(s, op.elementId);
			// Inverse: re-insert the root empty at its old position, then children in paint order with their own placements.
			const inverse: DeckOp[] = [];
			const root = structuredClone(s.elements[op.elementId]!);
			const emptyRoot = isParentElement(root) ? { ...root, childIds: [] } : root;
			inverse.push({
				type: "element.insert",
				slideId: op.slideId,
				parentId,
				beforeId,
				element: emptyRoot as Element,
			});
			const emit = (containerId: string) => {
				const c = s.elements[containerId]!;
				if (!isParentElement(c)) return;
				for (const childId of c.childIds) {
					const child = structuredClone(s.elements[childId]!);
					const emptyChild = isParentElement(child) ? { ...child, childIds: [] } : child;
					inverse.push({
						type: "element.insert",
						slideId: op.slideId,
						parentId: containerId,
						beforeId: null,
						element: emptyChild as Element,
					});
					emit(childId);
				}
			};
			emit(op.elementId);
			for (const id of ids) delete s.elements[id];
			setSiblings(
				s,
				parentId,
				sibs.filter((id) => id !== op.elementId),
			);
			// Reverse so the final (reversed) inverse list executes root first, then children in order.
			return { doc, inverse: inverse.reverse(), changedSlideIds: [op.slideId] };
		}
		case "elements.order": {
			const s = requireSlide(doc, op.slideId);
			const prev = [...siblings(s, op.parentId)];
			if (
				op.ids.length !== prev.length ||
				new Set(op.ids).size !== prev.length ||
				op.ids.some((id) => !prev.includes(id))
			) {
				throw new OpError(
					"INVALID",
					"elements.order must be a permutation of the current siblings",
				);
			}
			setSiblings(s, op.parentId, [...op.ids]);
			return {
				doc,
				inverse: [
					{
						type: "elements.order",
						slideId: op.slideId,
						parentId: op.parentId,
						ids: prev,
					},
				],
				changedSlideIds: [op.slideId],
			};
		}
		case "element.reparent": {
			const s = requireSlide(doc, op.slideId);
			const el = requireElement(s, op.elementId);
			if (
				op.parentId !== null &&
				(op.parentId === op.elementId || isDescendant(s, op.elementId, op.parentId))
			)
				throw new OpError("CYCLE", "cannot move an element into its own subtree");
			const oldParent = findParent(s, op.elementId);
			const oldSibs = siblings(s, oldParent);
			const oldBefore = oldSibs[oldSibs.indexOf(op.elementId) + 1] ?? null;
			const oldPlacement = structuredClone(el.placement);
			setSiblings(
				s,
				oldParent,
				oldSibs.filter((id) => id !== op.elementId),
			);
			setSiblings(
				s,
				op.parentId,
				insertAt(siblings(s, op.parentId), op.elementId, op.beforeId),
			);
			el.placement = structuredClone(op.placement);
			return {
				doc,
				inverse: [
					{
						type: "element.reparent",
						slideId: op.slideId,
						elementId: op.elementId,
						parentId: oldParent,
						beforeId: oldBefore,
						placement: oldPlacement,
					},
				],
				changedSlideIds: [op.slideId],
			};
		}
	}
}
