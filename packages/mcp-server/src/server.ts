import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
	BOUNDS,
	BUNDLED_FONTS,
	type DeckDocument,
	type DeckOp,
	PRESET_NAMES,
	SLIDE_ICONS,
	THEME_PRESETS,
	availableFonts,
	deckOp,
	emptySlide,
	serializeSlide,
} from "@slides/deck-model";
import {
	CommentService,
	DeckEventBus,
	DeckService,
	DeckStore,
	type DeckWatcher,
	MAX_ANIMATE_OPS,
	SLIDES_MCP_INSTRUCTIONS,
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
	formatCommentsHandoff,
	getSharedRenderer,
	lowerAnimateOps,
	readActiveView,
	readSlidesReference,
	renderChartPng,
	resolveDeckTheme,
	sanitizeSvg,
	slugify,
	swapColorOps,
	themePatch,
	themeSource,
	toErrorEnvelope,
} from "@slides/deck-store";
import { z } from "zod";

export interface SlidesMcpOptions {
	workspaceRoot: string;
	store?: DeckStore;
	events?: DeckEventBus;
	watcher?: DeckWatcher;
	service?: DeckService;
	comments?: CommentService;
	sessionId?: string;
}

function okJson(data: unknown) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
	};
}

function handleError(err: unknown) {
	return {
		isError: true,
		content: [
			{
				type: "text" as const,
				text: JSON.stringify(toErrorEnvelope(err), null, 2),
			},
		],
	};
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

const outlineOrderEntry = z.strictObject({
	id: z.uuid().optional(),
	key: z.string().min(1).max(64).optional(),
	title: z.string().max(300).optional(),
	skipped: z.boolean().optional(),
});

const outlineSectionEntry = z.strictObject({
	id: z.uuid().optional(),
	title: z.string().max(300),
	description: z.string().max(1000).optional(),
	startRef: z.string().min(1).max(64),
});

const reorderSectionEntry = z.strictObject({
	id: z.uuid().optional(),
	title: z.string().max(300),
	description: z.string().max(1000).optional(),
	startSlideId: z.uuid(),
});

export function createSlidesMcpServer(input: string | SlidesMcpOptions) {
	const opts: SlidesMcpOptions = typeof input === "string" ? { workspaceRoot: input } : input;
	const workspaceRoot = opts.workspaceRoot;
	const store = opts.store ?? new DeckStore(workspaceRoot);
	const events = opts.events ?? new DeckEventBus();
	const watcher = opts.watcher;
	const service = opts.service ?? new DeckService(store, events, watcher);
	const comments = opts.comments ?? new CommentService(store, events);
	const sessionId = opts.sessionId ?? randomUUID();

	const server = new McpServer(
		{
			name: "slides",
			version: "0.2.0",
		},
		{
			instructions: SLIDES_MCP_INSTRUCTIONS,
			capabilities: {
				resources: {
					subscribe: true,
					listChanged: true,
				},
			},
		},
	);

	// Propagate deck/comment changes to MCP resource-updated notifications (BASE_LAYER §8, N6)
	const unsubscribeEvents = events.subscribeAll((evt) => {
		if (!server.isConnected()) return;
		void (async () => {
			try {
				const slug = await store.resolveDeckSlug(evt.deckId).catch(() => evt.deckId);
				if (evt.kind === "comment.changed") {
					await server.server
						.sendResourceUpdated({ uri: `slides://decks/${slug}/comments` })
						.catch(() => {});
					await server.server
						.sendResourceUpdated({
							uri: `slides://decks/${slug}/comments/${evt.payload.commentId}`,
						})
						.catch(() => {});
				} else if (evt.kind === "deck.changed") {
					await server.server
						.sendResourceUpdated({ uri: `slides://decks/${slug}/comments` })
						.catch(() => {});
				}
			} catch {
				// Best-effort notification
			}
		})();
	});

	// --- MCP Resources (BASE_LAYER §7, §13.2, N6, N8) ---

	server.registerResource(
		"active-view",
		"slides://view",
		{
			title: "Active Viewer State",
			description:
				"Live view context from the open local viewer or presenter (deck, slideId, selection, mode, animation step, openThreadId), or { connected: false, view: null } when no viewer heartbeat is active.",
			mimeType: "application/json",
		},
		async (uri) => {
			const active = await readActiveView(workspaceRoot);
			return {
				contents: [
					{
						uri: uri.href,
						mimeType: "application/json",
						text: JSON.stringify(active, null, 2),
					},
				],
			};
		},
	);

	server.registerResource(
		"deck-comments",
		new ResourceTemplate("slides://decks/{deck}/comments", {
			list: async () => {
				const decks = await store.listDecks();
				return {
					resources: decks.map((d) => ({
						uri: `slides://decks/${d.slug}/comments`,
						name: `${d.slug}-comments`,
						title: `Open comments for ${d.title}`,
						mimeType: "text/plain",
					})),
				};
			},
		}),
		{
			title: "Deck Open Comments Hand-off",
			description:
				"Formatted §7 hand-off prompt for all open, non-orphaned review comments on a deck.",
			mimeType: "text/plain",
		},
		async (uri, variables) => {
			const deck = String(variables.deck ?? "");
			const { loaded, threads } = await comments.list(deck, { state: "open" });
			const active = threads.filter((t) => !t.orphaned);
			const text =
				active.length > 0
					? formatCommentsHandoff(loaded, active)
					: `[Slide comments]\nDeck: decks/${loaded.slug} (id ${loaded.doc.id}) (rev ${loaded.rev})\nComment threads: 0\n\nNo open comments.`;
			return {
				contents: [{ uri: uri.href, mimeType: "text/plain", text }],
			};
		},
	);

	server.registerResource(
		"deck-comment-thread",
		new ResourceTemplate("slides://decks/{deck}/comments/{id}", { list: undefined }),
		{
			title: "Single Comment Thread Hand-off",
			description: "Formatted §7 hand-off prompt for a single review comment thread.",
			mimeType: "text/plain",
		},
		async (uri, variables) => {
			const deck = String(variables.deck ?? "");
			const id = String(variables.id ?? "");
			const { loaded, threads } = await comments.list(deck, { state: "all" });
			const found = threads.find((t) => t.id === id);
			if (!found) {
				throw new StoreError("NOT_FOUND", `Comment ${id} not found in deck "${deck}"`);
			}
			const text = formatCommentsHandoff(loaded, [found]);
			return {
				contents: [{ uri: uri.href, mimeType: "text/plain", text }],
			};
		},
	);

	// --- MCP Prompt (BASE_LAYER §7, N6) ---

	server.registerPrompt(
		"address_comments",
		{
			title: "Address Open Slide Comments",
			description:
				"Record an mcp-prompt submission on open review comments for a deck and return the §7 hand-off prompt.",
			argsSchema: {
				deck: z.string().min(1).describe("Deck slug or UUID"),
			},
		},
		async ({ deck }) => {
			const { loaded, threads, handoff } = await comments.submit(deck, {
				via: "mcp-prompt",
			});
			service.sealAgentGroup(loaded.doc.id);
			const text =
				threads.length > 0
					? handoff
					: `No open non-orphaned comments found in deck "${loaded.slug}" (rev ${loaded.rev}).`;
			return {
				description: `Address ${threads.length} open comment thread(s) in ${loaded.slug}`,
				messages: [
					{
						role: "user",
						content: {
							type: "text",
							text,
						},
					},
				],
			};
		},
	);

	// --- Tools (BASE_LAYER §6) ---

	// 1. slides_reference
	server.registerTool(
		"slides_reference",
		{
			title: "Slides Reference Guide",
			description: `Load detailed guide-core authoring, layout, typography, diagram, chart, local media, table, or animation guidance. Topics: ${SLIDES_REFERENCE_TOPICS.join(", ")}.`,
			inputSchema: {
				topic: z.enum(SLIDES_REFERENCE_TOPICS),
			},
		},
		async ({ topic }) => ({
			content: [{ type: "text", text: readSlidesReference(topic) }],
		}),
	);

	// 2. decks_list
	server.registerTool(
		"decks_list",
		{
			title: "List Decks",
			description:
				"List all local slide decks under decks/ with their ids, slugs, titles, slide counts, themes, and open comment counts.",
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

	// 3. deck_create
	server.registerTool(
		"deck_create",
		{
			title: "Create Deck",
			description: `Create a new local HTML slide deck folder under decks/<slug>/. Presets: ${Object.keys(THEME_PRESETS).join(", ")}.`,
			inputSchema: {
				title: z.string().min(1).max(300),
				slug: z
					.string()
					.min(1)
					.max(64)
					.optional()
					.describe("Folder name under decks/ (defaults to slugified title)."),
				preset: z.enum(["paper", "ink", "ocean", "sand"]).default("paper"),
			},
		},
		async ({ title, slug, preset }) => {
			try {
				const loaded = await store.createDeck({ title, slug, preset });
				service.rememberRev(loaded);
				return okJson({
					ok: true,
					id: loaded.doc.id,
					slug: loaded.slug,
					dir: loaded.dir,
					rev: loaded.rev,
					order: loaded.doc.slideOrder,
					slides: loaded.doc.slideOrder.map((id) =>
						slideSummary(loaded.doc, id, loaded.slideFiles[id]),
					),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 4. deck_get
	server.registerTool(
		"deck_get",
		{
			title: "Get Deck Overview",
			description:
				"Inspect a deck's metadata, rev, theme, available bundled fonts, sections, slide list (paginated via cursor/limit), open comment count, and any warnings. Accepts deck slug or UUID.",
			inputSchema: {
				deck: z.string().describe("Deck slug or UUID."),
				cursor: z.number().int().min(0).default(0),
				limit: z.number().int().min(1).max(100).default(100),
			},
		},
		async ({ deck, cursor, limit }) => {
			try {
				const loaded = await service.load(deck);
				const allComments = await store.loadCommentsBySlug(loaded.slug);
				const totalSlides = loaded.doc.slideOrder.length;
				const slice = loaded.doc.slideOrder.slice(cursor, cursor + limit);
				const nextCursor = cursor + slice.length < totalSlides ? cursor + slice.length : null;
				const customFonts = store.listCustomFonts(loaded.slug);
				const customById = new Map<string, { fontId: string; family: string; scope: string }>();
				for (const f of customFonts) {
					if (!customById.has(f.fontId)) {
						customById.set(f.fontId, {
							fontId: f.fontId,
							family: f.family,
							scope: f.scope,
						});
					}
				}
				return okJson({
					ok: true,
					id: loaded.doc.id,
					slug: loaded.slug,
					dir: loaded.dir,
					rev: loaded.rev,
					title: loaded.doc.title,
					theme: loaded.doc.theme,
					faces: loaded.doc.faces,
					fonts: [
						...BUNDLED_FONTS.map((f) => ({
							fontId: f.fontId,
							family: f.family,
							generic: f.generic,
							source: "bundled",
						})),
						...[...customById.values()].map((f) => ({
							fontId: f.fontId,
							family: f.family,
							source: f.scope,
						})),
					],
					iconSampleCount: SLIDE_ICONS.length,
					sections: loaded.doc.sections,
					thumbnailSlideId: loaded.doc.thumbnailSlideId ?? null,
					order: loaded.doc.slideOrder,
					totalSlides,
					nextCursor,
					slides: slice.map((id) => slideSummary(loaded.doc, id, loaded.slideFiles[id])),
					openComments: allComments.filter((c) => c.state === "open").length,
					...(loaded.warnings.length ? { warnings: loaded.warnings } : {}),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 5. deck_set_outline (BASE_LAYER §6)
	server.registerTool(
		"deck_set_outline",
		{
			title: "Set Deck Outline",
			description:
				"Add, rename, or reorder slides and sections in one atomic operation. This is the only way to add new slides (via `key` entries, which reserve pending slots and return `keys: { [key]: uuid }`). Every existing slide MUST appear in `order` (missing one returns VALIDATION). Requires `baseRev`.",
			inputSchema: {
				deck: z.string(),
				requestId: z.string().min(1).max(120).optional(),
				baseRev: z.string().min(1),
				title: z.string().min(1).max(300).optional(),
				order: z.array(outlineOrderEntry).min(1).max(100),
				sections: z.array(outlineSectionEntry).optional(),
				thumbnailSlideId: z.string().min(1).max(64).nullable().optional(),
			},
		},
		async (args) => {
			try {
				const { deck, requestId, baseRev, title, order, sections, thumbnailSlideId } = args;
				const hashInput = { deck, baseRev, title, order, sections, thumbnailSlideId };
				const replayed = service.checkReceipt<Record<string, unknown>>(
					requestId,
					"deck_set_outline",
					hashInput,
				);
				if (replayed) return okJson({ ...replayed, replayed: true });

				const loaded = await service.load(deck);
				service.assertBaseRev(loaded, baseRev);

				const seenIds = new Set<string>();
				const seenKeys = new Set<string>();
				const keys: Record<string, string> = {};
				const resolvedOrder: string[] = [];
				const ops: DeckOp[] = [];

				for (let i = 0; i < order.length; i++) {
					const entry = order[i]!;
					const hasId = entry.id !== undefined;
					const hasKey = entry.key !== undefined;
					if (hasId === hasKey) {
						throw new StoreError(
							"VALIDATION",
							`order[${i}] must provide exactly one of id or key`,
						);
					}
					if (hasId) {
						const id = entry.id!;
						if (!loaded.doc.slides[id]) {
							throw new StoreError("NOT_FOUND", `Slide ${id} not found in deck "${deck}"`);
						}
						if (seenIds.has(id)) {
							throw new StoreError("VALIDATION", `Duplicate slide id ${id} in order`);
						}
						seenIds.add(id);
						resolvedOrder.push(id);
						const existing = loaded.doc.slides[id]!;
						const slideChanges: Record<string, unknown> = {};
						if (entry.title !== undefined && entry.title !== existing.title) {
							slideChanges.title = entry.title;
						}
						if (entry.skipped !== undefined && entry.skipped !== existing.skipped) {
							slideChanges.skipped = entry.skipped;
						}
						if (Object.keys(slideChanges).length > 0) {
							ops.push({
								type: "slide.set",
								slideId: id,
								changes: slideChanges as Extract<DeckOp, { type: "slide.set" }>["changes"],
							});
						}
					} else {
						const key = entry.key!;
						if (seenKeys.has(key)) {
							throw new StoreError("VALIDATION", `Duplicate key "${key}" in order`);
						}
						if (!entry.title || !entry.title.trim()) {
							throw new StoreError(
								"VALIDATION",
								`order[${i}] with key "${key}" requires a non-empty title`,
							);
						}
						seenKeys.add(key);
						const newId = randomUUID();
						keys[key] = newId;
						resolvedOrder.push(newId);
						const blank = emptySlide(newId, entry.title, "pending");
						blank.background = structuredClone(loaded.doc.theme.background);
						if (entry.skipped !== undefined) blank.skipped = entry.skipped;
						ops.push({ type: "slide.insert", slide: blank, beforeId: null });
					}
				}

				const missing = loaded.doc.slideOrder.filter((id) => !seenIds.has(id));
				if (missing.length > 0) {
					throw new StoreError(
						"VALIDATION",
						`deck_set_outline must include every existing slide (missing: ${missing.join(", ")}). Use slides_remove to delete slides.`,
						{ missingSlideIds: missing },
					);
				}

				ops.push({ type: "slides.order", ids: resolvedOrder });

				const resolveRef = (ref: string, field: string): string => {
					if (keys[ref]) return keys[ref]!;
					if (seenIds.has(ref)) return ref;
					throw new StoreError("VALIDATION", `${field} "${ref}" does not match any id or key in order`);
				};

				const deckChanges: Record<string, unknown> = {};
				if (title !== undefined && title !== loaded.doc.title) deckChanges.title = title;
				if (sections !== undefined) {
					deckChanges.sections = sections.map((s, idx) => ({
						id: s.id ?? randomUUID(),
						title: s.title,
						description: s.description ?? "",
						startSlideId: resolveRef(s.startRef, `sections[${idx}].startRef`),
					}));
				}
				if (thumbnailSlideId !== undefined) {
					deckChanges.thumbnailSlideId =
						thumbnailSlideId === null
							? null
							: resolveRef(thumbnailSlideId, "thumbnailSlideId");
				}
				if (Object.keys(deckChanges).length > 0) {
					ops.push({
						type: "deck.set",
						changes: deckChanges as Extract<DeckOp, { type: "deck.set" }>["changes"],
					});
				}

				const res = await service.applyCommand({
					deck,
					baseRev,
					tool: "deck_set_outline",
					ops,
					label: "Set deck outline",
					actor: "agent",
					sessionId,
				});

				const payload = {
					ok: true,
					rev: res.rev,
					keys,
					order: res.loaded.doc.slideOrder,
					slides: res.loaded.doc.slideOrder.map((id) =>
						slideSummary(res.loaded.doc, id, res.loaded.slideFiles[id]),
					),
				};
				service.saveReceipt(requestId, "deck_set_outline", hashInput, payload);
				return okJson(payload);
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 6. slides_read (BASE_LAYER §6: ids 1..3)
	server.registerTool(
		"slides_read",
		{
			title: "Read Slides HTML",
			description:
				"Read 1–3 slides as canonical slider-html/1 markup along with rev, animation steps summary, warnings, filename, and metadata.",
			inputSchema: {
				deck: z.string(),
				ids: z.array(z.uuid()).min(1).max(3).describe("1–3 slide UUIDs from deck_get."),
			},
		},
		async ({ deck, ids }) => {
			try {
				const loaded = await service.load(deck);
				const slides = [];
				for (const id of ids) {
					const slide = loaded.doc.slides[id];
					if (!slide) {
						throw new StoreError("NOT_FOUND", `Slide ${id} not found in deck "${deck}"`);
					}
					slides.push({
						id,
						index: loaded.doc.slideOrder.indexOf(id) + 1,
						file: loaded.slideFiles[id],
						title: slide.title,
						status: slide.status,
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

	// 7. slides_write (BASE_LAYER §6: existing slides only, 1..3, format slider-html/1, baseRev)
	server.registerTool(
		"slides_write",
		{
			title: "Write Slides HTML",
			description:
				"Replace 1–3 existing slides using slider-html/1 markup. Slides must already exist (add new slots with deck_set_outline first). Sets status to 'ready' while preserving manifest title and skipped. Slide-scoped CAS on baseRev.",
			inputSchema: {
				deck: z.string(),
				requestId: z.string().min(1).max(120).optional(),
				baseRev: z.string().min(1),
				format: z.literal("slider-html/1").default("slider-html/1"),
				slides: z
					.array(
						z.strictObject({
							id: z.uuid(),
							html: z.string().min(1),
						}),
					)
					.min(1)
					.max(3),
			},
		},
		async ({ deck, requestId, baseRev, format, slides }) => {
			try {
				const targetIds = slides.map((s) => s.id);
				if (new Set(targetIds).size !== targetIds.length) {
					throw new StoreError("VALIDATION", "slides_write received duplicate slide ids");
				}
				const res = await service.applyCommand({
					deck,
					baseRev,
					requestId,
					tool: "slides_write",
					replaceSlides: slides,
					label: `Write ${slides.length} slide${slides.length === 1 ? "" : "s"} (${format})`,
					actor: "agent",
					sessionId,
					targetSlideIds: targetIds,
				});
				return okJson({
					ok: true,
					rev: res.rev,
					replayed: res.replayed,
					written: targetIds.map((id) => {
						const slide = res.loaded.doc.slides[id]!;
						return {
							id,
							file: res.loaded.slideFiles[id],
							title: slide.title,
							status: slide.status,
							elementIds: Object.keys(slide.elements),
							preservedClips: res.preservedClips?.[id] ?? [],
							...animationReadBack(slide),
						};
					}),
					...(res.parseWarnings?.length ? { parseWarnings: res.parseWarnings } : {}),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 8. slide_patch (BASE_LAYER §6: single slide `id`, baseRev, ops 1..200)
	server.registerTool(
		"slide_patch",
		{
			title: "Patch Single Slide",
			description:
				"Apply targeted DeckOp operations (1–200) to a single slide without rewriting full HTML. Any op targeting another slide or deck-level metadata fails with VALIDATION. Slide-scoped CAS on baseRev.",
			inputSchema: {
				deck: z.string(),
				requestId: z.string().min(1).max(120).optional(),
				baseRev: z.string().min(1),
				id: z.uuid(),
				ops: z.array(deckOp).min(1).max(200),
			},
		},
		async ({ deck, requestId, baseRev, id, ops }) => {
			try {
				for (let i = 0; i < ops.length; i++) {
					const op = ops[i]!;
					if (!("slideId" in op) || op.slideId !== id) {
						throw new StoreError(
							"VALIDATION",
							`ops[${i}] (${op.type}) must target slide ${id}`,
							{ opIndex: i, expectedSlideId: id },
						);
					}
				}
				const res = await service.applyCommand({
					deck,
					baseRev,
					requestId,
					tool: "slide_patch",
					ops: ops as DeckOp[],
					label: `Patch slide ${id.slice(0, 8)}`,
					actor: "agent",
					sessionId,
					targetSlideIds: [id],
				});
				return okJson({
					ok: true,
					rev: res.rev,
					replayed: res.replayed,
					changedSlideIds: res.changedSlideIds,
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 9. slides_remove (BASE_LAYER §6: ids, strict baseRev)
	server.registerTool(
		"slides_remove",
		{
			title: "Remove Slides",
			description: "Delete one or more slides from a deck by UUID. Strict CAS on baseRev.",
			inputSchema: {
				deck: z.string(),
				requestId: z.string().min(1).max(120).optional(),
				baseRev: z.string().min(1),
				ids: z.array(z.uuid()).min(1).max(50),
			},
		},
		async ({ deck, requestId, baseRev, ids }) => {
			try {
				const ops: DeckOp[] = ids.map((slideId) => ({ type: "slide.remove", slideId }));
				const res = await service.applyCommand({
					deck,
					baseRev,
					requestId,
					tool: "slides_remove",
					ops,
					label: `Remove ${ids.length} slide${ids.length === 1 ? "" : "s"}`,
					actor: "agent",
					sessionId,
				});
				return okJson({
					ok: true,
					rev: res.rev,
					replayed: res.replayed,
					remainingSlides: res.loaded.doc.slideOrder.length,
					order: res.loaded.doc.slideOrder,
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 10. slides_reorder (BASE_LAYER §6: order, optional sections, strict baseRev)
	server.registerTool(
		"slides_reorder",
		{
			title: "Reorder Slides",
			description:
				"Set the exact slide order of a deck (must list every slide UUID exactly once) and optionally update sections. Strict CAS on baseRev.",
			inputSchema: {
				deck: z.string(),
				requestId: z.string().min(1).max(120).optional(),
				baseRev: z.string().min(1),
				order: z.array(z.uuid()).min(1),
				sections: z.array(reorderSectionEntry).optional(),
			},
		},
		async ({ deck, requestId, baseRev, order, sections }) => {
			try {
				const ops: DeckOp[] = [{ type: "slides.order", ids: order }];
				if (sections !== undefined) {
					ops.push({
						type: "deck.set",
						changes: {
							sections: sections.map((s) => ({
								id: s.id ?? randomUUID(),
								title: s.title,
								description: s.description ?? "",
								startSlideId: s.startSlideId,
							})),
						},
					});
				}
				const res = await service.applyCommand({
					deck,
					baseRev,
					requestId,
					tool: "slides_reorder",
					ops,
					label: "Reorder slides",
					actor: "agent",
					sessionId,
				});
				return okJson({
					ok: true,
					rev: res.rev,
					replayed: res.replayed,
					order: res.loaded.doc.slideOrder,
					slides: res.loaded.doc.slideOrder.map((id) =>
						slideSummary(res.loaded.doc, id, res.loaded.slideFiles[id]),
					),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 11. slide_animate (BASE_LAYER §6: id, baseRev, slide-scoped CAS)
	server.registerTool(
		"slide_animate",
		{
			title: "Animate Slide Objects",
			description: `Animate pinned (position:absolute) objects on one slide with structured atomic ops (≤${MAX_ANIMATE_OPS}). Kinds: appear/disappear (durationMs 0..${BOUNDS.buildDurationMs}, delayMs 0..${BOUNDS.buildDelayMs}), preset (${PRESET_NAMES.join(", ")}), keyframes (opacity|x|y|scale|rotation), clear (builds|clips|both). Slide-scoped CAS on baseRev.`,
			inputSchema: {
				deck: z.string(),
				requestId: z.string().min(1).max(120).optional(),
				baseRev: z.string().min(1),
				id: z.uuid(),
				ops: z.array(animateOp).min(1).max(MAX_ANIMATE_OPS),
			},
		},
		async ({ deck, requestId, baseRev, id, ops }) => {
			try {
				const hashInput = { deck, baseRev, id, ops };
				const replayed = service.checkReceipt<Record<string, unknown>>(
					requestId,
					"slide_animate",
					hashInput,
				);
				if (replayed) return okJson({ ...replayed, replayed: true });

				const loaded = await service.load(deck);
				service.assertBaseRev(loaded, baseRev, [id]);
				const slide = loaded.doc.slides[id];
				if (!slide) {
					throw new StoreError("NOT_FOUND", `Slide ${id} not found in deck "${deck}"`);
				}
				const lowered = lowerAnimateOps(slide, ops, () => randomUUID());
				if (!lowered.ok) {
					throw new StoreError(
						"VALIDATION",
						`ops[${lowered.opIndex}] (${ops[lowered.opIndex]!.kind}): ${lowered.reason}`,
						{ opIndex: lowered.opIndex },
					);
				}
				if (lowered.ops.length === 0) {
					const payload = {
						ok: true,
						rev: loaded.rev,
						changed: false,
						...animationReadBack(slide),
					};
					service.saveReceipt(requestId, "slide_animate", hashInput, payload);
					return okJson(payload);
				}
				const res = await service.applyCommand({
					deck,
					baseRev,
					tool: "slide_animate",
					ops: lowered.ops,
					label: `Animate slide ${id.slice(0, 8)}`,
					actor: "agent",
					sessionId,
					targetSlideIds: [id],
				});
				const payload = {
					ok: true,
					rev: res.rev,
					changed: true,
					...animationReadBack(res.loaded.doc.slides[id]!),
				};
				service.saveReceipt(requestId, "slide_animate", hashInput, payload);
				return okJson(payload);
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 12–15. Themes family (BASE_LAYER §6 & §16.6: themes_list, theme_get, theme_apply, theme_swap)
	server.registerTool(
		"themes_list",
		{
			title: "List Available Themes",
			description:
				"List built-in theme presets and the deck's current theme metadata.",
			inputSchema: {
				deck: z.string(),
			},
		},
		async ({ deck }) => {
			try {
				const loaded = await service.load(deck);
				return okJson({
					ok: true,
					rev: loaded.rev,
					current: {
						name: loaded.doc.theme.name,
						colors: loaded.doc.theme.colors,
						fonts: loaded.doc.theme.fonts,
					},
					presets: Object.entries(THEME_PRESETS).map(([id, t]) => ({
						id,
						name: t.name,
						colors: t.colors,
						fonts: t.fonts,
					})),
					designs: [],
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	server.registerTool(
		"theme_get",
		{
			title: "Inspect Theme",
			description:
				"Read a theme from source: { kind: 'current' } | { kind: 'deck' } (inferred from slides) | { kind: 'preset', id }.",
			inputSchema: {
				deck: z.string(),
				source: themeSource,
			},
		},
		async ({ deck, source }) => {
			try {
				const loaded = await service.load(deck);
				const resolved = resolveDeckTheme(loaded.doc, source);
				return okJson({
					ok: true,
					rev: loaded.rev,
					theme: resolved,
					availableFonts: availableFonts(loaded.doc).map((f) => ({
						fontId: f.fontId,
						family: f.family,
					})),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	server.registerTool(
		"theme_apply",
		{
			title: "Apply Deck Theme",
			description:
				"Set the deck's theme metadata from a ThemeSource plus optional ThemePatch changes without rewriting existing element hex colors. Strict CAS on baseRev.",
			inputSchema: {
				deck: z.string(),
				requestId: z.string().min(1).max(120).optional(),
				baseRev: z.string().min(1),
				source: themeSource,
				changes: themePatch.optional(),
			},
		},
		async ({ deck, requestId, baseRev, source, changes }) => {
			try {
				const hashInput = { deck, baseRev, source, changes };
				const replayed = service.checkReceipt<Record<string, unknown>>(
					requestId,
					"theme_apply",
					hashInput,
				);
				if (replayed) return okJson({ ...replayed, replayed: true });

				const loaded = await service.load(deck);
				service.assertBaseRev(loaded, baseRev);
				const nextTheme = resolveDeckTheme(loaded.doc, source, changes);
				const res = await service.applyCommand({
					deck,
					baseRev,
					tool: "theme_apply",
					ops: [{ type: "deck.set", changes: { theme: nextTheme } }],
					label: `Apply theme "${nextTheme.name}"`,
					actor: "agent",
					sessionId,
				});
				const payload = {
					ok: true,
					rev: res.rev,
					theme: res.loaded.doc.theme,
				};
				service.saveReceipt(requestId, "theme_apply", hashInput, payload);
				return okJson(payload);
			} catch (e) {
				return handleError(e);
			}
		},
	);

	server.registerTool(
		"theme_swap",
		{
			title: "Swap Deck Theme and Remap Slide Colors",
			description:
				"Switch the deck's theme AND remap existing slide backgrounds and element paints matching the old theme palette to the new theme tokens/colors in one atomic commit. Strict CAS on baseRev.",
			inputSchema: {
				deck: z.string(),
				requestId: z.string().min(1).max(120).optional(),
				baseRev: z.string().min(1),
				source: themeSource,
				changes: themePatch.optional(),
			},
		},
		async ({ deck, requestId, baseRev, source, changes }) => {
			try {
				const hashInput = { deck, baseRev, source, changes };
				const replayed = service.checkReceipt<Record<string, unknown>>(
					requestId,
					"theme_swap",
					hashInput,
				);
				if (replayed) return okJson({ ...replayed, replayed: true });

				const loaded = await service.load(deck);
				service.assertBaseRev(loaded, baseRev);
				const nextTheme = resolveDeckTheme(loaded.doc, source, changes);
				const swapped = swapColorOps(loaded.doc, loaded.doc.theme, nextTheme);
				const ops: DeckOp[] = [
					{ type: "deck.set", changes: { theme: nextTheme } },
					...swapped.ops,
				];
				const res = await service.applyCommand({
					deck,
					baseRev,
					tool: "theme_swap",
					ops,
					label: `Swap theme to "${nextTheme.name}"`,
					actor: "agent",
					sessionId,
				});
				const payload = {
					ok: true,
					rev: res.rev,
					theme: res.loaded.doc.theme,
					remapped: {
						elements: swapped.elements,
						slides: swapped.slides,
						skipped: swapped.skipped,
					},
				};
				service.saveReceipt(requestId, "theme_swap", hashInput, payload);
				return okJson(payload);
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 16. assets_list
	server.registerTool(
		"assets_list",
		{
			title: "List Local Deck Assets",
			description:
				"List all local images and videos in decks/<slug>/assets/. Use returned assetId as src=\"asset:<assetId>\" or data-source=\"asset:<assetId>\".",
			inputSchema: {
				deck: z.string(),
			},
		},
		async ({ deck }) => {
			try {
				const loaded = await service.load(deck);
				const assets = await store.listAssets(loaded.slug);
				return okJson({ ok: true, deck: loaded.slug, assets });
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 17. asset_import (BASE_LAYER §6: local path OK, url -> UNAVAILABLE)
	server.registerTool(
		"asset_import",
		{
			title: "Import Local Asset",
			description:
				"Copy a local image or video file (`path`) into decks/<slug>/assets/. Remote `url` downloads are disabled in local slides and return UNAVAILABLE.",
			inputSchema: {
				deck: z.string(),
				path: z.string().min(1).optional().describe("Absolute or workspace-relative path to a local image/video file."),
				url: z.string().min(1).optional().describe("Remote URL (unsupported in local slides; returns UNAVAILABLE)."),
				name: z.string().min(1).max(120).optional().describe("Optional target filename inside assets/."),
			},
		},
		async ({ deck, path, url, name }) => {
			try {
				const imported = await store.importAsset(deck, { path, url, name });
				return okJson({ ok: true, ...imported });
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 18. svg_create
	server.registerTool(
		"svg_create",
		{
			title: "Create Sanitized SVG Asset",
			description:
				"Sanitize and save a standalone <svg> illustration into decks/<slug>/assets/<name>.svg. Place with <img src=\"asset:<assetId>\" data-svg data-view-box=\"...\">.",
			inputSchema: {
				deck: z.string(),
				name: z.string().min(1).max(80),
				svg: z.string().min(1),
			},
		},
		async ({ deck, name, svg }) => {
			try {
				const loaded = await service.load(deck);
				const clean = sanitizeSvg(svg);
				const filename = `${slugify(name)}.svg`;
				const assetId = await store.writeAsset(loaded.slug, filename, clean.svg);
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

	// 19. chart_create
	server.registerTool(
		"chart_create",
		{
			title: "Create Data Chart PNG",
			description:
				"Render a 2x resolution Apache ECharts data visualization using the deck's theme colors and bundled fonts into decks/<slug>/assets/<name>.png.",
			inputSchema: {
				deck: z.string(),
				name: z.string().min(1).max(80),
				chart: chartSpec,
			},
		},
		async ({ deck, name, chart }) => {
			try {
				const loaded = await service.load(deck);
				const customFonts = store.listCustomFonts(loaded.slug);
				const rendered = await renderChartPng(chart, loaded.doc, { customFonts });
				const filename = `${slugify(name)}.png`;
				const assetId = await store.writeAsset(loaded.slug, filename, rendered.png);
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

	// 20. slide_render (BASE_LAYER §5 & §6: ids 1..3, required baseRev, slide-scoped CAS)
	server.registerTool(
		"slide_render",
		{
			title: "Render Slides to PNG",
			description:
				"Render 1–3 slides as PNG images in headless Chromium for visual inspection, returning overflow diagnostics and PNGs. Requires `baseRev` (slide-scoped CAS).",
			inputSchema: {
				deck: z.string(),
				baseRev: z.string().min(1),
				ids: z.array(z.uuid()).min(1).max(3),
				scale: z
					.union([z.literal(0.5), z.literal(1)])
					.default(0.5)
					.describe("0.5 = 960x540 (default), 1 = 1920x1080."),
				afterStep: z.number().int().min(0).optional(),
			},
		},
		async ({ deck, baseRev, ids, scale, afterStep }) => {
			try {
				const loaded = await service.load(deck);
				service.assertBaseRev(loaded, baseRev, ids);
				const targetSlides = ids.map((id) => {
					const s = loaded.doc.slides[id];
					if (!s) throw new StoreError("NOT_FOUND", `Slide ${id} not found`);
					if (afterStep !== undefined) {
						const count = animationSteps(s).length;
						if (afterStep > count) {
							throw new StoreError(
								"VALIDATION",
								`afterStep must be 0..${count} for slide ${id}`,
							);
						}
					}
					return s;
				});
				const assetUrl = await store.embeddedAssetUrls(loaded.slug, targetSlides, {
					strict: true,
				});
				const customFonts = store.listCustomFonts(loaded.slug);
				const renderer = getSharedRenderer();
				const captures = await Promise.all(
					ids.map(async (id) => ({
						slideId: id,
						result: await captureSlide(renderer, {
							doc: loaded.doc,
							slideId: id,
							assetUrl,
							scale,
							afterStep,
							customFonts,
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

	// 21. slide_render_animation (BASE_LAYER §5 & §6: id, required baseRev, slide-scoped CAS)
	server.registerTool(
		"slide_render_animation",
		{
			title: "Render Animation Storyboard",
			description:
				"Inspect one animation step as a timestamped PNG contact-sheet storyboard from Chromium's WAAPI playback. Requires `baseRev` (slide-scoped CAS).",
			inputSchema: {
				deck: z.string(),
				baseRev: z.string().min(1),
				id: z.uuid(),
				step: z.number().int().min(0).default(0),
				timesMs: z.array(z.number().int().min(0)).min(1).max(12).optional(),
			},
		},
		async ({ deck, baseRev, id, step, timesMs }) => {
			try {
				const loaded = await service.load(deck);
				service.assertBaseRev(loaded, baseRev, [id]);
				const slide = loaded.doc.slides[id];
				if (!slide) throw new StoreError("NOT_FOUND", `Slide ${id} not found`);
				const steps = animationSteps(slide);
				const stepObj = step === 0 ? undefined : steps[step - 1];
				if (step !== 0 && !stepObj) {
					throw new StoreError(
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
					throw new StoreError(
						"VALIDATION",
						`timesMs must be strictly increasing and between 0 and ${durationMs}`,
					);
				}
				const assetUrl = await store.embeddedAssetUrls(loaded.slug, [slide], {
					strict: true,
				});
				const customFonts = store.listCustomFonts(loaded.slug);
				const renderer = getSharedRenderer();
				const capture = await captureSlide(renderer, {
					doc: loaded.doc,
					slideId: id,
					assetUrl,
					scale: 0.5,
					animation: { step, timesMs: chosenTimes },
					customFonts,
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

	// 22. comments_list (BASE_LAYER §4 & §6)
	server.registerTool(
		"comments_list",
		{
			title: "List Review Comments",
			description:
				"Read local review comment threads on a deck (v2 schema with anchors[], commentVersion, orphaned, submissions, sent, answered).",
			inputSchema: {
				deck: z.string(),
				state: z.enum(["open", "resolved", "all"]).default("open"),
			},
		},
		async ({ deck, state }) => {
			try {
				const { loaded, threads } = await comments.list(deck, { state });
				return okJson({
					ok: true,
					deck: loaded.slug,
					rev: loaded.rev,
					count: threads.length,
					threads: threads.map((t) => {
						const primarySlideId = t.anchors[0]?.slideId ?? null;
						return {
							...t,
							slideNumber: primarySlideId
								? loaded.doc.slideOrder.indexOf(primarySlideId) + 1
								: 0,
							slideTitle: primarySlideId
								? (loaded.doc.slides[primarySlideId]?.title ?? "")
								: "",
							slideFile: primarySlideId
								? (loaded.slideFiles[primarySlideId] ?? null)
								: null,
						};
					}),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 23. comment_reply (BASE_LAYER §4 & §6: NO resolve flag; required commentVersion)
	server.registerTool(
		"comment_reply",
		{
			title: "Reply to Comment Thread",
			description:
				"Post an agent reply to a review comment thread. Requires `commentVersion` (returns CONFLICT with current version and newReplies on mismatch). Only people resolve threads.",
			inputSchema: {
				deck: z.string(),
				requestId: z.string().min(1).max(120).optional(),
				commentId: z.uuid(),
				commentVersion: z.number().int().min(1),
				body: z.string().min(1).max(4000),
			},
		},
		async ({ deck, requestId, commentId, commentVersion, body }) => {
			try {
				const res = await comments.reply(deck, commentId, {
					author: "agent",
					body,
					commentVersion,
					requestId,
				});
				return okJson({
					ok: true,
					replayed: res.replayed,
					thread: res.thread,
					reply: res.reply,
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 24. deck_export (BASE_LAYER §3 & §6: defaults to decks/<slug>/exports/)
	server.registerTool(
		"deck_export",
		{
			title: "Export Deck",
			description:
				"Export a deck to PDF, PNG (single slide or all), or standalone interactive HTML. Defaults to decks/<slug>/exports/ (gitignored).",
			inputSchema: {
				deck: z.string(),
				format: z.string().default("pdf"),
				slideId: z.uuid().optional(),
				includeSkipped: z.boolean().default(false),
				outDir: z.string().optional(),
			},
		},
		async ({ deck, format, slideId, includeSkipped, outDir }) => {
			try {
				if (!["pdf", "png", "png-all", "html"].includes(format)) {
					throw new StoreError(
						"UNAVAILABLE",
						`Export format "${format}" is not supported by slides (supported: pdf, png, png-all, html)`,
					);
				}
				const loaded = await service.load(deck);
				const targetDir = outDir
					? resolve(workspaceRoot, outDir)
					: store.exportsDir(loaded.slug);
				await mkdir(targetDir, { recursive: true });
				const assetUrl = await store.embeddedAssetUrls(
					loaded.slug,
					Object.values(loaded.doc.slides),
				);
				const customFonts = store.listCustomFonts(loaded.slug);
				if (format === "html") {
					const { html, slideCount } = await exportStandaloneHtml(loaded.doc, {
						assetUrl,
						customFonts,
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
						customFonts,
						includeSkipped,
					});
					const filePath = join(targetDir, `${loaded.slug}.pdf`);
					await writeFile(filePath, pdf);
					return okJson({ ok: true, format, files: [filePath], pages });
				}
				if (format === "png") {
					const targetSlideId = slideId ?? loaded.doc.slideOrder[0];
					if (!targetSlideId) {
						throw new StoreError("VALIDATION", "Deck has no slides to export");
					}
					const { png } = await exportSlidePng(renderer, loaded.doc, targetSlideId, {
						assetUrl,
						customFonts,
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
					customFonts,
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

	// 25. fonts_list
	server.registerTool(
		"fonts_list",
		{
			title: "List Available Fonts",
			description:
				"List all bundled fonts plus any custom fonts discovered in `fonts/` (workspace-wide) and optional `decks/<slug>/fonts/` (deck-scoped).",
			inputSchema: {
				deck: z.string().optional().describe("Optional deck slug or UUID to include deck-scoped fonts."),
			},
		},
		async ({ deck }) => {
			try {
				const slug = deck ? await store.resolveDeckSlug(deck) : undefined;
				const custom = store.listCustomFonts(slug);
				return okJson({
					ok: true,
					bundled: BUNDLED_FONTS.map((f) => ({
						fontId: f.fontId,
						family: f.family,
						generic: f.generic,
					})),
					custom: custom.map((f) => ({
						fontId: f.fontId,
						family: f.family,
						weight: f.weight,
						style: f.style,
						format: f.format,
						scope: f.scope,
						filename: f.filename,
					})),
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	// 26. font_import
	server.registerTool(
		"font_import",
		{
			title: "Import Local Custom Font",
			description:
				"Copy a local .woff2, .woff, .ttf, or .otf font file into `fonts/` (workspace-wide) or `decks/<slug>/fonts/` (when `deck` is given) so slides, themes, charts, diagrams, and exports can use it.",
			inputSchema: {
				path: z.string().min(1).describe("Local filesystem path to a .woff2, .woff, .ttf, or .otf font."),
				deck: z.string().optional().describe("Optional deck slug/UUID to scope the font to one deck; omit for workspace-wide."),
				name: z.string().max(120).optional().describe("Optional target filename."),
				family: z.string().max(120).optional().describe("Optional explicit CSS font-family name."),
				fontId: z.string().max(64).optional().describe("Optional explicit fontId."),
				weight: z.string().max(32).optional().describe("Optional CSS font-weight (e.g. '400', '700', '100 900')."),
				style: z.enum(["normal", "italic"]).optional(),
			},
		},
		async (args) => {
			try {
				const imported = await store.importFont(args);
				return okJson({
					ok: true,
					fontId: imported.fontId,
					family: imported.family,
					weight: imported.weight,
					style: imported.style,
					format: imported.format,
					scope: imported.scope,
					filename: imported.filename,
				});
			} catch (e) {
				return handleError(e);
			}
		},
	);

	return {
		server,
		store,
		service,
		comments,
		events,
		sessionId,
		dispose() {
			unsubscribeEvents();
		},
	};
}
