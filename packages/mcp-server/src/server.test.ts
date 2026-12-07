import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeSharedRenderer } from "@slides/deck-store";
import { createSlidesMcpServer } from "./server";

describe("Slides MCP Server", () => {
	let root: string;
	let client: Client;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "slides-mcp-"));
		const { server } = createSlidesMcpServer(root);
		const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
		client = new Client({ name: "test-client", version: "0.1.0" });
		await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
	});

	afterEach(async () => {
		await client.close();
		await closeSharedRenderer();
		await rm(root, { recursive: true, force: true });
	});

	it("lists tools and runs deck creation, HTML authoring, animation, chart, render, and export", async () => {
		const listed = await client.listTools();
		const names = listed.tools.map((t) => t.name);
		expect(names).toContain("deck_create");
		expect(names).toContain("slides_write");
		expect(names).toContain("slide_animate");
		expect(names).toContain("slide_render");
		expect(names).toContain("slide_render_animation");
		expect(names).toContain("chart_create");
		expect(names).toContain("deck_export");

		const call = async (name: string, args: Record<string, unknown> = {}) => {
			const res = await client.callTool({ name, arguments: args });
			const textBlock = (res.content as Array<{ type: string; text?: string }>).find(
				(c) => c.type === "text",
			);
			return {
				raw: res,
				json: textBlock?.text ? JSON.parse(textBlock.text) : null,
			};
		};

		// 1. Create deck
		const created = await call("deck_create", { title: "MCP Test Deck", preset: "paper" });
		expect(created.json.ok).toBe(true);
		const slug = created.json.slug as string;
		const slideId = created.json.slides[0].id as string;

		// 2. Create chart asset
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
		expect(chart.json.src).toBe("asset:growth.png");

		// 3. Write HTML slide referencing local chart asset
		const titleElId = "30000000-0000-4000-8000-000000000001";
		const chartElId = "30000000-0000-4000-8000-000000000002";
		const write = await call("slides_write", {
			deck: slug,
			slides: [
				{
					id: slideId,
					title: "Growth",
					html: `<section id="${slideId}" data-slider-format="1" style="background:#fbfbf8;display:block;padding:0px">
  <h2 data-id="${titleElId}" style="position:absolute;left:128px;top:112px;width:1200px;height:96px;font-size:72px;font-weight:700;color:#111113">Quarterly Growth</h2>
  <img data-id="${chartElId}" src="asset:growth.png" alt="Growth chart" style="position:absolute;left:128px;top:260px;width:1200px;height:640px;object-fit:contain">
  <aside>Discuss Q3 momentum.</aside>
</section>`,
				},
			],
		});
		expect(write.json.ok).toBe(true);

		// 4. Animate with slide_animate (preset + custom keyframes)
		const anim = await call("slide_animate", {
			deck: slug,
			slideId,
			ops: [
				{
					kind: "preset",
					preset: "slide-in-left",
					elementIds: [titleElId],
					durationMs: 500,
					trigger: "after",
				},
				{
					kind: "keyframes",
					elementId: chartElId,
					trigger: "click",
					tracks: [
						{
							property: "opacity",
							keyframes: [
								{ timeMs: 0, value: 0, easing: "linear" },
								{ timeMs: 400, value: 1, easing: "ease-out" },
							],
						},
						{
							property: "y",
							keyframes: [
								{ timeMs: 0, value: 60, easing: "linear" },
								{ timeMs: 400, value: 0, easing: "ease-out" },
							],
						},
					],
				},
			],
		});
		expect(anim.json.ok).toBe(true);
		expect(anim.json.steps).toHaveLength(2);
		expect(anim.json.warnings).toHaveLength(0);

		// 5. Render slide & animation storyboard via Chromium
		const rendered = await call("slide_render", { deck: slug, slideIds: [slideId] });
		expect(rendered.json.ok).toBe(true);
		const images = (rendered.raw.content as Array<{ type: string; mimeType?: string }>).filter(
			(c) => c.type === "image",
		);
		expect(images).toHaveLength(1);
		expect(images[0]?.mimeType).toBe("image/png");

		const storyboard = await call("slide_render_animation", {
			deck: slug,
			slideId,
			step: 2,
			timesMs: [0, 200, 400],
		});
		expect(storyboard.json.ok).toBe(true);
		expect(storyboard.json.timesMs).toEqual([0, 200, 400]);

		// 6. Export standalone HTML & PDF
		const htmlExport = await call("deck_export", { deck: slug, format: "html" });
		expect(htmlExport.json.ok).toBe(true);
		expect((await stat(htmlExport.json.files[0])).size).toBeGreaterThan(5000);

		const pdfExport = await call("deck_export", { deck: slug, format: "pdf" });
		expect(pdfExport.json.ok).toBe(true);
		expect(pdfExport.json.pages).toBe(1);
		expect((await stat(pdfExport.json.files[0])).size).toBeGreaterThan(5000);
	}, 60_000);
});
