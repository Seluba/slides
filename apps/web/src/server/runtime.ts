import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
	CommentService,
	DeckEventBus,
	DeckService,
	DeckStore,
	DeckWatcher,
	closeSharedRenderer,
} from "@slides/deck-store";
import { createStreamableHttpMcpHandler } from "@slides/mcp-server/http";

export interface SlidesRuntime {
	workspaceRoot: string;
	store: DeckStore;
	events: DeckEventBus;
	watcher: DeckWatcher;
	service: DeckService;
	comments: CommentService;
	mcpHandler: ReturnType<typeof createStreamableHttpMcpHandler>;
}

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

const globalKey = Symbol.for("slides.web.runtime.v1");

export function getSlidesRuntime(): SlidesRuntime {
	const g = globalThis as Record<symbol, SlidesRuntime | undefined>;
	const existing = g[globalKey];
	if (existing) return existing;

	const workspaceRoot = process.env.SLIDES_ROOT
		? resolve(process.env.SLIDES_ROOT)
		: findWorkspaceRoot(process.cwd());
	const store = new DeckStore(workspaceRoot);
	const events = new DeckEventBus();
	const watcher = new DeckWatcher(store, events);
	const service = new DeckService(store, events, watcher);
	const comments = new CommentService(store, events);
	const mcpHandler = createStreamableHttpMcpHandler({
		workspaceRoot,
		store,
		events,
		watcher,
		service,
		comments,
	});

	void watcher.prime().then(() => watcher.start());

	const shutdown = () => {
		watcher.stop();
		void mcpHandler.close();
		void closeSharedRenderer();
	};
	process.once("SIGTERM", shutdown);
	process.once("SIGINT", shutdown);

	const runtime: SlidesRuntime = {
		workspaceRoot,
		store,
		events,
		watcher,
		service,
		comments,
		mcpHandler,
	};
	g[globalKey] = runtime;
	return runtime;
}
