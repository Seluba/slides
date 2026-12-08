import type { ElementOf, TypedElementChanges } from "@slides/deck-model";
import { ImagePlus } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Segmented } from "~/components/ui/segmented";
import { assetUrl } from "~/lib/asset-url";
import { IMAGE_UPLOAD_ACCEPT } from "~/lib/upload-limits";
import { clamp01 } from "~/lib/utils";
import { useEditorStore } from "./core/EditorContext";
import { uploadImage } from "./core/assets";
import { Field, Section } from "./fields";
import { AutosaveInput } from "./core/useAutosave";

/** Cap on the crop preview height so a tall picture cannot stretch the panel. */
const CROP_PREVIEW_MAX_PX = 140;

type FocalPoint = { x: number; y: number };

/** Image fit, crop, alt text and replacement. */
export function ImageSection({
	element: el,
	set,
}: {
	element: ElementOf<"image">;
	set: (
		changes: Extract<TypedElementChanges, { type: "image" }>,
		label: string,
		group?: string,
	) => Promise<boolean>;
}) {
	const store = useEditorStore();
	const [measured, setMeasured] = useState<{
		assetId: string;
		width: number;
		height: number;
	} | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);
	// Ignore a probe that still reports the previous picture's pixels.
	const natural = measured?.assetId === el.assetId ? measured : null;
	const frame = el.placement.kind === "absolute" ? el.placement.frame : null;
	/** Keeps the footprint and the centre; only the aspect ratio changes. */
	const fitToImage = () => {
		if (!frame || !natural) return;
		const area = frame.width * frame.height;
		const width = Math.max(1, Math.round(Math.sqrt(area * (natural.width / natural.height))));
		const height = Math.max(1, Math.round(area / width));
		void set(
			{
				type: el.type,
				placement: {
					kind: "absolute",
					frame: {
						...frame,
						x: Math.round(frame.x + (frame.width - width) / 2),
						y: Math.round(frame.y + (frame.height - height) / 2),
						width,
						height,
					},
				},
			},
			"Fit frame to image",
		);
	};
	const replaceImage = async (file: File | undefined) => {
		if (!file) return;
		try {
			const asset = await uploadImage(file);
			await set({ type: el.type, assetId: asset.id }, "Replace image");
		} catch (e) {
			store.setError((e as Error).message);
		}
	};
	return (
		<Section title="Image">
			<Field label="Fit">
				<Segmented
					aria-label="Image fit"
					value={el.fit}
					onChange={(v) => set({ type: el.type, fit: v }, "Image fit")}
					options={[
						{ value: "cover", label: "Cover" },
						{ value: "contain", label: "Contain" },
					]}
				/>
			</Field>
			{el.fit === "cover" ? (
				<FocalPointField
					element={el}
					onCommit={(p, held) =>
						set({ type: el.type, focalPoint: p }, "Crop", held ? "crop" : undefined)
					}
				/>
			) : null}
			<Field label="Alt text">
				<AutosaveInput
					aria-label="Alt text"
					value={el.alt}
					maxLength={200}
					onSave={(alt) => set({ type: el.type, alt }, "Alt text")}
					className="h-7"
				/>
			</Field>
			<div className="flex flex-wrap items-center gap-2">
				<Button
					size="sm"
					variant="secondary"
					data-testid="replace-image"
					onClick={() => fileInput.current?.click()}
				>
					<ImagePlus /> Replace image…
				</Button>
				<Button
					size="sm"
					variant="ghost"
					data-testid="fit-frame"
					disabled={!frame || !natural}
					title="Match the frame to the picture's own aspect ratio"
					onClick={fitToImage}
				>
					Fit to image
				</Button>
			</div>
			<input
				ref={fileInput}
				type="file"
				accept={IMAGE_UPLOAD_ACCEPT}
				className="hidden"
				data-testid="replace-image-input"
				onChange={(e) => {
					const input = e.currentTarget;
					void replaceImage(input.files?.[0]).then(() => {
						input.value = "";
					});
				}}
			/>
			{/* Hidden probe: the picture's natural pixels back "Fit to image". */}
			<img
				src={assetUrl(el.assetId)}
				alt=""
				className="hidden"
				onLoad={(e) => {
					const img = e.currentTarget;
					if (img.naturalWidth && img.naturalHeight)
						setMeasured({
							assetId: el.assetId,
							width: img.naturalWidth,
							height: img.naturalHeight,
						});
				}}
			/>
		</Section>
	);
}

