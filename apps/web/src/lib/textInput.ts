/**
 * Text fields, editable text and dialogs keep their keys; viewer shortcuts skip them
 * (ported from slider's `lib/textInput.ts`, lesson A39).
 */
export function isTextInput(target: EventTarget | null): boolean {
	const el = target as HTMLElement | null;
	if (!el) return false;
	return (
		el.tagName === "INPUT" ||
		el.tagName === "TEXTAREA" ||
		el.tagName === "SELECT" ||
		el.isContentEditable ||
		!!el.closest("[role=dialog]")
	);
}

/** Whether a window-level shortcut may act on this key: not mid-composition (IME), not typed into a field. */
export const shouldHandleKey = (e: KeyboardEvent): boolean =>
	!e.isComposing && !isTextInput(e.target);
