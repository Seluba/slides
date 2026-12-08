import {
	type Border,
	type DeckOp,
	type Element,
	type ElementOf,
	type Fill,
	type Frame,
	type RichText,
	type ShapeKind,
	type Slide,
	type SlideIconName,
	type TableCell,
	type TableRow,
	type TypedElementChanges,
	type VideoSource,
	childIdsOf,
	defaultInsets,
	defaultStyle,
	defaultTypography,
	isParentElement,
	walkElements,
} from "@slides/deck-model";

const uuid = () => crypto.randomUUID();

/**
 * Two decimals, as frames and connector endpoints are stored. Not deck-model's `round`, whose
 * `n / 0.01 * 0.01` leaves float noise (0.5700000000000001) that would reach saved documents.
 */
export const round2 = (n: number) => Math.round(n * 100) / 100;

export type PinnedElement = Element & {
	placement: Extract<Element["placement"], { kind: "absolute" }>;
};
/** Pinned (absolutely placed) elements have a frame; flow-placed ones are laid out by their parent. */
export const isPinned = (el: Element): el is PinnedElement => el.placement.kind === "absolute";

/** What a new text box says; the text editor selects it whole so typing replaces it. */
export const TEXT_PLACEHOLDER = "Text";

const DEFAULT_STROKE_COLOR = { token: "foreground", fallback: "#111113" };
const DEFAULT_FILL_COLOR = { token: "accent", fallback: "#2563eb" };

/** The stroke a new line or connector gets, and the one every surface starts a border from. */
export const DEFAULT_BORDER: Border = { width: 4, color: DEFAULT_STROKE_COLOR, style: "solid" };

/** The fill of a new shape, and the one every surface turns a fill on with. */
export const DEFAULT_FILL: Fill = { kind: "solid", color: DEFAULT_FILL_COLOR };

/** The fields every new element starts with: a fresh id, pinned at `frame`, shown and still. */
const newElementBase = (frame: Frame, name = "") => ({
	id: uuid(),
	name,
	placement: { kind: "absolute" as const, frame },
	locked: false,
	visible: true,
	builds: [],
	clips: [],
});

/** Factories for newly inserted elements; all start pinned (absolute) on the slide. */
export function newTextElement(frame: Frame): Element {
	return {
		...newElementBase(frame),
		type: "text",
		style: defaultStyle,
		text: {
			paragraphs: [{ id: uuid(), tag: "p", runs: [{ text: TEXT_PLACEHOLDER, marks: {} }] }],
		},
		typography: defaultTypography(32, 400),
		padding: defaultInsets,
		fit: "none",
	};
}

export function newShapeElement(frame: Frame, shape: ShapeKind): Element {
	return {
		...newElementBase(frame),
		type: "shape",
		style: {
			...defaultStyle,
			fill: shape === "line" ? { kind: "none" } : DEFAULT_FILL,
			border: shape === "line" ? DEFAULT_BORDER : null,
			radius:
				shape === "rounded"
					? { topLeft: 24, topRight: 24, bottomRight: 24, bottomLeft: 24 }
					: defaultStyle.radius,
		},
		shape,
	};
}

type ConnectorElement = ElementOf<"connector">;
export type ConnectorHead = ConnectorElement["headStart"];
export type Point = { x: number; y: number };

/**
 * A connector from `a` to `b` in slide coordinates (an arrow by default, a line without heads).
 * Lines and arrows are both connectors: a straight connector with no heads is a "line", one
 * with a head an "arrow". Both are drawn point to point, so their frame is the endpoints'
 * bounding box and the endpoints are stored relative to it (`connectorGeometry`).
 */
export function newConnectorBetween(
	a: Point,
	b: Point,
	heads: { start: ConnectorHead; end: ConnectorHead } = { start: "none", end: "filled" },
): ConnectorElement {
	const g = connectorGeometry(a, b);
	return {
		...newElementBase(g.frame),
		type: "connector",
		style: {
			...defaultStyle,
			border: DEFAULT_BORDER,
		},
		x1: g.x1,
		y1: g.y1,
		x2: g.x2,
		y2: g.y2,
		route: "straight",
		headStart: heads.start,
		headEnd: heads.end,
		// Hand-drawn by default (Excalidraw's "artist" sloppiness); Architect in Properties cleans it.
		sketch: "artist",
	};
}

/**
 * Frame and local endpoints for a connector between two slide points. The frame is the
 * endpoints' bounding box; a horizontal or vertical line keeps a 1px-thin frame (the model
 * needs positive dimensions) and the stroke is drawn with `overflow: visible`.
 */
export function connectorGeometry(
	a: Point,
	b: Point,
): { frame: Frame; x1: number; y1: number; x2: number; y2: number } {
	const x = Math.min(a.x, b.x);
	const y = Math.min(a.y, b.y);
	const width = Math.max(1, Math.abs(b.x - a.x));
	const height = Math.max(1, Math.abs(b.y - a.y));
	return {
		frame: {
			x: round2(x),
			y: round2(y),
			width: round2(width),
			height: round2(height),
			rotation: 0,
		},
		x1: round2(a.x - x),
		y1: round2(a.y - y),
		x2: round2(b.x - x),
		y2: round2(b.y - y),
	};
}

