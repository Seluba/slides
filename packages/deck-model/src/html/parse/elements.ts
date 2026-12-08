import { normalizeNewlines } from "../../code";
import { defaultInsets, defaultStyle } from "../../defaults";
import {
	type Element,
	ICON_NAME,
	type Paragraph,
	YOUTUBE_VIDEO_ID,
	imageElement,
	shapeKind,
	textElement,
} from "../../document";
import {
	BOUNDS,
	type Insets,
	LIMITS,
	type Layout,
	type Placement,
	type Style,
	type Typography,
	isAssetPath,
	isAssetUuid,
	style as styleSchema,
} from "../../primitives";
import { type Declaration, parseBoxShorthand, parseDeclarations } from "../css";
import { HTML_DEFAULTS } from "../format";
import { bindFill, parseBindingsRaw, parseBuilds, parseClips, rejectClips } from "./bindings";
import { parseCode } from "./code";
import {
	ALLOWED_ATTRS,
	type PElement,
	TEXT_BLOCK_TAGS,
	UUID,
	attr,
	checkAttrs,
	hasAttr,
	isElement,
	isText,
} from "./dom";
import { fail, unsupportedProperty } from "./errors";
import type { ParserState } from "./state";
import { parseTable } from "./table";
import { parseTextBlock } from "./text";
import {
	TYPOGRAPHY_PROPERTIES,
	applyTypography,
	matchBorder,
	parseColorOrThrow,
	parseFillOrThrow,
	parseInsetsOrThrow,
	parseLayout,
	parsePxOrThrow,
	parseShadows,
	resolveTypography,
} from "./values";

/** How the parent lays out this node: pinned children only (free) or flow/flex/grid. */
type ParentLayout = "free" | "flow" | "flex" | "grid";

type ConnectorElement = Extract<Element, { type: "connector" }>;

/**
 * `asset:<ref>` as `img src` and `x-video data-source` carry it (BASE_LAYER §1): an asset UUID
 * (stored lowercase) or a safe relative path under `assets/` (case preserved). Null otherwise.
 */
function assetRefOf(raw: string): string | null {
	if (!raw.startsWith("asset:")) return null;
	const ref = raw.slice("asset:".length);
	if (isAssetUuid(ref)) return ref.toLowerCase();
	return isAssetPath(ref) ? ref : null;
}
const YOUTUBE_PREFIX = "youtube:";

