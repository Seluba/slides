import { parentOf } from "@slides/deck-model";
import { useEffect, useEffectEvent } from "react";
import { shouldHandleKey } from "~/lib/textInput";
import {
	type Command,
	type CommandId,
	COMMANDS,
	commandContext,
	isMod,
	nudge,
} from "./core/commands";
import { useEditorStore } from "./core/EditorContext";
import { isReadOnly } from "./core/store";
import { INSERT_IMAGE_KEY, isInsertTool, toolForKey } from "./core/tools";

/** Keys that would otherwise move focus or copy page text act on the canvas only when it has focus. */
const onStage = (target: EventTarget | null) =>
	target === document.body || (target instanceof HTMLElement && !!target.closest("[data-stage]"));

/** The commands a key runs on the live document; copy also works on a read-only version. */
const EDIT_KEYS: CommandId[] = [
	"cut",
	"paste",
	"duplicate",
	"group",
	"ungroup",
	"delete",
	"bringToFront",
	"sendToBack",
];

/** Menus and dialogs own the keyboard while open, wherever the focus is. */
const overlayOpen = () => !!document.querySelector('[role="dialog"], [role="menu"]');

/**
 * Editor shortcuts (§5.5 table). Text fields, dialogs and IME composition win. `insertImage`
 * opens the toolbar's image picker. Single-key tool shortcuts (including I for an image) act
 * only on the stage: not while `disabled` (a version loads), over the grid or another view
 * (`stageShown` false) or during an animation preview.
 */
