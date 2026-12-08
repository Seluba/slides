import {
	type DeckDocument,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	isPresentable,
	slideMotion,
} from "@slides/deck-model";
import {
	SLIDE_ROOT_CSS,
	boundaryStyles,
	compileStep,
	renderStaticSlideDocument,
	renderStaticSlideMarkup,
	staticHtmlDocument,
} from "@slides/slide-renderer";
import { type ChromiumRenderer, settleStaticPage } from "./chromium";
import { StoreError } from "./errors";
import { preloadDeckRendering } from "./diagrams";
import { type CustomFontEntry, embeddedFontFaceCss } from "./fonts";
import type { AssetUrlResolver } from "./render";
import { screenshotSlide } from "./storyboard";

export interface ExportOptions {
	includeSkipped?: boolean;
	assetUrl: AssetUrlResolver;
	customFonts?: readonly CustomFontEntry[];
	timeoutMs?: number;
}

export function eligibleForExport(
	doc: DeckDocument,
	opts: Pick<ExportOptions, "includeSkipped"> = {},
): string[] {
	return doc.slideOrder.filter((id) => isPresentable(doc.slides[id], opts));
}

function exportableIds(doc: DeckDocument, opts: ExportOptions): string[] {
	const ids = eligibleForExport(doc, opts);
	if (ids.length === 0) throw new StoreError("VALIDATION", "No eligible slides to export");
	return ids;
}

/** Multi-page 1920x1080 PDF via headless Chromium. */
export async function exportPdf(
	renderer: ChromiumRenderer,
	doc: DeckDocument,
	opts: ExportOptions,
): Promise<{ pdf: Uint8Array; pages: number }> {
	const ids = exportableIds(doc, opts);
	const [fontFaceCss] = await Promise.all([
		embeddedFontFaceCss(opts.customFonts),
		preloadDeckRendering(doc, ids, opts.customFonts),
	]);
	const html = staticHtmlDocument({
		title: doc.title,
		css: `@page{size:${SLIDE_WIDTH}px ${SLIDE_HEIGHT}px;margin:0}html,body{margin:0;padding:0}.page{width:${SLIDE_WIDTH}px;height:${SLIDE_HEIGHT}px;overflow:hidden;page-break-after:always;break-after:page}.page:last-child{page-break-after:auto}
${fontFaceCss}
${SLIDE_ROOT_CSS}`,
		body: ids
			.map(
				(slideId) =>
					`<div class="page">${renderStaticSlideMarkup({ doc, slideId, assetUrl: opts.assetUrl })}</div>`,
			)
			.join(""),
	});
	return renderer.withPage({ timeoutMs: opts.timeoutMs ?? 60_000 }, async (page) => {
		await page.setContent(html, { waitUntil: "load" });
		await settleStaticPage(page);
		const pdf = await page.pdf({
			width: `${SLIDE_WIDTH}px`,
			height: `${SLIDE_HEIGHT}px`,
			printBackground: true,
			preferCSSPageSize: true,
			margin: { top: 0, right: 0, bottom: 0, left: 0 },
		});
		return { pdf: new Uint8Array(pdf), pages: ids.length };
	});
}

/** Single-slide 1920x1080 PNG via headless Chromium. */
export async function exportSlidePng(
	renderer: ChromiumRenderer,
	doc: DeckDocument,
	slideId: string,
	opts: ExportOptions,
): Promise<{ slideId: string; png: Uint8Array }> {
	if (!doc.slides[slideId]) throw new StoreError("NOT_FOUND", `Slide ${slideId} not found`);
	const [fontFaceCss] = await Promise.all([
		embeddedFontFaceCss(opts.customFonts),
		preloadDeckRendering(doc, [slideId], opts.customFonts),
	]);
	return renderer.withPage({ timeoutMs: opts.timeoutMs ?? 30_000 }, async (page) => {
		await page.setContent(
			renderStaticSlideDocument({ doc, slideId, fontFaceCss, assetUrl: opts.assetUrl }),
			{ waitUntil: "load" },
		);
		await settleStaticPage(page);
		return { slideId, png: await screenshotSlide(page) };
	});
}