/**
 * Crop control (§5.3): the preview draws the frame's own clipping, so dragging it — or pressing
 * the arrow keys — slides the picture under the frame, which is exactly the `focalPoint` the
 * renderer feeds to `object-position`. `contain` has no overflow to pan, so this is offered for
 * cover only. The gesture stays local until pointer-up, like the stage transform.
 */
function FocalPointField({
	element: el,
	onCommit,
}: {
	element: ElementOf<"image">;
	/** `held` marks arrow-key steps, which coalesce while the key auto-repeats. */
	onCommit: (point: FocalPoint, held?: boolean) => void;
}) {
	const store = useEditorStore();
	const [draft, setDraft] = useState<FocalPoint | null>(null);
	const dragging = useRef(false);
	const boxRef = useRef<HTMLButtonElement>(null);
	const point = draft ?? el.focalPoint;
	const frame = el.placement.kind === "absolute" ? el.placement.frame : null;
	const ratio = frame && frame.height > 0 ? frame.width / frame.height : 16 / 9;

	const setFromPointer = (clientX: number, clientY: number) => {
		const box = boxRef.current;
		if (!box) return;
		const r = box.getBoundingClientRect();
		if (r.width < 1 || r.height < 1) return;
		setDraft({
			x: clamp01((clientX - r.left) / r.width),
			y: clamp01((clientY - r.top) / r.height),
		});
	};
	const flush = () => {
		if (draft && (draft.x !== el.focalPoint.x || draft.y !== el.focalPoint.y)) onCommit(draft);
		setDraft(null);
	};
	return (
		<div className="flex flex-col gap-1.5">
			<button
				ref={boxRef}
				type="button"
				aria-label="Crop: drag, or press the arrow keys, to move the picture in its frame"
				data-testid="image-crop"
				className="relative block w-full cursor-crosshair touch-none overflow-hidden rounded-md border border-border bg-surface-2 p-0 select-none"
				style={{
					aspectRatio: `${ratio}`,
					maxWidth: `calc(${CROP_PREVIEW_MAX_PX}px * ${ratio})`,
				}}
				onPointerDown={(e) => {
					if (e.button !== 0) return;
					dragging.current = true;
					e.currentTarget.setPointerCapture(e.pointerId);
					setFromPointer(e.clientX, e.clientY);
				}}
				onPointerMove={(e) => {
					if (dragging.current) setFromPointer(e.clientX, e.clientY);
				}}
				onPointerUp={(e) => {
					if (!dragging.current) return;
					dragging.current = false;
					e.currentTarget.releasePointerCapture(e.pointerId);
					flush();
				}}
				onPointerCancel={() => {
					dragging.current = false;
					setDraft(null);
				}}
				onKeyDown={(e) => {
					const step = e.shiftKey ? 0.1 : 0.01;
					let delta: FocalPoint;
					switch (e.key) {
						case "ArrowLeft":
							delta = { x: -step, y: 0 };
							break;
						case "ArrowRight":
							delta = { x: step, y: 0 };
							break;
						case "ArrowUp":
							delta = { x: 0, y: -step };
							break;
						case "ArrowDown":
							delta = { x: 0, y: step };
							break;
						default:
							return;
					}
					// The arrows belong to the crop, not to the selected element.
					e.preventDefault();
					e.stopPropagation();
					setDraft(null);
					if (!e.repeat) store.sealGroup();
					onCommit(
						{ x: clamp01(point.x + delta.x), y: clamp01(point.y + delta.y) },
						true,
					);
				}}
			>
				<img
					src={assetUrl(el.assetId)}
					alt=""
					draggable={false}
					className="block h-full w-full"
					style={{
						objectFit: el.fit,
						objectPosition: `${point.x * 100}% ${point.y * 100}%`,
					}}
				/>
				<span className="pointer-events-none absolute inset-0" aria-hidden>
					<span
						className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-brand bg-background/70"
						style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
					/>
				</span>
			</button>
			<div className="flex items-center justify-between">
				<span
					className="font-mono text-xs text-muted-foreground"
					data-testid="image-crop-readout"
				>
					{Math.round(point.x * 100)}% · {Math.round(point.y * 100)}%
				</span>
				<button
					type="button"
					className="rounded text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
					disabled={point.x === 0.5 && point.y === 0.5}
					onClick={() => onCommit({ x: 0.5, y: 0.5 })}
				>
					Center image
				</button>
			</div>
		</div>
	);
}