export function useEditorShortcuts(disabled: boolean, insertImage: () => void, stageShown = true) {
	const store = useEditorStore();
	const onInsertImage = useEffectEvent(insertImage);
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!shouldHandleKey(e)) return;
			const s = store.getState();
			if (disabled) return;
			// The slide grid hides the stage; its own keys act on slides, never the stage selection.
			const grid = s.gridSelection !== null;
			const singleKey = stageShown && !grid && !isMod(e) && !e.altKey;
			const tool = singleKey ? toolForKey(e.key, e.shiftKey) : undefined;
			// Comments can target the visible animation, but other shortcuts must not edit behind it.
			if (tool === "comment" && !isReadOnly(s)) {
				e.preventDefault();
				if (e.repeat) return;
				// With a selection, C comments on it (this repo's viewer behaviour); else toggles the tool.
				if (s.mode.kind !== "comment" && s.selection.length > 0 && !s.motionPreview)
					store.prefillChat("");
				else
					store.setMode(
						s.mode.kind === "comment" ? { kind: "select" } : { kind: "comment" },
					);
				return;
			}
			// An animation preview is otherwise read-only.
			if (s.motionPreview) {
				if (e.key === "Escape") store.stopMotionPreview();
				return;
			}
			const key = e.key;
			// Undo/redo work on a deck without slides too (e.g. after restoring an empty version).
			if (isMod(e) && key.toLowerCase() === "z") {
				e.preventDefault();
				if (e.shiftKey) void store.redo();
				else void store.undo();
				return;
			}
			if (isMod(e) && key.toLowerCase() === "y") {
				e.preventDefault();
				void store.redo();
				return;
			}
			// ⌘J / Ctrl+J: slider's "Ask Claude" becomes a comment on the selection whose prompt is copied for the agent.
			if (isMod(e) && !e.altKey && !e.shiftKey && key.toLowerCase() === "j") {
				if (!isReadOnly(s)) {
					e.preventDefault();
					store.prefillChat("");
				}
				return;
			}
			if (grid) return;
			const ctx = commandContext(store, s);
			if (!ctx) return;
			const { slide, selected } = ctx;

			if (isMod(e) && key === "0") {
				e.preventDefault();
				store.setViewport({ fit: true });
				return;
			}
			if (isMod(e) && (key === "=" || key === "+")) {
				e.preventDefault();
				store.zoomBy(1);
				return;
			}
			if (isMod(e) && key === "-") {
				e.preventDefault();
				store.zoomBy(-1);
				return;
			}
			if (isMod(e) && key.toLowerCase() === "a") {
				e.preventDefault();
				store.setSelection(
					slide.rootIds.filter(
						(id) => slide.elements[id]?.visible && !slide.elements[id]?.locked,
					),
				);
				return;
			}
			const parent = (id: string) => {
				const parentId = parentOf(slide, id);
				return parentId ? slide.elements[parentId] : undefined;
			};
			if (key === "Escape") {
				if (s.commentDraft) store.closeCommentComposer();
				else if (s.openCommentId) store.closeCommentThread();
				else if (s.mode.kind !== "select") store.setMode({ kind: "select" });
				// Esc steps out of a group before it clears the selection.
				else if (selected.length === 1 && parent(selected[0]!.id)?.type === "group")
					store.setSelection([parent(selected[0]!.id)!.id]);
				else store.setSelection([]);
				return;
			}
			// Tab / Shift+Tab walk the slide's objects in paint order (Claude Slides' object cycling).
			if (
				key === "Tab" &&
				!isMod(e) &&
				!e.altKey &&
				s.mode.kind === "select" &&
				onStage(e.target)
			) {
				const ids = slide.rootIds.filter((id) => slide.elements[id]?.visible);
				if (!ids.length) return;
				e.preventDefault();
				const at = selected.length ? ids.indexOf(selected[selected.length - 1]!.id) : -1;
				const next =
					at < 0
						? e.shiftKey
							? ids.length - 1
							: 0
						: (at + (e.shiftKey ? -1 : 1) + ids.length) % ids.length;
				store.setSelection([ids[next]!]);
				return;
			}
			// Shift+Enter selects the enclosing group; Enter on a group steps into its first child.
			if (key === "Enter" && e.shiftKey && selected.length === 1) {
				const enclosing = parent(selected[0]!.id);
				if (enclosing) {
					e.preventDefault();
					store.setSelection([enclosing.id]);
				}
				return;
			}
			if (
				key === "Enter" &&
				!e.shiftKey &&
				selected.length === 1 &&
				selected[0]!.type === "group" &&
				selected[0]!.childIds.length
			) {
				e.preventDefault();
				store.setSelection([selected[0]!.childIds[0]!]);
				return;
			}
			if (COMMANDS.copy.key(e)) {
				// Highlighted page text (a chat reply, a label) still copies as text.
				if (window.getSelection()?.toString()) return;
				if (COMMANDS.copy.enabled(ctx)) {
					COMMANDS.copy.run(ctx);
					e.preventDefault();
				}
				return;
			}
			// Select and pan only look, so they stay available on a read-only version.
			if (tool === "select" || tool === "pan") {
				e.preventDefault();
				store.setMode({ kind: tool });
				return;
			}
			// A disabled command leaves its key to the browser, unless the browser's shortcut does harm.
			for (const id of EDIT_KEYS) {
				const command: Command = COMMANDS[id];
				if (!command.key?.(e)) continue;
				const enabled = command.enabled(ctx);
				if (enabled || command.keepsKey?.(e)) e.preventDefault();
				if (enabled) command.run(ctx);
				return;
			}
			if (ctx.readOnly) return;
			if (key.startsWith("Arrow")) {
				if (selected.length === 0) {
					const idx = s.doc.slideOrder.indexOf(slide.id);
					if ((key === "ArrowDown" || key === "ArrowRight") && s.doc.slideOrder[idx + 1])
						store.setActiveSlide(s.doc.slideOrder[idx + 1]!);
					if ((key === "ArrowUp" || key === "ArrowLeft") && s.doc.slideOrder[idx - 1])
						store.setActiveSlide(s.doc.slideOrder[idx - 1]!);
					return;
				}
				e.preventDefault();
				const step = e.shiftKey ? 10 : 1;
				const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
				const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
				nudge(store, slide.id, selected, dx, dy, e.repeat);
				return;
			}
			if (
				key === "Enter" &&
				selected.length === 1 &&
				selected[0]!.type === "text" &&
				!selected[0]!.locked
			) {
				e.preventDefault();
				store.setMode({ kind: "text", elementId: selected[0]!.id });
				return;
			}
			if (
				key === "Enter" &&
				selected.length === 1 &&
				selected[0]!.type === "table" &&
				!selected[0]!.locked
			) {
				const firstCell = selected[0]!.rows[0]?.cells[0];
				if (firstCell) {
					e.preventDefault();
					store.setMode({
						kind: "tableCell",
						elementId: selected[0]!.id,
						cellId: firstCell.id,
					});
					return;
				}
			}
			if (singleKey && e.key.toLowerCase() === INSERT_IMAGE_KEY && !e.repeat) {
				// The picker is a dialog of its own; an open menu keeps its keys.
				if (overlayOpen()) return;
				e.preventDefault();
				onInsertImage();
				return;
			}
			if (tool && isInsertTool(tool)) {
				e.preventDefault();
				store.setMode({ kind: "insert", tool });
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [store, disabled, stageShown]);
}
