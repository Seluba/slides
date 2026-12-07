import type { z } from "zod";
import type { DeckDocument } from "../../document";
import {
	BOUNDS,
	type Border,
	type Fill,
	type Insets,
	type Layout,
	type Shadow,
	type Typography,
	type align,
	border,
	type justify,
	typography,
} from "../../primitives";
import { type Declaration, parseBoxShorthand, parseColor, parseFill, parsePx } from "../css";
import { availableFonts, findFont } from "../../fonts";
import type { Binding } from "./bindings";
import { fail } from "./errors";

/** CSS value parsers for slider-html/1. Each returns a typed value or throws a ParseError. */

export function parsePxOrThrow(raw: string, path: string, min: number, max: number): number {
	const n = parsePx(raw);
	if (n === null)
		throw fail("INVALID_VALUE", path, `expected px value (received "${raw}")`, {
			received: raw,
			expected: `${min}..${max}px`,
		});
	if (n < min || n > max)
		throw fail("OUT_OF_RANGE", path, `${raw} is outside ${min}..${max}px`, {
			received: raw,
			expected: `${min}..${max}px`,
		});
	return n;
}

export function parseColorOrThrow(raw: string, path: string): string {
	const c = parseColor(raw);
	if (!c)
		throw fail("INVALID_VALUE", path, `cannot parse color "${raw.slice(0, 40)}"`, {
			expected: "#rrggbb or rgb()",
		});
	return c;
}

export function parseFillOrThrow(value: string, path: string): Fill {
	try {
		const f = parseFill(value);
		if (!f) throw new Error("x");
		return f;
	} catch {
		throw fail(
			"INVALID_VALUE",
			path,
			`cannot parse color or gradient "${value.slice(0, 80)}"`,
			{
				expected: "#rrggbb, rgb(), linear-gradient(), radial-gradient()",
			},
		);
	}
}

export function parseInsetsOrThrow(value: string, path: string): Insets {
	const box = parseBoxShorthand(value);
	if (!box)
		throw fail("INVALID_VALUE", path, `padding must use px values (received "${value}")`, {
			expected: `0..${BOUNDS.inset}px`,
		});
	for (const n of box)
		if (n < 0 || n > BOUNDS.inset)
			throw fail("OUT_OF_RANGE", path, `padding ${value} is outside 0..${BOUNDS.inset}px`, {
				property: "padding",
				received: value,
				expected: `0..${BOUNDS.inset}px`,
				suggestion: "use columns or a pinned text box",
			});
	return { top: box[0], right: box[1], bottom: box[2], left: box[3] };
}

/** Lowers display/flex/grid declarations; `defaultKind` applies when display is absent. */
export function parseLayout(
	decls: Declaration[],
	path: string,
	defaultKind: "flex" | "free",
): Layout {
	const get = (p: string) => decls.find((d) => d.property === p)?.value;
	const display = get("display");
	const gapRaw = get("gap");
	const gap = gapRaw === undefined ? 0 : parsePxOrThrow(gapRaw, `${path}:gap`, 0, BOUNDS.gap);
	const align = mapAlign(get("align-items"), `${path}:align-items`);
	const justify = mapJustify(get("justify-content"), `${path}:justify-content`);
	if (display === "grid") {
		const columns = parseTracks(
			get("grid-template-columns") ?? "1fr",
			`${path}:grid-template-columns`,
		);
		const rows = parseTracks(get("grid-template-rows") ?? "1fr", `${path}:grid-template-rows`);
		return { kind: "grid", columns, rows, gap, align, justify };
	}
	if (display === "flex" || (display === undefined && defaultKind === "flex")) {
		const dir = get("flex-direction") ?? "column";
		if (dir !== "row" && dir !== "column")
			throw fail(
				"INVALID_VALUE",
				`${path}:flex-direction`,
				`flex-direction must be row or column`,
				{
					received: dir,
				},
			);
		return { kind: "flex", direction: dir, gap, align, justify };
	}
	if (display === undefined || display === "block") return { kind: "free" };
	throw fail("UNSUPPORTED", `${path}:display`, `display ${display} is not supported`, {
		expected: "flex|grid|none",
	});
}

function parseTracks(raw: string, path: string) {
	const parts = raw.trim().split(/\s+/);
	if (parts.length < 1 || parts.length > BOUNDS.gridTracks)
		throw fail("OUT_OF_RANGE", path, `1..${BOUNDS.gridTracks} explicit tracks required`);
	return parts.map((p) => {
		const m = /^(\d+(?:\.\d+)?)(px|fr)$/.exec(p);
		if (!m) throw fail("INVALID_VALUE", path, `track "${p}" must be px or fr`);
		return { unit: m[2] as "px" | "fr", value: Number(m[1]) };
	});
}

function mapAlign(v: string | undefined, path: string): z.infer<typeof align> {
	if (v === undefined || v === "flex-start" || v === "start") return "start";
	if (v === "center") return "center";
	if (v === "flex-end" || v === "end") return "end";
	if (v === "stretch") return "stretch";
	throw fail("INVALID_VALUE", path, `unsupported align-items ${v}`);
}

function mapJustify(v: string | undefined, path: string): z.infer<typeof justify> {
	if (v === undefined || v === "flex-start" || v === "start") return "start";
	if (v === "center") return "center";
	if (v === "flex-end" || v === "end") return "end";
	if (v === "space-between" || v === "space-around") return v;
	throw fail("INVALID_VALUE", path, `unsupported justify-content ${v}`);
}

