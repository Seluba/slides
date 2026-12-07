import { createMiddleware, createStart } from "@tanstack/react-start";
import { localSecurityRejection } from "./server/security";

/**
 * Local-mode security middleware (BASE_LAYER §11.5, §16.11):
 * Runs on EVERY request (HTML, server functions, SSE, asset bytes, exports, `/mcp`).
 * Enforces Host allowlist (loopback + devcontainer/Codespaces forwarding + `SLIDES_ALLOWED_HOSTS`)
 * and Origin checks, with no auth token in local mode.
 */
const localSecurityMiddleware = createMiddleware().server(
	({ request, next }) => localSecurityRejection(request) ?? next(),
);

export const startInstance = createStart(() => ({
	requestMiddleware: [localSecurityMiddleware],
}));
