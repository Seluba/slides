import { parseFragment } from "parse5";
import {
	type BackgroundImage,
	type DeckDocument,
	type Element,
	type Slide,
	type Transition,
	transition as transitionSchema,
} from "../../document";
import { defaultInsets } from "../../defaults";
import { type Fill, type Insets, type Layout, LIMITS } from "../../primitives";
import type { Diagnostic } from "../../validation";
import { listElementsInPaintOrder, parseSlide } from "../../validation";
import { slideMotion } from "../../motion";
import { type Declaration, parseDeclarations } from "../css";
import { HTML_DEFAULTS, HTML_FORMAT } from "../format";
import { bindFill, parseBindingsRaw, rejectClips } from "./bindings";
import {
	ALLOWED_ATTRS,
	type PElement,
	attr,
	checkAttrs,
	isElement,
	isText,
	textContent,
} from "./dom";
import { ParseError, fail, unsupportedProperty } from "./errors";
import { parseElementNode } from "./elements";
import type { ParserState } from "./state";
import { parseFillOrThrow, parseInsetsOrThrow, parseLayout } from "./values";

/**
 * slider-html/1 parser (§3.6). Lowers the fragment grammar to the typed Slide;
 * nothing visible is silently dropped: unknown tags/properties/units are errors
 * and the whole slide is rejected.
 *
 * Modules: `dom` (tree helpers, allow-lists), `values` (CSS values), `elements`
 * (element nodes and shared fields), `text`, `table`, `bindings` (data-bindings,
 * builds, clips). Each throws a slide-agnostic ParseError; this entry attaches the slide.
 */
export interface ParseContext {
	doc: DeckDocument;
	slideId: string;
	/**
	 * Existing slide (replacement): preserves metadata not carried in HTML, and the clips of
	 * elements whose `data-id` matches but whose HTML omits `data-clips`.
	 */
	existing?: Slide;
	/** Server-side ID allocator (defaults to crypto.randomUUID). */
	newId?: () => string;
}

export interface ParseResult {
	ok: true;
	slide: Slide;
	assignedIds: string[];
	/**
	 * Non-fatal findings: builds, clips and code steps playback ignores (see `slideMotion`),
	 * then CLIPS_DROPPED for existing animated elements whose id the HTML no longer has.
	 */
	warnings: Diagnostic[];
	/**
	 * Elements whose HTML omitted `data-clips` and kept the clips of the existing element with
	 * the same id (docs/ANIMATION-PLAN.md D2), in document order.
	 */
	preservedClips: string[];
}
export interface ParseFailure {
	ok: false;
	diagnostics: Diagnostic[];
}

const SECTION_LAYOUT_PROPERTIES = new Set([
	"display",
	"flex-direction",
	"gap",
	"align-items",
	"justify-content",
	"grid-template-columns",
	"grid-template-rows",
	"position",
]);

export function parseSlideHtml(html: string, ctx: ParseContext): ParseResult | ParseFailure {
	const newId = ctx.newId ?? (() => crypto.randomUUID());
	const assigned: string[] = [];
	const state: ParserState = {
		doc: ctx.doc,
		allocate: () => {
			const id = newId();
			assigned.push(id);
			return id;
		},
		elements: {},
		existing: ctx.existing,
		preservedClips: [],
	};
	let slide: Slide;
	try {
		slide = parseSection(state, html, ctx);
	} catch (e) {
		if (e instanceof ParseError)
			return { ok: false, diagnostics: [e.toDiagnostic(ctx.slideId)] };
		return {
			ok: false,
			diagnostics: [
				{
					code: "PARSE",
					severity: "error",
					slideId: ctx.slideId,
					path: "",
					message: (e as Error).message,
				},
			],
		};
	}
	try {
		const parsed = parseSlide(slide);
		const warnings = [...slideMotion(parsed).diagnostics, ...droppedClips(ctx, parsed)];
		return {
			ok: true,
			slide: parsed,
			assignedIds: assigned,
			warnings,
			preservedClips: state.preservedClips,
		};
	} catch (e) {
		const d = (e as { diagnostics?: Diagnostic[] }).diagnostics ?? [
			{ code: "INVALID", severity: "error", path: "", message: (e as Error).message },
		];
		return { ok: false, diagnostics: d.map((x) => ({ ...x, slideId: ctx.slideId })) };
	}
}

/**
 * Existing elements with clips whose id the rewrite no longer has (docs/ANIMATION-PLAN.md D2):
 * reattachment matches by id, so a lost or changed `data-id` drops the clips. Also fires for
 * deliberate deletions, which is why it is a warning.
 */
function droppedClips(ctx: ParseContext, parsed: Slide): Diagnostic[] {
	if (!ctx.existing) return [];
	return listElementsInPaintOrder(ctx.existing)
		.filter((el) => el.clips.length && !parsed.elements[el.id])
		.map((el): Diagnostic => ({
			code: "CLIPS_DROPPED",
			severity: "warning",
			slideId: ctx.slideId,
			elementId: el.id,
			path: `slides.${ctx.slideId}.elements.${el.id}.clips`,
			message:
				`element ${el.id} had ${el.clips.length} clip(s); they were dropped because ` +
				"no element has that data-id any more. Keeping the data-id and omitting only " +
				"data-clips would have preserved them",
		}));
}

