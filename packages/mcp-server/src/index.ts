import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { closeSharedRenderer } from "@slides/deck-store";
import { createSlidesMcpServer } from "./server";

function findWorkspaceRoot(start: string): string {
	let dir = resolve(start);
	for (let i = 0; i < 6; i++) {
		if (existsSync(join(dir, "decks")) || existsSync(join(dir, "pnpm-workspace.yaml"))) {
			return dir;
		}
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return resolve(start);
}

async function main() {
	const root = process.env.SLIDES_ROOT
		? resolve(process.env.SLIDES_ROOT)
		: findWorkspaceRoot(process.cwd());
	const { server } = createSlidesMcpServer(root);
	const transport = new StdioServerTransport();
	const shutdown = async () => {
		await closeSharedRenderer();
		await server.close().catch(() => undefined);
		process.exit(0);
	};
	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);
	await server.connect(transport);
}

main().catch((err) => {
	console.error("[slides-mcp] fatal:", err);
	process.exit(1);
});
