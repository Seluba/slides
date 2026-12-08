import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lowerAnimateOps } from "./animate";
import { renderChartPng } from "./charts";
import { CommentService, formatCommentsHandoff } from "./comments";
import { StoreError } from "./errors";
import { DeckEventBus } from "./events";
import { exportStandaloneHtml } from "./export";
import { withDeckLock } from "./lock";
import { DeckService } from "./service";
import { DeckStore } from "./store";
import { sanitizeSvg } from "./svg";
import { readActiveView, writeViewHeartbeat } from "./view-state";

describe("DeckStore + L3 Services (BASE_LAYER §3–§8, §12, N3, N4, N8)", () => {
	let root: string;
	let store: DeckStore;
	let events: DeckEventBus;
	let service: DeckService;
	let comments: CommentService;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "slides-store-"));
		store = new DeckStore(root);
		events = new DeckEventBus();
		service = new DeckService(store, events);
		comments = new CommentService(store, events);
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it("supports id-or-slug lookup, CAS, slide-scoped stale baseRev, requestId replay, journal & session-grouped undo/redo", async () => {
		const created = await store.createDeck({ title: "Test Deck", preset: "ink" });
		const deckId = created.doc.id;
		const s1 = created.doc.slideOrder[0]!;
		const s2 = randomUUID();

		// Lookup by UUID and by slug both resolve identically
		expect((await service.load(deckId)).slug).toBe("test-deck");
		expect((await service.load("test-deck")).doc.id).toBe(deckId);

		// Add slide 2 via L3 command
		const added = await service.applyCommand({
			deck: deckId,
			baseRev: created.rev,
			requestId: "req-add-s2",
			tool: "deck_set_outline",
			label: "Add slide 2",
			actor: "agent",
			sessionId: "sess-1",
			ops: [
				{
					type: "slide.insert",
					slide: {
						...created.doc.slides[s1]!,
						id: s2,
						title: "Slide 2",
						status: "pending",
						rootIds: [],
						elements: {},
					},
					beforeId: null,
				},
			],
		});
		expect(added.replayed).toBe(false);
		expect(added.loaded.doc.slideOrder).toEqual([s1, s2]);

		// Idempotent replay with same requestId + same input
		const replayed = await service.applyCommand({
			deck: deckId,
			baseRev: created.rev,
			requestId: "req-add-s2",
			tool: "deck_set_outline",
			label: "Add slide 2",
			actor: "agent",
			sessionId: "sess-1",
			ops: [
				{
					type: "slide.insert",
					slide: {
						...created.doc.slides[s1]!,
						id: s2,
						title: "Slide 2",
						status: "pending",
						rootIds: [],
						elements: {},
					},
					beforeId: null,
				},
			],
		});
		expect(replayed.replayed).toBe(true);
		expect(replayed.rev).toBe(added.rev);

		// Reusing requestId with different input -> VALIDATION
		await expect(
			service.applyCommand({
				deck: deckId,
				baseRev: added.rev,
				requestId: "req-add-s2",
				tool: "deck_set_outline",
				label: "Different",
				actor: "agent",
				ops: [],
			}),
		).rejects.toMatchObject({ code: "VALIDATION" });

		// Write slide 1 (moves rev from revA -> revB)
		const revA = added.rev;
		const w1 = await service.applyCommand({
			deck: "test-deck",
			baseRev: revA,
			tool: "slides_write",
			label: "Write slide 1",
			actor: "agent",
			sessionId: "sess-1",
			targetSlideIds: [s1],
			replaceSlides: [
				{
					id: s1,
					html: `<section id="${s1}" data-slider-format="1" style="background:#0f0f10;display:block;padding:0px"><h1 style="position:absolute;left:128px;top:128px;width:900px;height:120px;font-size:72px;color:#ededef">Slide One</h1><aside></aside></section>`,
				},
			],
		});
		expect(w1.rev).not.toBe(revA);

		// Slide-scoped write to slide 2 using STALE revA succeeds because slide 2 + meta are unchanged!
		const w2 = await service.applyCommand({
			deck: "test-deck",
			baseRev: revA,
			tool: "slides_write",
			label: "Write slide 2",
			actor: "agent",
			sessionId: "sess-1",
			targetSlideIds: [s2],
			replaceSlides: [
				{
					id: s2,
					html: `<section id="${s2}" data-slider-format="1" style="background:#0f0f10;display:block;padding:0px"><h2 style="position:absolute;left:128px;top:128px;width:900px;height:120px;font-size:64px;color:#ededef">Slide Two</h2><aside></aside></section>`,
				},
			],
		});
		expect(w2.changedSlideIds).toEqual([s2]);

		// Slide-scoped write to slide 1 using STALE revA MUST CONFLICT with currentRev + changedSlideIds
		await expect(
			service.applyCommand({
				deck: "test-deck",
				baseRev: revA,
				tool: "slides_write",
				label: "Conflicting slide 1",
				actor: "user",
				targetSlideIds: [s1],
				replaceSlides: [
					{
						id: s1,
						html: `<section id="${s1}" data-slider-format="1" style="background:#0f0f10;display:block;padding:0px"><aside></aside></section>`,
					},
				],
			}),
		).rejects.toMatchObject({
			code: "CONFLICT",
			currentRev: w2.rev,
			changedSlideIds: expect.arrayContaining([s1]),
		});

		// Unlisted hand-made .html file in slides/ is NEVER deleted and reported as warning
		const handFile = join(store.deckDir("test-deck"), "slides", "99-hand-made.html");
		await writeFile(handFile, "<section>hand-made</section>", "utf8");
		const reloaded = await service.load("test-deck");
		expect(reloaded.warnings.some((w) => w.includes("99-hand-made.html"))).toBe(true);
		expect(await readFile(handFile, "utf8")).toContain("hand-made");

		// All 3 agent commits in sess-1 share ONE historyGroupId -> one undo reverts all 3!
		const hist = await service.getHistory("test-deck");
		expect(hist.canUndo).toBe(true);
		expect(hist.lastAgentSlideId).toBe(s2);
		const undone = await service.undoCommand("test-deck");
		expect(undone.loaded.doc.slideOrder).toEqual([s1]);

		// Redo brings them back!
		const redone = await service.redoCommand("test-deck");
		expect(redone.loaded.doc.slideOrder).toEqual([s1, s2]);
	});

	it("migrates comments.json v1 to v2, enforces commentVersion CAS + dedup, submissions & §7 handoff", async () => {
		const created = await store.createDeck({ title: "Comment Deck", preset: "paper" });
		const slideId = created.doc.slideOrder[0]!;
		const elId = randomUUID();
		const w = await service.applyCommand({
			deck: "comment-deck",
			baseRev: created.rev,
			label: "Add heading",
			actor: "user",
			targetSlideIds: [slideId],
			replaceSlides: [
				{
					id: slideId,
					html: `<section id="${slideId}" data-slider-format="1" style="background:#ffffff;display:block;padding:0px"><h1 data-id="${elId}" style="position:absolute;left:128px;top:128px;width:900px;height:120px;font-size:72px;color:#111113">Hello</h1><aside></aside></section>`,
				},
			],
		});

		// Write legacy v1 comments.json
		const legacyId = randomUUID();
		await writeFile(
			store.commentsPath("comment-deck"),
			JSON.stringify({
				version: 1,
				threads: [
					{
						id: legacyId,
						state: "open",
						anchor: {
							kind: "element",
							slideId,
							elementId: elId,
							pin: { x: 0.5, y: 0.5 },
						},
						body: "Legacy v1 comment",
						replies: [],
						createdAt: "2026-12-07T00:00:00.000Z",
						updatedAt: "2026-12-07T00:00:00.000Z",
					},
				],
			}),
			"utf8",
		);

		const listed = await comments.list("comment-deck");
		expect(listed.threads).toHaveLength(1);
		expect(listed.threads[0]!.anchors).toHaveLength(1);
		expect(listed.threads[0]!.commentVersion).toBe(1);
		expect(listed.threads[0]!.orphaned).toBe(false);

		// Submit appends submission without bumping commentVersion
		const sub = await comments.submit("comment-deck", {
			commentIds: [legacyId],
			via: "clipboard",
		});
		expect(sub.threads[0]!.commentVersion).toBe(1);
		expect(sub.threads[0]!.sent).toBe(true);
		expect(sub.threads[0]!.answered).toBe(false);
		expect(sub.handoff).toContain("[Slide comments]");
		expect(sub.handoff).toContain(`Deck: decks/comment-deck (id ${w.loaded.doc.id}) (rev ${w.rev})`);
		expect(sub.handoff).toContain(`Comment thread: ${legacyId} (version 1)`);
		expect(sub.handoff).toContain("Threads are resolved by people; the agent only replies.");

		// Verify file was migrated to version 2 on write
		const rawComments = JSON.parse(await readFile(store.commentsPath("comment-deck"), "utf8"));
		expect(rawComments.version).toBe(2);

		// Agent reply bumps commentVersion, sets answered=true, sent=false
		const rep = await comments.reply("comment-deck", legacyId, {
			author: "agent",
			body: "Updated heading size.",
			commentVersion: 1,
			requestId: "reply-req-1",
		});
		expect(rep.thread.commentVersion).toBe(2);
		expect(rep.thread.answered).toBe(true);
		expect(rep.thread.sent).toBe(false);
		expect(rep.thread.state).toBe("open");

		// Retrying same requestId with OLD commentVersion deduplicates cleanly (lesson A18)
		const retry = await comments.reply("comment-deck", legacyId, {
			author: "agent",
			body: "Updated heading size.",
			commentVersion: 1,
			requestId: "reply-req-1",
		});
		expect(retry.replayed).toBe(true);

		// Stale commentVersion with new requestId -> CONFLICT with commentVersion + newReplies
		await expect(
			comments.reply("comment-deck", legacyId, {
				author: "agent",
				body: "Second reply",
				commentVersion: 1,
				requestId: "reply-req-2",
			}),
		).rejects.toMatchObject({
			code: "CONFLICT",
			details: {
				commentVersion: 2,
				newReplies: expect.arrayContaining([
					expect.objectContaining({ body: "Updated heading size." }),
				]),
			},
		});

		// Person resolves, then user reply reopens it
		await comments.setState("comment-deck", legacyId, "resolved");
		const reopened = await comments.reply("comment-deck", legacyId, {
			author: "user",
			body: "Actually make it blue",
		});
		expect(reopened.thread.state).toBe("open");
	});

	it("handles asset_import (local path OK, url UNAVAILABLE), stale .lock break, view heartbeat, and SSE replay", async () => {
		const created = await store.createDeck({ title: "Media Deck", preset: "paper" });
		const srcPng = join(root, "source-chart.png");
		const chart = await renderChartPng(
			{ type: "bar", labels: ["A", "B"], series: [{ name: "S", values: [1, 2] }] },
			created.doc,
		);
		await writeFile(srcPng, chart.png);

		const imported = await store.importAsset("media-deck", { path: srcPng, name: "q1-chart" });
		expect(imported.assetId).toBe("q1-chart.png");
		expect(imported.src).toBe("asset:q1-chart.png");
		expect(imported.width).toBe(2400);

		await expect(
			store.importAsset("media-deck", { url: "https://example.com/a.png" }),
		).rejects.toMatchObject({ code: "UNAVAILABLE" });

		// SVG sanitize + standalone HTML export + animation ops
		const svg = sanitizeSvg(
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#2563eb"/></svg>`,
		);
		await store.writeAsset("media-deck", "dot.svg", svg.svg);
		const slideId = created.doc.slideOrder[0]!;
		const hId = randomUUID();
		const w = await service.applyCommand({
			deck: "media-deck",
			baseRev: created.rev,
			label: "Add content",
			actor: "user",
			targetSlideIds: [slideId],
			replaceSlides: [
				{
					id: slideId,
					html: `<section id="${slideId}" data-slider-format="1" style="background:#ffffff;display:block;padding:0px"><h1 data-id="${hId}" style="position:absolute;left:128px;top:128px;width:900px;height:120px;font-size:72px;color:#111113">Hi</h1><img src="asset:q1-chart.png" alt="Chart" style="position:absolute;left:128px;top:300px;width:600px;height:320px;object-fit:contain"><aside></aside></section>`,
				},
			],
		});
		const anim = lowerAnimateOps(
			w.loaded.doc.slides[slideId]!,
			[{ kind: "preset", preset: "fade-in", elementIds: [hId] }],
			() => randomUUID(),
		);
		expect(anim.ok).toBe(true);
		const assetUrl = await store.embeddedAssetUrls("media-deck", Object.values(w.loaded.doc.slides));
		const html = await exportStandaloneHtml(w.loaded.doc, { assetUrl });
		expect(html.html).toContain("data:image/png;base64,");

		// Stale lock (>30s old) is automatically broken
		const lockPath = join(store.deckDir("media-deck"), ".lock");
		await writeFile(
			lockPath,
			JSON.stringify({ pid: 999999, host: "old", at: "2020-01-01T00:00:00.000Z" }),
			"utf8",
		);
		const ran = await withDeckLock(store.deckDir("media-deck"), async () => "ok");
		expect(ran).toBe("ok");

		// View heartbeat (N8): fresh returns connected:true, stale >10s returns connected:false
		expect((await readActiveView(root)).connected).toBe(false);
		await writeViewHeartbeat(root, "tab-1", {
			deck: "media-deck",
			deckId: created.doc.id,
			rev: w.rev,
			mode: "view",
			slideId,
			slideIndex: 0,
			slideCount: 1,
			selection: [hId],
		});
		const live = await readActiveView(root);
		expect(live.connected).toBe(true);
		if (live.connected) expect(live.view.slideId).toBe(slideId);
		const stale = await readActiveView(root, Date.now() + 20_000);
		expect(stale).toEqual({ connected: false, view: null });

		// Event bus replay & reset
		const deckId = created.doc.id;
		const e1 = events.publish(deckId, "deck.changed", {
			deckId,
			rev: w.rev,
			changedSlideIds: [slideId],
			actor: "agent",
		});
		const repOk = events.replayAfter(deckId, e1.seq - 1);
		expect(repOk.reset).toBe(false);
		expect(repOk.events.some((e) => e.seq === e1.seq)).toBe(true);
		const repFuture = events.replayAfter(deckId, e1.seq + 50);
		expect(repFuture.reset).toBe(true);
	});

	it("accepts a Mermaid diagram, rejects a broken one, and never blocks on an untouched one", async () => {
		const created = await store.createDeck({ title: "Diagram Deck", preset: "ink" });
		const s1 = created.doc.slideOrder[0]!;
		const html = (source: string) =>
			`<section id="${s1}" data-slider-format="1" style="background:#0f0f10;display:block;padding:0px"><x-diagram style="position:absolute;left:128px;top:128px;width:1664px;height:600px;padding:32px">\n${source}\n</x-diagram><aside></aside></section>`;
		const write = (baseRev: string, source: string) =>
			service.applyCommand({
				deck: "diagram-deck",
				baseRev,
				tool: "slides_write",
				label: "Write diagram",
				actor: "agent",
				sessionId: "sess-1",
				targetSlideIds: [s1],
				replaceSlides: [{ id: s1, html: html(source) }],
			});

		const ok = await write(created.rev, "flowchart LR\n  A[Draft] --&gt; B[Ship]");
		const diagram = Object.values((await service.load("diagram-deck")).doc.slides[s1]!.elements).find(
			(el) => el.type === "diagram",
		);
		expect(diagram).toMatchObject({ source: "flowchart LR\n  A[Draft] --> B[Ship]" });

		await expect(write(ok.rev, "flowchart LR\n  A[ --&gt; ")).rejects.toMatchObject({
			code: "VALIDATION",
			errors: [{ code: "INVALID_VALUE", slideId: s1 }],
		});
		await expect(write(ok.rev, "not a diagram")).rejects.toMatchObject({ code: "VALIDATION" });
		// The rejected writes left the deck as it was.
		expect((await service.load("diagram-deck")).rev).toBe(ok.rev);
	});

	it("resolves deck by slug, decks/<slug>, decks/<slug>/, or UUID and rejects invalid locators with NOT_FOUND", async () => {
		const created = await store.createDeck({ title: "Talk", slug: "talk" });
		const id = created.doc.id;

		expect(await store.resolveDeckSlug("talk")).toBe("talk");
		expect(await store.resolveDeckSlug("decks/talk")).toBe("talk");
		expect(await store.resolveDeckSlug("decks/talk/")).toBe("talk");
		expect(await store.resolveDeckSlug(`  decks/talk/  `)).toBe("talk");
		expect(await store.resolveDeckSlug(id)).toBe("talk");

		for (const bad of ["decks/", "decks/nope", "other/talk", "decks/../decks/talk"]) {
			await expect(store.resolveDeckSlug(bad)).rejects.toMatchObject({
				code: "NOT_FOUND",
				message: `Deck "${bad}" not found`,
			});
		}
	});
});
