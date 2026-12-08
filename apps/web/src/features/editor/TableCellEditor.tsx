import type { ElementOf, Slide } from "@slides/deck-model";
import { createResolver, fillToCss, insetsToCss, typographyToCss } from "@slides/slide-renderer";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEditor, useEditorStore } from "./core/EditorContext";
import { plainText } from "./core/elements";
import { useAutosave } from "./core/useAutosave";

/**
 * In-place table cell editor: overlays the clicked `<th>`/`<td>` in slide coordinates with
 * identical typography and padding. Autosaves through `table.cell.set`, moves across cells
 * with Tab / Shift+Tab, and leaves on Escape.
 */
export function TableCellEditor({
	slide,
	elementId,
	cellId,
	slideEl,
	zoom,
}: {
	slide: Slide;
	elementId: string;
	cellId: string;
	slideEl: HTMLDivElement | null;
	zoom: number;
}) {
	const store = useEditorStore();
	const doc = useEditor((s) => s.doc);
	const el = slide.elements[elementId];
	const table = el?.type === "table" ? (el as ElementOf<"table">) : null;
	const orderedCells = table ? table.rows.flatMap((r) => r.cells) : [];
	const cellIndex = orderedCells.findIndex((c) => c.id === cellId);
	const cell = cellIndex >= 0 ? orderedCells[cellIndex]! : null;
	const textareaRef = useRef<HTMLTextAreaElement>(null);

	const [rect, setRect] = useState<{
		left: number;
		top: number;
		width: number;
		height: number;
	} | null>(null);

	useLayoutEffect(() => {
		if (!slideEl || !cell) return;
		const cellEl = slideEl.querySelector<HTMLElement>(
			`[data-id="${CSS.escape(elementId)}"] [data-node-id="${CSS.escape(cellId)}"]`,
		);
		if (!cellEl) return;
		const measure = () => {
			const cr = cellEl.getBoundingClientRect();
			const sr = slideEl.getBoundingClientRect();
			setRect({
				left: (cr.left - sr.left) / zoom,
				top: (cr.top - sr.top) / zoom,
				width: cr.width / zoom,
				height: cr.height / zoom,
			});
		};
		const ro = new ResizeObserver(measure);
		ro.observe(cellEl);
		return () => ro.disconnect();
	}, [slideEl, elementId, cellId, zoom, cell]);

	const draft = useAutosave(cell ? plainText(cell.text) : "", (value) => {
		if (!cell || !store.getState().doc.slides[slide.id]?.elements[elementId]) return;
		const lines = value.split("\n");
		const existing = cell.text.paragraphs;
		const paragraphs = lines.map((line, i) => ({
			id: existing[i]?.id ?? crypto.randomUUID(),
			tag: existing[i]?.tag ?? ("p" as const),
			...(existing[i]?.list ? { list: existing[i]!.list } : {}),
			runs: [{ text: line, marks: existing[i]?.runs[0]?.marks ?? {} }],
		}));
		return store.commit(
			[
				{
					type: "table.cell.set",
					slideId: slide.id,
					elementId,
					cellId,
					changes: { text: { paragraphs } },
				},
			],
			"Edit table cell",
		);
	});

	useEffect(() => {
		const el = textareaRef.current;
		if (!el) return;
		el.focus();
		el.setSelectionRange(el.value.length, el.value.length);
	}, [cellId]);

	if (!table || !cell || !rect) return null;
	const r = createResolver(doc, () => null);
	const cellBg = cell.fill.kind === "none" ? undefined : fillToCss(cell.fill, r);
	const slideBg = slide.background.kind === "none" ? "#ffffff" : fillToCss(slide.background, r);

	return (
		<textarea
			ref={textareaRef}
			aria-label="Edit table cell"
			data-testid="table-cell-editor"
			value={draft.value}
			onChange={(e) => draft.setValue(e.target.value)}
			onBlur={draft.onBlur}
			onPointerDown={(e) => e.stopPropagation()}
			onDoubleClick={(e) => e.stopPropagation()}
			onKeyDown={(e) => {
				if (e.key === "Escape") {
					e.preventDefault();
					e.stopPropagation();
					void draft.flush();
					store.setMode({ kind: "select" });
					return;
				}
				if (e.key === "Tab") {
					e.preventDefault();
					e.stopPropagation();
					void draft.flush();
					const nextIndex = cellIndex + (e.shiftKey ? -1 : 1);
					const nextCell = orderedCells[nextIndex];
					if (nextCell)
						store.setMode({ kind: "tableCell", elementId, cellId: nextCell.id });
					else store.setMode({ kind: "select" });
					return;
				}
				draft.onKeyDown(e);
			}}
			style={{
				position: "absolute",
				left: rect.left,
				top: rect.top,
				width: rect.width,
				height: rect.height,
				padding: insetsToCss(cell.padding),
				...typographyToCss(cell.typography, r),
				background: cellBg ?? slideBg,
				outline: "2px solid var(--accent)",
				outlineOffset: -1,
				boxSizing: "border-box",
				resize: "none",
				border: "none",
				zIndex: 12,
				overflow: "auto",
			}}
		/>
	);
}
