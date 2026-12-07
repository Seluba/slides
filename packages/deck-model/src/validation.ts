import { z } from "zod";
import {
	type Clip,
	type DeckDocument,
	type Element,
	type Slide,
	clipList,
	deckDocumentShape,
	richTextLength,
	slide,
	trackProperty,
} from "./document";
import { LIMITS } from "./primitives";
import { isParentElement, slideKeyframes, walkElements } from "./queries";

export interface Diagnostic {
	code: string;
	severity: "error" | "warning" | "note";
	slideId?: string;
	elementId?: string;
	path: string;
	property?: string;
	received?: string;
	expected?: string;
	suggestion?: string;
	message: string;
}

export class DeckValidationError extends Error {
	constructor(public readonly diagnostics: Diagnostic[]) {
		super(
			`Deck validation failed: ${diagnostics.map((d) => `${d.path}: ${d.message}`).join("; ")}`,
		);
		this.name = "DeckValidationError";
	}
}

/** An error diagnostic, about a slide or one of its elements when their ids are given. */
const graphError = (
	code: string,
	path: string,
	message: string,
	slideId?: string,
	elementId?: string,
): Diagnostic => ({
	code,
	severity: "error",
	...(slideId === undefined ? {} : { slideId }),
	...(elementId === undefined ? {} : { elementId }),
	path,
	message,
});

function zodDiagnostics(error: z.ZodError, base: string): Diagnostic[] {
	return error.issues.map((issue) => ({
		code:
			// Refinements name their own code (see `issue` in document.ts).
			issue.code === "custom" && typeof issue.params?.code === "string"
				? issue.params.code
				: issue.code === "invalid_type"
					? "INVALID_TYPE"
					: issue.code === "too_big" || issue.code === "too_small"
						? "OUT_OF_RANGE"
						: "INVALID_VALUE",
		severity: "error",
		path: [base, ...issue.path.map(String)].filter(Boolean).join("."),
		message: issue.message,
	}));
}

/**
 * Graph invariants for one slide (§3.3): single reachability via rootIds/childIds,
 * no cycles, no orphans, nesting depth, element count, text/table caps, group layout.
 */
