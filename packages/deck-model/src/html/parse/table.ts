import type { TableCell, TableRow } from "../../document";
import { BOUNDS, type Fill, type Insets, type Style, type Typography } from "../../primitives";
import { parseDeclarations } from "../css";
import { HTML_DEFAULTS } from "../format";
import { type PElement, TEXT_BLOCK_TAGS, attr, isElement } from "./dom";
import { fail, unsupportedProperty } from "./errors";
import { bindFill, parseBindingsRaw } from "./bindings";
import type { ParserState } from "./state";
import { parseRuns, parseTextBlock } from "./text";
import {
	TYPOGRAPHY_PROPERTIES,
	applyTypography,
	matchBorder,
	parseColorOrThrow,
	parseFillOrThrow,
	parseInsetsOrThrow,
	parsePxOrThrow,
	resolveTypography,
} from "./values";

/** `<table>` with optional colgroup/thead/tbody; rows must be rectangular. */
export function parseTable(
	s: ParserState,
	node: PElement,
	path: string,
): { columnWidths: number[]; rows: TableRow[] } {
	let columnWidths: number[] | null = null;
	const rows: TableRow[] = [];
	const visitRows = (container: PElement) => {
		for (const c of container.childNodes) {
			if (!isElement(c)) continue;
			if (c.tagName === "colgroup") {
				columnWidths = c.childNodes.filter(isElement).map((col) => {
					const w = /width:\s*([0-9.]+)%/.exec(attr(col, "style") ?? "");
					if (!w)
						throw fail(
							"INVALID_VALUE",
							`${path} > colgroup`,
							'each <col> needs style="width:N%"',
						);
					return Number(w[1]) / 100;
				});
			} else if (c.tagName === "thead" || c.tagName === "tbody") visitRows(c);
			else if (c.tagName === "tr") rows.push(parseRow(s, c, path));
			else
				throw fail(
					"UNSUPPORTED",
					`${path} > ${c.tagName}`,
					`<${c.tagName}> is not allowed inside a table`,
				);
		}
	};
	visitRows(node);
	if (rows.length === 0) throw fail("INVALID_VALUE", path, "table needs at least one row");
	const cols = rows[0]!.cells.length;
	const widths: number[] = columnWidths ?? Array.from({ length: cols }, () => 1 / cols);
	if (widths.length !== cols)
		throw fail(
			"TABLE_NOT_RECTANGULAR",
			path,
			`colgroup has ${widths.length} columns but rows have ${cols} cells`,
		);
	return { columnWidths: normalizeColumnWidths(widths, `${path} > colgroup`), rows };
}

/**
 * How far `<col>` percentages may miss 100% (as a fraction of 1). The serializer writes two
 * decimals, so equal thirds come back as 33.33% × 3 = 99.99%; any equal split up to the column
 * cap stays well inside this.
 */
export const COLUMN_WIDTH_TOLERANCE = 0.01;

/**
 * Column widths as stored: a sum within {@link COLUMN_WIDTH_TOLERANCE} of 1 is scaled to sum
 * to exactly 1 (the document schema's invariant); anything further off is rejected. Widths that
 * already sum to 1 are returned unchanged, so exact documents round-trip bit for bit.
 */
export function normalizeColumnWidths(widths: number[], path: string): number[] {
	const sum = widths.reduce((a, b) => a + b, 0);
	if (!Number.isFinite(sum) || Math.abs(sum - 1) > COLUMN_WIDTH_TOLERANCE)
		throw fail(
			"INVALID_VALUE",
			path,
			`column widths must sum to 100% (received ${Math.round(sum * 10000) / 100}%)`,
		);
	if (Math.abs(sum - 1) < 1e-9) return widths;
	return widths.map((w) => w / sum);
}

function parseRow(s: ParserState, tr: PElement, path: string): TableRow {
	const rowId = attr(tr, "data-node-id") ?? s.allocate();
	let fill: Fill = { kind: "none" };
	for (const d of parseDeclarations(attr(tr, "style") ?? "")) {
		if (d.property === "background")
			fill = parseFillOrThrow(d.value, `${path} > tr:background`);
		else throw unsupportedProperty(d, `${path} > tr`);
	}
	const cells: TableCell[] = [];
	for (const td of tr.childNodes) {
		if (!isElement(td)) continue;
		if (td.tagName !== "td" && td.tagName !== "th")
			throw fail(
				"UNSUPPORTED",
				`${path} > tr > ${td.tagName}`,
				"rows may contain only td/th",
			);
		cells.push(parseCell(s, td, path));
	}
	return { id: rowId, fill, cells };
}

function parseCell(s: ParserState, td: PElement, path: string): TableCell {
	const cellId = attr(td, "data-node-id") ?? s.allocate();
	const typo: Partial<Typography> = {};
	let fill: Fill = { kind: "none" };
	let border: Style["border"] = null;
	const pad = HTML_DEFAULTS.cellPadding;
	let padding: Insets = { top: pad, right: pad, bottom: pad, left: pad };
	for (const d of parseDeclarations(attr(td, "style") ?? "")) {
		const p = `${path} > td:${d.property}`;
		if (d.property === "background") fill = parseFillOrThrow(d.value, p);
		else if (d.property === "padding") padding = parseInsetsOrThrow(d.value, p);
		else if (d.property === "color") typo.color = { value: parseColorOrThrow(d.value, p) };
		else if (d.property === "border") {
			const m = matchBorder(d.value);
			if (!m) throw fail("INVALID_VALUE", p, "border must be width style color");
			border = {
				width: parsePxOrThrow(m.width, p, 0, BOUNDS.borderWidth),
				style: m.style,
				color: { value: parseColorOrThrow(m.color, p) },
			};
		} else if (TYPOGRAPHY_PROPERTIES.has(d.property)) applyTypography(s.doc, typo, d, p);
		else throw unsupportedProperty(d, `${path} > td`);
	}
	const bindings = parseBindingsRaw(td, `${path} > td`, [
		"typography.color",
		"typography.font",
		"style.fill.color",
	]);
	for (const a of td.attrs)
		if (!["data-node-id", "data-bindings", "style"].includes(a.name))
			throw fail(
				"UNSUPPORTED",
				`${path} > td@${a.name}`,
				`attribute ${a.name} is not supported on cells`,
			);
	fill = bindFill(fill, bindings["style.fill.color"]);
	const blocks = td.childNodes.filter(
		(n): n is PElement => isElement(n) && TEXT_BLOCK_TAGS.has(n.tagName),
	);
	const paragraphs = blocks.length
		? blocks.flatMap((b) => parseTextBlock(s, b, `${path} > td`))
		: [{ id: s.allocate(), tag: "p" as const, runs: parseRuns(s, td, `${path} > td`) }];
	return {
		id: cellId,
		text: { paragraphs },
		typography: resolveTypography(s.doc, typo, bindings, {
			size: 24,
			weight: td.tagName === "th" ? 600 : 400,
			lineHeight: 1.3,
		}),
		padding,
		fill,
		border,
		header: td.tagName === "th",
	};
}
