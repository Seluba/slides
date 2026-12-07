import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { closeSharedRenderer } from "@slides/deck-store";
import { createApiMiddleware, fileExists, staticMime } from "./api";

const __dirname = dirname(fileURLToPath(import.meta.url));
const webDir = resolve(__dirname, "..");
const distDir = join(webDir, "dist");
const workspaceRoot = resolve(process.env.SLIDES_ROOT ?? resolve(webDir, "../.."));
const port = Number(process.env.PORT ?? 4321);
const host = process.env.HOST ?? "0.0.0.0";

const { middleware, close } = createApiMiddleware(workspaceRoot);

const server = createServer((req, res) => {
	void middleware(req, res, async () => {
		const url = new URL(req.url ?? "/", "http://localhost");
		const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
		const candidate = resolve(distDir, rel);
		const filePath =
			candidate.startsWith(distDir) && fileExists(candidate)
				? candidate
				: join(distDir, "index.html");
		try {
			const info = await stat(filePath);
			if (info.isFile()) {
				res.statusCode = 200;
				res.setHeader("Content-Type", staticMime(filePath));
				createReadStream(filePath).pipe(res);
				return;
			}
		} catch {
			// Fall through
		}
		res.statusCode = 404;
		res.end("Not found. Run `pnpm build` first.");
	});
});

server.listen(port, host, () => {
	console.log(`Slides viewer listening at http://localhost:${port}`);
});

const shutdown = async () => {
	close();
	await closeSharedRenderer();
	server.close(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