/** The `<section>` root: slide style, element children in order, then the `<aside>` notes. */
function parseSection(s: ParserState, html: string, ctx: ParseContext): Slide {
	const fragment = parseFragment(html);
	const roots = fragment.childNodes.filter(
		(n) => isElement(n) || (isText(n) && n.value.trim() !== ""),
	);
	if (roots.length !== 1 || !isElement(roots[0]!) || roots[0]!.tagName !== "section")
		throw fail("ROOT", "", "expected exactly one <section> root");
	const section = roots[0]! as PElement;
	checkAttrs(section, ALLOWED_ATTRS.section, "section");
	rejectClips(section, "section", "the <section> root");
	if (attr(section, "data-slider-format") !== HTML_FORMAT)
		throw fail("FORMAT", "section", `missing data-slider-format="${HTML_FORMAT}"`);
	const sectionId = attr(section, "id");
	if (sectionId && sectionId !== ctx.slideId)
		throw fail(
			"ID_MISMATCH",
			"section",
			`section id ${sectionId} does not match slide ${ctx.slideId}`,
		);

	const slideStyle = parseSlideStyle(parseDeclarations(attr(section, "style") ?? ""), "section");
	const sectionBindings = parseBindingsRaw(section, "section", ["background"]);
	slideStyle.background = bindFill(slideStyle.background, sectionBindings.background);
	let aside: PElement | null = null;
	const childElements: PElement[] = [];
	for (const n of section.childNodes) {
		if (isText(n)) {
			if (n.value.trim())
				throw fail(
					"TEXT_OUTSIDE_ELEMENT",
					"section",
					"loose text inside <section>; wrap it in a text element",
				);
			continue;
		}
		if (!isElement(n)) continue;
		if (n.tagName === "aside") {
			if (aside) throw fail("ASIDE", "section", "only one <aside> allowed");
			aside = n;
			continue;
		}
		if (aside) throw fail("ASIDE", "section", "<aside> must be the last child");
		childElements.push(n);
	}
	if (!aside)
		throw fail(
			"ASIDE",
			"section",
			"missing <aside> notes element (use an empty <aside></aside> to clear notes)",
		);
	const notes = textContent(aside).trim();
	if (notes.length > LIMITS.notesChars)
		throw fail(
			"LIMIT",
			"section > aside",
			`notes exceed ${LIMITS.notesChars.toLocaleString("en-US")} characters`,
		);

	const rootIds: string[] = [];
	for (const child of childElements)
		rootIds.push(parseElementNode(s, child, "section", slideStyle.layout.kind).id);
	const transitionKinds = transitionSchema.shape.kind.options;
	const transitionKind = (attr(section, "data-transition") ?? "none") as Transition["kind"];
	if (!transitionKinds.includes(transitionKind))
		throw fail(
			"INVALID_VALUE",
			"section@data-transition",
			`unknown transition ${transitionKind}`,
			{
				expected: transitionKinds.filter((k) => k !== "none").join("|"),
			},
		);
	const transitionMs = attr(section, "data-transition-ms");
	const transition: Transition = {
		kind: transitionKind,
		durationMs:
			transitionKind === "none"
				? 0
				: transitionMs !== undefined
					? Number(transitionMs)
					: HTML_DEFAULTS.transitionDurationMs,
	};
	let backgroundImage: BackgroundImage | null = null;
	const bgRaw = attr(section, "data-background-image");
	if (bgRaw) {
		try {
			// Shape is checked by the slide schema after parsing.
			backgroundImage = JSON.parse(bgRaw) as BackgroundImage;
		} catch {
			throw fail(
				"INVALID_VALUE",
				"section@data-background-image",
				"data-background-image must be JSON",
			);
		}
	}
	const existing = ctx.existing;
	const elements: Record<string, Element> = s.elements;
	return {
		id: ctx.slideId,
		title: existing?.title ?? "",
		notes,
		sources: existing?.sources ?? [],
		status: "ready",
		skipped: existing?.skipped ?? false,
		background: slideStyle.background,
		backgroundImage,
		layout: slideStyle.layout,
		padding: slideStyle.padding,
		rootIds,
		elements,
		transition,
	};
}

/** Section style: background, padding and the root layout (flex by default); nothing else. */
function parseSlideStyle(
	decls: Declaration[],
	path: string,
): { background: Fill; layout: Layout; padding: Insets } {
	const rest: Declaration[] = [];
	let background: Fill = { kind: "none" };
	let padding: Insets = defaultInsets;
	const layoutDecls: Declaration[] = [];
	for (const d of decls) {
		if (d.property === "background" || d.property === "background-color")
			background = parseFillOrThrow(d.value, `${path}:${d.property}`);
		else if (d.property === "padding") padding = parseInsetsOrThrow(d.value, `${path}:padding`);
		else if (SECTION_LAYOUT_PROPERTIES.has(d.property)) layoutDecls.push(d);
		else rest.push(d);
	}
	if (rest.length) throw unsupportedProperty(rest[0]!, path);
	const layout = parseLayout(layoutDecls, path, "flex");
	if (background.kind === "none") background = { kind: "solid", color: { value: "#ffffff" } };
	return { background, layout, padding };
}
