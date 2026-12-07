import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
	BOUNDS,
	BUNDLED_FONTS,
	type DeckDocument,
	type DeckOp,
	PRESET_NAMES,
	SLIDE_ICONS,
	THEME_PRESETS,
	applyOps,
	deckOp,
	emptySlide,
	parseSlideHtml,
	serializeSlide,
	themeColors,
} from "@slides/deck-model";
import {
	DeckStore,
	MAX_ANIMATE_OPS,
	SLIDES_REFERENCE_TOPICS,
	StoreError,
	animateOp,
	animationReadBack,
	animationSteps,
	captureSlide,
	chartSpec,
	exportAllPngs,
	exportPdf,
	exportSlidePng,
	exportStandaloneHtml,
	getSharedRenderer,
	lowerAnimateOps,
	readSlidesReference,
	renderChartPng,
	sanitizeSvg,
	slugify,
} from "@slides/deck-store";
import { z } from "zod";

function okJson(data: unknown) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
	};
}

function errJson(code: string, message: string, details?: Record<string, unknown>) {
	return {
		isError: true,
		content: [
			{
				type: "text" as const,
				text: JSON.stringify({ ok: false, error: code, message, ...(details ?? {}) }, null, 2),
			},
		],
	};
}

function handleError(e: unknown) {
	if (e instanceof StoreError) return errJson(e.code, e.message, e.details);
	return errJson("INTERNAL", e instanceof Error ? e.message : String(e));
}

function slideSummary(doc: DeckDocument, id: string, file?: string) {
	const s = doc.slides[id]!;
	return {
		id,
		file,
		title: s.title,
		status: s.status,
		skipped: s.skipped,
		elements: Object.keys(s.elements).length,
		hasNotes: s.notes.length > 0,
		steps: animationSteps(s).length,
	};
}

