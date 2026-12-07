import { randomUUID } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createSlidesMcpServer, type SlidesMcpOptions } from "./server";

interface ActiveMcpSession {
	transport: WebStandardStreamableHTTPServerTransport;
	dispose: () => void;
	close: () => Promise<void>;
}

/**
 * Optional Streamable HTTP `/mcp` handler (BASE_LAYER §9, §11.2, N7).
 * Uses Web Standard `Request -> Response` so it mounts cleanly inside TanStack Start / Nitro
 * without any framework imports in `@slides/mcp-server`.
 *
 * Host allowlist & Origin checks are enforced by the host server middleware on every route (§11.5).
 */
export function createStreamableHttpMcpHandler(opts: SlidesMcpOptions) {
	const sessions = new Map<string, ActiveMcpSession>();

	async function handleRequest(request: Request): Promise<Response> {
		const sessionId = request.headers.get("mcp-session-id");

		if (sessionId) {
			const existing = sessions.get(sessionId);
			if (!existing) {
				return new Response(
					JSON.stringify({
						jsonrpc: "2.0",
						error: { code: -32001, message: `Unknown MCP session: ${sessionId}` },
						id: null,
					}),
					{
						status: 404,
						headers: { "content-type": "application/json" },
					},
				);
			}
			const response = await existing.transport.handleRequest(request);
			if (request.method === "DELETE") {
				sessions.delete(sessionId);
				existing.dispose();
			}
			return response;
		}

		// New session initialization (POST) — or stateless rejection for GET/DELETE without session id
		if (request.method !== "POST") {
			return new Response(
				JSON.stringify({
					jsonrpc: "2.0",
					error: {
						code: -32000,
						message: "Missing mcp-session-id header. Send POST initialize first.",
					},
					id: null,
				}),
				{
					status: 400,
					headers: { "content-type": "application/json" },
				},
			);
		}

		const newSessionId = randomUUID();
		const mcp = createSlidesMcpServer({ ...opts, sessionId: newSessionId });
		let closed = false;
		const cleanup = () => {
			if (closed) return;
			closed = true;
			sessions.delete(newSessionId);
			mcp.dispose();
		};

		const transport = new WebStandardStreamableHTTPServerTransport({
			sessionIdGenerator: () => newSessionId,
			enableJsonResponse: true,
			onsessioninitialized: (id) => {
				sessions.set(id, {
					transport,
					dispose: cleanup,
					close: async () => {
						cleanup();
						await transport.close().catch(() => {});
						await mcp.server.close().catch(() => {});
					},
				});
			},
			onsessionclosed: () => {
				cleanup();
			},
		});

		transport.onclose = () => {
			cleanup();
		};

		await mcp.server.connect(transport);
		return transport.handleRequest(request);
	}

	async function close(): Promise<void> {
		const list = [...sessions.values()];
		sessions.clear();
		await Promise.all(list.map((s) => s.close()));
	}

	return { handleRequest, close, sessionCount: () => sessions.size };
}
