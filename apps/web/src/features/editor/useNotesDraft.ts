import { LIMITS, type Slide } from "@slides/deck-model";
import type { ComponentProps } from "react";
import { useEditorStore, useReadOnly } from "./core/EditorContext";
import { useAutosave } from "./core/useAutosave";

/**
 * A slide's speaker notes as an autosaved draft, for the notes panel and the notes editor
 * alike: each idle save and the flush on leaving the field is one undo step (HISTORY-PLAN §3).
 * `field` goes on the textarea.
 */
export function useNotesDraft(slide: Slide) {
	const store = useEditorStore();
	const readOnly = useReadOnly();
	const slideId = slide.id;
	const draft = useAutosave(slide.notes, (notes) => {
		if (!store.getState().doc.slides[slideId]) return;
		return store.commit([{ type: "slide.set", slideId, changes: { notes } }], "Edit notes");
	});
	const field = {
		value: draft.value,
		maxLength: LIMITS.notesChars,
		readOnly,
		placeholder: "Click to add speaker notes",
		onChange: (e) => draft.setValue(e.target.value),
		onBlur: () => {
			void draft.flush();
			store.sealGroup();
		},
	} satisfies ComponentProps<"textarea">;
	return { draft, field };
}
