import { type Frame, SLIDE_HEIGHT, SLIDE_WIDTH } from "@slides/deck-model";
import { type DragEvent as ReactDragEvent, useEffect, useState } from "react";
import { isTextInput } from "~/lib/textInput";
import { fitImageFrame, uploadImage } from "./core/assets";
import { insertElement } from "./core/commands";
import { newImageElement } from "./core/elements";
import type { EditorStore } from "./core/store";

/**
 * Handles dragging image files onto the stage and pasting clipboard images directly onto
 * the active slide, placing each image at the drop point or centered on the slide.
 */
export function useStageImageImport({
	store,
	readOnly,
	hasSlide,
	toSlide,
}: {
	store: EditorStore;
	readOnly: boolean;
	hasSlide: boolean;
	toSlide: (clientX: number, clientY: number) => { x: number; y: number };
}) {
	const [dragOver, setDragOver] = useState(false);

	const insertImageFile = async (file: File, dropAt?: { x: number; y: number }) => {
		const targetSlideId = store.getState().activeSlideId;
		if (!targetSlideId || readOnly) return;
		try {
			const asset = await uploadImage(file);
			const fitted = fitImageFrame(asset.width, asset.height);
			const frame: Frame = dropAt
				? {
						...fitted,
						x: Math.round(
							Math.max(
								0,
								Math.min(SLIDE_WIDTH - fitted.width, dropAt.x - fitted.width / 2),
							),
						),
						y: Math.round(
							Math.max(
								0,
								Math.min(
									SLIDE_HEIGHT - fitted.height,
									dropAt.y - fitted.height / 2,
								),
							),
						),
					}
				: fitted;
			const element = newImageElement(
				frame,
				asset.id,
				file.name.replace(/\.[a-z0-9]+$/i, "") || "Pasted image",
			);
			await insertElement(store, targetSlideId, element, "Insert image");
		} catch (err) {
			store.setError((err as Error).message);
		}
	};

	useEffect(() => {
		const onPaste = (e: ClipboardEvent) => {
			if (readOnly || isTextInput(e.target)) return;
			const items = e.clipboardData?.items;
			if (!items) return;
			const file = Array.from(items)
				.find((item) => item.kind === "file" && item.type.startsWith("image/"))
				?.getAsFile();
			if (!file) return;
			e.preventDefault();
			void insertImageFile(file);
		};
		window.addEventListener("paste", onPaste);
		return () => window.removeEventListener("paste", onPaste);
	});

	const onDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
		if (readOnly || !hasSlide || !e.dataTransfer.types.includes("Files")) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = "copy";
		if (!dragOver) setDragOver(true);
	};

	const onDragLeave = (e: ReactDragEvent<HTMLDivElement>) => {
		if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
		setDragOver(false);
	};

	const onDrop = (e: ReactDragEvent<HTMLDivElement>) => {
		setDragOver(false);
		if (readOnly || !hasSlide) return;
		const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"));
		if (!files.length) return;
		e.preventDefault();
		const at = toSlide(e.clientX, e.clientY);
		files.forEach((file, i) => {
			void insertImageFile(file, { x: at.x + i * 24, y: at.y + i * 24 });
		});
	};

	return { dragOver, onDragOver, onDragLeave, onDrop };
}