export function createSlidesMcpServer(workspaceRoot: string) {
	const store = new DeckStore(workspaceRoot);
	const server = new McpServer({
		name: "slides",
		version: "0.1.0",
	});

	// 1. Reference guidance
	server.registerTool(
		"slides_reference",
		{
			title: "Slides Reference Guide",
			description: `Load detailed authoring, layout, typography, diagram, chart, local media, table, or animation reference guidance before writing slides or animations. Topics: ${SLIDES_REFERENCE_TOPICS.join(", ")}.`,
			inputSchema: {
				topic: z.enum(SLIDES_REFERENCE_TOPICS),
			},
		},
		async ({ topic }) => ({
			content: [{ type: "text", text: readSlidesReference(topic) }],
		}),
	);

	// 2. List decks
	server.registerTool(
		"decks_list",
		{
			title: "List Decks",
			description: "List all local slide decks under decks/ with their slugs, titles, slide counts, themes, and open comment counts.",
			inputSchema: {},
		},
		async () => {
			try {
				const decks = await store.listDecks();
				return okJson({ ok: true, decks, decksDir: store.decksDir });
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 3. Create deck
	server.registerTool(
		"deck_create",
		{
			title: "Create Deck",
			description: `Create a new local HTML slide deck folder under decks/<slug>/. Presets: ${Object.keys(THEME_PRESETS).join(", ")}.`,
			inputSchema: {
				title: z.string().min(1).max(300),
				slug: z.string().min(1).max(64).optional().describe("Folder name under decks/ (defaults to slugified title)."),
				preset: z.enum(["paper", "ink", "ocean", "sand"]).default("paper"),
			},
		},
		async ({ title, slug, preset }) => {
			try {
				const loaded = await store.createDeck({ title, slug, preset });
				return okJson({
					ok: true,
					slug: loaded.slug,
					dir: loaded.dir,
					rev: loaded.rev,
					slides: loaded.doc.slideOrder.map((id) =>
						slideSummary(loaded.doc, id, loaded.slideFiles[id]),
					),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 4. Deck get
	server.registerTool(
		"deck_get",
		{
			title: "Get Deck Overview",
			description: "Inspect a deck's metadata, theme, available bundled fonts, Lucide icon names count, sections, slide list (with ids, filenames, element counts, animation step counts), and open comment count.",
			inputSchema: {
				deck: z.string().describe("Deck slug (folder name under decks/)."),
			},
		},
		async ({ deck }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const comments = await store.loadComments(deck);
				return okJson({
					ok: true,
					slug: loaded.slug,
					dir: loaded.dir,
					rev: loaded.rev,
					title: loaded.doc.title,
					theme: loaded.doc.theme,
					fonts: BUNDLED_FONTS.map((f) => ({ fontId: f.fontId, family: f.family, generic: f.generic })),
					iconSampleCount: SLIDE_ICONS.length,
					sections: loaded.doc.sections,
					slides: loaded.doc.slideOrder.map((id) =>
						slideSummary(loaded.doc, id, loaded.slideFiles[id]),
					),
					openComments: comments.filter((c) => c.state === "open").length,
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 5. Deck set outline
	server.registerTool(
		"deck_set_outline",
		{
			title: "Set Deck Outline",
			description: "Create, rename, or reorder slides and sections in a deck in one atomic operation. Existing slides named by id keep their HTML content; slides without an id are created blank.",
			inputSchema: {
				deck: z.string(),
				title: z.string().min(1).max(300).optional(),
				slides: z
					.array(
						z.object({
							id: z.uuid().optional(),
							title: z.string().max(300),
							skipped: z.boolean().optional(),
						}),
					)
					.min(1)
					.max(100),
				sections: z
					.array(
						z.object({
							id: z.uuid().optional(),
							title: z.string().max(300),
							startIndex: z.number().int().min(0),
						}),
					)
					.optional(),
			},
		},
		async ({ deck, title, slides, sections }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const nextDoc: DeckDocument = structuredClone(loaded.doc);
				if (title !== undefined) nextDoc.title = title;
				const nextOrder: string[] = [];
				const nextSlides: DeckDocument["slides"] = {};
				for (const item of slides) {
					if (item.id && loaded.doc.slides[item.id]) {
						const prev = structuredClone(loaded.doc.slides[item.id]!);
						prev.title = item.title;
						if (item.skipped !== undefined) prev.skipped = item.skipped;
						nextSlides[item.id] = prev;
						nextOrder.push(item.id);
					} else {
						const id = item.id ?? randomUUID();
						const blank = emptySlide(id, item.title, "ready");
						blank.background = structuredClone(nextDoc.theme.background);
						if (item.skipped !== undefined) blank.skipped = item.skipped;
						nextSlides[id] = blank;
						nextOrder.push(id);
					}
				}
				nextDoc.slideOrder = nextOrder;
				nextDoc.slides = nextSlides;
				if (sections !== undefined) {
					nextDoc.sections = sections
						.filter((s) => nextOrder[s.startIndex])
						.map((s) => ({
							id: s.id ?? randomUUID(),
							title: s.title,
							description: "",
							startSlideId: nextOrder[s.startIndex]!,
						}));
				} else {
					nextDoc.sections = nextDoc.sections.filter((s) => nextSlides[s.startSlideId]);
				}
				const saved = await store.saveDeck(deck, nextDoc, { preserveFiles: loaded.slideFiles });
				return okJson({
					ok: true,
					rev: saved.rev,
					slides: saved.doc.slideOrder.map((id) =>
						slideSummary(saved.doc, id, saved.slideFiles[id]),
					),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 6. Theme apply
	server.registerTool(
		"theme_apply",
		{
			title: "Apply Deck Theme",
			description: "Switch a deck to a preset theme (paper, ink, ocean, sand) and/or override specific color tokens or heading/body fontIds.",
			inputSchema: {
				deck: z.string(),
				preset: z.enum(["paper", "ink", "ocean", "sand"]).optional(),
				name: z.string().max(120).optional(),
				colors: themeColors.partial().optional(),
				fonts: z
					.object({
						heading: z.string().min(1).max(64).optional(),
						body: z.string().min(1).max(64).optional(),
						mono: z.string().min(1).max(64).optional(),
					})
					.optional(),
			},
		},
		async ({ deck, preset, name, colors, fonts }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const base = preset
					? structuredClone(THEME_PRESETS[preset]!)
					: structuredClone(loaded.doc.theme);
				if (name) base.name = name;
				if (colors) base.colors = { ...base.colors, ...colors };
				if (fonts) {
					for (const [k, v] of Object.entries(fonts)) {
						if (v) base.fonts[k] = v;
					}
				}
				const { doc: nextDoc } = applyOps(loaded.doc, [
					{ type: "deck.set", changes: { theme: base } },
				]);
				const saved = await store.saveDeck(deck, nextDoc, { preserveFiles: loaded.slideFiles });
				return okJson({ ok: true, rev: saved.rev, theme: saved.doc.theme });
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 7. Slides read
	server.registerTool(
		"slides_read",
		{
			title: "Read Slides HTML",
			description: "Read up to 5 slides as canonical slider-html/1 markup along with animation steps summary, warnings, filename, and metadata.",
			inputSchema: {
				deck: z.string(),
				slideIds: z.array(z.uuid()).min(1).max(5).describe("Slide UUIDs from deck_get."),
			},
		},
		async ({ deck, slideIds }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const slides = [];
				for (const id of slideIds) {
					const slide = loaded.doc.slides[id];
					if (!slide) return errJson("NOT_FOUND", `Slide ${id} not found in deck "${deck}"`);
					slides.push({
						id,
						index: loaded.doc.slideOrder.indexOf(id) + 1,
						file: loaded.slideFiles[id],
						title: slide.title,
						skipped: slide.skipped,
						html: serializeSlide(slide, { doc: loaded.doc }),
						...animationReadBack(slide),
					});
				}
				return okJson({ ok: true, rev: loaded.rev, slides });
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 8. Slides write
	server.registerTool(
		"slides_write",
		{
			title: "Write Slides HTML",
			description: `Write (replace or insert) 1 to 5 slides using slider-html/1 markup. Each slide is a single <section id="UUID" data-slider-format="1" style="...">…</section> with an optional final <aside>speaker notes</aside>. Omitting data-clips on an element whose data-id matches the existing slide preserves its keyframe clips; pass data-clips="" to clear. Returns minted/final element ids, preservedClips, and animation steps.`,
			inputSchema: {
				deck: z.string(),
				slides: z
					.array(
						z.object({
							id: z.uuid().optional().describe("Existing slide UUID to replace, or omit to insert a new slide."),
							title: z.string().max(300).optional(),
							html: z.string().min(1),
							insertAt: z.number().int().min(0).optional().describe("0-based insertion index for a new slide (defaults to end)."),
						}),
					)
					.min(1)
					.max(5),
			},
		},
		async ({ deck, slides }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const nextDoc: DeckDocument = structuredClone(loaded.doc);
				const written = [];
				for (const item of slides) {
					const slideId = item.id ?? randomUUID();
					const existing = nextDoc.slides[slideId];
					const parsed = parseSlideHtml(item.html, {
						doc: nextDoc,
						slideId,
						existing,
						newId: () => randomUUID(),
					});
					if (!parsed.ok) {
						return errJson("VALIDATION", `Invalid slider-html/1 for slide ${slideId}`, {
							slideId,
							diagnostics: parsed.diagnostics,
						});
					}
					const nextSlide = {
						...parsed.slide,
						title: item.title ?? existing?.title ?? parsed.slide.title,
						status: "ready" as const,
						skipped: existing?.skipped ?? false,
					};
					nextDoc.slides[slideId] = nextSlide;
					if (!existing) {
						const pos =
							item.insertAt !== undefined
								? Math.max(0, Math.min(nextDoc.slideOrder.length, item.insertAt))
								: nextDoc.slideOrder.length;
						nextDoc.slideOrder.splice(pos, 0, slideId);
					}
					written.push({
						id: slideId,
						title: nextSlide.title,
						created: !existing,
						elementIds: Object.keys(nextSlide.elements),
						preservedClips: parsed.preservedClips,
						parseWarnings: parsed.warnings,
						...animationReadBack(nextSlide),
					});
				}
				const saved = await store.saveDeck(deck, nextDoc, { preserveFiles: loaded.slideFiles });
				return okJson({
					ok: true,
					rev: saved.rev,
					written: written.map((w) => ({ ...w, file: saved.slideFiles[w.id] })),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 9. Slide patch (DeckOp)
	server.registerTool(
		"slide_patch",
		{
			title: "Patch Slide Elements",
			description: "Apply targeted DeckOp operations (element.set, element.insert, element.remove, slide.set, table.cell.set, etc.) to a deck without rewriting full HTML.",
			inputSchema: {
				deck: z.string(),
				ops: z.array(deckOp).min(1).max(200),
			},
		},
		async ({ deck, ops }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const applied = applyOps(loaded.doc, ops as DeckOp[]);
				const saved = await store.saveDeck(deck, applied.doc, { preserveFiles: loaded.slideFiles });
				return okJson({
					ok: true,
					rev: saved.rev,
					changedSlideIds: applied.changedSlideIds,
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 10. Remove / reorder slides
	server.registerTool(
		"slides_remove",
		{
			title: "Remove Slides",
			description: "Delete one or more slides from a deck by UUID.",
			inputSchema: {
				deck: z.string(),
				slideIds: z.array(z.uuid()).min(1).max(50),
			},
		},
		async ({ deck, slideIds }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const ops: DeckOp[] = slideIds.map((slideId) => ({ type: "slide.remove", slideId }));
				const applied = applyOps(loaded.doc, ops);
				const saved = await store.saveDeck(deck, applied.doc, { preserveFiles: loaded.slideFiles });
				return okJson({
					ok: true,
					rev: saved.rev,
					remainingSlides: saved.doc.slideOrder.length,
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	server.registerTool(
		"slides_reorder",
		{
			title: "Reorder Slides",
			description: "Set the exact slide order of a deck (must list every slide UUID in the deck exactly once).",
			inputSchema: {
				deck: z.string(),
				slideOrder: z.array(z.uuid()).min(1),
			},
		},
		async ({ deck, slideOrder }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const applied = applyOps(loaded.doc, [{ type: "slides.order", ids: slideOrder }]);
				const saved = await store.saveDeck(deck, applied.doc, { preserveFiles: loaded.slideFiles });
				return okJson({
					ok: true,
					rev: saved.rev,
					slides: saved.doc.slideOrder.map((id) =>
						slideSummary(saved.doc, id, saved.slideFiles[id]),
					),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 11. slide_animate — structured animation & keyframe choreography tool
	server.registerTool(
		"slide_animate",
		{
			title: "Animate Slide Objects",
			description: `Animate pinned (position:absolute) objects on one slide with structured atomic ops (≤${MAX_ANIMATE_OPS}). Read slides_reference("animation") first. Kinds: appear/disappear (builds: fade|rise|drop|left|right|scale|pop, durationMs 0..${BOUNDS.buildDurationMs}, delayMs 0..${BOUNDS.buildDelayMs}), preset (named recipes: ${PRESET_NAMES.join(", ")} with durationMs, delayMs, staggerMs, distance), keyframes (custom property tracks opacity|x|y|scale|rotation with linear|ease-in|ease-out|ease-in-out|step easings, upsert by property+timeMs), clear (builds|clips|both). Out-of-range values reject cleanly without clamping. Verify visually with slide_render_animation.`,
			inputSchema: {
				deck: z.string(),
				slideId: z.uuid(),
				ops: z.array(animateOp).min(1).max(MAX_ANIMATE_OPS),
			},
		},
		async ({ deck, slideId, ops }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const slide = loaded.doc.slides[slideId];
				if (!slide) return errJson("NOT_FOUND", `Slide ${slideId} not found in deck "${deck}"`);
				const lowered = lowerAnimateOps(slide, ops, () => randomUUID());
				if (!lowered.ok) {
					return errJson(
						"VALIDATION",
						`ops[${lowered.opIndex}] (${ops[lowered.opIndex]!.kind}): ${lowered.reason}`,
						{ opIndex: lowered.opIndex },
					);
				}
				if (lowered.ops.length === 0) {
					return okJson({
						ok: true,
						rev: loaded.rev,
						changed: false,
						...animationReadBack(slide),
					});
				}
				const applied = applyOps(loaded.doc, lowered.ops);
				const saved = await store.saveDeck(deck, applied.doc, { preserveFiles: loaded.slideFiles });
				return okJson({
					ok: true,
					rev: saved.rev,
					changed: true,
					...animationReadBack(saved.doc.slides[slideId]!),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 12. slide_render — visual inspection via Chromium
	server.registerTool(
		"slide_render",
		{
			title: "Render Slides to PNG",
			description: "Render 1–3 slides as PNG images in headless Chromium for visual inspection, returning both trusted DOM overflow diagnostics and the rendered PNG(s). Omit afterStep for the static base composition; pass afterStep: k (0..N) to inspect the boundary pose after k animation steps.",
			inputSchema: {
				deck: z.string(),
				slideIds: z.array(z.uuid()).min(1).max(3),
				scale: z.union([z.literal(0.5), z.literal(1)]).default(0.5).describe("0.5 = 960x540 (default), 1 = 1920x1080."),
				afterStep: z.number().int().min(0).optional(),
			},
		},
		async ({ deck, slideIds, scale, afterStep }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const targetSlides = slideIds.map((id) => {
					const s = loaded.doc.slides[id];
					if (!s) throw new StoreError("NOT_FOUND", `Slide ${id} not found`);
					if (afterStep !== undefined) {
						const count = animationSteps(s).length;
						if (afterStep > count)
							throw new StoreError(
								"VALIDATION",
								`afterStep must be 0..${count} for slide ${id}`,
							);
					}
					return s;
				});
				const assetUrl = await store.embeddedAssetUrls(deck, targetSlides, { strict: true });
				const renderer = getSharedRenderer();
				const captures = await Promise.all(
					slideIds.map(async (id) => ({
						slideId: id,
						result: await captureSlide(renderer, {
							doc: loaded.doc,
							slideId: id,
							assetUrl,
							scale,
							afterStep,
						}),
					})),
				);
				return {
					content: [
						{
							type: "text" as const,
							text: JSON.stringify(
								{
									ok: true,
									rev: loaded.rev,
									afterStep,
									diagnostics: Object.fromEntries(
										captures.map((c) => [c.slideId, c.result.overflow]),
									),
								},
								null,
								2,
							),
						},
						...captures.map((c) => ({
							type: "image" as const,
							data: Buffer.from(c.result.png).toString("base64"),
							mimeType: "image/png",
						})),
					],
				};
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 13. slide_render_animation — timestamped animation storyboard capture
	server.registerTool(
		"slide_render_animation",
		{
			title: "Render Animation Storyboard",
			description: "Inspect one animation step as a timestamped PNG contact-sheet storyboard from Chromium's WAAPI playback. step:0 captures slide entry before any animation; step 1..N samples that animation step with prior steps at rest. Pass timesMs (1–12 strictly increasing integer ms values, e.g. [0] for a full-size still or specific pass-over timestamps) or omit for 9 evenly spaced samples.",
			inputSchema: {
				deck: z.string(),
				slideId: z.uuid(),
				step: z.number().int().min(0).default(0),
				timesMs: z.array(z.number().int().min(0)).min(1).max(12).optional(),
			},
		},
		async ({ deck, slideId, step, timesMs }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const slide = loaded.doc.slides[slideId];
				if (!slide) return errJson("NOT_FOUND", `Slide ${slideId} not found`);
				const steps = animationSteps(slide);
				const stepObj = step === 0 ? undefined : steps[step - 1];
				if (step !== 0 && !stepObj) {
					return errJson(
						"VALIDATION",
						`step must be 0 (slide entry) or 1..${steps.length}`,
					);
				}
				const durationMs = stepObj?.durationMs ?? 0;
				const chosenTimes = timesMs ?? [
					...new Set(Array.from({ length: 9 }, (_, i) => Math.round((durationMs * i) / 8))),
				];
				if (
					chosenTimes.some(
						(t, i) => t > durationMs || (i > 0 && t <= chosenTimes[i - 1]!),
					)
				) {
					return errJson(
						"VALIDATION",
						`timesMs must be strictly increasing and between 0 and ${durationMs}`,
					);
				}
				const assetUrl = await store.embeddedAssetUrls(deck, [slide], { strict: true });
				const renderer = getSharedRenderer();
				const capture = await captureSlide(renderer, {
					doc: loaded.doc,
					slideId,
					assetUrl,
					scale: 0.5,
					animation: { step, timesMs: chosenTimes },
				});
				return {
					content: [
						{
							type: "text" as const,
							text: JSON.stringify(
								{
									ok: true,
									rev: loaded.rev,
									step,
									durationMs,
									timesMs: chosenTimes,
									frameOrder: "left-to-right, top-to-bottom",
									overflow: capture.overflow,
								},
								null,
								2,
							),
						},
						{
							type: "image" as const,
							data: Buffer.from(capture.png).toString("base64"),
							mimeType: "image/png",
						},
					],
				};
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 14. assets_list
	server.registerTool(
		"assets_list",
		{
			title: "List Local Deck Assets",
			description: "List all local images (PNG, JPEG, WebP, GIF, SVG) and videos (MP4, WebM) available in decks/<slug>/assets/. Use returned assetId as src=\"asset:<assetId>\" (for <img>) or data-source=\"asset:<assetId>\" (for <x-video>).",
			inputSchema: {
				deck: z.string(),
			},
		},
		async ({ deck }) => {
			try {
				const assets = await store.listAssets(deck);
				return okJson({ ok: true, deck, assets });
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 15. svg_create
	server.registerTool(
		"svg_create",
		{
			title: "Create Sanitized SVG Asset",
			description: "Sanitize and save a standalone <svg> illustration (no <text>, <script>, external URLs, or inline style attributes) into decks/<slug>/assets/<name>.svg. Place it with <img src=\"asset:<assetId>\" data-svg data-view-box=\"...\"> and put text labels in editable deck <p> elements.",
			inputSchema: {
				deck: z.string(),
				name: z.string().min(1).max(80).describe("File name without extension (e.g. 'radar-needle')."),
				svg: z.string().min(1),
			},
		},
		async ({ deck, name, svg }) => {
			try {
				await store.loadDeck(deck);
				const clean = sanitizeSvg(svg);
				const filename = `${slugify(name)}.svg`;
				const assetId = await store.writeAsset(deck, filename, clean.svg);
				return okJson({
					ok: true,
					assetId,
					src: `asset:${assetId}`,
					viewBox: clean.viewBox,
					viewBoxAttr: clean.viewBox.join(" "),
					bytes: clean.bytes,
					notes: clean.notes,
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 16. chart_create
	server.registerTool(
		"chart_create",
		{
			title: "Create Data Chart PNG",
			description: "Render a 2x resolution Apache ECharts data visualization (bar, line, area, scatter, pie, doughnut) using the deck's theme colors and bundled fonts, and save it to decks/<slug>/assets/<name>.png. Place it with <img src=\"asset:<assetId>\" alt=\"...\" style=\"width:Wpx;height:Hpx;object-fit:contain\"> (without data-svg).",
			inputSchema: {
				deck: z.string(),
				name: z.string().min(1).max(80).describe("File name without extension (e.g. 'q3-revenue')."),
				chart: chartSpec,
			},
		},
		async ({ deck, name, chart }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const rendered = await renderChartPng(chart, loaded.doc);
				const filename = `${slugify(name)}.png`;
				const assetId = await store.writeAsset(deck, filename, rendered.png);
				return okJson({
					ok: true,
					assetId,
					src: `asset:${assetId}`,
					width: rendered.width,
					height: rendered.height,
					pixelWidth: rendered.pixelWidth,
					pixelHeight: rendered.pixelHeight,
					notes: rendered.notes,
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 17. Comments tools
	server.registerTool(
		"comments_list",
		{
			title: "List Review Comments",
			description: "Read local review comments left on a deck in the viewer UI (decks/<slug>/comments.json).",
			inputSchema: {
				deck: z.string(),
				state: z.enum(["open", "resolved", "all"]).default("open"),
			},
		},
		async ({ deck, state }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const all = await store.loadComments(deck);
				const threads = state === "all" ? all : all.filter((c) => c.state === state);
				return okJson({
					ok: true,
					deck,
					count: threads.length,
					threads: threads.map((t) => ({
						...t,
						slideNumber: loaded.doc.slideOrder.indexOf(t.anchor.slideId) + 1,
						slideTitle: loaded.doc.slides[t.anchor.slideId]?.title ?? "",
						slideFile: loaded.slideFiles[t.anchor.slideId] ?? null,
					})),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	server.registerTool(
		"comment_reply",
		{
			title: "Reply to Comment Thread",
			description: "Add an agent reply to a local review comment thread (and optionally mark it resolved).",
			inputSchema: {
				deck: z.string(),
				commentId: z.uuid(),
				body: z.string().min(1).max(8000),
				resolve: z.boolean().default(false),
			},
		},
		async ({ deck, commentId, body, resolve: shouldResolve }) => {
			try {
				let thread = await store.replyComment(deck, commentId, { author: "agent", body });
				if (shouldResolve) {
					thread = await store.updateComment(deck, commentId, { state: "resolved" });
				}
				return okJson({ ok: true, thread });
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 18. Export tool
	server.registerTool(
		"deck_export",
		{
			title: "Export Deck",
			description: "Export a deck to PDF (1920x1080 pages), PNG (one slide or all slides), or standalone self-contained interactive HTML with embedded assets and WAAPI animation playback. Saves files under exports/<deck>/.",
			inputSchema: {
				deck: z.string(),
				format: z.enum(["pdf", "png", "png-all", "html"]).default("pdf"),
				slideId: z.uuid().optional().describe("Required only when format is 'png' to pick a specific slide (defaults to first slide)."),
				includeSkipped: z.boolean().default(false),
				outDir: z.string().optional().describe("Optional custom output directory relative to workspace root."),
			},
		},
		async ({ deck, format, slideId, includeSkipped, outDir }) => {
			try {
				const loaded = await store.loadDeck(deck);
				const targetDir = resolve(
					workspaceRoot,
					outDir ?? join("exports", loaded.slug),
				);
				await mkdir(targetDir, { recursive: true });
				const assetUrl = await store.embeddedAssetUrls(
					deck,
					Object.values(loaded.doc.slides),
				);
				if (format === "html") {
					const { html, slideCount } = await exportStandaloneHtml(loaded.doc, {
						assetUrl,
						includeSkipped,
					});
					const filePath = join(targetDir, `${loaded.slug}.html`);
					await writeFile(filePath, html, "utf8");
					return okJson({ ok: true, format, files: [filePath], slideCount });
				}
				const renderer = getSharedRenderer();
				if (format === "pdf") {
					const { pdf, pages } = await exportPdf(renderer, loaded.doc, {
						assetUrl,
						includeSkipped,
					});
					const filePath = join(targetDir, `${loaded.slug}.pdf`);
					await writeFile(filePath, pdf);
					return okJson({ ok: true, format, files: [filePath], pages });
				}
				if (format === "png") {
					const targetSlideId = slideId ?? loaded.doc.slideOrder[0];
					if (!targetSlideId)
						return errJson("VALIDATION", "Deck has no slides to export");
					const { png } = await exportSlidePng(renderer, loaded.doc, targetSlideId, {
						assetUrl,
					});
					const idx = loaded.doc.slideOrder.indexOf(targetSlideId) + 1;
					const filePath = join(
						targetDir,
						`${String(idx).padStart(2, "0")}-${slugify(loaded.doc.slides[targetSlideId]!.title || "slide")}.png`,
					);
					await writeFile(filePath, png);
					return okJson({ ok: true, format, files: [filePath], slideId: targetSlideId });
				}
				const all = await exportAllPngs(renderer, loaded.doc, {
					assetUrl,
					includeSkipped,
				});
				const files: string[] = [];
				for (const item of all) {
					const filePath = join(
						targetDir,
						`${String(item.index + 1).padStart(2, "0")}-${slugify(item.title || "slide")}.png`,
					);
					await writeFile(filePath, item.png);
					files.push(filePath);
				}
				return okJson({ ok: true, format, files, count: files.length });
			} catch (e) {
				return handleError(e);
			}
		},
	);

	return { server, store };
}
