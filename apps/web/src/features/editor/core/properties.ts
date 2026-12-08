import {
	type Border,
	type DeckOp,
	type Element,
	type ElementOf,
	type Fill,
	type Sketch,
	type Style,
	type Transition,
	type TypedElementChanges,
	type Typography,
	border,
	connectorElement,
	sketch,
	transition,
	typography,
} from "@slides/deck-model";
import { type ConnectorHead, DEFAULT_BORDER } from "./elements";

/**
 * How each element property is written to the document, for the inspector and the floating
 * selection toolbar. Each function turns "these elements + this new value" into `element.set`
 * ops; callers pass only unlocked elements (`editableElements`), so a locked element is never
 * restyled. Labels, undo labels and gesture groups below are shared, so the same edit reads
 * and undoes the same way on both surfaces.
 */

type BorderStyle = Border["style"];
export type TextAlign = Typography["align"];
export type TransitionKind = Transition["kind"];

/** Option lists in schema order; a surface too small for one shows a subset, never other values. */
export const BORDER_STYLES = border.shape.style.options;
export const SKETCHES = sketch.options;
export const CONNECTOR_HEADS = connectorElement.shape.headStart.options;
export const TEXT_ALIGNS = typography.shape.align.options;
export const TRANSITION_KINDS = transition.shape.kind.options;

/** Theme color tokens offered as swatches across the floating toolbar and inspector. */
export const THEME_SWATCHES = [
	"foreground",
	"muted",
	"accent",
	"accentForeground",
	"surface",
	"background",
	"border",
] as const;

export const BORDER_STYLE_LABELS: Record<BorderStyle, string> = {
	solid: "Solid",
	dashed: "Dashed",
	dotted: "Dotted",
};

export const SKETCH_LABELS: Record<Sketch, string> = {
	architect: "Architect (clean)",
	artist: "Artist",
	cartoonist: "Cartoonist",
};

export const HEAD_LABELS: Record<ConnectorHead, string> = {
	none: "None",
	open: "Open",
	filled: "Filled",
};

export const HEAD_FIELDS = [
	{ key: "headStart", label: "Start arrowhead" },
	{ key: "headEnd", label: "End arrowhead" },
] as const;

/**
 * The control label of each property both surfaces edit; it is also the undo label. `group`
 * joins one continuous gesture (a custom colour drag) into one undo step.
 */
export const PROPERTY = {
	font: { label: "Font family" },
	textColor: { label: "Text color", group: "text-color" },
	textAlign: { label: "Text alignment" },
	fillColor: { label: "Fill color", group: "fill-color" },
	strokeColor: { label: "Stroke color", group: "stroke-color" },
	strokeWidth: { label: "Stroke width" },
	strokeStyle: { label: "Stroke style" },
	sketch: { label: "Sloppiness" },
	heads: { label: "Arrowhead" },
} as const;

/** One `element.set` per element that `changes` returns something for. */
export function setOps(
	slideId: string,
	elements: readonly Element[],
	changes: (el: Element) => TypedElementChanges | null,
): DeckOp[] {
	return elements.flatMap((el) => {
		const c = changes(el);
		return c ? [{ type: "element.set" as const, slideId, elementId: el.id, changes: c }] : [];
	});
}

/** Style is stored whole, so a patch is merged into each element's own style. */
function styleOps(
	slideId: string,
	elements: readonly Element[],
	patch: (el: Element) => Partial<Style>,
): DeckOp[] {
	return setOps(slideId, elements, (el) => ({
		type: el.type,
		style: { ...el.style, ...patch(el) },
	}));
}

/** Patches the typography of the text elements; other elements are left alone. */
export function typographyOps(
	slideId: string,
	elements: readonly Element[],
	patch: Partial<Typography>,
): DeckOp[] {
	return setOps(slideId, elements, (el) =>
		el.type === "text" ? { type: el.type, typography: { ...el.typography, ...patch } } : null,
	);
}

export function opacityOps(
	slideId: string,
	elements: readonly Element[],
	opacity: number,
): DeckOp[] {
	return styleOps(slideId, elements, () => ({ opacity }));
}

export function fillOps(slideId: string, elements: readonly Element[], fill: Fill): DeckOp[] {
	return styleOps(slideId, elements, () => ({ fill }));
}

/**
 * Patches each element's border, or removes it with `null`. An element without a border starts
 * from the theme-following default stroke, so it changes with the deck theme.
 */
export function borderOps(
	slideId: string,
	elements: readonly Element[],
	patch: Partial<Border> | null,
): DeckOp[] {
	return styleOps(slideId, elements, (el) => ({
		border: patch === null ? null : { ...(el.style.border ?? DEFAULT_BORDER), ...patch },
	}));
}

/** One radius for all four corners. */
export function radiusOps(slideId: string, elements: readonly Element[], radius: number): DeckOp[] {
	return styleOps(slideId, elements, () => ({
		radius: { topLeft: radius, topRight: radius, bottomRight: radius, bottomLeft: radius },
	}));
}

/** Sets the arrowheads of the connectors; other elements are left alone. */
export function headOps(
	slideId: string,
	elements: readonly Element[],
	heads: Partial<Pick<ElementOf<"connector">, "headStart" | "headEnd">>,
): DeckOp[] {
	return setOps(slideId, elements, (el) =>
		el.type === "connector" ? { type: el.type, ...heads } : null,
	);
}

/** Sets the sloppiness of the connectors; other elements are left alone. */
export function sketchOps(slideId: string, elements: readonly Element[], value: Sketch): DeckOp[] {
	return setOps(slideId, elements, (el) =>
		el.type === "connector" ? { type: el.type, sketch: value } : null,
	);
}
