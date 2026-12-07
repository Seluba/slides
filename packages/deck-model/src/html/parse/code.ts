import {
	codeLanguage,
	codeStepList,
	codeTheme,
	normalizeLineRanges,
	normalizeNewlines,
} from "../../code";
import type { Element } from "../../document";
import { BOUNDS, LIMITS } from "../../primitives";
import type { Declaration } from "../css";
import { HTML_DEFAULTS } from "../format";
import { ALLOWED_ATTRS, type PElement, attr, checkAttrs, hasAttr, isElement, isText } from "./dom";
import type { CommonFields } from "./elements";
import { fail } from "./errors";
import type { ParserState } from "./state";
import { parsePxOrThrow } from "./values";

/**
 * `<x-code language theme data-line-numbers data-whitespace data-highlights="1|2-3">`
 * holding the code as escaped text. One newline after the opening tag and one before the
 * closing tag (plus that line's indentation) are formatting, like `<pre>`'s leading newline.
 */
export function parseCode(
	s: ParserState,
	node: PElement,
	{ id, path, decls }: { id: string; path: string; decls: Declaration[] },
	parseCommon: (decls: Declaration[]) => CommonFields,
): Extract<Element, { type: "code" }> {
	checkAttrs(node, ALLOWED_ATTRS["x-code"], path);
	if (node.childNodes.some(isElement))
		throw fail(
			"UNSUPPORTED",
			path,
			"<x-code> holds only text; escape < as &lt; and & as &amp;",
		);
	const code = normalizeNewlines(
		node.childNodes
			.map((c) => (isText(c) ? c.value : ""))
			.join("")
			.replace(/^\r?\n/, "")
			.replace(/\r?\n[ \t]*$/, ""),
	);
	const rawLanguage = attr(node, "language") ?? HTML_DEFAULTS.codeLanguage;
	const language = codeLanguage.safeParse(LANGUAGE_ALIASES[rawLanguage] ?? rawLanguage);
	if (!language.success)
		throw fail("INVALID_VALUE", `${path}@language`, `unknown code language ${rawLanguage}`, {
			expected: codeLanguage.options.join("|"),
		});
	const rawTheme = attr(node, "theme") ?? HTML_DEFAULTS.codeTheme;
	const theme = codeTheme.safeParse(rawTheme);
	if (!theme.success)
		throw fail("INVALID_VALUE", `${path}@theme`, `unknown code theme ${rawTheme}`, {
			expected: codeTheme.options.join("|"),
		});
	const highlights = (attr(node, "data-highlights") ?? "").split("|").map((part, i) => {
		const spec = normalizeLineRanges(part);
		if (spec === null)
			throw fail(
				"INVALID_VALUE",
				`${path}@data-highlights`,
				`highlight step ${i + 1} ("${part.slice(0, 40)}") is not a line range`,
				{ suggestion: 'separate steps with | and use ranges like "3", "2-4" or "1,5-7"' },
			);
		return spec;
	});
	// Like clips: a present attribute is authoritative (`""` clears); an absent one keeps the
	// steps of the existing code element with the same id, so a rewrite cannot drop them.
	const previous = s.existing?.elements[id];
	const steps = hasAttr(node, "data-steps")
		? parseCodeSteps(attr(node, "data-steps"), path)
		: previous?.type === "code"
			? previous.steps
			: [];
	let fontSize: number = HTML_DEFAULTS.codeFontSize;
	let lineHeight: number = HTML_DEFAULTS.codeLineHeight;
	const rest: Declaration[] = [];
	for (const d of decls) {
		if (d.property === "font-size")
			fontSize = parsePxOrThrow(
				d.value,
				`${path}:font-size`,
				BOUNDS.codeFontSize.min,
				BOUNDS.codeFontSize.max,
			);
		else if (d.property === "line-height") {
			const { min, max } = BOUNDS.codeLineHeight;
			lineHeight = Number(d.value);
			if (!(lineHeight >= min && lineHeight <= max))
				throw fail(
					"OUT_OF_RANGE",
					`${path}:line-height`,
					`line-height must be a number ${min}..${max}`,
				);
		} else rest.push(d);
	}
	const common = parseCommon(rest);
	return {
		...common.base,
		id,
		type: "code",
		code,
		language: language.data,
		theme: theme.data,
		fontSize,
		lineHeight,
		padding: common.padding,
		lineNumbers: hasAttr(node, "data-line-numbers"),
		whitespace: hasAttr(node, "data-whitespace"),
		highlights: highlights.length === 1 && highlights[0] === "" ? [] : highlights,
		steps,
	};
}

/** `data-steps`: later snapshots of the code as a JSON array of `{ title, code }`. */
function parseCodeSteps(raw: string | undefined, path: string) {
	if (!raw?.trim()) return [];
	let json: unknown;
	try {
		json = JSON.parse(raw);
	} catch {
		json = undefined;
	}
	const steps = codeStepList.safeParse(
		Array.isArray(json)
			? json.map((s: unknown) =>
					s && typeof s === "object" && "code" in s && typeof s.code === "string"
						? { title: "", ...s, code: normalizeNewlines(s.code) }
						: s,
				)
			: json,
	);
	if (!steps.success)
		throw fail(
			"INVALID_VALUE",
			`${path}@data-steps`,
			`data-steps must be a JSON array of {"title","code"} with at most ${LIMITS.codeSteps} steps of ${LIMITS.codeChars} characters`,
			{ suggestion: "each step is the complete code after that change, not a diff" },
		);
	return steps.data;
}

/**
 * Common short names accepted for `language` (stored as the canonical id). These are the
 * names people write on a code fence, not the file extensions `codeLanguageForFile` maps.
 */
const LANGUAGE_ALIASES: Record<string, string> = {
	ts: "typescript",
	js: "javascript",
	py: "python",
	rs: "rust",
	golang: "go",
	kt: "kotlin",
	"c++": "cpp",
	cs: "csharp",
	"c#": "csharp",
	rb: "ruby",
	yml: "yaml",
	sh: "shellscript",
	bash: "shellscript",
	shell: "shellscript",
	zsh: "shellscript",
	docker: "dockerfile",
	md: "markdown",
	plaintext: "text",
	txt: "text",
};
