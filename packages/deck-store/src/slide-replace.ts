import {
	type DeckOp,
	type Slide,
	type SlideMetadataChanges,
	isParentElement,
	slideMetadataChanges,
} from "@slides/deck-model";

export type ReplacedMetadata = Pick<
	SlideMetadataChanges,
	"notes" | "status" | "background" | "backgroundImage" | "layout" | "padding" | "transition"
>;

/**
 * Lowers a whole-slide replacement into ordinary `DeckOp`s (ported from slider's `slide-replace.ts`,
 * BASE_LAYER §12). Preserves title, skipped, and legacy sources from the existing slide.
 */
export function replaceSlideOps(
	existing: Slide,
	next: Slide,
	options: { status?: Slide["status"] } = {},
): DeckOp[] {
	const slideId = existing.id;
	const ops: DeckOp[] = existing.rootIds.map((elementId) => ({
		type: "element.remove",
		slideId,
		elementId,
	}));
	const insertTree = (ids: readonly string[], parentId: string | null) => {
		for (const id of ids) {
			const el = next.elements[id]!;
			ops.push({
				type: "element.insert",
				slideId,
				parentId,
				beforeId: null,
				element: isParentElement(el) ? { ...el, childIds: [] } : el,
			});
			if (isParentElement(el)) insertTree(el.childIds, el.id);
		}
	};
	insertTree(next.rootIds, null);
	const changes: ReplacedMetadata = slideMetadataChanges.parse({
		notes: next.notes,
		status: options.status ?? "ready",
		background: next.background,
		backgroundImage: next.backgroundImage,
		layout: next.layout,
		padding: next.padding,
		transition: next.transition,
	});
	ops.push({ type: "slide.set", slideId, changes });
	return ops;
}
