import { createCanvas, loadImage } from "@napi-rs/canvas";
import { SLIDE_HEIGHT, SLIDE_WIDTH } from "@slides/deck-model";
import type { ClipAnimation } from "@slides/slide-renderer";
import type { BrowserPage } from "./chromium";
import { StoreError } from "./errors";

export interface AnimationCapture {
	durationMs: number;
	elements: Array<[string, ClipAnimation[]]>;
	timesMs: number[];
}

export function assertNotAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted)
		throw new StoreError("UNAVAILABLE", "the capture was cancelled", { reason: "CANCELLED" });
}

export function storyboardCellWidth(sampleCount: number): number {
	return sampleCount === 1 ? SLIDE_WIDTH : 480;
}

export async function screenshotSlide(page: BrowserPage): Promise<Uint8Array> {
	const buf = await page.screenshot({
		type: "png",
		clip: { x: 0, y: 0, width: SLIDE_WIDTH, height: SLIDE_HEIGHT },
	});
	return new Uint8Array(buf);
}

/**
 * Seeks the presenter's compiled WAAPI tracks and returns a labelled contact sheet PNG.
 */
export async function captureStoryboard(
	page: BrowserPage,
	animation: AnimationCapture,
	signal?: AbortSignal,
) {
	const width = storyboardCellWidth(animation.timesMs.length);
	const height = (width * SLIDE_HEIGHT) / SLIDE_WIDTH;
	const label = 24;
	const columns = Math.min(3, animation.timesMs.length);
	const canvas = createCanvas(
		columns * width,
		Math.ceil(animation.timesMs.length / columns) * (height + label),
	);
	const ctx = canvas.getContext("2d");
	ctx.fillStyle = "#171717";
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await page.evaluate(
		({ elements, durationMs }) => {
			for (const anim of document.getAnimations()) anim.cancel();
			const built: Animation[] = [];
			for (const [id, tracks] of elements) {
				const node = document.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
				if (!node) continue;
				for (const { keyframes, composite } of tracks) {
					const anim = node.animate(keyframes, {
						duration: durationMs,
						fill: "backwards",
						composite,
					});
					anim.pause();
					built.push(anim);
				}
			}
			(window as unknown as { __slidesStoryboard: Animation[] }).__slidesStoryboard = built;
		},
		{ elements: animation.elements, durationMs: animation.durationMs },
	);
	for (const [index, timeMs] of animation.timesMs.entries()) {
		assertNotAborted(signal);
		await page.evaluate((t) => {
			for (const anim of (window as unknown as { __slidesStoryboard: Animation[] })
				.__slidesStoryboard)
				anim.currentTime = t;
		}, timeMs);
		const png = await screenshotSlide(page);
		const x = (index % columns) * width;
		const y = Math.floor(index / columns) * (height + label);
		ctx.drawImage(await loadImage(png), x, y + label, width, height);
		ctx.fillStyle = "#ffffff";
		ctx.font = "14px sans-serif";
		ctx.fillText(`${index + 1} · ${timeMs} ms`, x + 8, y + 17);
	}
	assertNotAborted(signal);
	return {
		png: new Uint8Array(canvas.toBuffer("image/png")),
		width: canvas.width,
		height: canvas.height,
	};
}
