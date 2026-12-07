import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
	CommentService,
	DeckEventBus,
	DeckService,
	DeckStore,
	DeckWatcher,
	closeSharedRenderer,
} from "@slides/deck-store";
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
	const store = new DeckStore(root);
	const events = new DeckEventBus();
	const watcher = new DeckWatcher(store, events);
	const service = new DeckService(store, events, watcher);
	const comments = new CommentService(store, events);
	await watcher.prime().catch(() => {});
	watcher.start();

	const { server, dispose } = createSlidesMcpServer({
		workspaceRoot: root,
		store,
		events,
		watcher,
		service,
		comments,
	});
	const transport = new StdioServerTransport();

	let shuttingDown = false;
	const shutdown = async (opts: { drainStdout?: boolean } = {}) => {
		if (shuttingDown) return;
		shuttingDown = true;
		dispose();
		watcher.stop();
		if (opts.drainStdout) {
			// Allow any final JSON-RPC response triggered by the last stdin chunk to flush cleanly.
			await new Promise<void>((r) => setImmediate(r));
			if (process.stdout.writableNeedDrain) {
				await new Promise<void>((r) => process.stdout.once("drain", r));
			}
		}
		await closeSharedRenderer().catch(() => undefined);
		await server.close().catch(() => undefined);
		process.exit(0);
	};

	process.once("SIGINT", () => void shutdown());
	process.once("SIGTERM", () => void shutdown());

	await server.connect(transport);

	const prevOnClose = transport.onclose;
	transport.onclose = () => {
		prevOnClose?.();
		void shutdown({ drainStdout: true });
	};
	process.stdin.once("end", () => void shutdown({ drainStdout: true }));
	process.stdin.once("close", () => void shutdown({ drainStdout: true }));
	if (process.stdin.readableEnded || process.stdin.destroyed) {
		void shutdown({ drainStdout: true });
	}
}

main().catch((err) => {
	console.error("[slides-mcp] fatal:", err);
	process.exit(1);
});
