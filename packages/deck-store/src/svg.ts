import DOMPurify from "isomorphic-dompurify";
import { optimize } from "svgo";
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
const FORBIDDEN_ATTR = /^(on|xlink:href$|href$|style$)/i;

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
	for (const m of input.matchAll(/<\s*([a-zA-Z][\w:-]*)/g)) {
		const tag = m[1]!.toLowerCase();
		if (FORBIDDEN_TAGS.has(tag))
			throw new StoreError("VALIDATION", `<${m[1]}> is not allowed in SVG assets`, {
				tag: m[1],
				suggestion:
					tag === "text" || tag === "tspan"
						? "put labels in typed text elements instead"
						: undefined,
			});
	}
	for (const m of input.matchAll(/\s([a-zA-Z_:][\w:.-]*)\s*=\s*"/g)) {
		if (FORBIDDEN_ATTR.test(m[1]!))
			throw new StoreError("VALIDATION", `attribute ${m[1]} is not allowed in SVG assets`);
	}
	if (
		/url\(\s*["']?\s*(https?:|data:|\/\/)/i.test(input) ||
		/(https?:)?\/\/[^"'\s)]+/i.test(input.replace(/xmlns(:\w+)?="[^"]*"/g, ""))
	) {
		throw new StoreError("VALIDATION", "external URLs are not allowed in SVG assets");
	}
	const purified = DOMPurify.sanitize(input, {
		USE_PROFILES: { svg: true, svgFilters: true },
		FORBID_TAGS: [...FORBIDDEN_TAGS],
		FORBID_ATTR: ["style"],
		ADD_TAGS: [],
		RETURN_TRUSTED_TYPE: false,
	}) as string;
	if (countNodes(purified) !== countNodes(input)) {
		throw new StoreError(
			"VALIDATION",
			"SVG contains elements the sanitizer would remove; fix the source instead",
			{ removedNodes: countNodes(input) - countNodes(purified) },
		);
	}
	const optimized = optimize(purified, {
		multipass: false,
		plugins: [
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
		notes: svg.length < purified.length ? ["normalized by svgo"] : [],
	};
}
