import { createFileRoute } from "@tanstack/react-router";
import { getSlidesRuntime } from "~/server/runtime";

/**
 * Optional Streamable HTTP `/mcp` route (BASE_LAYER §9, §11.2, N7).
 * Protected on every method by `localSecurityMiddleware` in `src/start.ts`.
 */
export const Route = createFileRoute("/mcp")({
	server: {
		handlers: {
			GET: ({ request }) => getSlidesRuntime().mcpHandler.handleRequest(request),
			POST: ({ request }) => getSlidesRuntime().mcpHandler.handleRequest(request),
			DELETE: ({ request }) => getSlidesRuntime().mcpHandler.handleRequest(request),
		},
	},
});
