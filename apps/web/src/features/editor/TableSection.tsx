import { type ElementOf, LIMITS, type TypedElementChanges } from "@slides/deck-model";
import { Minus, Plus } from "lucide-react";
import { Button } from "~/components/ui/button";
import { newTableCell, round2 } from "./core/elements";
import { Section } from "./fields";

/** Table structure controls in Properties: add/remove rows and columns; double-click cells on canvas to edit text. */
export function TableSection({
	element: el,
	set,
}: {
	element: ElementOf<"table">;
	set: (
		changes: Extract<TypedElementChanges, { type: "table" }>,
		label: string,
	) => Promise<boolean>;
}) {
	const rowCount = el.rows.length;
	const colCount = el.columnWidths.length;

	const addRow = () => {
		if (rowCount >= LIMITS.tableRows) return;
		const template = el.rows[rowCount - 1];
		const row = {
			id: crypto.randomUUID(),
			fill: template?.fill ?? { kind: "none" as const },
			cells: Array.from({ length: colCount }, (_, c) => {
				const base = template?.cells[c];
				const fresh = newTableCell("", false);
				return base
					? {
							...fresh,
							typography: { ...base.typography, weight: 400 },
							padding: base.padding,
							border: base.border,
							fill: base.header ? { kind: "none" as const } : base.fill,
						}
					: fresh;
			}),
		};
		void set({ type: "table", rows: [...el.rows, row] }, "Add row");
	};

	const removeRow = () => {
		if (rowCount <= 1) return;
		void set({ type: "table", rows: el.rows.slice(0, -1) }, "Remove row");
	};

	const addColumn = () => {
		if (colCount >= LIMITS.tableColumns) return;
		const nextCols = colCount + 1;
		const columnWidths = Array.from({ length: nextCols }, () => round2(1 / nextCols));
		const rows = el.rows.map((row) => {
			const prev = row.cells[row.cells.length - 1];
			const header = prev?.header ?? false;
			const fresh = newTableCell(header ? `Header ${nextCols}` : "", header);
			const cell = prev
				? {
						...fresh,
						typography: prev.typography,
						padding: prev.padding,
						fill: prev.fill,
						border: prev.border,
					}
				: fresh;
			return { ...row, cells: [...row.cells, cell] };
		});
		void set({ type: "table", columnWidths, rows }, "Add column");
	};

	const removeColumn = () => {
		if (colCount <= 1) return;
		const nextCols = colCount - 1;
		const columnWidths = Array.from({ length: nextCols }, () => round2(1 / nextCols));
		const rows = el.rows.map((row) => ({ ...row, cells: row.cells.slice(0, -1) }));
		void set({ type: "table", columnWidths, rows }, "Remove column");
	};

	return (
		<Section title="Table">
			<div className="flex items-center justify-between text-xs">
				<span className="text-muted-foreground">Rows ({rowCount})</span>
				<div className="flex items-center gap-1">
					<Button
						size="icon-sm"
						variant="secondary"
						aria-label="Remove row"
						disabled={rowCount <= 1}
						onClick={removeRow}
					>
						<Minus />
					</Button>
					<Button
						size="icon-sm"
						variant="secondary"
						aria-label="Add row"
						disabled={rowCount >= LIMITS.tableRows}
						onClick={addRow}
					>
						<Plus />
					</Button>
				</div>
			</div>
			<div className="flex items-center justify-between text-xs">
				<span className="text-muted-foreground">Columns ({colCount})</span>
				<div className="flex items-center gap-1">
					<Button
						size="icon-sm"
						variant="secondary"
						aria-label="Remove column"
						disabled={colCount <= 1}
						onClick={removeColumn}
					>
						<Minus />
					</Button>
					<Button
						size="icon-sm"
						variant="secondary"
						aria-label="Add column"
						disabled={colCount >= LIMITS.tableColumns}
						onClick={addColumn}
					>
						<Plus />
					</Button>
				</div>
			</div>
			<p className="text-xs text-faint">
				Double-click any cell on the slide to edit its text.
			</p>
		</Section>
	);
}
