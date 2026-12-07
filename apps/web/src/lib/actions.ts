import { shouldHandleKey } from "./textInput";

/**
 * Named action & keymap table (BASE_LAYER §13.1, N9).
 * Note: `comments.copy` deliberately has NO keyboard shortcut (⌘⇧C collides with browser DevTools).
 */
export type ActionName =
	| "slide.next"
	| "slide.prev"
	| "slide.goto"
	| "slides.reorder"
	| "selection.set"
	| "selection.add"
	| "selection.marquee"
	| "selection.cycle"
	| "selection.enter"
	| "selection.parent"
	| "escape"
	| "tool.select"
	| "tool.comment"
	| "comment.onSelection"
	| "comment.place"
	| "comment.post"
	| "comment.saveOnly"
	| "comment.newline"
	| "comment.cancel"
	| "comment.move"
	| "comment.toggleThread"
	| "comment.resend"
	| "comments.sendAll"
	| "comments.copy"
	| "history.undo"
	| "history.redo"
	| "present.start"
	| "present.next"
	| "present.prev"
	| "present.first"
	| "present.last"
	| "present.jump"
	| "present.laser"
	| "present.notesSize"
	| "present.exit"
	| "present.fullscreen"
	// Adapter extras (§13.1)
	| "present.notes"
	| "present.blackout";

export interface ActionBinding {
	action: ActionName;
	keys: string | null;
	description: string;
}

export const ACTION_TABLE: readonly ActionBinding[] = [
	{ action: "slide.next", keys: "ArrowRight / ArrowDown", description: "Next slide" },
	{ action: "slide.prev", keys: "ArrowLeft / ArrowUp", description: "Previous slide" },
	{ action: "slide.goto", keys: null, description: "Go to slide (rail click)" },
	{ action: "slides.reorder", keys: null, description: "Reorder slides" },
	{ action: "selection.set", keys: null, description: "Select element (click)" },
	{ action: "selection.add", keys: null, description: "Add/toggle element (Shift/⌘/Ctrl+click)" },
	{ action: "selection.cycle", keys: "Tab / Shift+Tab", description: "Cycle selected element" },
	{ action: "escape", keys: "Escape", description: "Exit preview → draft → thread → mode → selection" },
	{ action: "tool.select", keys: "V", description: "Select mode" },
	{ action: "tool.comment", keys: "C", description: "Comment mode (or comment on selection)" },
	{ action: "comment.onSelection", keys: null, description: "Comment on selected elements" },
	{ action: "comment.place", keys: null, description: "Place pin or drag region (≥16×16 slide px)" },
	{ action: "comment.post", keys: "Enter (in draft)", description: "Post comment & copy hand-off prompt" },
	{ action: "comment.saveOnly", keys: null, description: "Save comment without hand-off" },
	{ action: "comment.newline", keys: "Shift+Enter / Alt+Enter", description: "Insert newline in draft" },
	{ action: "comment.cancel", keys: "Escape", description: "Cancel comment draft" },
	{ action: "comment.move", keys: null, description: "Drag comment pin" },
	{ action: "comment.toggleThread", keys: null, description: "Click comment pin" },
	{ action: "comment.resend", keys: null, description: "Resend thread to clipboard" },
	{ action: "comments.sendAll", keys: null, description: "Send all open comments" },
	{ action: "comments.copy", keys: null, description: "Copy comments (button only; no ⌘⇧C)" },
	{ action: "history.undo", keys: "⌘/Ctrl+Z", description: "Undo last change group" },
	{ action: "history.redo", keys: "⌘/Ctrl+Shift+Z / ⌘Y", description: "Redo change group" },
	{ action: "present.start", keys: "P", description: "Start presenter" },
	{ action: "present.next", keys: "ArrowRight / ArrowDown / PageDown / Space / Enter", description: "Advance step or slide" },
	{ action: "present.prev", keys: "ArrowLeft / ArrowUp / PageUp / Shift+Space / Backspace", description: "Previous step or slide" },
	{ action: "present.first", keys: "Home", description: "First slide" },
	{ action: "present.last", keys: "End", description: "Last slide" },
	{ action: "present.jump", keys: "1–9", description: "Jump to slide 1–9" },
	{ action: "present.laser", keys: "L", description: "Toggle laser pointer" },
	{ action: "present.notesSize", keys: "+ / -", description: "Resize presenter notes" },
	{ action: "present.exit", keys: "Escape", description: "Exit presentation" },
	{ action: "present.fullscreen", keys: "F", description: "Toggle fullscreen" },
	{ action: "present.notes", keys: "N", description: "Toggle speaker notes (slides extra)" },
	{ action: "present.blackout", keys: "B", description: "Toggle blackout (slides extra)" },
];