const BORDER_STYLES = border.shape.style.options;
const BORDER = new RegExp(`^(\\d+(?:\\.\\d+)?px)\\s+(${BORDER_STYLES.join("|")})\\s+(.+)$`);

/** `<width>px solid|dashed|dotted <color>`; null when the value does not have that shape. */
export function matchBorder(
	value: string,
): { width: string; style: Border["style"]; color: string } | null {
	const m = BORDER.exec(value.trim());
	return m ? { width: m[1]!, style: m[2] as Border["style"], color: m[3]! } : null;
}

export function parseShadows(raw: string, path: string): Shadow[] {
	return raw.split(/,(?![^(]*\))/).map((part) => {
		const tokens = part.trim().split(/\s+/);
		const inset = tokens[0] === "inset";
		if (inset) tokens.shift();
		const nums: number[] = [];
		while (nums.length < 4 && tokens.length) {
			const n = parsePx(tokens[0]!);
			if (n === null) break;
			nums.push(n);
			tokens.shift();
		}
		const color = parseColor(tokens.join(" "));
		if (nums.length < 2 || !color)
			throw fail(
				"INVALID_VALUE",
				path,
				"box-shadow must be [inset] x y blur spread color (px)",
			);
		return {
			x: nums[0]!,
			y: nums[1]!,
			blur: nums[2] ?? 0,
			spread: nums[3] ?? 0,
			color: { value: color },
			inset,
		};
	});
}

/** Typography properties accepted on text objects and table cells. */
export const TYPOGRAPHY_PROPERTIES = new Set([
	"font-family",
	"font-size",
	"font-weight",
	"font-style",
	"line-height",
	"letter-spacing",
	"text-align",
	"text-transform",
]);

/** Applies one typography declaration to `t`; font families must be registered in the deck. */
export function applyTypography(
	doc: DeckDocument,
	t: Partial<Typography>,
	d: Declaration,
	path: string,
): void {
	const v = d.value.trim();
	switch (d.property) {
		case "font-family": {
			const family = v
				.split(",")[0]!
				.replace(/^["']|["']$/g, "")
				.trim();
			const face = findFont(doc, family);
			if (!face)
				throw fail(
					"UNKNOWN_FONT",
					path,
					`font "${family}" is not registered in this deck`,
					{
						expected: availableFonts(doc)
							.map((f) => f.family)
							.join(", "),
					},
				);
			t.font = { fontId: face.fontId };
			break;
		}
		case "font-size":
			t.size = parsePxOrThrow(v, path, BOUNDS.fontSize.min, BOUNDS.fontSize.max);
			break;
		case "font-weight": {
			const w = v === "bold" ? 700 : v === "normal" ? 400 : Number(v);
			const { min, max, step } = BOUNDS.fontWeight;
			if (!Number.isInteger(w) || w < min || w > max || w % step)
				throw fail(
					"INVALID_VALUE",
					path,
					`font-weight must be ${min}..${max} in steps of ${step}`,
				);
			t.weight = w;
			break;
		}
		case "font-style":
			t.italic = v === "italic";
			break;
		case "line-height": {
			const n = Number(v);
			const { min, max } = BOUNDS.lineHeight;
			if (!(n >= min && n <= max))
				throw fail("OUT_OF_RANGE", path, `line-height must be unitless ${min}..${max}`);
			t.lineHeight = n;
			break;
		}
		case "letter-spacing":
			t.letterSpacing = parsePxOrThrow(
				v,
				path,
				BOUNDS.letterSpacing.min,
				BOUNDS.letterSpacing.max,
			);
			break;
		case "text-align": {
			const align = typography.shape.align.safeParse(v);
			if (!align.success)
				throw fail(
					"INVALID_VALUE",
					path,
					`text-align must be ${typography.shape.align.options.join("|")}`,
				);
			t.align = align.data;
			break;
		}
		case "text-transform": {
			const transform = typography.shape.textTransform.safeParse(v);
			if (!transform.success) throw fail("INVALID_VALUE", path, "unsupported text-transform");
			t.textTransform = transform.data;
			break;
		}
		case "text-decoration":
			throw fail("UNSUPPORTED", path, "use <u>/<s> inline marks instead of text-decoration");
	}
}

/**
 * The typography of a text object or table cell: declared values, then `defaults`, with the
 * theme's body font and foreground color where none is declared; bindings win over both.
 */
export function resolveTypography(
	doc: DeckDocument,
	declared: Partial<Typography>,
	bindings: Record<string, Binding>,
	defaults: Pick<Typography, "size" | "weight" | "lineHeight">,
): Typography {
	const body = doc.theme.roles.body.font;
	const font = bindings["typography.font"];
	return {
		font: font
			? { token: font.token, fallbackFontId: font.fallback }
			: (declared.font ?? {
					token: "body",
					fallbackFontId: "fontId" in body ? body.fontId : body.fallbackFontId,
				}),
		size: declared.size ?? defaults.size,
		weight: declared.weight ?? defaults.weight,
		italic: declared.italic ?? false,
		color: bindings["typography.color"] ??
			declared.color ?? { token: "foreground", fallback: doc.theme.colors.foreground },
		lineHeight: declared.lineHeight ?? defaults.lineHeight,
		letterSpacing: declared.letterSpacing ?? 0,
		align: declared.align ?? "left",
		textTransform: declared.textTransform ?? "none",
	};
}
