import {
	type BackgroundImage,
	type Clip,
	type DeckDocument,
	type Element,
	type Slide,
	type VideoSource,
} from "./document";

/**
 * Read-only views of a document that several layers (editor, presenter, export,
 * import, agent) must agree on. Keeping them here means a new element kind that
 * references an asset, or a new slide status, is handled in one place.
 */

export type AssetRef =
	| Extract<Element, { assetId: string }>
	| BackgroundImage
	| Extract<VideoSource, { kind: "upload" }>;

/**
 * Every object on a slide that references an asset: image and SVG elements, uploaded
 * video sources (the nested `source` object, not the video element) and the background
 * image. Returned objects are the slide's own, so an importer can rewrite `assetId` in
 * place on a document it owns.
 */
export function slideAssetRefs(slide: Slide): AssetRef[] {
	const refs: AssetRef[] = [];
	if (slide.backgroundImage) refs.push(slide.backgroundImage);
	for (const el of Object.values(slide.elements)) {
		if (el.type === "image" || el.type === "svg") refs.push(el);
		else if (el.type === "video" && el.source.kind === "upload") refs.push(el.source);
	}
	return refs;
}

/** Distinct asset ids referenced by the given slides. */
export function slideAssetIds(slides: Iterable<Slide>): Set<string> {
	const ids = new Set<string>();
	for (const slide of slides) for (const ref of slideAssetRefs(slide)) ids.add(ref.assetId);
	return ids;
}

/**
 * A slide that is shown when presenting and exported by default: ready and not skipped.
 * `includeSkipped` is the export option that takes skipped slides along.
 */
export function isPresentable(
	slide: Slide | undefined,
	opts: { includeSkipped?: boolean } = {},
): slide is Slide {
	return slide?.status === "ready" && (opts.includeSkipped || !slide.skipped);
}

/** Ids of presentable slides in deck order. */
export function presentableSlideIds(doc: DeckDocument): string[] {
	return doc.slideOrder.filter((id) => isPresentable(doc.slides[id]));
}

/** An element that holds children: a container or a group. */
export type ParentElement = Extract<Element, { childIds: string[] }>;

export function isParentElement(el: Element): el is ParentElement {
	return el.type === "container" || el.type === "group";
}

/** The ids an element holds, in paint order; empty for anything but a container or group. */
export function childIdsOf(el: Element): readonly string[] {
	return isParentElement(el) ? el.childIds : [];
}

/**
 * Depth-first walk from `ids`: each element before its children, children in order. Ids
 * without an element are skipped, and `visit` returning false skips that element's
 * children. Nothing is deduplicated, so a caller walking a slide that may be malformed
 * (an element referenced twice, a cycle) must return false for elements it has seen.
 */
export function walkElements(
	slide: Pick<Slide, "elements">,
	ids: Iterable<string>,
	visit: (el: Element, id: string) => boolean | void,
): void {
	for (const id of ids) {
		const el = slide.elements[id];
		if (el && visit(el, id) !== false) walkElements(slide, childIdsOf(el), visit);
	}
}

/**
 * The container or group that lists `id` among its children: its id, `null` when `id` is
 * a root element, `undefined` when nothing on the slide references it.
 */
export function parentOf(slide: Slide, id: string): string | null | undefined {
	if (slide.rootIds.includes(id)) return null;
	for (const el of Object.values(slide.elements)) if (childIdsOf(el).includes(id)) return el.id;
	return undefined;
}

/** Keyframes in the given clip lists (one list per element). */
export function countKeyframes(clipLists: Iterable<Clip[]>): number {
	let n = 0;
	for (const clips of clipLists)
		for (const c of clips) for (const t of c.tracks) n += t.keyframes.length;
	return n;
}

/** Keyframes on a slide, which `LIMITS.keyframesPerSlide` caps. */
export const slideKeyframes = (slide: Pick<Slide, "elements">) =>
	countKeyframes(Object.values(slide.elements).map((el) => el.clips));
