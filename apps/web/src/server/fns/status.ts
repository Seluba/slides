import { createServerFn } from "@tanstack/react-start";

export interface WorkspaceStatus {
	/** Absolute path of the repo root the server reads and writes (inside the container when run via Docker). */
	workspaceRoot: string;
	/** Absolute path of the `decks/` folder. */
	decksDir: string;
	/** True when the server runs inside a container, so paths are container paths. */
	containerized: boolean;
	mcp: {
		/** Path of the Streamable HTTP endpoint on this server. */
		path: "/mcp";
		sessions: Array<{
			id: string;
			clientName: string | null;
			clientVersion: string | null;
			connectedAt: string;
			lastSeenAt: string;
			requestCount: number;
			lastToolName: string | null;
			lastToolAt: string | null;
		}>;
		totalRequests: number;
		lastRequestAt: string | null;
	};
}

export const getWorkspaceStatus = createServerFn({ method: "GET" }).handler(
	async (): Promise<WorkspaceStatus> => {
		const { getSlidesRuntime } = await import("../runtime");
		const { existsSync } = await import("node:fs");
		const { join } = await import("node:path");
		const { workspaceRoot, mcpHandler } = getSlidesRuntime();
		return {
			workspaceRoot,
			decksDir: join(workspaceRoot, "decks"),
			containerized: existsSync("/.dockerenv") || Boolean(process.env.REMOTE_CONTAINERS),
			mcp: { path: "/mcp", ...mcpHandler.status() },
		};
	},
);