export function validateSlideGraph(
	s: Slide,
	out: Diagnostic[],
): { elementCount: number; cellCount: number } {
	const ids = Object.keys(s.elements);
	for (const id of ids) {
		if (s.elements[id]!.id !== id) {
			out.push(
				graphError(
					"ID_MISMATCH",
					`slides.${s.id}.elements.${id}`,
					"element key must equal element.id",
					s.id,
					id,
				),
			);
		}
	}
	if (ids.length > LIMITS.elementsPerSlide) {
		out.push(
			graphError(
				"LIMIT",
				`slides.${s.id}.elements`,
				`more than ${LIMITS.elementsPerSlide} elements on a slide`,
				s.id,
			),
		);
	}
	const seen = new Map<string, string | null>(); // id -> parent
	let cellCount = 0;
	const visit = (
		id: string,
		parent: string | null,
		depth: number,
		parentKind: "slide" | "free" | "flow",
	) => {
		const el = s.elements[id];
		if (!el) {
			out.push(
				graphError(
					"MISSING_CHILD",
					`slides.${s.id}.${parent ?? "rootIds"}`,
					`child ${id} does not exist`,
					s.id,
					id,
				),
			);
			return;
		}
		if (seen.has(id)) {
			out.push(
				graphError(
					"DUPLICATE_REFERENCE",
					`slides.${s.id}.elements.${id}`,
					"element is referenced more than once (cycle or duplicate)",
					s.id,
					id,
				),
			);
			return;
		}
		seen.set(id, parent);
		if (depth > LIMITS.nestingDepth) {
			out.push(
				graphError(
					"LIMIT",
					`slides.${s.id}.elements.${id}`,
					`nesting deeper than ${LIMITS.nestingDepth}`,
					s.id,
					id,
				),
			);
		}
		if (parentKind === "free" && el.placement.kind !== "absolute") {
			out.push(
				graphError(
					"INVALID_PLACEMENT",
					`slides.${s.id}.elements.${id}.placement`,
					"free layout allows only absolute children",
					s.id,
					id,
				),
			);
		}
		if (el.type === "text" && richTextLength(el.text) > LIMITS.textChars) {
			out.push(
				graphError(
					"LIMIT",
					`slides.${s.id}.elements.${id}.text`,
					`text exceeds ${LIMITS.textChars} characters`,
					s.id,
					id,
				),
			);
		}
		if (el.type === "table") {
			const cols = el.columnWidths.length;
			for (const row of el.rows) {
				if (row.cells.length !== cols) {
					out.push(
						graphError(
							"TABLE_NOT_RECTANGULAR",
							`slides.${s.id}.elements.${id}.rows.${row.id}`,
							`row has ${row.cells.length} cells, expected ${cols}`,
							s.id,
							id,
						),
					);
				}
				cellCount += row.cells.length;
			}
		}
		if (isParentElement(el)) {
			const kind = el.layout.kind === "free" ? "free" : "flow";
			for (const childId of el.childIds) visit(childId, id, depth + 1, kind);
		}
	};
	const rootKind = s.layout.kind === "free" ? "free" : "flow";
	for (const id of s.rootIds) visit(id, null, 1, rootKind);
	for (const id of ids) {
		if (!seen.has(id)) {
			out.push(
				graphError(
					"ORPHAN",
					`slides.${s.id}.elements.${id}`,
					"element is not reachable from rootIds",
					s.id,
					id,
				),
			);
		}
	}
	const motionKeys = new Map<string, string>();
	for (const id of ids) {
		const key = s.elements[id]!.motionKey;
		if (!key) continue;
		const prev = motionKeys.get(key);
		if (prev)
			out.push(
				graphError(
					"DUPLICATE_MOTION_KEY",
					`slides.${s.id}.elements.${id}.motionKey`,
					`motionKey "${key}" also used by ${prev}`,
					s.id,
					id,
				),
			);
		motionKeys.set(key, id);
	}
	for (const id of ids) {
		const phases = new Set<string>();
		for (const b of s.elements[id]!.builds) {
			if (phases.has(b.phase))
				out.push(
					graphError(
						"DUPLICATE_BUILD_PHASE",
						`slides.${s.id}.elements.${id}.builds`,
						`more than one ${b.phase} build`,
						s.id,
						id,
					),
				);
			phases.add(b.phase);
		}
	}
	// Per-clip structure (times, ranges, duplicate tracks/orders) is checked by the schema.
	if (slideKeyframes(s) > LIMITS.keyframesPerSlide)
		out.push(
			graphError(
				"LIMIT",
				`slides.${s.id}.elements`,
				`more than ${LIMITS.keyframesPerSlide} keyframes on a slide`,
				s.id,
			),
		);
	return { elementCount: ids.length, cellCount };
}

