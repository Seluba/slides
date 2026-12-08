import { type Element, type Slide, isParentElement, childIdsOf } from "@slides/deck-model";
import {
	ChevronDown,
	ChevronUp,
	Code,
	Eye,
	EyeOff,
	Frame,
	Group,
	Image,
	Lock,
	PenTool,
	Spline,
	Square,
	Sticker,
	Table,
	Type,
	Unlock,
	Video,
	Workflow,
} from "lucide-react";
import { useEditor, useEditorStore, useReadOnly } from "./core/EditorContext";
import { elementLabel } from "./core/elements";

const KIND_ICONS: Record<Element["type"], typeof Type> = {
	text: Type,
	container: Frame,
	group: Group,
	shape: Square,
	connector: Spline,
	icon: Sticker,
	image: Image,
	svg: PenTool,
	video: Video,
	table: Table,
	code: Code,
	diagram: Workflow,
};

/** Reorder chevrons show on the selected row, and on a row while hovered or focused. */
const REVEAL = "opacity-0 group-hover/layer:opacity-100 group-focus-within/layer:opacity-100";

/** Layers panel (§5.2): root/container/group ordering with lock, visibility, reorder and nested selection. */
export function Layers({ slide }: { slide: Slide }) {
	const store = useEditorStore();
	const selection = useEditor((s) => s.selection);
	const readOnly = useReadOnly();
	const rows: Array<{
		el: Element;
		depth: number;
		parentId: string | null;
		index: number;
		count: number;
	}> = [];
	const walk = (ids: string[], depth: number, parentId: string | null) => {
		ids.forEach((id, index) => {
			const el = slide.elements[id];
			if (!el) return;
			rows.push({ el, depth, parentId, index, count: ids.length });
			if (isParentElement(el)) walk(el.childIds, depth + 1, el.id);
		});
	};
	walk(slide.rootIds, 0, null);
	const reorder = (parentId: string | null, index: number, delta: -1 | 1) => {
		const ids = parentId ? [...childIdsOf(slide.elements[parentId]!)] : [...slide.rootIds];
		const j = index + delta;
		if (j < 0 || j >= ids.length) return;
		[ids[index], ids[j]] = [ids[j]!, ids[index]!];
		void store.commit(
			[{ type: "elements.order", slideId: slide.id, parentId, ids }],
			delta > 0 ? "Bring forward" : "Send backward",
		);
	};
	const toggle = (el: Element, key: "locked" | "visible") =>
		void store.commit(
			[
				{
					type: "element.set",
					slideId: slide.id,
					elementId: el.id,
					changes: { type: el.type, [key]: !el[key] },
				},
			],
			key === "locked" ? (el.locked ? "Unlock" : "Lock") : el.visible ? "Hide" : "Show",
		);
	if (rows.length === 0)
		return <p className="px-3 py-2 text-xs text-faint">No elements on this slide.</p>;
	return (
		<ul className="flex flex-col" data-testid="layers">
			{[...rows].reverse().map(({ el, depth, parentId, index, count }) => {
				const selected = selection.includes(el.id);
				const Kind = KIND_ICONS[el.type];
				return (
					<li
						key={el.id}
						className={`group/layer flex h-7 items-center gap-1.5 rounded-md pr-2 text-sm ${selected ? "bg-accent text-foreground" : "text-foreground-2 hover:bg-accent/60"}`}
						style={{ paddingLeft: 8 + depth * 12 }}
					>
						<Kind aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
						<button
							type="button"
							className="min-w-0 flex-1 truncate text-left"
							onClick={(e) =>
								e.shiftKey || e.metaKey
									? store.toggleSelection(el.id)
									: store.setSelection([el.id])
							}
							aria-pressed={selected}
						>
							{elementLabel(el)}
						</button>
						<button
							type="button"
							aria-label={index < count - 1 ? "Bring forward" : "Already in front"}
							disabled={readOnly || el.locked || index >= count - 1}
							className={`rounded text-faint hover:text-foreground disabled:text-disabled ${selected ? "" : REVEAL}`}
							onClick={() => reorder(parentId, index, 1)}
						>
							<ChevronUp className="size-3.5" />
						</button>
						<button
							type="button"
							aria-label={index > 0 ? "Send backward" : "Already at back"}
							disabled={readOnly || el.locked || index === 0}
							className={`rounded text-faint hover:text-foreground disabled:text-disabled ${selected ? "" : REVEAL}`}
							onClick={() => reorder(parentId, index, -1)}
						>
							<ChevronDown className="size-3.5" />
						</button>
						<button
							type="button"
							aria-label={el.locked ? "Unlock" : "Lock"}
							className={`rounded p-0.5 ${el.locked ? "text-foreground" : "text-muted-foreground opacity-0 group-hover/layer:opacity-100"}`}
							disabled={readOnly}
							onClick={() => toggle(el, "locked")}
						>
							{el.locked ? (
								<Lock className="size-3" />
							) : (
								<Unlock className="size-3" />
							)}
						</button>
						<button
							type="button"
							aria-label={el.visible ? "Hide" : "Show"}
							className={`rounded p-0.5 ${el.visible ? "text-muted-foreground opacity-0 group-hover/layer:opacity-100" : "text-foreground"}`}
							disabled={readOnly}
							onClick={() => toggle(el, "visible")}
						>
							{el.visible ? (
								<Eye className="size-3" />
							) : (
								<EyeOff className="size-3" />
							)}
						</button>
					</li>
				);
			})}
		</ul>
	);
}
