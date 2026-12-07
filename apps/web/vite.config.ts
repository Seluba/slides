import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

const srcDir = fileURLToPath(new URL("./src", import.meta.url));

export default defineConfig({
	resolve: {
		alias: {
			"~": srcDir,
		},
	},
	optimizeDeps: {
		exclude: ["@napi-rs/canvas", "playwright", "@slides/deck-store", "@slides/mcp-server"],
	},
	ssr: {
		external: [
			"@napi-rs/canvas",
			"playwright",
			"playwright-core",
			"isomorphic-dompurify",
			"echarts",
			"svgo",
		],
	},
	plugins: [
		tanstackStart(),
		nitro({
			preset: "node-server",
			traceDeps: ["css-tree*", "isomorphic-dompurify*"],
		}),
		viteReact(),
		tailwindcss(),
	],
	server: {
		host: process.env.HOST ?? "127.0.0.1",
		port: Number(process.env.PORT ?? 4321),
		strictPort: false,
		// Host allowlist + Origin validation are enforced on every route by `src/server/security.ts`.
		allowedHosts: true,
	},
});