/** Export every eligible slide as a 1920x1080 PNG. */
export async function exportAllPngs(
	renderer: ChromiumRenderer,
	doc: DeckDocument,
	opts: ExportOptions,
): Promise<Array<{ index: number; slideId: string; title: string; png: Uint8Array }>> {
	const ids = exportableIds(doc, opts);
	const [fontFaceCss] = await Promise.all([
		embeddedFontFaceCss(opts.customFonts),
		preloadDeckRendering(doc, ids, opts.customFonts),
	]);
	const results: Array<{ index: number; slideId: string; title: string; png: Uint8Array }> = [];
	for (const [index, slideId] of ids.entries()) {
		const png = await renderer.withPage({ timeoutMs: opts.timeoutMs ?? 30_000 }, async (page) => {
			await page.setContent(
				renderStaticSlideDocument({ doc, slideId, fontFaceCss, assetUrl: opts.assetUrl }),
				{ waitUntil: "load" },
			);
			await settleStaticPage(page);
			return screenshotSlide(page);
		});
		results.push({ index, slideId, title: doc.slides[slideId]!.title, png });
	}
	return results;
}

function escapeHtml(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function escapeScriptJson(value: unknown): string {
	return JSON.stringify(value).replace(/<\//g, "<\\/");
}

/**
 * Self-contained single-file interactive HTML deck with embedded fonts, embedded images,
 * keyboard/click navigation, speaker notes toggle (N), fullscreen (F), and WAAPI animation playback.
 */
export async function exportStandaloneHtml(
	doc: DeckDocument,
	opts: ExportOptions,
): Promise<{ html: string; slideCount: number }> {
	const ids = exportableIds(doc, opts);
	const [fontFaceCss] = await Promise.all([
		embeddedFontFaceCss(opts.customFonts),
		preloadDeckRendering(doc, ids, opts.customFonts),
	]);

	const slideHtmls: string[] = [];
	const slideMeta: Array<{
		id: string;
		title: string;
		notes: string;
		stepCount: number;
		boundaries: Array<Record<string, Record<string, string | number>>>;
		steps: Array<{
			trigger: "click" | "after";
			durationMs: number;
			elements: Array<[string, Array<{ keyframes: Keyframe[]; composite: CompositeOperation }>]>;
		}>;
	}> = [];

	for (const slideId of ids) {
		const slide = doc.slides[slideId]!;
		const motion = slideMotion(slide);
		slideHtmls.push(
			`<div class="deck-slide" data-slide-id="${escapeHtml(slideId)}">${renderStaticSlideMarkup({
				doc,
				slideId,
				assetUrl: opts.assetUrl,
			})}</div>`,
		);
		const stepCount = motion.steps.length;
		const boundaries: Array<Record<string, Record<string, string | number>>> = [];
		for (let k = 0; k <= stepCount; k++) {
			const map = boundaryStyles(motion, k, { opacity: 0, pointerEvents: "none" });
			const obj: Record<string, Record<string, string | number>> = {};
			for (const [elId, css] of map) {
				obj[elId] = css as Record<string, string | number>;
			}
			boundaries.push(obj);
		}
		const steps = motion.steps.map((s, idx) => {
			const compiled = compileStep(slide, idx);
			return {
				trigger: s.trigger,
				durationMs: compiled.durationMs,
				elements: [...compiled.elements],
			};
		});
		slideMeta.push({
			id: slideId,
			title: slide.title,
			notes: slide.notes,
			stepCount,
			boundaries,
			steps,
		});
	}

	const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(doc.title)}</title>
<style>
${fontFaceCss}
${SLIDE_ROOT_CSS}
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#0f0f10;color:#ededef;font-family:"Inter",system-ui,sans-serif}
#stage{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;cursor:pointer}
#frame{position:relative;width:1920px;height:1080px;transform-origin:center center;overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,0.55)}
.deck-slide{position:absolute;inset:0;display:none}
.deck-slide.active{display:block}
#hud{position:fixed;bottom:16px;right:20px;display:flex;align-items:center;gap:10px;padding:6px 12px;border-radius:8px;background:rgba(17,17,19,0.78);border:1px solid rgba(255,255,255,0.12);font:500 12px/1 "IBM Plex Mono",ui-monospace,monospace;color:#e5e5e8;backdrop-filter:blur(8px);user-select:none}
#hud button{background:none;border:0;color:inherit;cursor:pointer;padding:2px 6px;border-radius:4px;font:inherit}
#hud button:hover{background:rgba(255,255,255,0.12)}
#notes{position:fixed;left:20px;bottom:16px;max-width:520px;max-height:220px;overflow:auto;padding:12px 16px;border-radius:8px;background:rgba(17,17,19,0.88);border:1px solid rgba(255,255,255,0.14);font:400 13px/1.5 "Inter",system-ui,sans-serif;color:#e5e5e8;display:none;white-space:pre-wrap}
#notes.open{display:block}
</style>
</head>
<body>
<div id="stage"><div id="frame">${slideHtmls.join("")}</div></div>
<div id="notes"></div>
<div id="hud">
  <button id="prev" title="Previous (Left)">←</button>
  <span id="counter">1 / ${ids.length}</span>
  <button id="next" title="Next (Right / Space)">→</button>
  <button id="notesBtn" title="Toggle Notes (N)">Notes</button>
  <button id="fsBtn" title="Fullscreen (F)">FS</button>
</div>
<script>
const META = ${escapeScriptJson(slideMeta)};
const slides = Array.from(document.querySelectorAll(".deck-slide"));
const frame = document.getElementById("frame");
const counter = document.getElementById("counter");
const notesEl = document.getElementById("notes");
let idx = 0, step = 0, anims = [], timer = null;

function fit() {
  const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  frame.style.transform = "scale(" + s + ")";
}
window.addEventListener("resize", fit);
fit();

function clearAnims() {
  if (timer) { clearTimeout(timer); timer = null; }
  for (const a of anims) a.cancel();
  anims = [];
}

function applyBoundary(slideIdx, k) {
  const root = slides[slideIdx];
  const styles = META[slideIdx].boundaries[k] || {};
  for (const node of root.querySelectorAll("[data-id]")) {
    const id = node.getAttribute("data-id");
    const st = styles[id];
    node.style.opacity = st && st.opacity !== undefined ? String(st.opacity) : "";
    node.style.pointerEvents = st && st.pointerEvents !== undefined ? String(st.pointerEvents) : "";
    node.style.translate = st && st.translate !== undefined ? String(st.translate) : "";
    node.style.scale = st && st.scale !== undefined ? String(st.scale) : "";
    node.style.rotate = st && st.rotate !== undefined ? String(st.rotate) : "";
  }
}

function updateHud() {
  const m = META[idx];
  counter.textContent = (idx + 1) + " / " + META.length + (m.stepCount ? " · " + step + "/" + m.stepCount : "");
  notesEl.textContent = m.notes || "(No speaker notes)";
}

function playStep(k) {
  const m = META[idx];
  const st = m.steps[k - 1];
  step = k;
  applyBoundary(idx, step);
  updateHud();
  if (!st || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    chainAuto();
    return;
  }
  const root = slides[idx];
  for (const [elId, tracks] of st.elements) {
    const node = root.querySelector('[data-id="' + CSS.escape(elId) + '"]');
    if (!node) continue;
    for (const tr of tracks) {
      anims.push(node.animate(tr.keyframes, { duration: Math.max(1, st.durationMs), fill: "backwards", composite: tr.composite }));
    }
  }
  timer = setTimeout(() => { timer = null; chainAuto(); }, st.durationMs);
}

function chainAuto() {
  const m = META[idx];
  if (step < m.stepCount && m.steps[step].trigger === "after") {
    playStep(step + 1);
  }
}

function showSlide(nextIdx, atEnd) {
  clearAnims();
  idx = Math.max(0, Math.min(META.length - 1, nextIdx));
  slides.forEach((el, i) => el.classList.toggle("active", i === idx));
  step = atEnd ? META[idx].stepCount : 0;
  applyBoundary(idx, step);
  updateHud();
  if (!atEnd) chainAuto();
}

function next() {
  if (timer) { clearAnims(); applyBoundary(idx, step); chainAuto(); return; }
  if (step < META[idx].stepCount) { playStep(step + 1); return; }
  if (idx < META.length - 1) showSlide(idx + 1, false);
}

function prev() {
  clearAnims();
  if (step > 0) { step--; applyBoundary(idx, step); updateHud(); return; }
  if (idx > 0) showSlide(idx - 1, true);
}

document.getElementById("next").addEventListener("click", (e) => { e.stopPropagation(); next(); });
document.getElementById("prev").addEventListener("click", (e) => { e.stopPropagation(); prev(); });
document.getElementById("notesBtn").addEventListener("click", (e) => { e.stopPropagation(); notesEl.classList.toggle("open"); });
document.getElementById("fsBtn").addEventListener("click", (e) => { e.stopPropagation(); if (!document.fullscreenElement) document.documentElement.requestFullscreen?.(); else document.exitFullscreen?.(); });
document.getElementById("stage").addEventListener("click", next);
window.addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight" || e.key === " " || e.key === "Enter" || e.key === "PageDown") { e.preventDefault(); next(); }
  else if (e.key === "ArrowLeft" || e.key === "Backspace" || e.key === "PageUp") { e.preventDefault(); prev(); }
  else if (e.key === "n" || e.key === "N") notesEl.classList.toggle("open");
  else if (e.key === "f" || e.key === "F") { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.(); else document.exitFullscreen?.(); }
});

showSlide(0, false);
</script>
</body>
</html>`;

	return { html, slideCount: ids.length };
}
