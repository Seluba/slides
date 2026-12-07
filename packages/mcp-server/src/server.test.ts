import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
	CommentService,
	DeckEventBus,
	DeckService,
	DeckStore,
	closeSharedRenderer,
	writeViewHeartbeat,
} from "@slides/deck-store";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createStreamableHttpMcpHandler } from "./http";
import { createSlidesMcpServer } from "./server";

describe("Slides MCP Server (§6, §7, N6, N7, N8)", () => {
	let root: string;
	let client: Client;
	let store: DeckStore;
	let events: DeckEventBus;
	let service: DeckService;
	let comments: CommentService;
	let disposeServer: () => void;

	const call = async (name: string, args: Record<string, unknown> = {}) => {
		const res = await client.callTool({ name, arguments: args });
		const textBlock = (res.content as Array<{ type: string; text?: string }>).find(
			(c) => c.type === "text",
		);
		return {
			raw: res,
			isError: Boolean(res.isError),
			json: textBlock?.text ? JSON.parse(textBlock.text) : null,
		};
	};

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "slides-mcp-"));
		store = new DeckStore(root);
		events = new DeckEventBus();
		service = new DeckService(store, events);
		comments = new CommentService(store, events);
		const mcp = createSlidesMcpServer({
			workspaceRoot: root,
			store,
			events,
			service,
			comments,
		});
		disposeServer = mcp.dispose;
		const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
		client = new Client({ name: "test-client", version: "0.1.0" });
		await Promise.all([mcp.server.connect(serverTransport), client.connect(clientTransport)]);
	});

	afterEach(async () => {
		disposeServer();
		await client.close();
		await closeSharedRenderer();
		await rm(root, { recursive: true, force: true });
	});

	it("exposes §6 tool catalogue, guide-core instructions, CAS, slide-scoped writes, themes, assets, comments, resources, prompt, render, and export", async () => {
		// Instructions include guide-core + slides addendum
		expect(client.getInstructions()).toContain("slider-html/1");
		expect(client.getInstructions()).toContain("deck_set_outline");

		const listed = await client.listTools();
		const names = listed.tools.map((t) => t.name);
		for (const expected of [
			"decks_list",
			"deck_create",
			"deck_get",
			"deck_set_outline",
			"slides_read",
			"slides_write",
			"slide_patch",
			"slides_remove",
			"slides_reorder",
			"slide_animate",
			"themes_list",
			"theme_get",
			"theme_apply",
			"theme_swap",
			"assets_list",
			"asset_import",
			"svg_create",
			"chart_create",
			"slide_render",
			"slide_render_animation",
			"comments_list",
			"comment_reply",
			"deck_export",
			"slides_reference",
		]) {
			expect(names).toContain(expected);
		}

		// 1. Create deck & verify deck_get works by both slug and UUID
		const created = await call("deck_create", { title: "MCP Contract Deck", preset: "paper" });
		expect(created.json.ok).toBe(true);
		const slug = created.json.slug as string;
		const deckId = created.json.id as string;
		const slide1Id = created.json.slides[0].id as string;
		let rev = created.json.rev as string;

		const byId = await call("deck_get", { deck: deckId });
		expect(byId.json.ok).toBe(true);
		expect(byId.json.slug).toBe(slug);
		expect(byId.json.rev).toBe(rev);

		// 2. deck_set_outline: rejecting omitted existing slide with VALIDATION
		const badOutline = await call("deck_set_outline", {
			deck: slug,
			baseRev: rev,
			order: [{ key: "s2", title: "Only new" }],
		});
		expect(badOutline.isError).toBe(true);
		expect(badOutline.json.ok).toBe(false);
		expect(badOutline.json.code).toBe("VALIDATION");
		expect(Array.isArray(badOutline.json.errors)).toBe(true);

		// 3. deck_set_outline: add slide2 via key + section startRef + requestId idempotency
		const outlineArgs = {
			deck: slug,
			requestId: "req-outline-1",
			baseRev: rev,
			order: [
				{ id: slide1Id, title: "Intro" },
				{ key: "growth", title: "Growth" },
			],
			sections: [{ title: "Metrics", startRef: "growth" }],
			thumbnailSlideId: slide1Id,
		};
		const outline1 = await call("deck_set_outline", outlineArgs);
		expect(outline1.json.ok).toBe(true);
		const slide2Id = outline1.json.keys.growth as string;
		expect(slide2Id).toBeTruthy();
		rev = outline1.json.rev;

		// Replaying same requestId returns exact same keys & rev
		const outlineReplay = await call("deck_set_outline", outlineArgs);
		expect(outlineReplay.json.replayed).toBe(true);
		expect(outlineReplay.json.keys.growth).toBe(slide2Id);

		// Reusing requestId with different input fails VALIDATION
		const outlineMismatch = await call("deck_set_outline", {
			...outlineArgs,
			title: "Different title",
		});
		expect(outlineMismatch.isError).toBe(true);
		expect(outlineMismatch.json.code).toBe("VALIDATION");

		// 4. slides_write rejects unknown slide UUID
		const unknownWrite = await call("slides_write", {
			deck: slug,
			baseRev: rev,
			slides: [
				{
					id: "99999999-0000-4000-8000-000000000099",
					html: `<section id="99999999-0000-4000-8000-000000000099" data-slider-format="1" style="background:#fbfbf8;display:block;padding:0px"></section>`,
				},
			],
		});
		expect(unknownWrite.isError).toBe(true);
		expect(unknownWrite.json.code).toBe("NOT_FOUND");

		// 5. asset_import: local file OK, url -> UNAVAILABLE
		const tmpImg = join(root, "sample.png");
		const pngBytes = Buffer.from(
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
			"base64",
		);
		await writeFile(tmpImg, pngBytes);
		const imported = await call("asset_import", { deck: slug, path: tmpImg, name: "logo.png" });
		expect(imported.json.ok).toBe(true);
		expect(imported.json.src).toBe("asset:logo.png");

		const urlImport = await call("asset_import", {
			deck: slug,
			url: "https://example.com/a.png",
		});
		expect(urlImport.isError).toBe(true);
		expect(urlImport.json.code).toBe("UNAVAILABLE");

		// 6. Create chart & write slides + test slide-scoped stale-baseRev acceptance
		const chart = await call("chart_create", {
			deck: slug,
			name: "growth",
			chart: {
				type: "line",
				labels: ["Q1", "Q2", "Q3"],
				series: [{ name: "Users", values: [100, 240, 410] }],
			},
		});
		expect(chart.json.ok).toBe(true);

		const titleElId = "30000000-0000-4000-8000-000000000001";
		const chartElId = "30000000-0000-4000-8000-000000000002";
		const revBeforeSlides = rev;
		const writeSlide1 = await call("slides_write", {
			deck: slug,
			baseRev: revBeforeSlides,
			format: "slider-html/1",
			slides: [
				{
					id: slide1Id,
					html: `<section id="${slide1Id}" data-slider-format="1" style="background:#fbfbf8;display:block;padding:0px">
  <h1 data-id="${titleElId}" style="position:absolute;left:128px;top:112px;width:1200px;height:120px;font-size:72px;font-weight:700;color:#111113">Intro</h1>
  <aside></aside>
</section>`,
				},
			],
		});
		expect(writeSlide1.json.errors).toBeUndefined();
		expect(writeSlide1.json.ok).toBe(true);
		rev = writeSlide1.json.rev;

		// Writing slide 2 using stale `revBeforeSlides` succeeds via slide-scoped acceptance!
		const writeSlide2Stale = await call("slides_write", {
			deck: slug,
			baseRev: revBeforeSlides,
			slides: [
				{
					id: slide2Id,
					html: `<section id="${slide2Id}" data-slider-format="1" style="background:#fbfbf8;display:block;padding:0px">
  <img data-id="${chartElId}" src="asset:growth.png" alt="Growth chart" style="position:absolute;left:128px;top:240px;width:1200px;height:640px;object-fit:contain">
  <aside>Discuss Q3 momentum.</aside>
</section>`,
				},
			],
		});
		expect(writeSlide2Stale.json.ok).toBe(true);
		rev = writeSlide2Stale.json.rev;

		// Writing slide 1 again with stale `revBeforeSlides` FAILS with CONFLICT + currentRev + changedSlideIds
		const conflictWrite = await call("slides_write", {
			deck: slug,
			baseRev: revBeforeSlides,
			slides: [
				{
					id: slide1Id,
					html: `<section id="${slide1Id}" data-slider-format="1" style="background:#fbfbf8;display:block;padding:0px"></section>`,
				},
			],
		});
		expect(conflictWrite.isError).toBe(true);
		expect(conflictWrite.json.code).toBe("CONFLICT");
		expect(conflictWrite.json.currentRev).toBe(rev);
		expect(conflictWrite.json.changedSlideIds).toContain(slide1Id);

		// 7. Single-slide slide_patch rejects cross-slide op with VALIDATION
		const badPatch = await call("slide_patch", {
			deck: slug,
			baseRev: rev,
			id: slide1Id,
			ops: [{ type: "slide.set", slideId: slide2Id, changes: { notes: "wrong slide" } }],
		});
		expect(badPatch.isError).toBe(true);
		expect(badPatch.json.code).toBe("VALIDATION");

		const goodPatch = await call("slide_patch", {
			deck: slug,
			baseRev: rev,
			id: slide1Id,
			ops: [{ type: "slide.set", slideId: slide1Id, changes: { notes: "Opening note" } }],
		});
		expect(goodPatch.json.ok).toBe(true);
		rev = goodPatch.json.rev;

		// 8. Themes family: themes_list, theme_get, theme_apply, theme_swap
		const themesList = await call("themes_list", { deck: slug });
		expect(themesList.json.ok).toBe(true);
		expect(themesList.json.presets.length).toBeGreaterThanOrEqual(4);

		const themeGet = await call("theme_get", {
			deck: slug,
			source: { kind: "preset", id: "ink" },
		});
		expect(themeGet.json.ok).toBe(true);
		expect(themeGet.json.theme.name).toBe("Ink");

		const swapped = await call("theme_swap", {
			deck: slug,
			baseRev: rev,
			source: { kind: "preset", id: "ink" },
		});
		expect(swapped.json.ok).toBe(true);
		expect(swapped.json.theme.name).toBe("Ink");
		expect(swapped.json.remapped.slides).toBeGreaterThanOrEqual(1);
		rev = swapped.json.rev;

		// 9. slide_animate + Chromium slide_render + slide_render_animation
		const anim = await call("slide_animate", {
			deck: slug,
			baseRev: rev,
			id: slide1Id,
			ops: [
				{
					kind: "preset",
					preset: "slide-in-left",
					elementIds: [titleElId],
					durationMs: 400,
					trigger: "click",
				},
			],
		});
		expect(anim.json.ok).toBe(true);
		expect(anim.json.steps).toHaveLength(1);
		rev = anim.json.rev;

		const rendered = await call("slide_render", {
			deck: slug,
			baseRev: rev,
			ids: [slide1Id],
		});
		expect(rendered.json.ok).toBe(true);
		const images = (rendered.raw.content as Array<{ type: string; mimeType?: string }>).filter(
			(c) => c.type === "image",
		);
		expect(images).toHaveLength(1);
		expect(images[0]?.mimeType).toBe("image/png");

		const storyboard = await call("slide_render_animation", {
			deck: slug,
			baseRev: rev,
			id: slide1Id,
			step: 1,
			timesMs: [0, 200, 400],
		});
		expect(storyboard.json.ok).toBe(true);

		// 10. Comments + commentVersion CAS + MCP resources + address_comments prompt
		const createdComment = await comments.create(slug, {
			anchors: [{ kind: "element", slideId: slide1Id, elementId: titleElId, pin: { x: 0.5, y: 0.5 } }],
			body: "Make the intro headline bolder.",
		});
		const commentId = createdComment.thread.id;

		// Read slides://view (disconnected first, then connected after heartbeat)
		const viewEmpty = await client.readResource({ uri: "slides://view" });
		expect(JSON.parse((viewEmpty.contents[0] as { text: string }).text)).toEqual({
			connected: false,
			view: null,
		});
		await writeViewHeartbeat(root, "surface-1", {
			deck: slug,
			deckId,
			rev,
			mode: "view",
			slideId: slide1Id,
			selection: [],
		});
		const viewConnected = await client.readResource({ uri: "slides://view" });
		const viewData = JSON.parse((viewConnected.contents[0] as { text: string }).text);
		expect(viewData.connected).toBe(true);
		expect(viewData.view.slideId).toBe(slide1Id);

		// Read comments resources & invoke address_comments prompt
		const commentsRes = await client.readResource({
			uri: `slides://decks/${slug}/comments`,
		});
		expect((commentsRes.contents[0] as { text: string }).text).toContain("[Slide comments]");
		expect((commentsRes.contents[0] as { text: string }).text).toContain(commentId);

		const singleRes = await client.readResource({
			uri: `slides://decks/${slug}/comments/${commentId}`,
		});
		expect((singleRes.contents[0] as { text: string }).text).toContain(
			"Make the intro headline bolder.",
		);

		const promptRes = await client.getPrompt({
			name: "address_comments",
			arguments: { deck: slug },
		});
		expect((promptRes.messages[0]!.content as { text: string }).text).toContain(
			"[Slide comments]",
		);

		// Verify address_comments appended an mcp-prompt submission WITHOUT bumping commentVersion
		const listedComments = await call("comments_list", { deck: slug, state: "open" });
		expect(listedComments.json.threads[0].commentVersion).toBe(1);
		expect(listedComments.json.threads[0].submissions[0].via).toBe("mcp-prompt");
		expect(listedComments.json.threads[0].sent).toBe(true);

		// comment_reply with wrong version -> CONFLICT with commentVersion
		const replyConflict = await call("comment_reply", {
			deck: slug,
			commentId,
			commentVersion: 99,
			body: "Updated.",
		});
		expect(replyConflict.isError).toBe(true);
		expect(replyConflict.json.code).toBe("CONFLICT");
		expect(replyConflict.json.details.commentVersion).toBe(1);

		// comment_reply with correct version succeeds, bumps version, leaves thread open
		const replyOk = await call("comment_reply", {
			deck: slug,
			requestId: "reply-1",
			commentId,
			commentVersion: 1,
			body: "Bumped headline weight.",
		});
		expect(replyOk.json.ok).toBe(true);
		expect(replyOk.json.thread.state).toBe("open");
		expect(replyOk.json.thread.commentVersion).toBe(2);
		expect(replyOk.json.thread.answered).toBe(true);

		// 11. Export defaults to decks/<slug>/exports/
		const htmlExport = await call("deck_export", { deck: slug, format: "html" });
		expect(htmlExport.json.ok).toBe(true);
		expect(htmlExport.json.files[0]).toContain(join("decks", slug, "exports"));
		expect((await stat(htmlExport.json.files[0])).size).toBeGreaterThan(5000);

		const badExport = await call("deck_export", { deck: slug, format: "pptx" });
		expect(badExport.isError).toBe(true);
		expect(badExport.json.code).toBe("UNAVAILABLE");
	}, 60_000);

	it("serves Streamable HTTP /mcp sessions cleanly (N7)", async () => {
		const handler = createStreamableHttpMcpHandler({
			workspaceRoot: root,
			store,
			events,
			service,
			comments,
		});
		try {
			const initRes = await handler.handleRequest(
				new Request("http://127.0.0.1:4321/mcp", {
					method: "POST",
					headers: {
						"content-type": "application/json",
						accept: "application/json, text/event-stream",
					},
					body: JSON.stringify({
						jsonrpc: "2.0",
						id: 1,
						method: "initialize",
						params: {
							protocolVersion: "2025-03-26",
							capabilities: {},
							clientInfo: { name: "http-test", version: "0.1.0" },
						},
					}),
				}),
			);
			expect(initRes.status).toBe(200);
			const sessionId = initRes.headers.get("mcp-session-id");
			expect(sessionId).toBeTruthy();
			const initBody = (await initRes.json()) as { result: { serverInfo: { name: string } } };
			expect(initBody.result.serverInfo.name).toBe("slides");

			const toolsRes = await handler.handleRequest(
				new Request("http://127.0.0.1:4321/mcp", {
					method: "POST",
					headers: {
						"content-type": "application/json",
						accept: "application/json, text/event-stream",
						"mcp-session-id": sessionId!,
					},
					body: JSON.stringify({
						jsonrpc: "2.0",
						id: 2,
						method: "tools/list",
						params: {},
					}),
				}),
			);
			expect(toolsRes.status).toBe(200);
			const toolsBody = (await toolsRes.json()) as {
				result: { tools: Array<{ name: string }> };
			};
			expect(toolsBody.result.tools.map((t) => t.name)).toContain("deck_set_outline");

			const delRes = await handler.handleRequest(
				new Request("http://127.0.0.1:4321/mcp", {
					method: "DELETE",
					headers: { "mcp-session-id": sessionId! },
				}),
			);
			expect(delRes.status).toBeLessThan(400);
			expect(handler.sessionCount()).toBe(0);
		} finally {
			await handler.close();
		}
	});
});
