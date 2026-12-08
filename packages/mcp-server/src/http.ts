import { randomUUID } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createSlidesMcpServer, type SlidesMcpOptions } from "./server";

interface ActiveMcpSession {
	transport: WebStandardStreamableHTTPServerTransport;
	info: McpSessionInfo;
	/** clientInfo is only known once the server has handled `initialize`. */
	client: () => { name: string; version: string } | undefined;
	dispose: () => void;
	close: () => Promise<void>;
}

/** What the viewer's MCP status panel shows about one connected client. */
export interface McpSessionInfo {
	id: string;
	clientName: string | null;
	clientVersion: string | null;
	connectedAt: string;
	lastSeenAt: string;
	requestCount: number;
	lastToolName: string | null;
	lastToolAt: string | null;
}

export interface McpHttpStatus {
	sessions: McpSessionInfo[];
	totalRequests: number;
	lastRequestAt: string | null;
}

/** Reads the JSON-RPC method (and tool name for tools/call) without consuming the body. */
async function peekRpc(request: Request): Promise<Array<{ method?: string; tool?: string }>> {
	if (request.method !== "POST") return [];
	try {
		const body = (await request.clone().json()) as unknown;
		const items = Array.isArray(body) ? body : [body];
		return items.map((m) => {
			const msg = (m ?? {}) as { method?: unknown; params?: { name?: unknown } };
			return {
				method: typeof msg.method === "string" ? msg.method : undefined,
				tool:
					msg.method === "tools/call" && typeof msg.params?.name === "string"
						? msg.params.name
						: undefined,
			};
		});
	} catch {
		return [];
	}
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
	let totalRequests = 0;
	let lastRequestAt: string | null = null;

	async function handleRequest(request: Request): Promise<Response> {
		const sessionId = request.headers.get("mcp-session-id");
		const now = new Date().toISOString();
		totalRequests++;
		lastRequestAt = now;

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
			existing.info.lastSeenAt = now;
			existing.info.requestCount++;
			for (const rpc of await peekRpc(request)) {
				if (rpc.tool) {
					existing.info.lastToolName = rpc.tool;
					existing.info.lastToolAt = now;
				}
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
					client: () => mcp.server.server.getClientVersion(),
					info: {
						id,
						clientName: null,
						clientVersion: null,
						connectedAt: now,
						lastSeenAt: now,
						requestCount: 1,
						lastToolName: null,
						lastToolAt: null,
					},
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

	function status(): McpHttpStatus {
		return {
			sessions: [...sessions.values()].map((s) => {
				// clientInfo arrives with initialize, after the session object exists.
				if (!s.info.clientName) {
					const client = s.client();
					if (client) {
						s.info.clientName = client.name;
						s.info.clientVersion = client.version;
					}
				}
				return { ...s.info };
			}),
			totalRequests,
			lastRequestAt,
		};
	}

	return { handleRequest, close, status, sessionCount: () => sessions.size };
}
