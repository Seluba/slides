import type { Frame, Slide } from "@slides/deck-model";
import { Mark } from "@tiptap/core";
import { type Editor as TipTapEditor, EditorContent, useEditor as useTipTap } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { type CSSProperties, useEffect, useState } from "react";
import {
	type Resolver,
	createResolver,
	fillToCss,
	insetsToCss,
	typographyToCss,
} from "@slides/slide-renderer";
import { useEditor, useEditorStore } from "./core/EditorContext";
import { TEXT_PLACEHOLDER, plainText } from "./core/elements";
import { pmToRichText, richTextToPM } from "./richtext";
import { useAutosave } from "./core/useAutosave";

/** Preserves and renders run-level inline color, font, and size marks inside TipTap. */
function createRunStyleMark(resolver: Resolver) {
	return Mark.create({
		name: "runStyle",
		addAttributes() {
			return {
				color: { default: null },
				font: { default: null },
				size: { default: null },
			};
		},
		parseHTML() {
			return [{ tag: "span[data-run-style]" }];
		},
		renderHTML({ HTMLAttributes }) {
			const parts: string[] = [];
			if (HTMLAttributes.color) parts.push(`color:${resolver.color(HTMLAttributes.color)}`);
			if (HTMLAttributes.font)
				parts.push(`font-family:${resolver.fontFamily(HTMLAttributes.font)}`);
			if (typeof HTMLAttributes.size === "number")
				parts.push(`font-size:${HTMLAttributes.size}px`);
			return [
				"span",
				{ "data-run-style": "", ...(parts.length ? { style: parts.join(";") } : {}) },
				0,
			];
		},
	});
}

/**
 * In-place rich text editing (§5.3): TipTap mounts only while editing, positioned
 * over the static element with identical typography. Each idle save (300 ms) and the
 * final flush is its own undo step; while focused, ⌘Z is TipTap's local undo and its
 * result saves as a further delta (docs/HISTORY-PLAN.md §3).
 */
export function TextEditor({
	slide,
	elementId,
	frame,
	onEditor,
}: {
	slide: Slide;
	elementId: string;
	/** Slide-space frame of the element (covers absolute, flow, and grouped text alike). */
	frame?: Frame;
	/** Exposes the TipTap instance so the selection toolbar can format the text selection. */
	onEditor?: (editor: TipTapEditor | null) => void;
}) {
	const store = useEditorStore();
	const doc = useEditor((s) => s.doc);
	const el = slide.elements[elementId];
	const text = el?.type === "text" ? el : null;
	const r = createResolver(doc, () => null);
	const [runStyle] = useState(() => createRunStyleMark(r));
	const draft = useAutosave(text?.text ?? null, (value) => {
		if (!value || !store.getState().doc.slides[slide.id]?.elements[elementId]) return;
		return store.commit(
			[
				{
					type: "element.set",
					slideId: slide.id,
					elementId,
					changes: { type: "text", text: value },
				},
			],
			"Edit text",
		);
	});

	const editor = useTipTap({
		immediatelyRender: false,
		extensions: [
			StarterKit.configure({
				heading: { levels: [1, 2, 3] },
				codeBlock: false,
				blockquote: false,
				horizontalRule: false,
				code: false,
				link: { openOnClick: false },
			}),
			runStyle,
		],
		content: text ? richTextToPM(text.text) : undefined,
		// A freshly inserted placeholder is selected whole so typing replaces it.
		autofocus: text && plainText(text.text) === TEXT_PLACEHOLDER ? "all" : "end",
		editorProps: {
			attributes: { class: "slider-text-editor", style: "outline:none;min-height:1em;" },
		},
		onUpdate: ({ editor: e }) => {
			if (!text) return;
			draft.setValue(pmToRichText(e.getJSON() as never, draft.value ?? undefined));
		},
	});

	useEffect(() => {
		onEditor?.(editor);
		return () => onEditor?.(null);
	}, [editor, onEditor]);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				store.setMode({ kind: "select" });
			}
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [store]);

	const f = frame ?? (text?.placement.kind === "absolute" ? text.placement.frame : null);
	if (!text || !f) return null;
	const boxStyle: CSSProperties = {
		opacity: text.style.opacity,
		background: text.style.fill.kind === "none" ? "transparent" : fillToCss(text.style.fill, r),
		border: text.style.border
			? `${text.style.border.width}px ${text.style.border.style} ${r.color(text.style.border.color)}`
			: undefined,
	};
	const { topLeft, topRight, bottomRight, bottomLeft } = text.style.radius;
	if (topLeft || topRight || bottomRight || bottomLeft)
		boxStyle.borderRadius = `${topLeft}px ${topRight}px ${bottomRight}px ${bottomLeft}px`;
	return (
		<div
			data-testid="text-editor"
			style={{
				position: "absolute",
				left: f.x,
				top: f.y,
				width: f.width,
				minHeight: f.height,
				transform: f.rotation ? `rotate(${f.rotation}deg)` : undefined,
				transformOrigin: "center center",
				padding: insetsToCss(text.padding),
				...boxStyle,
				...typographyToCss(text.typography, r),
				caretColor: "currentColor",
				outline: "1px solid var(--accent)",
				boxSizing: "border-box",
				zIndex: 10,
				whiteSpace: "pre-wrap",
				overflowWrap: "break-word",
			}}
			onPointerDown={(e) => e.stopPropagation()}
			onDoubleClick={(e) => e.stopPropagation()}
		>
			<EditorContent editor={editor} />
		</div>
	);
}