/** Parses one element node (recursively for containers and groups) into `s.elements`. */
export function parseElementNode(
	s: ParserState,
	node: PElement,
	parentPath: string,
	parentLayout: ParentLayout,
): Element {
	const tag = node.tagName;
	const dataId = attr(node, "data-id");
	if (dataId !== undefined && !UUID.test(dataId))
		throw fail("INVALID_ID", `${parentPath} > ${tag}`, `data-id ${dataId} is not a UUID`);
	if (dataId && s.elements[dataId])
		throw fail("DUPLICATE_ID", `${parentPath} > ${tag}`, `data-id ${dataId} appears twice`);
	const id = dataId ?? s.allocate();
	const path = `${parentPath} > ${tag}#${id.slice(0, 8)}`;
	const decls = parseDeclarations(attr(node, "style") ?? "");
	const add = <E extends Element>(el: E): E => {
		s.elements[id] = el;
		return el;
	};
	if (TEXT_BLOCK_TAGS.has(tag)) {
		checkAttrs(node, ALLOWED_ATTRS.text, path);
		const common = parseCommon(s, node, path, decls, parentLayout, { typography: true });
		const paragraphs = parseTextBlock(s, node, path);
		return add({
			...common.base,
			id,
			type: "text",
			text: { paragraphs },
			typography: common.typography!,
			padding: common.padding,
			fit: "none",
		});
	}
	switch (tag) {
		case "div":
			return parseDiv(s, node, { id, path, decls, parentLayout, add });
		case "x-shape": {
			checkAttrs(node, ALLOWED_ATTRS["x-shape"], path);
			const kind = shapeKind.safeParse(attr(node, "kind") ?? "rect");
			if (!kind.success)
				throw fail("INVALID_VALUE", `${path}@kind`, `unknown shape ${attr(node, "kind")}`, {
					expected: shapeKind.options.join("|"),
				});
			const common = parseCommon(s, node, path, decls, parentLayout, { typography: false });
			return add({ ...common.base, id, type: "shape", shape: kind.data });
		}
		case "x-icon": {
			checkAttrs(node, ALLOWED_ATTRS["x-icon"], path);
			const name = attr(node, "name") ?? "";
			if (!ICON_NAME.test(name))
				throw fail(
					"INVALID_VALUE",
					`${path}@name`,
					`icon name "${name}" must be a kebab-case Lucide name`,
				);
			const sw = attr(node, "stroke-width");
			const strokeWidth = sw === undefined ? HTML_DEFAULTS.iconStrokeWidth : Number(sw);
			const common = parseCommon(s, node, path, decls, parentLayout, {
				typography: false,
				colorAsFill: true,
			});
			return add({ ...common.base, id, type: "icon", iconName: name, strokeWidth });
		}
		case "x-connector": {
			checkAttrs(node, ALLOWED_ATTRS["x-connector"], path);
			const num = (n: string) => {
				const v = Number(attr(node, n) ?? "0");
				if (!Number.isFinite(v))
					throw fail("INVALID_VALUE", `${path}@${n}`, `${n} must be a number`);
				return v;
			};
			const common = parseCommon(s, node, path, decls, parentLayout, { typography: false });
			// Unknown route/head values pass through here and are reported by the slide schema.
			return add({
				...common.base,
				id,
				type: "connector",
				x1: num("x1"),
				y1: num("y1"),
				x2: num("x2"),
				y2: num("y2"),
				route: (attr(node, "route") ?? "straight") as ConnectorElement["route"],
				headStart: (attr(node, "head-start") ?? "none") as ConnectorElement["headStart"],
				headEnd: (attr(node, "head-end") ?? "filled") as ConnectorElement["headEnd"],
				...(attr(node, "sketch") !== undefined
					? { sketch: attr(node, "sketch") as ConnectorElement["sketch"] }
					: {}),
			});
		}
		case "img": {
			checkAttrs(node, ALLOWED_ATTRS.img, path);
			const src = attr(node, "src") ?? "";
			const assetId = assetRefOf(src);
			if (!assetId)
				throw fail(
					"INVALID_VALUE",
					`${path}@src`,
					`img src must be asset:<uuid> or asset:<path under assets/> (received "${src.slice(0, 60)}")`,
					{
						suggestion: "upload the image first or use an existing asset id",
					},
				);
			const alt = attr(node, "alt") ?? "";
			const common = parseCommon(s, node, path, decls, parentLayout, {
				typography: false,
				objectFit: true,
			});
			if (hasAttr(node, "data-svg")) {
				const viewBox = (attr(node, "data-view-box") ?? "0 0 100 100")
					.split(/\s+/)
					.map(Number) as [number, number, number, number];
				return add({ ...common.base, id, type: "svg", assetId, viewBox, alt });
			}
			const fp = (attr(node, "data-focal-point") ?? "0.5 0.5").split(/\s+/).map(Number);
			return add({
				...common.base,
				id,
				type: "image",
				assetId,
				fit: common.objectFit ?? "cover",
				focalPoint: { x: fp[0] ?? 0.5, y: fp[1] ?? 0.5 },
				alt,
			});
		}
		case "x-video": {
			checkAttrs(node, ALLOWED_ATTRS["x-video"], path);
			if (node.childNodes.some((c) => isElement(c) || (isText(c) && c.value.trim())))
				throw fail("UNSUPPORTED", path, "<x-video> must be empty");
			const raw = attr(node, "data-source") ?? "";
			const upload = assetRefOf(raw);
			const videoId = raw.startsWith(YOUTUBE_PREFIX) ? raw.slice(YOUTUBE_PREFIX.length) : "";
			const youtube = YOUTUBE_VIDEO_ID.test(videoId);
			if (!upload && !youtube)
				throw fail(
					"INVALID_VALUE",
					`${path}@data-source`,
					`x-video data-source must be asset:<uuid>, asset:<path under assets/> or youtube:<11-character id> (received "${raw.slice(0, 60)}")`,
					{
						suggestion:
							"upload the video first, or pass only the YouTube video id, not a URL",
					},
				);
			const common = parseCommon(s, node, path, decls, parentLayout, {
				typography: false,
				objectFit: true,
			});
			return add({
				...common.base,
				id,
				type: "video",
				source: upload ? { kind: "upload", assetId: upload } : { kind: "youtube", videoId },
				fit: common.objectFit ?? "contain",
				alt: attr(node, "alt") ?? "",
			});
		}
		case "x-code":
			return add(
				parseCode(s, node, { id, path, decls }, (rest) =>
					parseCommon(s, node, path, rest, parentLayout, { typography: false }),
				),
			);
		case "x-diagram": {
			checkAttrs(node, ALLOWED_ATTRS["x-diagram"], path);
			if (node.childNodes.some(isElement))
				throw fail(
					"UNSUPPORTED",
					path,
					"<x-diagram> holds only Mermaid text; escape < as &lt; and & as &amp;",
				);
			// Like <x-code>: the newline after the opening tag and before the closing one is formatting.
			const source = normalizeNewlines(
				node.childNodes
					.map((c) => (isText(c) ? c.value : ""))
					.join("")
					.replace(/^\r?\n/, "")
					.replace(/\r?\n[ \t]*$/, ""),
			);
			if (!source.trim())
				throw fail("INVALID_VALUE", path, "<x-diagram> needs Mermaid text", {
					suggestion: "start with a diagram type line such as flowchart LR",
				});
			if (source.length > LIMITS.diagramChars)
				throw fail(
					"OUT_OF_RANGE",
					path,
					`diagram source is limited to ${LIMITS.diagramChars} characters`,
				);
			const common = parseCommon(s, node, path, decls, parentLayout, { typography: false });
			return add({ ...common.base, id, type: "diagram", source, padding: common.padding });
		}
		case "table": {
			checkAttrs(node, ALLOWED_ATTRS.table, path);
			const common = parseCommon(s, node, path, decls, parentLayout, { typography: false });
			const { columnWidths, rows } = parseTable(s, node, path);
			return add({ ...common.base, id, type: "table", columnWidths, rows });
		}
		default:
			throw fail("UNSUPPORTED", `${parentPath} > ${tag}`, `<${tag}> is not supported`, {
				suggestion:
					"use div, h1-h3, p, ul/ol, x-shape, x-icon, x-connector, img, x-video, x-code, x-diagram or table",
			});
	}
}

