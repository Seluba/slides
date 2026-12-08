import { createFileRoute } from "@tanstack/react-router";
import { customFontFaceCss } from "@slides/deck-store";
import { getSlidesRuntime } from "~/server/runtime";

export const Route = createFileRoute("/api/fonts/$")({
	server: {
		handlers: {
			GET: async ({ params }) => {
				const { store } = getSlidesRuntime();
				const splat = params._splat ?? "";

				if (splat === "stylesheet.css") {
					const entries = store.listCustomFonts();
					const css = customFontFaceCss(
						entries,
						(f) => `/api/fonts/workspace/${encodeURIComponent(f.filename)}`,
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
				if (parts.length !== 2 || parts[0] !== "workspace") {
					return new Response("Font not found", { status: 404 });
				}
				const filename = decodeURIComponent(parts[1]!);
				const entry = store.resolveCustomFontFile(undefined, "workspace", filename);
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
