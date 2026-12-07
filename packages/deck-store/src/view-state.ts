import { mkdir, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { atomicWriteFile } from "./lock";
import { type ViewHeartbeat, type ViewState, viewHeartbeatSchema, viewStateSchema } from "./types";

const STALE_MS = 10_000;
const SAFE_SURFACE_ID = /^[a-zA-Z0-9_-]{1,64}$/;

function sanitizeSurfaceId(id: string): string {
	return SAFE_SURFACE_ID.test(id) ? id : id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "default";
}

/**
 * BASE_LAYER §13.2 (N8): writes the active UI surface's view state to
 * `<workspaceRoot>/.view/<surfaceId>.json` (gitignored).
 */
export async function writeViewHeartbeat(
	workspaceRoot: string,
	surfaceId: string,
	view: ViewState,
	surface = "slides-web",
): Promise<ViewHeartbeat> {
	const cleanId = sanitizeSurfaceId(surfaceId);
	const parsedView = viewStateSchema.parse(view);
	const record: ViewHeartbeat = {
		surfaceId: cleanId,
		surface,
		updatedAt: new Date().toISOString(),
		view: parsedView,
	};
	const viewDir = resolve(workspaceRoot, ".view");
	await mkdir(viewDir, { recursive: true });
	await atomicWriteFile(
		join(viewDir, `${cleanId}.json`),
		`${JSON.stringify(record, null, 2)}\n`,
		"utf8",
	);
	return record;
}

/**
 * Reads the most recent fresh (<10s old) surface heartbeat for the `slides://view` MCP resource.
 * Returns `{ connected: false, view: null }` when no viewer is connected or all heartbeats are stale.
 */
export async function readActiveView(
	workspaceRoot: string,
	nowMs = Date.now(),
): Promise<
	| { connected: true; surface: string; surfaceId: string; updatedAt: string; view: ViewState }
	| { connected: false; view: null }
> {
	const viewDir = resolve(workspaceRoot, ".view");
	let files: string[];
	try {
		files = await readdir(viewDir);
	} catch {
		return { connected: false, view: null };
	}
	let newest: ViewHeartbeat | null = null;
	let newestMs = -Infinity;
	for (const file of files) {
		if (!file.endsWith(".json")) continue;
		try {
			const raw = await readFile(join(viewDir, file), "utf8");
			const parsed = viewHeartbeatSchema.safeParse(JSON.parse(raw));
			if (!parsed.success) continue;
			const ts = Date.parse(parsed.data.updatedAt);
			if (!Number.isFinite(ts) || nowMs - ts > STALE_MS) continue;
			if (ts > newestMs) {
				newestMs = ts;
				newest = parsed.data;
			}
		} catch {
			// Skip unreadable/corrupt heartbeat file
		}
	}
	if (!newest) return { connected: false, view: null };
	return {
		connected: true,
		surface: newest.surface,
		surfaceId: newest.surfaceId,
		updatedAt: newest.updatedAt,
		view: newest.view,
	};
}
