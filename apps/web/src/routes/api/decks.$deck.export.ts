import { createFileRoute } from "@tanstack/react-router";
import {
	exportPdf,
	exportSlidePng,
	exportStandaloneHtml,
	getSharedRenderer,
} from "@slides/deck-store";
import { getSlidesRuntime } from "~/server/runtime";

export const Route = createFileRoute("/api/decks/$deck/export")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const { store } = getSlidesRuntime();
				const url = new URL(request.url);
				const format = url.searchParams.get("format") ?? "pdf";
				const slideId = url.searchParams.get("slideId") ?? undefined;
				const includeSkipped = url.searchParams.get("includeSkipped") === "true";

				let loaded: Awaited<ReturnType<typeof store.loadDeck>>;
				try {
					loaded = await store.loadDeck(params.deck);
				} catch {
					return new Response("Deck not found", { status: 404 });
				}

				const assetUrl = await store.embeddedAssetUrls(
					loaded.slug,
					Object.values(loaded.doc.slides),
				);
				const customFonts = store.listCustomFonts(loaded.slug);

				if (format === "html") {
					const { html } = await exportStandaloneHtml(loaded.doc, {
						assetUrl,
						customFonts,
						includeSkipped,
					});
					return new Response(html, {
						status: 200,
						headers: {
							"content-type": "text/html; charset=utf-8",
							"content-disposition": `attachment; filename="${loaded.slug}.html"`,
						},
					});
				}

				if (format === "pdf") {
					const renderer = getSharedRenderer();
					const { pdf } = await exportPdf(renderer, loaded.doc, {
						assetUrl,
						customFonts,
						includeSkipped,
					});
					return new Response(new Uint8Array(pdf), {
						status: 200,
						headers: {
							"content-type": "application/pdf",
							"content-disposition": `attachment; filename="${loaded.slug}.pdf"`,
						},
					});
				}

				if (format === "png") {
					const target = slideId ?? loaded.doc.slideOrder[0];
					if (!target || !loaded.doc.slides[target]) {
						return new Response("Slide not found", { status: 404 });
					}
					const renderer = getSharedRenderer();
					const { png } = await exportSlidePng(renderer, loaded.doc, target, {
						assetUrl,
						customFonts,
					});
					return new Response(new Uint8Array(png), {
						status: 200,
						headers: {
							"content-type": "image/png",
							"content-disposition": `attachment; filename="${loaded.slug}-${target.slice(0, 8)}.png"`,
						},
					});
				}

				return new Response(`Unsupported export format "${format}"`, { status: 400 });
			},
		},
	},
});
