import { type Paragraph, isAllowedLink } from "../../document";
import { BOUNDS } from "../../primitives";
import { parseDeclarations } from "../css";
import { type PElement, type PNode, INLINE_TAGS, UUID, attr, isElement, isText } from "./dom";
import { findFont } from "../../fonts";
import { parseBindingsRaw, rejectClips } from "./bindings";
import { fail } from "./errors";
import type { ParserState } from "./state";
import { parseColorOrThrow, parsePxOrThrow } from "./values";

type Marks = Paragraph["runs"][number]["marks"];

/** A text block (h1–h3, p, ul, ol) becomes one paragraph, or one per list item. */
export function parseTextBlock(s: ParserState, node: PElement, path: string): Paragraph[] {
	const tag = node.tagName;
	const nodeId = (n: PElement) => {
		const v = attr(n, "data-node-id");
		if (v !== undefined && !UUID.test(v))
			throw fail("INVALID_ID", `${path} > ${n.tagName}`, "data-node-id must be a UUID");
		return v ?? s.allocate();
	};
	if (tag === "ul" || tag === "ol") {
		const out: Paragraph[] = [];
		for (const li of node.childNodes) {
			if (isText(li)) {
				if (li.value.trim())
					throw fail(
						"TEXT_OUTSIDE_ELEMENT",
						`${path} > ${tag}`,
						"text inside a list must be in <li>",
					);
				continue;
			}
			if (!isElement(li) || li.tagName !== "li")
				throw fail("UNSUPPORTED", `${path} > ${tag}`, "lists may contain only <li>");
			rejectClips(li, `${path} > li`, "a list item");
			out.push({
				id: nodeId(li),
				tag: "p",
				list: tag === "ul" ? "bullet" : "ordered",
				runs: parseRuns(s, li, `${path} > li`),
			});
		}
		return out;
	}
	return [
		{
			id: nodeId(node),
			tag: tag as "h1" | "h2" | "h3" | "p",
			runs: parseRuns(s, node, `${path} > ${tag}`),
		},
	];
}

/** Inline content to runs: adjacent text with equal marks merges; edge whitespace is trimmed. */
export function parseRuns(s: ParserState, node: PElement, path: string): Paragraph["runs"] {
	const runs: Paragraph["runs"] = [];
	const push = (text: string, marks: Marks) => {
		const last = runs.at(-1);
		if (last && JSON.stringify(last.marks) === JSON.stringify(marks)) last.text += text;
		else runs.push({ text, marks: { ...marks } });
	};
	const walk = (n: PNode, marks: Marks) => {
		if (isText(n)) {
			const t = n.value.replace(/\s*\n\s*/g, " ");
			if (t) push(t, marks);
			return;
		}
		if (!isElement(n)) return;
		const tag = n.tagName;
		if (tag === "br") return push("\n", marks);
		if (!INLINE_TAGS.has(tag))
			throw fail("UNSUPPORTED", `${path} > ${tag}`, `<${tag}> is not allowed inside text`);
		const next = { ...marks };
		if (tag === "b" || tag === "strong") next.bold = true;
		if (tag === "i" || tag === "em") next.italic = true;
		if (tag === "u") next.underline = true;
		if (tag === "s") next.strike = true;
		if (tag === "a") {
			const href = attr(n, "href") ?? "";
			if (!isAllowedLink(href))
				throw fail("INVALID_VALUE", `${path} > a@href`, "links must be https: or mailto:");
			next.link = href;
		}
		for (const a of n.attrs) {
			if (tag === "a" && a.name === "href") continue;
			if ((a.name === "style" || a.name === "data-bindings") && tag === "span") continue;
			throw fail(
				"UNSUPPORTED",
				`${path} > ${tag}@${a.name}`,
				`attribute ${a.name} is not allowed on <${tag}>`,
			);
		}
		if (tag === "span") {
			for (const d of parseDeclarations(attr(n, "style") ?? "")) {
				if (d.property === "color")
					next.color = { value: parseColorOrThrow(d.value, `${path} > span:color`) };
				else if (d.property === "font-size")
					next.size = parsePxOrThrow(
						d.value,
						`${path} > span:font-size`,
						BOUNDS.fontSize.min,
						BOUNDS.fontSize.max,
					);
				else if (d.property === "font-family") {
					const face = findFont(s.doc, d.value.replace(/^["']|["']$/g, ""));
					if (!face)
						throw fail(
							"UNKNOWN_FONT",
							`${path} > span:font-family`,
							`font "${d.value}" is not registered`,
						);
					next.font = { fontId: face.fontId };
				} else
					throw fail(
						"UNSUPPORTED",
						`${path} > span:${d.property}`,
						`span style ${d.property} is not supported`,
					);
			}
			const bindings = parseBindingsRaw(n, `${path} > span`, ["marks.color", "marks.font"]);
			const font = bindings["marks.font"];
			if (bindings["marks.color"]) next.color = bindings["marks.color"];
			if (font) next.font = { token: font.token, fallbackFontId: font.fallback };
		}
		for (const c of n.childNodes) walk(c, next);
	};
	for (const c of node.childNodes) walk(c, {});
	// Trim leading/trailing whitespace that comes from pretty-printing.
	if (runs[0]) runs[0].text = runs[0].text.replace(/^\s+/, "");
	const last = runs.at(-1);
	if (last) last.text = last.text.replace(/\s+$/, "");
	return runs.filter((r) => r.text.length > 0);
}