export type MatchedAction =
	| { action: ActionName }
	| { action: "present.jump"; index: number }
	| { action: "present.notesSize"; delta: 1 | -1 }
	| { action: "selection.cycle"; direction: 1 | -1 };

/** Match a viewer-mode window keydown event against the §13.1 action table. */
export function matchViewerAction(
	e: KeyboardEvent,
	opts: { hasSelection?: boolean; commentMode?: boolean } = {},
): MatchedAction | null {
	if (e.key === "Escape") return { action: "escape" };
	if (!shouldHandleKey(e)) return null;

	const mod = e.metaKey || e.ctrlKey;
	if (mod && !e.altKey) {
		const lower = e.key.toLowerCase();
		if (lower === "z") {
			return { action: e.shiftKey ? "history.redo" : "history.undo" };
		}
		if (lower === "y" && !e.shiftKey) {
			return { action: "history.redo" };
		}
		return null;
	}

	if (e.altKey) return null;

	if (e.key === "Tab" && !opts.commentMode) {
		return { action: "selection.cycle", direction: e.shiftKey ? -1 : 1 };
	}

	if (!e.shiftKey) {
		if (e.key === "ArrowRight" || e.key === "ArrowDown") {
			if (!opts.hasSelection) return { action: "slide.next" };
		}
		if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
			if (!opts.hasSelection) return { action: "slide.prev" };
		}
		const lower = e.key.toLowerCase();
		if (lower === "c") return { action: "tool.comment" };
		if (lower === "v") return { action: "tool.select" };
		if (lower === "p") return { action: "present.start" };
		if (lower === "n") return { action: "present.notes" };
	}

	return null;
}

/** Match a presenter-mode window keydown event against the §13.1 action table. */
export function matchPresentAction(
	e: KeyboardEvent,
	opts: { role?: "presenter" | "audience" } = {},
): MatchedAction | null {
	if (e.key === "Escape") return { action: "present.exit" };
	if (!shouldHandleKey(e)) return null;
	if (e.metaKey || e.ctrlKey || e.altKey) return null;

	if (e.key === " " && e.shiftKey) return { action: "present.prev" };
	if (
		e.key === "ArrowRight" ||
		e.key === "ArrowDown" ||
		e.key === "PageDown" ||
		e.key === " " ||
		e.key === "Enter"
	) {
		return { action: "present.next" };
	}
	if (
		e.key === "ArrowLeft" ||
		e.key === "ArrowUp" ||
		e.key === "PageUp" ||
		e.key === "Backspace"
	) {
		return { action: "present.prev" };
	}
	if (e.key === "Home") return { action: "present.first" };
	if (e.key === "End") return { action: "present.last" };
	if (opts.role !== "audience" && /^[1-9]$/.test(e.key)) {
		return { action: "present.jump", index: Number(e.key) - 1 };
	}
	if (e.key === "+" || e.key === "=") return { action: "present.notesSize", delta: 1 };
	if (e.key === "-") return { action: "present.notesSize", delta: -1 };

	const lower = e.key.toLowerCase();
	if (lower === "l") return { action: "present.laser" };
	if (lower === "f") return { action: "present.fullscreen" };
	if (lower === "n") return { action: "present.notes" };
	if (lower === "b") return { action: "present.blackout" };
	return null;
}
