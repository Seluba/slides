import { optimize, type CustomPlugin } from "svgo";
import { StoreError } from "./errors";

const SVG_MAX_BYTES = 52 * 1024;
const SVG_MAX_NODES = 5_000;

const FORBIDDEN_TAGS = new Set([
	"script",
	"foreignobject",
	"style",
	"iframe",
	"object",
	"embed",
	"image",
	"text",
	"tspan",
	"textpath",
	"animate",
	"animatemotion",
	"animatetransform",
	"set",
	"discard",
	"use",
	"a",
	"video",
	"audio",
	"canvas",
	"feimage",
]);

const ALLOWED_SVG_TAGS = new Set([
	"svg",
	"g",
	"defs",
	"symbol",
	"title",
	"desc",
	"metadata",
	"path",
	"circle",
	"ellipse",
	"rect",
	"line",
	"polyline",
	"polygon",
	"lineargradient",
	"radialgradient",
	"stop",
	"pattern",
	"clippath",
	"mask",
	"marker",
	"filter",
	"feblend",
	"fecolormatrix",
	"fecomponenttransfer",
	"fecomposite",
	"feconvolvematrix",
	"fediffuselighting",
	"fedisplacementmap",
	"fedistantlight",
	"fedropshadow",
	"feflood",
	"fefunca",
	"fefuncb",
	"fefuncg",
	"fefuncr",
	"fegaussianblur",
	"femerge",
	"femergenode",
	"femorphology",
	"feoffset",
	"fepointlight",
	"fespecularlighting",
	"fespotlight",
	"fetile",
	"feturbulence",
	"switch",
	"view",
]);

const FORBIDDEN_ATTR = /^(on|xlink:href$|href$|style$)/i;
const ALLOWED_XMLNS_VALUES = new Set([
	"http://www.w3.org/2000/svg",
	"http://www.w3.org/1999/xlink",
	"http://www.w3.org/XML/1998/namespace",
]);

export interface SanitizedSvg {
	svg: string;
	viewBox: [number, number, number, number];
	nodes: number;
	bytes: number;
	notes: string[];
}

function countNodes(markup: string): number {
	return (markup.match(/<[a-zA-Z]/g) ?? []).length;
}

export function sanitizeSvg(input: string): SanitizedSvg {
	const bytes = Buffer.byteLength(input, "utf8");
	if (bytes === 0) throw new StoreError("VALIDATION", "SVG is empty");
	if (bytes > SVG_MAX_BYTES)
		throw new StoreError("LIMIT", `SVG exceeds ${Math.round(SVG_MAX_BYTES / 1024)} KiB`);
	if (/<!DOCTYPE|<!ENTITY/i.test(input))
		throw new StoreError("VALIDATION", "DTDs and entities are not allowed in SVG");
	if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(input))
		throw new StoreError("VALIDATION", "Input must be a standalone <svg> document");
	if (countNodes(input) > SVG_MAX_NODES)
		throw new StoreError("LIMIT", "SVG exceeds 5,000 nodes");

	let astNodeCount = 0;
	let sawRootSvg = false;
	const validatePlugin: CustomPlugin = {
		name: "slides-validate-svg",
		fn: () => ({
			element: {
				enter(node, parentNode) {
					astNodeCount++;
					if (astNodeCount > SVG_MAX_NODES) {
						throw new StoreError("LIMIT", "SVG exceeds 5,000 nodes");
					}
					const tag = node.name.toLowerCase();
					if (parentNode.type === "root") {
						if (tag !== "svg") {
							throw new StoreError(
								"VALIDATION",
								"Input must be a standalone <svg> document",
							);
						}
						sawRootSvg = true;
					}
					if (FORBIDDEN_TAGS.has(tag)) {
						throw new StoreError(
							"VALIDATION",
							`<${node.name}> is not allowed in SVG assets`,
							{
								tag: node.name,
								suggestion:
									tag === "text" || tag === "tspan"
										? "put labels in typed text elements instead"
										: undefined,
							},
						);
					}
					if (!ALLOWED_SVG_TAGS.has(tag)) {
						throw new StoreError(
							"VALIDATION",
							`SVG contains disallowed element <${node.name}>; fix the source instead`,
							{ tag: node.name },
						);
					}
					for (const [attr, value] of Object.entries(node.attributes)) {
						const lower = attr.toLowerCase();
						if (FORBIDDEN_ATTR.test(lower)) {
							throw new StoreError(
								"VALIDATION",
								`attribute ${attr} is not allowed in SVG assets`,
							);
						}
						if (lower === "xmlns" || lower.startsWith("xmlns:")) {
							if (!ALLOWED_XMLNS_VALUES.has(value.trim())) {
								throw new StoreError(
									"VALIDATION",
									`namespace ${value} is not allowed in SVG assets`,
								);
							}
							continue;
						}
						if (
							/^\s*(javascript|vbscript|data):/i.test(value) ||
							/url\(\s*["']?\s*(https?:|data:|javascript:|\/\/)/i.test(value) ||
							/(https?:)?\/\/[^\s"')]+/i.test(value)
						) {
							throw new StoreError(
								"VALIDATION",
								"external URLs are not allowed in SVG assets",
							);
						}
					}
				},
			},
		}),
	};

	let optimized: { data: string };
	try {
		optimized = optimize(input, {
			multipass: false,
			plugins: [
				validatePlugin,
				{
					name: "preset-default",
					params: {
						overrides: {
							cleanupIds: false,
							convertShapeToPath: false,
							mergePaths: false,
							removeUnknownsAndDefaults: false,
							removeUselessStrokeAndFill: false,
							inlineStyles: false,
							minifyStyles: false,
							removeHiddenElems: false,
						},
					},
				},
			],
		});
	} catch (err) {
		if (err instanceof StoreError) throw err;
		throw new StoreError(
			"VALIDATION",
			`Invalid SVG XML: ${err instanceof Error ? err.message : String(err)}`,
		);
	}
	if (!sawRootSvg) {
		throw new StoreError("VALIDATION", "Input must be a standalone <svg> document");
	}
	const svg = optimized.data;
	const vb = /viewBox="([^"]+)"/
		.exec(svg)?.[1]
		?.trim()
		.split(/[\s,]+/)
		.map(Number);
	let viewBox: [number, number, number, number];
	if (vb && vb.length === 4 && vb.every((n) => Number.isFinite(n)) && vb[2]! > 0 && vb[3]! > 0)
		viewBox = [vb[0]!, vb[1]!, vb[2]!, vb[3]!];
	else {
		const w = Number(/\swidth="(\d+(?:\.\d+)?)(?:px)?"/.exec(svg)?.[1]);
		const h = Number(/\sheight="(\d+(?:\.\d+)?)(?:px)?"/.exec(svg)?.[1]);
		if (!(w > 0 && h > 0))
			throw new StoreError("VALIDATION", "SVG needs a viewBox (or width/height)");
		viewBox = [0, 0, w, h];
	}
	return {
		svg,
		viewBox,
		nodes: countNodes(svg),
		bytes: Buffer.byteLength(svg, "utf8"),
		notes: svg.length < input.length ? ["normalized by svgo"] : [],
	};
}
