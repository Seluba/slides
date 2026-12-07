import type { DeckDocument, Element, Slide } from "../../document";

/** What one parse shares across modules: the deck (theme, faces), id allocation and output. */
export interface ParserState {
	doc: DeckDocument;
	/** Allocates a server id for a node that has none and records it as assigned. */
	allocate(): string;
	/** Elements parsed so far, keyed by id (also detects duplicate data-id values). */
	elements: Record<string, Element>;
	/** The slide being replaced: elements whose `data-id` matches keep clips HTML omits. */
	existing?: Slide;
	/** Ids of elements whose clips were reattached from `existing` (no `data-clips`). */
	preservedClips: string[];
}
