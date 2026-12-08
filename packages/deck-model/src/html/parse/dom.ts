import type { DefaultTreeAdapterTypes as T } from "parse5";
import { fail } from "./errors";

/** parse5 tree helpers and the attribute/tag allow-lists of the slider-html/1 grammar. */

export type PElement = T.Element;
export type PNode = T.ChildNode;

/**
 * The shape `data-id` and `data-node-id` must have. Looser than the schema's `uuid` (any
 * version and variant, either case); ids this lets through are reported by the slide schema.
 */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isElement = (n: PNode): n is PElement => "tagName" in n;
export const isText = (n: PNode): n is T.TextNode => n.nodeName === "#text";
export const attr = (el: PElement, name: string) => el.attrs.find((a) => a.name === name)?.value;
export const hasAttr = (el: PElement, name: string) => el.attrs.some((a) => a.name === name);

export const ALLOWED_ATTRS = {
	common: new Set([
		"data-id",
		"data-name",
		"data-locked",
		"data-motion-key",
		"data-build-in",
		"data-build-in-ms",
		"data-build-in-delay-ms",
		"data-build-out",
		"data-build-out-ms",
		"data-build-out-delay-ms",
		"data-clips",
		"data-bindings",
		"style",
	]),
	section: new Set([
		"id",
		"data-slider-format",
		"data-transition",
		"data-transition-ms",
		"data-background-image",
		"data-bindings",
		"style",
	]),
	div: new Set(["data-text", "data-fit", "data-group", "data-layout"]),
	"x-shape": new Set(["kind"]),
	"x-icon": new Set(["name", "stroke-width"]),
	"x-connector": new Set(["x1", "y1", "x2", "y2", "route", "head-start", "head-end", "sketch"]),
	img: new Set(["src", "alt", "data-focal-point", "data-svg", "data-view-box"]),
	"x-video": new Set(["data-source", "alt"]),
	"x-code": new Set([
		"language",
		"theme",
		"data-line-numbers",
		"data-whitespace",
		"data-highlights",
		"data-steps",
	]),
	"x-diagram": new Set<string>([]),
	table: new Set<string>([]),
	text: new Set(["data-node-id"]),
};

export const INLINE_TAGS = new Set(["b", "strong", "i", "em", "u", "s", "span", "a", "br"]);
export const TEXT_BLOCK_TAGS = new Set(["h1", "h2", "h3", "p", "ul", "ol"]);

/** Rejects class attributes and anything outside the tag's (plus the common) allow-list. */
export function checkAttrs(el: PElement, allowed: Set<string>, path: string): void {
	for (const a of el.attrs) {
		if (a.name === "class")
			throw fail(
				"UNSUPPORTED",
				`${path}@class`,
				"class attributes are not supported; use inline styles",
				{
					suggestion: 'move the styling into style=""',
				},
			);
		if (!allowed.has(a.name) && !ALLOWED_ATTRS.common.has(a.name))
			throw fail(
				"UNSUPPORTED",
				`${path}@${a.name}`,
				`attribute ${a.name} is not supported on <${el.tagName}>`,
			);
	}
}

export function textContent(node: PElement): string {
	let out = "";
	for (const c of node.childNodes) {
		if (isText(c)) out += c.value;
		else if (isElement(c)) out += textContent(c);
	}
	return out;
}
