import { useBlocker } from "@tanstack/react-router";
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { COMPACT_VIEWPORT, useMediaQuery } from "~/lib/useMediaQuery";
import { useCommentsBridge } from "./comments";
import { useEditor, useEditorStore } from "./core/EditorContext";
import { Inspector } from "./Inspector";
import { NotesPanel } from "./NotesPanel";
import { Rail } from "./Rail";
import { Stage } from "./Stage";
import { Toolbar } from "./Toolbar";
import { useEditorShortcuts } from "./shortcuts";

const Grid = lazy(() => import("./Grid").then((m) => ({ default: m.Grid })));

const NOTES_KEY = "slides.showNotes";
const INSPECTOR_KEY = "slides.showInspector";

/**
 * The editor body (ported from slider's Editor without the chat, sources, notes editor and
 * version history): tool bar, stage with notes and the slide rail, and the inspector. The deck
 * route owns the page header, the store, live events and the comment data.
 */
export function EditorShell() {
	const store = useEditorStore();
	const insertImageRef = useRef<(() => void) | null>(null);
	useBlocker({
		shouldBlockFn: async () => !(await store.flushAutosaves()),
		enableBeforeUnload: store.hasPendingWork,
	});
	useEffect(() => {
		const flushWhenHidden = () => {
			if (document.visibilityState === "hidden") void store.flushAutosaves();
		};
		document.addEventListener("visibilitychange", flushWhenHidden);
		return () => document.removeEventListener("visibilitychange", flushWhenHidden);
	}, [store]);
	const compact = useMediaQuery(COMPACT_VIEWPORT);
	const [showNotes, setShowNotes] = useState(true);
	const showInspector = useEditor((s) => s.inspectorOpen);
	const failedEdits = useEditor((s) => s.failedEdits);
	const errorMessage = useEditor((s) => s.errorMessage);
	const saving = useEditor((s) => s.saving);
	const [view, setView] = useState<"edit" | "grid">("edit");
	const exitView = useCallback(() => setView("edit"), []);
	useEditorShortcuts(false, () => insertImageRef.current?.(), view === "edit");
	const openView = (target: "edit" | "grid") => {
		if (target !== "edit") {
			store.closeCommentThread();
			store.stopMotionPreview();
			store.setCodePreview(null);
		}
		setView(target);
	};
	const openCommentId = useEditor((s) => s.openCommentId);
	const motionPreview = useEditor((s) => s.motionPreview);
	const codePreview = useEditor((s) => s.codePreview);
	const commentDraft = useEditor((s) => s.commentDraft);
	useEffect(() => {
		if (openCommentId || motionPreview || codePreview || commentDraft) setView("edit");
	}, [openCommentId, motionPreview, codePreview, commentDraft]);
	const compactEntered = useRef(false);
	useEffect(() => {
		if (compact) {
			compactEntered.current = true;
			setShowNotes(false);
			store.setInspectorOpen(false);
			return;
		}
		if (!compactEntered.current) {
			if (window.localStorage.getItem(NOTES_KEY) === "0") setShowNotes(false);
			if (window.localStorage.getItem(INSPECTOR_KEY) === "0") store.setInspectorOpen(false);
		}
	}, [compact, store]);
	useEffect(() => {
		if (!compact) window.localStorage.setItem(INSPECTOR_KEY, showInspector ? "1" : "0");
	}, [compact, showInspector]);
	const togglePane = (pane: "notes" | "inspector") => {
		if (pane === "notes") {
			setShowNotes((v) => {
				if (!compact) window.localStorage.setItem(NOTES_KEY, v ? "0" : "1");
				return !v;
			});
		} else store.setInspectorOpen(!showInspector);
	};

	const announcement = useEditor((s) => s.announcement);
	const comments = useCommentsBridge()?.comments ?? [];
	const commentCounts: Record<string, number> = {};
	for (const c of comments) {
		const slideId = c.anchors[0]?.slideId;
		if (c.state === "open" && slideId)
			commentCounts[slideId] = (commentCounts[slideId] ?? 0) + 1;
	}
	return (
		<>
			<output aria-live="polite" className="sr-only" data-testid="editor-announcer">
				{announcement}
			</output>
			<div className="relative flex min-h-0 flex-1 overflow-hidden" data-testid="editor">
				{compact && showInspector ? (
					<button
						type="button"
						aria-label="Close panel"
						className="absolute inset-0 z-30 bg-black/40"
						onClick={() => store.setInspectorOpen(false)}
						data-testid="drawer-backdrop"
					/>
				) : null}
				<div className="flex min-w-0 flex-1 flex-col" data-testid="artifact">
					<Toolbar
						view={view}
						onToggleView={(target) => openView(view === target ? "edit" : target)}
						insertImageRef={insertImageRef}
						panes={{ notes: showNotes, inspector: showInspector }}
						onTogglePane={togglePane}
					/>
					{errorMessage && !failedEdits ? (
						<div
							role="alert"
							className="flex shrink-0 items-center gap-3 border-b border-border px-3 py-2 text-sm text-destructive"
						>
							<p className="min-w-0 flex-1 break-words">{errorMessage}</p>
							<Button size="sm" variant="ghost" onClick={() => store.clearError()}>
								Dismiss error
							</Button>
						</div>
					) : null}
					{failedEdits ? (
						<div
							role="alert"
							data-testid="failed-edits"
							className="flex flex-wrap items-center gap-3 border-b border-border bg-muted px-4 py-3 text-sm"
						>
							<p className="min-w-0 flex-1 basis-64">
								{errorMessage ? <span className="text-destructive">{errorMessage} </span> : null}
								Your unsaved edits are still shown. Applying them replaces
								overlapping changes in the latest deck. Discarding them loads the
								latest saved deck.
							</p>
							<Button
								size="sm"
								disabled={saving === "saving"}
								onClick={() => void store.recoverEdits("apply")}
							>
								Apply my edits
							</Button>
							<Button
								size="sm"
								variant="secondary"
								disabled={saving === "saving"}
								onClick={() => void store.recoverEdits("discard")}
							>
								Discard my edits
							</Button>
						</div>
					) : null}
					<div className="flex min-h-0 flex-1">
						<div className="flex min-w-0 flex-1 flex-col">
							{view === "grid" ? (
								<Suspense fallback={<div className="flex-1 bg-canvas" />}>
									<Grid onExit={exitView} />
								</Suspense>
							) : (
								<>
									<Stage />
									{showNotes ? <NotesPanel /> : null}
									<Rail commentCounts={commentCounts} />
								</>
							)}
						</div>
						<Inspector overlay={compact} />
					</div>
				</div>
			</div>
		</>
	);
}