export function validateDocumentGraph(
	doc: DeckDocument,
	out: Diagnostic[],
	changedSlideIds?: ReadonlySet<string>,
): void {
	const slideIds = Object.keys(doc.slides);
	for (const id of slideIds) {
		if (doc.slides[id]!.id !== id)
			out.push(
				graphError("ID_MISMATCH", `slides.${id}`, "slide key must equal slide.id", id),
			);
	}
	const order = new Set(doc.slideOrder);
	if (order.size !== doc.slideOrder.length)
		out.push(
			graphError("DUPLICATE_SLIDE_ORDER", "slideOrder", "slideOrder contains duplicates"),
		);
	for (const id of doc.slideOrder)
		if (!doc.slides[id])
			out.push(graphError("MISSING_SLIDE", "slideOrder", `slide ${id} is not defined`, id));
	for (const id of slideIds)
		if (!order.has(id))
			out.push(
				graphError(
					"UNLISTED_SLIDE",
					"slideOrder",
					`slide ${id} is missing from slideOrder`,
					id,
				),
			);
	if (slideIds.length > LIMITS.slidesPerDeck)
		out.push(graphError("LIMIT", "slides", `more than ${LIMITS.slidesPerDeck} slides`));

	const allElementIds = new Set<string>();
	let total = 0;
	let cells = 0;
	for (const id of slideIds) {
		const s = doc.slides[id]!;
		if (!changedSlideIds || changedSlideIds.has(id)) {
			const r = validateSlideGraph(s, out);
			total += r.elementCount;
			cells += r.cellCount;
		} else {
			const els = Object.values(s.elements);
			total += els.length;
			for (const el of els) {
				if (el.type === "table") {
					for (const row of el.rows) cells += row.cells.length;
				}
			}
		}
		for (const eid of Object.keys(s.elements)) {
			if (allElementIds.has(eid))
				out.push(
					graphError(
						"DUPLICATE_ID",
						`slides.${id}.elements.${eid}`,
						"element id reused across slides",
						id,
						eid,
					),
				);
			allElementIds.add(eid);
		}
	}
	if (total > LIMITS.elementsPerDeck)
		out.push(
			graphError("LIMIT", "slides", `more than ${LIMITS.elementsPerDeck} elements in deck`),
		);
	if (cells > LIMITS.tableCellsPerDeck)
		out.push(
			graphError(
				"LIMIT",
				"slides",
				`more than ${LIMITS.tableCellsPerDeck} table cells in deck`,
			),
		);

	if (doc.thumbnailSlideId !== null) {
		const t = doc.slides[doc.thumbnailSlideId];
		if (!t || t.status !== "ready")
			out.push(
				graphError(
					"INVALID_THUMBNAIL",
					"thumbnailSlideId",
					"thumbnailSlideId must reference a ready slide",
				),
			);
	}
	const starts = new Set<string>();
	let lastIndex = -1;
	for (const sec of doc.sections) {
		const idx = doc.slideOrder.indexOf(sec.startSlideId);
		if (idx < 0)
			out.push(
				graphError(
					"INVALID_SECTION",
					`sections.${sec.id}`,
					"section start must be an ordered slide",
				),
			);
		if (starts.has(sec.startSlideId))
			out.push(
				graphError(
					"DUPLICATE_SECTION_START",
					`sections.${sec.id}`,
					"two sections start at the same slide",
				),
			);
		if (idx >= 0 && idx < lastIndex)
			out.push(
				graphError(
					"SECTION_ORDER",
					`sections.${sec.id}`,
					"sections must be sorted by start position",
				),
			);
		starts.add(sec.startSlideId);
		lastIndex = Math.max(lastIndex, idx);
	}
	const faceIds = new Set(doc.faces.map((f) => f.fontId));
	if (faceIds.size !== doc.faces.length)
		out.push(graphError("DUPLICATE_FONT", "faces", "duplicate fontId in faces"));
	for (const [token, fontId] of Object.entries(doc.theme.fonts)) {
		if (!faceIds.has(fontId))
			out.push(
				graphError(
					"UNKNOWN_FONT",
					`theme.fonts.${token}`,
					`fontId ${fontId} is not registered in faces`,
				),
			);
	}
}

const deckMetadataShape = deckDocumentShape.omit({ slides: true });

/** Full schema parse plus graph invariants. Throws DeckValidationError on any error. */
export function parseDeckDocument(input: unknown): DeckDocument {
	const result = deckDocumentShape.safeParse(input);
	if (!result.success) throw new DeckValidationError(zodDiagnostics(result.error, ""));
	const diagnostics: Diagnostic[] = [];
	validateDocumentGraph(result.data, diagnostics);
	if (diagnostics.some((d) => d.severity === "error")) throw new DeckValidationError(diagnostics);
	return result.data;
}

/**
 * Validates a document produced by `applyOps` from an already-valid base document:
 * re-parses deck metadata and only the touched slides, while still checking every
 * deck-wide graph invariant (slide order, cross-slide element IDs, total caps, sections,
 * thumbnail and fonts).
 */
