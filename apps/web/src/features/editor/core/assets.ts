/** Client-side asset uploads (same origin) and the frame a new image gets on the slide. */
import { SLIDE_HEIGHT, SLIDE_WIDTH } from "@slides/deck-model";
import { formatMiB, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from "~/lib/upload-limits";

export interface UploadedAsset {
	id: string;
	mimeType: string;
	width: number;
	height: number;
	byteSize: number;
}

/** The deck uploads go to; the editor sets it when it opens a deck. */
let uploadDeck = "";
export function setUploadDeck(slug: string): void {
	uploadDeck = slug;
}

/** Natural size of an image file, read in the browser (the server only stores bytes). */
async function imageSize(file: File): Promise<{ width: number; height: number }> {
	const url = URL.createObjectURL(file);
	try {
		return await new Promise((resolve, reject) => {
			const img = new Image();
			img.onload = () =>
				resolve({ width: img.naturalWidth || 800, height: img.naturalHeight || 600 });
			img.onerror = () => reject(new Error("This file is not an image the browser can read"));
			img.src = url;
		});
	} finally {
		URL.revokeObjectURL(url);
	}
}

/** POSTs a file into `decks/<slug>/assets/`; the server answers with the path-form asset ref. */
async function postAsset(file: File, signal?: AbortSignal): Promise<{ assetId: string; mimeType: string; sizeBytes: number }> {
	if (!uploadDeck) throw new Error("No deck is open for uploads");
	const res = await fetch(`/api/decks/${encodeURIComponent(uploadDeck)}/assets/${encodeURIComponent(file.name || "upload")}`, {
		method: "POST",
		headers: {
			"content-type": file.type || "application/octet-stream",
			"x-filename": encodeURIComponent(file.name || "upload"),
		},
		body: file,
		signal,
		credentials: "same-origin",
	});
	const body = (await res.json().catch(() => null)) as
		| { assetId?: string; mimeType?: string; sizeBytes?: number; message?: string }
		| null;
	if (!res.ok || !body?.assetId) throw new Error(body?.message ?? `Upload failed (${res.status})`);
	return { assetId: body.assetId, mimeType: body.mimeType ?? file.type, sizeBytes: body.sizeBytes ?? file.size };
}

export async function uploadImage(file: File, signal?: AbortSignal): Promise<UploadedAsset> {
	if (file.size > MAX_IMAGE_BYTES)
		throw new Error(`Images are limited to ${formatMiB(MAX_IMAGE_BYTES)}`);
	const size = await imageSize(file);
	const asset = await postAsset(file, signal);
	return { id: asset.assetId, mimeType: asset.mimeType, byteSize: asset.sizeBytes, ...size };
}

/** Probe locally before uploading so unsupported codecs do not leave unusable slide elements. */
export async function uploadVideo(file: File): Promise<UploadedAsset> {
	if (file.size > MAX_VIDEO_BYTES)
		throw new Error(`Videos are limited to ${formatMiB(MAX_VIDEO_BYTES)}`);
	const mimeType = /\.webm$/i.test(file.name) ? "video/webm" : "video/mp4";
	const url = URL.createObjectURL(file);
	const video = document.createElement("video");
	video.preload = "metadata";
	let dimensions: { width: number; height: number };
	try {
		dimensions = await new Promise((resolve, reject) => {
			const timeout = window.setTimeout(
				() => reject(new Error("Video metadata timed out")),
				15_000,
			);
			video.onloadedmetadata = () => {
				window.clearTimeout(timeout);
				if (!video.videoWidth || !video.videoHeight)
					reject(new Error("Choose a video with a picture track"));
				else resolve({ width: video.videoWidth, height: video.videoHeight });
			};
			video.onerror = () => {
				window.clearTimeout(timeout);
				reject(
					new Error("This browser cannot play the video. Use MP4 (H.264/AAC) or WebM."),
				);
			};
			video.src = url;
		});
	} finally {
		video.removeAttribute("src");
		video.load();
		URL.revokeObjectURL(url);
	}
	const typed = file.type ? file : new File([file], file.name, { type: mimeType });
	const asset = await postAsset(typed);
	return { id: asset.assetId, mimeType: asset.mimeType, byteSize: asset.sizeBytes, ...dimensions };
}

/** Fits an image into the slide at up to 60% width, centered. */
export function fitImageFrame(
	width: number,
	height: number,
): { x: number; y: number; width: number; height: number; rotation: number } {
	const maxW = SLIDE_WIDTH * 0.6;
	const maxH = SLIDE_HEIGHT * 0.7;
	const scale = Math.min(1, maxW / width, maxH / height);
	// Tiny sources still get a usable box; the renderer scales them up.
	const minScale = Math.max(1, 64 / Math.max(width, height));
	const w = Math.round(width * (scale < 1 ? scale : minScale));
	const h = Math.round(height * (scale < 1 ? scale : minScale));
	return {
		x: Math.round((SLIDE_WIDTH - w) / 2),
		y: Math.round((SLIDE_HEIGHT - h) / 2),
		width: w,
		height: h,
		rotation: 0,
	};
}