/** Slide-space endpoints of a pinned connector (the frame's rotation is ignored: connectors do not rotate). */
export function connectorEndpoints(el: ConnectorElement): { a: Point; b: Point } | null {
	if (el.placement.kind !== "absolute") return null;
	const f = el.placement.frame;
	return {
		a: { x: f.x + el.x1, y: f.y + el.y1 },
		b: { x: f.x + el.x2, y: f.y + el.y2 },
	};
}

/** Changes that move a connector's endpoints to new slide points, refitting its frame. */
export function connectorEndpointChanges(a: Point, b: Point): TypedElementChanges {
	const g = connectorGeometry(a, b);
	return {
		type: "connector",
		placement: { kind: "absolute", frame: g.frame },
		x1: g.x1,
		y1: g.y1,
		x2: g.x2,
		y2: g.y2,
	};
}

/**
 * Changes for a connector whose frame was moved or resized by the transform handles or the
 * inspector: the endpoints scale with the frame so the stroke keeps spanning it.
 */
export function connectorFrameChanges(el: ConnectorElement, frame: Frame): TypedElementChanges {
	if (el.placement.kind !== "absolute")
		return { type: "connector", placement: { kind: "absolute", frame } };
	const prev = el.placement.frame;
	const sx = prev.width > 0 ? frame.width / prev.width : 1;
	const sy = prev.height > 0 ? frame.height / prev.height : 1;
	return {
		type: "connector",
		placement: { kind: "absolute", frame: { ...frame, rotation: 0 } },
		x1: round2(el.x1 * sx),
		y1: round2(el.y1 * sy),
		x2: round2(el.x2 * sx),
		y2: round2(el.y2 * sy),
	};
}

/**
 * Changes that give an element a new frame: a connector's endpoints scale with it
 * (`connectorFrameChanges`), anything else is simply placed there.
 */
export function frameChanges(el: Element, frame: Frame): TypedElementChanges {
	return el.type === "connector"
		? connectorFrameChanges(el, frame)
		: { type: el.type, placement: { kind: "absolute", frame } };
}

/** Snaps the vector `a→b` to the nearest 15° (Shift while drawing or dragging an endpoint). */
export function constrainAngle(a: Point, b: Point): Point {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const len = Math.hypot(dx, dy);
	if (len === 0) return b;
	const step = Math.PI / 12;
	const angle = Math.round(Math.atan2(dy, dx) / step) * step;
	return { x: a.x + Math.cos(angle) * len, y: a.y + Math.sin(angle) * len };
}

export function newImageElement(frame: Frame, assetId: string, alt: string): Element {
	return {
		...newElementBase(frame, alt),
		type: "image",
		style: defaultStyle,
		assetId,
		fit: "cover",
		focalPoint: { x: 0.5, y: 0.5 },
		alt,
	};
}

export function plainText(text: RichText): string {
	return text.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n");
}

export function newVideoElement(frame: Frame, source: VideoSource, alt: string): Element {
	return {
		...newElementBase(frame, alt),
		type: "video",
		style: defaultStyle,
		source,
		fit: "contain",
		alt,
	};
}

const SAMPLE_CODE = `function fibonacci(n: number): number {
  if (n < 2) return n;
  return fibonacci(n - 1) + fibonacci(n - 2);
}

console.log(fibonacci(10));`;

/** A code block whose height fits its lines (at least the given frame's). */
export function newCodeElement(frame: Frame, code = SAMPLE_CODE): Element {
	const fontSize = 32;
	const lineHeight = 1.5;
	const padding = { top: 40, right: 48, bottom: 40, left: 48 };
	const lines = code.split("\n").length;
	const height = Math.round(lines * fontSize * lineHeight + padding.top + padding.bottom);
	return {
		...newElementBase({ ...frame, height: Math.max(frame.height, height) }),
		type: "code",
		style: {
			...defaultStyle,
			radius: { topLeft: 16, topRight: 16, bottomRight: 16, bottomLeft: 16 },
		},
		code,
		language: "typescript",
		theme: "github-dark",
		fontSize,
		lineHeight,
		padding,
		lineNumbers: true,
		whitespace: false,
		highlights: [],
		steps: [],
	};
}

export function newIconElement(
	frame: Frame,
	iconName: SlideIconName = "sparkles",
): ElementOf<"icon"> {
	return {
		...newElementBase(frame),
		type: "icon",
		style: {
			...defaultStyle,
			fill: DEFAULT_FILL,
		},
		iconName,
		strokeWidth: 2,
	};
}

