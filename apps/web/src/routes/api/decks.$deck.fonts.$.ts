import { createFileRoute } from "@tanstack/react-router";
import { customFontFaceCss } from "@slides/deck-store";
import { getSlidesRuntime } from "~/server/runtime";

export const Route = createFileRoute("/api/decks/$deck/fonts/$")({
	server: {
		handlers: {
			GET: async ({ params }) => {
				const { store } = getSlidesRuntime();
				let slug: string;
				try {
					slug = await store.resolveDeckSlug(params.deck);
				} catch {
					return new Response("Deck not found", { status: 404 });
				}
				const splat = params._splat ?? "";

				if (splat === "stylesheet.css") {
					const entries = store.listCustomFonts(slug);
					const css = customFontFaceCss(
						entries,
						(f) =>
							`/api/decks/${encodeURIComponent(slug)}/fonts/${f.scope}/${encodeURIComponent(f.filename)}`,
					);
					return new Response(css, {
						status: 200,
						headers: {
							"content-type": "text/css; charset=utf-8",
							"cache-control": "no-cache",
						},
					});
				}

				const parts = splat.split("/");
				if (parts.length !== 2 || (parts[0] !== "workspace" && parts[0] !== "deck")) {
					return new Response("Font not found", { status: 404 });
				}
				const scope = parts[0];
				const filename = decodeURIComponent(parts[1]!);
				const entry = store.resolveCustomFontFile(slug, scope, filename);
				if (!entry) return new Response("Font not found", { status: 404 });

				const bytes = await entry.readBytes();
				return new Response(new Uint8Array(bytes), {
					status: 200,
					headers: {
						"content-type": entry.mime,
						"cache-control": "public, max-age=3600",
					},
				});
			},
		},
	},
});
