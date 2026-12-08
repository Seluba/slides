import { parseYouTubeUrl, type Element } from "@slides/deck-model";
import { useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import {
	formatList,
	formatMiB,
	MAX_VIDEO_BYTES,
	VIDEO_UPLOAD_ACCEPT,
	VIDEO_UPLOAD_FORMATS,
} from "~/lib/upload-limits";
import { useEditor, useEditorStore, useReadOnly } from "./core/EditorContext";
import { fitImageFrame, uploadVideo } from "./core/assets";
import { insertElement } from "./core/commands";
import { newVideoElement } from "./core/elements";

/** The "Add video" dialog, opened from the toolbar's Insert menu. */
export function InsertVideoDialog({
	open,
	onOpenChange: setOpen,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const store = useEditorStore();
	const slideId = useEditor((s) => s.activeSlideId);
	const readOnly = useReadOnly();
	const [url, setUrl] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const input = useRef<HTMLInputElement>(null);

	const insert = async (element: Element, target: string) => {
		if (await insertElement(store, target, element, "Insert video")) {
			setOpen(false);
			setUrl("");
		} else setError(store.getState().errorMessage ?? "Could not insert video");
	};

	const pickVideo = async (file: File | undefined) => {
		if (!file || !slideId) return;
		setBusy(true);
		setError(null);
		try {
			const asset = await uploadVideo(file);
			await insert(
				newVideoElement(
					fitImageFrame(asset.width, asset.height),
					{ kind: "upload", assetId: asset.id },
					file.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 200),
				),
				slideId,
			);
		} catch (e) {
			setError(e instanceof Error ? e.message : "Video upload failed");
		} finally {
			setBusy(false);
		}
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(value) => {
				if (!busy) {
					setOpen(value);
					setError(null);
				}
			}}
		>
			<DialogContent
				title="Add video"
				description="Videos play on click with sound and player controls."
			>
				<form
					onSubmit={(e) => {
						e.preventDefault();
						const videoId = parseYouTubeUrl(url);
						if (!videoId) {
							setError("Enter a valid YouTube video link.");
							return;
						}
						if (!slideId) return;
						setBusy(true);
						setError(null);
						void insert(
							newVideoElement(
								fitImageFrame(1280, 720),
								{ kind: "youtube", videoId },
								"YouTube video",
							),
							slideId,
						)
							.catch(() => setError("Could not insert video"))
							.finally(() => setBusy(false));
					}}
				>
					<label htmlFor="youtube-url" className="mb-1.5 block text-sm font-medium">
						YouTube link
					</label>
					<Input
						id="youtube-url"
						type="url"
						placeholder="https://www.youtube.com/watch?v=…"
						value={url}
						onChange={(e) => setUrl(e.target.value)}
						disabled={busy}
					/>
					<Button
						type="submit"
						className="mt-3"
						disabled={busy || readOnly || !url.trim()}
					>
						Add YouTube video
					</Button>
				</form>
				<div className="my-4 h-px bg-border" />
				<Button
					variant="secondary"
					disabled={busy || readOnly}
					onClick={() => input.current?.click()}
				>
					{busy ? "Adding video…" : "Upload video"}
				</Button>
				<p className="mt-2 text-xs text-muted-foreground">
					{`${formatList(
						VIDEO_UPLOAD_FORMATS.map((f) => f.label),
						"or",
					)}, up to ${formatMiB(MAX_VIDEO_BYTES)}.`}
				</p>
				<input
					ref={input}
					type="file"
					accept={VIDEO_UPLOAD_ACCEPT}
					className="hidden"
					data-testid="video-input"
					onChange={(e) => {
						const file = e.currentTarget.files?.[0];
						e.currentTarget.value = "";
						void pickVideo(file);
					}}
				/>
				{error ? (
					<p role="alert" className="mt-3 text-sm text-destructive">
						{error}
					</p>
				) : null}
			</DialogContent>
		</Dialog>
	);
}