/** Creates a single table cell with theme-bound borders and typography. */
export function newTableCell(text: string, header: boolean): TableCell {
	return {
		id: uuid(),
		text: {
			paragraphs: [{ id: uuid(), tag: "p", runs: [{ text, marks: {} }] }],
		},
		typography: {
			...defaultTypography(header ? 24 : 22, header ? 600 : 400),
			color: { token: "foreground", fallback: "#111113" },
		},
		padding: { top: 14, right: 18, bottom: 14, left: 18 },
		fill: header
			? { kind: "solid", color: { token: "surface", fallback: "#f4f4f6" } }
			: { kind: "none" },
		border: { width: 1, color: { token: "border", fallback: "#e4e4e7" }, style: "solid" },
		header,
	};
}

/** Creates a clean, theme-bound table ready for immediate cell editing. */
export function newTableElement(frame: Frame, rowCount = 3, colCount = 3): ElementOf<"table"> {
	const columnWidths = Array.from({ length: colCount }, () => round2(1 / colCount));
	const rows: TableRow[] = Array.from({ length: rowCount }, (_, r) => ({
		id: uuid(),
		fill: { kind: "none" },
		cells: Array.from({ length: colCount }, (_, c) =>
			newTableCell(r === 0 ? `Header ${c + 1}` : "", r === 0),
		),
	}));
	return {
		...newElementBase(frame),
		type: "table",
		style: defaultStyle,
		columnWidths,
		rows,
	};
}

export function elementLabel(el: Element): string {
	if (el.name) return el.name;
	switch (el.type) {
		case "text":
			return plainText(el.text).slice(0, 40) || "Text";
		case "shape":
			return el.shape === "line" ? "Line" : el.shape[0]!.toUpperCase() + el.shape.slice(1);
		case "container":
			return "Container";
		case "group":
			return "Group";
		case "connector":
			return el.headStart === "none" && el.headEnd === "none" ? "Line" : "Arrow";
		case "icon":
			return `Icon ${el.iconName}`;
		case "image":
			return el.alt || "Image";
		case "video":
			return el.alt || "Video";
		case "svg":
			return el.alt || "Graphic";
		case "table":
			return "Table";
		case "code":
			return "Code";
		case "diagram":
			return "Diagram";
	}
}

type ElementClone = { element: Element; children: Element[] };

/**
 * Copies elements with fresh IDs for duplicate/paste; offsets the copied roots' absolute frames.
 * `children` holds each copy's descendants, parents before their children.
 */
export function cloneElementsForInsert(
	slide: Slide,
	ids: string[],
	offset: { x: number; y: number },
): ElementClone[] {
	const out: ElementClone[] = [];
	for (const id of ids) {
		const el = slide.elements[id];
		if (!el) continue;
		const idMap = new Map<string, string>();
		walkElements(slide, [id], (e) => {
			idMap.set(e.id, uuid());
		});
		const remap = (e: Element, root: boolean): Element => {
			const copy = structuredClone(e) as Element;
			copy.id = idMap.get(e.id)!;
			delete copy.motionKey;
			if (copy.type === "text")
				copy.text.paragraphs = copy.text.paragraphs.map((p) => ({ ...p, id: uuid() }));
			if (copy.type === "table")
				copy.rows = copy.rows.map((r) => ({
					...r,
					id: uuid(),
					cells: r.cells.map((c) => ({
						...c,
						id: uuid(),
						text: { paragraphs: c.text.paragraphs.map((p) => ({ ...p, id: uuid() })) },
					})),
				}));
			if (isParentElement(copy)) copy.childIds = copy.childIds.map((c) => idMap.get(c)!);
			if (root && copy.placement.kind === "absolute")
				copy.placement = {
					kind: "absolute",
					frame: {
						...copy.placement.frame,
						x: copy.placement.frame.x + offset.x,
						y: copy.placement.frame.y + offset.y,
					},
				};
			return copy;
		};
		const children: Element[] = [];
		walkElements(slide, childIdsOf(el), (child) => {
			children.push(remap(child, false));
		});
		out.push({ element: remap(el, true), children });
	}
	return out;
}

/**
 * The `element.insert` ops that put clones on `slideId`: each root at the top of the slide,
 * then its descendants under their copied parents. A parent is inserted empty, because its
 * children arrive through their own inserts.
 */
export function insertOpsForClones(slideId: string, clones: ElementClone[]): DeckOp[] {
	const ops: DeckOp[] = [];
	const withoutChildren = (el: Element) => (isParentElement(el) ? { ...el, childIds: [] } : el);
	for (const { element, children } of clones) {
		ops.push({
			type: "element.insert",
			slideId,
			parentId: null,
			beforeId: null,
			element: withoutChildren(element),
		});
		const parentOf = new Map<string, string>();
		for (const el of [element, ...children])
			for (const childId of childIdsOf(el)) parentOf.set(childId, el.id);
		for (const child of children)
			ops.push({
				type: "element.insert",
				slideId,
				parentId: parentOf.get(child.id) ?? element.id,
				beforeId: null,
				element: withoutChildren(child),
			});
	}
	return ops;
}
