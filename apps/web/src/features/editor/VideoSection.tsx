import type { ElementOf, Slide, TypedElementChanges } from "@slides/deck-model";
import { ElementView, createResolver } from "@slides/slide-renderer";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "~/components/ui/dialog";
import { Segmented } from "~/components/ui/segmented";
import { assetUrl } from "~/lib/asset-url";
import { useEditor } from "./core/EditorContext";
import { AutosaveInput } from "./core/useAutosave";
import { Field, Section } from "./fields";

/** A video's label and fit, with a player to preview it. */
export function VideoSection({
	slide,
	element: el,
	set,
}: {
	slide: Slide;
	element: ElementOf<"video">;
	set: (
		changes: Extract<TypedElementChanges, { type: "video" }>,
		label: string,
	) => Promise<boolean>;
}) {
	const doc = useEditor((s) => s.doc);
	return (
		<Section title="Video">
			{/* Previewing only plays the video, so it stays available on a locked element. */}
			<fieldset disabled={el.locked} className="contents">
				<Field label="Label">
					<AutosaveInput
						aria-label="Video label"
						value={el.alt}
						maxLength={200}
						onSave={(alt) => set({ type: "video", alt }, "Video label")}
					/>
				</Field>
				{el.source.kind === "upload" ? (
					<Field label="Fit">
						<Segmented
							aria-label="Video fit"
							value={el.fit}
							onChange={(fit) => set({ type: "video", fit }, "Video fit")}
							options={[
								{ value: "contain", label: "Contain" },
								{ value: "cover", label: "Cover" },
							]}
						/>
					</Field>
				) : null}
			</fieldset>
			<Dialog>
				<DialogTrigger asChild>
					<Button size="sm" variant="secondary">
						Preview video
					</Button>
				</DialogTrigger>
				<DialogContent
					title={el.alt || "Video preview"}
					description="Play, pause, seek, or adjust the volume. Close to stop playback."
					className="max-w-3xl"
				>
					<div className="relative aspect-video overflow-hidden rounded-md bg-black">
						<ElementView
							slide={slide}
							element={el}
							resolver={createResolver(doc, assetUrl)}
							mediaPlayback
							elementStyle={() => ({
								position: "relative",
								left: 0,
								top: 0,
								width: "100%",
								height: "100%",
								transform: "none",
							})}
						/>
					</div>
				</DialogContent>
			</Dialog>
			<p className="text-xs text-muted-foreground">
				Play in the audience window when presenting. PDF and PNG exports show a placeholder.
			</p>
		</Section>
	);
}
