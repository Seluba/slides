import { SLIDE_HEIGHT, SLIDE_WIDTH } from "@slides/deck-model";
import { SlideStyles, SlideView } from "@slides/slide-renderer";
import { useEffect, useState } from "react";
import { SlideThumb } from "~/components/SlideThumb";
import { Button } from "~/components/ui/button";
import {
	canRemoveSlides,
	removeSlides,
	reorderSlides,
	setSlidesSkipped,
	skipLabel,
} from "./core/commands";
import { useEditor, useEditorStore, useReadOnly } from "./core/EditorContext";
import { assetUrl } from "~/lib/asset-url";
import { shouldHandleKey } from "~/lib/textInput";

/**
 * Canvas overview (§5.1 M2c): every slide in a grid over the same slideOrder and
 * active id; click selects, modifier-click multi-selects, Enter returns to editing,
 * drag reorders, bulk skip/delete act on the exact selected set.
 */
export function Grid({ onExit }: { onExit: () => void }) {
	const store = useEditorStore();
	const doc = useEditor((s) => s.doc);
	const activeSlideId = useEditor((s) => s.activeSlideId);
	const readOnly = useReadOnly();
	const [selected, setSelected] = useState<string[]>(activeSlideId ? [activeSlideId] : []);
	const [dragging, setDragging] = useState<string | null>(null);
	// The chat sends these as the viewer's selected slides (Claude Slides' grid view-state).
	useEffect(() => store.setGridSelection(selected), [store, selected]);
	useEffect(() => () => store.setGridSelection(null), [store]);
	const [over, setOver] = useState<string | null>(null);
	const width = 240;
	const scale = width / SLIDE_WIDTH;

	const removeSelected = () =>
		void removeSlides(store, selected).then((ok) => ok && setSelected([]));

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			// Typing elsewhere (the chat composer, a dialog) never acts on the grid's slides.
			if (!shouldHandleKey(e)) return;
			if (e.key === "Enter" && selected[0]) {
				store.setActiveSlide(selected[0]);
				onExit();
			} else if (e.key === "Escape") {
				// Esc leaves a version preview first (shortcuts.ts), then the grid.
				if (!readOnly) onExit();
			} else if (e.key === "Delete" || e.key === "Backspace") {
				// Backspace never reaches the browser, whose default may navigate back.
				if (e.key === "Backspace") e.preventDefault();
				if (!readOnly && canRemoveSlides(doc, selected)) removeSelected();
			} else if (e.key.toLowerCase() === "a" && (e.metaKey || e.ctrlKey)) {
				e.preventDefault();
				setSelected([...doc.slideOrder]);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	});

	const skipSelected = (skipped: boolean) => setSlidesSkipped(store, selected, skipped);
	const drop = (targetId: string) => {
		if (!dragging || dragging === targetId) return;
		const ids = doc.slideOrder.filter((id) => id !== dragging);
		ids.splice(ids.indexOf(targetId), 0, dragging);
		reorderSlides(store, ids);
	};

	return (
		<div className="flex min-h-0 flex-1 flex-col" data-testid="grid">
			<SlideStyles />
			<div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3 py-1 text-xs text-muted-foreground">
				<span>
					{doc.slideOrder.length} slides · {selected.length} selected
				</span>
				{selected.length ? (
					<>
						{selected.length === 1 ? (
							<Button
								size="sm"
								variant="ghost"
								className="md:hidden"
								onClick={() => {
									store.setActiveSlide(selected[0]!);
									onExit();
								}}
							>
								Open
							</Button>
						) : null}
						<Button
							size="sm"
							variant="ghost"
							disabled={readOnly}
							onClick={() => skipSelected(true)}
						>
							{skipLabel(true, selected.length)}
						</Button>
						<Button
							size="sm"
							variant="ghost"
							disabled={readOnly}
							onClick={() => skipSelected(false)}
						>
							{skipLabel(false, selected.length)}
						</Button>
						<Button
							size="sm"
							variant="ghost"
							disabled={readOnly || !canRemoveSlides(doc, selected)}
							onClick={removeSelected}
						>
							Delete
						</Button>
					</>
				) : null}
				<Button
					size="sm"
					variant="ghost"
					onClick={onExit}
					className="ml-auto md:hidden"
					data-testid="grid-close"
				>
					Close
				</Button>
				<span className="ml-auto hidden md:inline">
					Drag to reorder · Enter to edit · Esc to close
				</span>
			</div>
			<div className="flex-1 overflow-y-auto bg-canvas p-3 sm:p-6">
				<ol className="flex flex-wrap justify-center gap-4 sm:justify-start sm:gap-5">
					{doc.slideOrder.map((id, index) => {
						const slide = doc.slides[id]!;
						const isSelected = selected.includes(id);
						return (
							// Drag-and-drop reorder lives on the item; the button inside handles selection and keys.
							// oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
							<li
								key={id}
								draggable={!readOnly}
								onDragStart={() => setDragging(id)}
								onDragOver={(e) => {
									e.preventDefault();
									setOver(id);
								}}
								onDragLeave={() => setOver(null)}
								onDrop={() => {
									drop(id);
									setDragging(null);
									setOver(null);
								}}
								onDragEnd={() => {
									setDragging(null);
									setOver(null);
								}}
								className={`relative ${over === id && dragging !== id ? "outline outline-2 outline-brand/60" : ""}`}
								data-testid="grid-slide"
								data-slide-id={id}
								data-selected={isSelected ? "1" : "0"}
							>
								<button
									type="button"
									aria-label={`Slide ${index + 1}: ${slide.title || "Untitled"}`}
									aria-pressed={isSelected}
									onClick={(e) =>
										e.shiftKey || e.metaKey || e.ctrlKey
											? setSelected((s) =>
													s.includes(id)
														? s.filter((x) => x !== id)
														: [...s, id],
												)
											: setSelected([id])
									}
									onDoubleClick={() => {
										store.setActiveSlide(id);
										onExit();
									}}
									className={`block overflow-hidden rounded-md border bg-white outline-none focus-visible:ring-2 focus-visible:ring-ring ${isSelected ? "border-brand ring-2 ring-brand" : "border-border hover:border-border-strong"} ${slide.skipped ? "opacity-50" : ""}`}
									style={{ width: width + 2, height: SLIDE_HEIGHT * scale + 2 }}
								>
									<SlideThumb scale={scale}>
										<SlideView doc={doc} slideId={id} assetUrl={assetUrl} />
									</SlideThumb>
								</button>
								<div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
									<span className="font-mono">{index + 1}</span>
									<span className="truncate">{slide.title}</span>
									{slide.status === "pending" ? (
										<span className="rounded bg-warning-subtle px-1 text-[10px]">
											pending
										</span>
									) : null}
								</div>
							</li>
						);
					})}
				</ol>
			</div>
		</div>
	);
}
