import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const workspaceRoot = resolve(process.env.SLIDES_ROOT ?? resolve(__dirname, "../.."));

export default defineConfig({
	plugins: [
		react(),
		tailwindcss(),
		{
			name: "slides-local-api",
			async configureServer(server) {
				const mod = (await server.ssrLoadModule("/server/api.ts")) as {
					createApiMiddleware: (root: string) => {
						middleware: (
							req: import("node:http").IncomingMessage,
							res: import("node:http").ServerResponse,
							next: (err?: unknown) => void,
						) => void;
						close: () => void;
					};
				};
				const { middleware, close } = mod.createApiMiddleware(workspaceRoot);
				server.middlewares.use(middleware);
				server.httpServer?.once("close", () => {
					close();
				});
			},
		},
	],
	server: {
		host: process.env.HOST ?? "0.0.0.0",
		port: Number(process.env.PORT ?? 4321),
		strictPort: false,
	},
	build: {
		outDir: "dist",
		emptyOutDir: true,
	},
});