/**
 * A `<div>` is a text object (data-text, or only text blocks inside), a pinned group
 * (data-group) or a layout container. Children register before their parent's
 * childIds are filled, matching the document's element order.
 */
function parseDiv(
	s: ParserState,
	node: PElement,
	{
		id,
		path,
		decls,
		parentLayout,
		add,
	}: {
		id: string;
		path: string;
		decls: Declaration[];
		parentLayout: ParentLayout;
		add: <E extends Element>(el: E) => E;
	},
): Element {
	checkAttrs(node, ALLOWED_ATTRS.div, path);
	const isGroup = hasAttr(node, "data-group");
	const children = node.childNodes.filter((n) => isElement(n) || (isText(n) && n.value.trim()));
	const isTextWrapper =
		hasAttr(node, "data-text") ||
		(children.length > 0 &&
			children.every((c) => isElement(c) && TEXT_BLOCK_TAGS.has(c.tagName)) &&
			!isGroup &&
			!hasAttr(node, "data-layout") &&
			!decls.some((d) => d.property === "display"));
	if (isTextWrapper) {
		const common = parseCommon(s, node, path, decls, parentLayout, { typography: true });
		const paragraphs: Paragraph[] = [];
		for (const c of children) {
			if (!isElement(c))
				throw fail(
					"TEXT_OUTSIDE_ELEMENT",
					path,
					"loose text inside a text object; wrap it in <p>",
				);
			if (!TEXT_BLOCK_TAGS.has(c.tagName))
				throw fail(
					"UNSUPPORTED",
					`${path} > ${c.tagName}`,
					`<${c.tagName}> is not allowed inside a text object`,
				);
			rejectClips(c, `${path} > ${c.tagName}`, `<${c.tagName}> inside a text object`);
			paragraphs.push(...parseTextBlock(s, c, path));
		}
		if (paragraphs.length === 0) paragraphs.push({ id: s.allocate(), tag: "p", runs: [] });
		const rawFit = attr(node, "data-fit") ?? "none";
		if (rawFit === "shrink")
			throw fail("UNSUPPORTED", `${path}@data-fit`, "data-fit=shrink is not supported", {
				suggestion: "split the text or use data-fit=grow",
			});
		const fit = textElement.shape.fit.safeParse(rawFit);
		if (!fit.success)
			throw fail("INVALID_VALUE", `${path}@data-fit`, "data-fit must be none or grow");
		return add({
			...common.base,
			id,
			type: "text",
			text: { paragraphs },
			typography: common.typography!,
			padding: common.padding,
			fit: fit.data,
		});
	}
	if (isGroup) {
		const common = parseCommon(s, node, path, decls, parentLayout, {
			typography: false,
			layoutFromDecls: false,
		});
		if (common.base.placement.kind !== "absolute")
			throw fail(
				"INVALID_PLACEMENT",
				path,
				"groups must be pinned (position:absolute with left/top/width/height)",
			);
		const el = add({
			...common.base,
			id,
			type: "group",
			layout: { kind: "free" },
			childIds: [] as string[],
		});
		for (const c of children) {
			if (!isElement(c))
				throw fail("TEXT_OUTSIDE_ELEMENT", path, "loose text inside a group");
			const child = parseElementNode(s, c, path, "free");
			if (child.placement.kind !== "absolute")
				throw fail(
					"INVALID_PLACEMENT",
					`${path} > ${c.tagName}`,
					"group children must be pinned",
				);
			el.childIds.push(child.id);
		}
		return el;
	}
	const common = parseCommon(s, node, path, decls, parentLayout, {
		typography: false,
		layoutFromDecls: true,
	});
	let layout = common.layout!;
	const dataLayout = attr(node, "data-layout");
	if (dataLayout) {
		try {
			// Shape is checked by the slide schema after parsing.
			layout = JSON.parse(dataLayout) as Layout;
		} catch {
			throw fail("INVALID_VALUE", `${path}@data-layout`, "data-layout must be JSON");
		}
	}
	const el = add({
		...common.base,
		id,
		type: "container",
		layout,
		padding: common.padding,
		childIds: [] as string[],
	});
	for (const c of children) {
		if (!isElement(c))
			throw fail(
				"TEXT_OUTSIDE_ELEMENT",
				path,
				"loose text inside a container; wrap it in <p>",
			);
		const child = parseElementNode(s, c, path, layout.kind === "free" ? "free" : "flow");
		el.childIds.push(child.id);
	}
	return el;
}