export function parseDeckDocumentIncremental(
	input: DeckDocument,
	changedSlideIds: ReadonlySet<string>,
): DeckDocument {
	const { slides: rawSlides, ...rest } = input;
	const meta = deckMetadataShape.safeParse(rest);
	if (!meta.success) throw new DeckValidationError(zodDiagnostics(meta.error, ""));
	const slidesOut: Record<string, Slide> = { ...rawSlides };
	const diagnostics: Diagnostic[] = [];
	for (const id of changedSlideIds) {
		const raw = rawSlides[id];
		if (!raw) continue;
		const parsed = slide.safeParse(raw);
		if (!parsed.success) {
			diagnostics.push(...zodDiagnostics(parsed.error, `slides.${id}`));
		} else {
			slidesOut[id] = parsed.data;
		}
	}
	if (diagnostics.length) throw new DeckValidationError(diagnostics);
	const doc: DeckDocument = { ...meta.data, slides: slidesOut };
	validateDocumentGraph(doc, diagnostics, changedSlideIds);
	if (diagnostics.some((d) => d.severity === "error")) throw new DeckValidationError(diagnostics);
	return doc;
}

export function parseSlide(input: unknown): Slide {
	const result = slide.safeParse(input);
	if (!result.success) throw new DeckValidationError(zodDiagnostics(result.error, "slide"));
	const diagnostics: Diagnostic[] = [];
	validateSlideGraph(result.data, diagnostics);
	if (diagnostics.some((d) => d.severity === "error")) throw new DeckValidationError(diagnostics);
	return result.data;
}

/**
 * Array-length caps checked before the schema, which validates every item of an over-long
 * array before rejecting its length: one LIMIT per oversized array, without descending into
 * it, so validation work and diagnostics stay bounded by 8 clips × 5 tracks. Within the caps
 * this finds nothing and the schema reports exactly as before.
 */
function clipListLimits(input: unknown): Diagnostic[] {
	const out: Diagnostic[] = [];
	const limit = (path: string, message: string) => out.push(graphError("LIMIT", path, message));
	const items = (v: unknown, key: string): unknown[] | undefined => {
		const field = v && typeof v === "object" ? (v as Record<string, unknown>)[key] : undefined;
		return Array.isArray(field) ? field : undefined;
	};
	if (!Array.isArray(input)) return out;
	if (input.length > LIMITS.clipsPerElement) {
		limit("", `more than ${LIMITS.clipsPerElement} clips on an element`);
		return out;
	}
	const maxTracks = trackProperty.options.length;
	input.forEach((c, i) => {
		const tracks = items(c, "tracks");
		if (!tracks) return;
		if (tracks.length > maxTracks)
			return limit(`${i}.tracks`, `more than ${maxTracks} tracks in a clip`);
		tracks.forEach((t, j) => {
			if ((items(t, "keyframes")?.length ?? 0) > LIMITS.keyframesPerTrack)
				limit(
					`${i}.tracks.${j}.keyframes`,
					`more than ${LIMITS.keyframesPerTrack} keyframes in a track`,
				);
		});
	});
	return out;
}

/**
 * Parses one element's clip list (e.g. a `data-clips` attribute) into coded diagnostics:
 * KEYFRAME_ORDER, OUT_OF_RANGE, DUPLICATE_TRACK, DUPLICATE_KEYFRAME_ID, DUPLICATE_CLIP_ORDER
 * and the generic schema codes. Paths are relative to the list (`0.tracks.1.keyframes.2`).
 */
export function parseClipList(
	input: unknown,
): { ok: true; clips: Clip[] } | { ok: false; diagnostics: Diagnostic[] } {
	const limits = clipListLimits(input);
	if (limits.length) return { ok: false, diagnostics: limits };
	const result = clipList.safeParse(input);
	return result.success
		? { ok: true, clips: result.data }
		: { ok: false, diagnostics: zodDiagnostics(result.error, "") };
}

export function listElementsInPaintOrder(s: Slide): Element[] {
	const out: Element[] = [];
	walkElements(s, s.rootIds, (el) => {
		out.push(el);
	});
	return out;
}
