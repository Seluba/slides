import type { Slide } from "@slides/deck-model";
import { NotebookPen } from "lucide-react";
import { Button } from "~/components/ui/button";
import { useNotesDraft } from "./useNotesDraft";
import { useEditor } from "./core/EditorContext";
import { activeSlide } from "./core/store";
import { useRowResizer } from "~/components/PanelResizer";

const MIN_HEIGHT = 72;
const DEFAULT_HEIGHT = 140;
const HEIGHT_KEY = "slider.notesHeight";

/**
 * Resizable speaker notes; each idle save and the flush on leaving the field is one undo step.
 * The corner button opens the full notes editor (NOTES-EDITOR-PLAN §3.1).
 */
export function NotesPanel({ onOpenEditor }: { onOpenEditor?: () => void }) {
	const doc = useEditor((s) => s.doc);
	const activeSlideId = useEditor((s) => s.activeSlideId);
	const slide = activeSlide({ doc, activeSlideId });
	const { ref, style, handle } = useRowResizer({
		storageKey: HEIGHT_KEY,
		fallbackHeight: DEFAULT_HEIGHT,
		min: MIN_HEIGHT,
		label: "Resize speaker notes",
	});

	if (!slide) return null;
	return (
		<section
			ref={ref}
			aria-label="Speaker notes"
			className="relative flex max-h-[45dvh] shrink flex-col border-t border-border bg-background"
			style={style}
			data-testid="notes-panel"
		>
			{handle}
			{onOpenEditor ? (
			<Button
				size="sm"
				variant="ghost"
				onClick={onOpenEditor}
				className="absolute top-1.5 right-2 z-10 h-6 gap-1 px-1.5 text-xs text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
				data-testid="open-notes-editor"
			>
				<NotebookPen strokeWidth={1.75} /> Open notes editor
			</Button>
			) : null}
			<NotesField key={slide.id} slide={slide} />
		</section>
	);
}

function NotesField({ slide }: { slide: Slide }) {
	const { field } = useNotesDraft(slide);
	return (
		<textarea
			aria-label="Speaker notes"
			{...field}
			className="min-h-0 flex-1 resize-none bg-transparent pt-8 pr-4 pb-3 pl-4 text-[15px] leading-relaxed outline-none placeholder:text-faint sm:py-3 sm:pr-40"
			data-testid="notes-field"
		/>
	);
}