const BLEND_MODES = styleSchema.shape.blendMode;

/**
 * Fields every element shares (placement, style, visibility, builds, clips, bindings) plus,
 * on request, typography, a container layout and an image's object-fit.
 */
function parseCommon(
	s: ParserState,
	node: PElement,
	path: string,
	decls: Declaration[],
	parentLayout: ParentLayout,
	opts: {
		typography: boolean;
		layoutFromDecls?: boolean;
		colorAsFill?: boolean;
		objectFit?: boolean;
	},
) {
	let pos: string | undefined;
	const geom: Record<string, number | "auto"> = {};
	let rotation = 0;
	let grow: 0 | 1 = 0;
	// A copy: the declarations below write into it.
	const style: Style = structuredClone(defaultStyle);
	let padding: Insets = defaultInsets;
	let visible = true;
	const typo: Partial<Typography> = {};
	const layoutDecls: Declaration[] = [];
	let objectFit: Extract<Element, { type: "image" }>["fit"] | undefined;
	let iconColor: string | undefined;
	for (const d of decls) {
		const p = `${path}:${d.property}`;
		switch (d.property) {
			case "position":
				pos = d.value;
				break;
			case "left":
			case "top":
				geom[d.property] = parsePxOrThrow(d.value, p, -BOUNDS.coord, BOUNDS.coord);
				break;
			case "width":
			case "height":
				geom[d.property] =
					d.value.trim() === "auto"
						? "auto"
						: parsePxOrThrow(d.value, p, 0.01, BOUNDS.coord);
				break;
			case "right":
			case "bottom":
				throw fail(
					"UNSUPPORTED",
					p,
					`${d.property} pins are not supported; use left/top with explicit width/height`,
				);
			case "transform": {
				const m = /^rotate\((-?\d+(?:\.\d+)?)deg\)$/.exec(d.value.trim());
				if (!m)
					throw fail("UNSUPPORTED", p, "only transform:rotate(Ndeg) is supported", {
						received: d.value.slice(0, 60),
					});
				rotation = Number(m[1]);
				break;
			}
			case "flex-grow":
				if (d.value.trim() !== "0" && d.value.trim() !== "1")
					throw fail("INVALID_VALUE", p, "flex-grow must be 0 or 1");
				grow = d.value.trim() === "1" ? 1 : 0;
				break;
			case "background":
			case "background-color":
				style.fill = parseFillOrThrow(d.value, p);
				break;
			case "color":
				if (opts.colorAsFill) iconColor = d.value;
				else if (opts.typography) typo.color = { value: parseColorOrThrow(d.value, p) };
				else throw unsupportedProperty(d, path);
				break;
			case "opacity": {
				const n = Number(d.value);
				if (!(n >= 0 && n <= 1)) throw fail("OUT_OF_RANGE", p, "opacity must be 0..1");
				style.opacity = n;
				break;
			}
			case "border": {
				const m = matchBorder(d.value);
				if (!m)
					throw fail(
						"INVALID_VALUE",
						p,
						'border must be "<width>px solid|dashed|dotted <color>"',
					);
				const width = parsePxOrThrow(m.width, p, 0, BOUNDS.borderWidth);
				style.border =
					width === 0
						? null
						: {
								width,
								style: m.style,
								color: { value: parseColorOrThrow(m.color, p) },
							};
				break;
			}
			case "border-radius": {
				const box = parseBoxShorthand(d.value);
				if (!box) throw fail("INVALID_VALUE", p, "border-radius must use px values");
				for (const n of box)
					if (n < 0 || n > BOUNDS.radius)
						throw fail(
							"OUT_OF_RANGE",
							p,
							`border-radius must be 0..${BOUNDS.radius}px`,
						);
				style.radius = {
					topLeft: box[0],
					topRight: box[1],
					bottomRight: box[2],
					bottomLeft: box[3],
				};
				break;
			}
			case "box-shadow":
				style.shadows = parseShadows(d.value, p);
				break;
			case "filter": {
				const m = /^blur\((\d+(?:\.\d+)?)px\)$/.exec(d.value.trim());
				if (!m) throw fail("UNSUPPORTED", p, "only filter:blur(Npx) is supported");
				style.blur = Number(m[1]);
				if (style.blur > BOUNDS.blur)
					throw fail("OUT_OF_RANGE", p, `blur must be 0..${BOUNDS.blur}px`);
				break;
			}
			case "backdrop-filter": {
				const m = /^blur\((\d+(?:\.\d+)?)px\)$/.exec(d.value.trim());
				if (!m) throw fail("UNSUPPORTED", p, "only backdrop-filter:blur(Npx) is supported");
				style.backdropBlur = Number(m[1]);
				break;
			}
			case "mix-blend-mode": {
				const mode = BLEND_MODES.safeParse(d.value.trim());
				if (!mode.success)
					throw fail(
						"UNSUPPORTED",
						p,
						`blend mode must be ${BLEND_MODES.options.join("|")}`,
					);
				style.blendMode = mode.data;
				break;
			}
			case "padding":
				padding = parseInsetsOrThrow(d.value, p);
				break;
			case "display":
				if (d.value.trim() === "none") visible = false;
				else layoutDecls.push(d);
				break;
			case "flex-direction":
			case "gap":
			case "align-items":
			case "justify-content":
			case "grid-template-columns":
			case "grid-template-rows":
				layoutDecls.push(d);
				break;
			case "object-fit": {
				if (!opts.objectFit) throw unsupportedProperty(d, path);
				const fit = imageElement.shape.fit.safeParse(d.value);
				if (!fit.success)
					throw fail("INVALID_VALUE", p, "object-fit must be cover or contain");
				objectFit = fit.data;
				break;
			}
			default:
				// text-decoration is not a typography property; applyTypography explains the marks.
				if (TYPOGRAPHY_PROPERTIES.has(d.property) || d.property === "text-decoration") {
					if (!opts.typography) throw unsupportedProperty(d, path);
					applyTypography(s.doc, typo, d, p);
					break;
				}
				throw unsupportedProperty(d, path);
		}
	}
	if (opts.colorAsFill && iconColor)
		style.fill = {
			kind: "solid",
			color: { value: parseColorOrThrow(iconColor, `${path}:color`) },
		};
	let placement: Placement;
	if (pos === "absolute") {
		const { left = 0, top = 0, width, height } = geom;
		if (width === undefined || height === undefined || width === "auto" || height === "auto")
			throw fail(
				"INVALID_PLACEMENT",
				path,
				"pinned elements need explicit width and height in px",
			);
		placement = {
			kind: "absolute",
			frame: { x: left as number, y: top as number, width, height, rotation },
		};
	} else if (pos === undefined || pos === "relative" || pos === "static") {
		if (parentLayout === "free")
			throw fail(
				"INVALID_PLACEMENT",
				path,
				"free layouts allow only pinned (position:absolute) children",
			);
		if (rotation)
			throw fail("UNSUPPORTED", `${path}:transform`, "rotation requires a pinned element");
		placement = {
			kind: "flow",
			width: geom.width ?? "auto",
			height: geom.height ?? "auto",
			grow,
		};
	} else throw fail("UNSUPPORTED", `${path}:position`, `position ${pos} is not supported`);
	const bindings = parseBindingsRaw(node, path, [
		"style.fill.color",
		"style.border.color",
		"typography.color",
		"typography.font",
	]);
	const base = {
		id: "",
		name: attr(node, "data-name") ?? "",
		placement,
		style,
		locked: attr(node, "data-locked") === "true",
		visible,
		builds: parseBuilds(node, path),
		clips: parseClips(s, node, path) ?? [],
		...(attr(node, "data-motion-key") ? { motionKey: attr(node, "data-motion-key")! } : {}),
	};
	style.fill = bindFill(style.fill, bindings["style.fill.color"]);
	if (bindings["style.border.color"] && style.border)
		style.border = { ...style.border, color: bindings["style.border.color"] };
	const typography = opts.typography
		? resolveTypography(s.doc, typo, bindings, { size: 32, weight: 400, lineHeight: 1.2 })
		: undefined;
	const layout = opts.layoutFromDecls ? parseLayout(layoutDecls, path, "flex") : undefined;
	return { base, padding, typography, layout, objectFit };
}

/** What `parseCommon` reads for every element type. */
export type CommonFields = ReturnType<typeof parseCommon>;
