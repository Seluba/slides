import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { createFileRoute } from "@tanstack/react-router";
import { getSlidesRuntime } from "~/server/runtime";

async function serveAsset(request: Request, deck: string, splat: string): Promise<Response> {
	const { store } = getSlidesRuntime();
	let filePath: string;
	let mime: string;
	try {
		const resolved = await store.resolveAsset(deck, splat);
		filePath = resolved.fullPath;
		mime = resolved.mimeType;
	} catch {
		return new Response("Asset not found", { status: 404 });
	}

	let size: number;
	try {
		const info = await stat(filePath);
		if (!info.isFile()) return new Response("Asset not found", { status: 404 });
		size = info.size;
	} catch {
		return new Response("Asset not found", { status: 404 });
	}

	const isHead = request.method === "HEAD";
	const rangeHeader = request.headers.get("range");

	if (rangeHeader) {
		const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
		if (!match) {
			return new Response("Invalid Range", {
				status: 416,
				headers: { "content-range": `bytes */${size}` },
			});
		}
		let start = match[1] ? Number(match[1]) : 0;
		let end = match[2] ? Number(match[2]) : size - 1;
		if (!match[1] && match[2]) {
			const suffix = Number(match[2]);
			start = Math.max(0, size - suffix);
			end = size - 1;
		}
		if (
			!Number.isFinite(start) ||
			!Number.isFinite(end) ||
			start < 0 ||
			end >= size ||
			start > end
		) {
			return new Response("Range Not Satisfiable", {
				status: 416,
				headers: { "content-range": `bytes */${size}` },
			});
		}
		const headers = {
			"content-type": mime,
			"accept-ranges": "bytes",
			"content-range": `bytes ${start}-${end}/${size}`,
			"content-length": String(end - start + 1),
			"cache-control": "no-cache",
		};
		if (isHead) return new Response(null, { status: 206, headers });
		const nodeStream = createReadStream(filePath, { start, end });
		return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
			status: 206,
			headers,
		});
	}

	const headers = {
		"content-type": mime,
		"accept-ranges": "bytes",
		"content-length": String(size),
		"cache-control": "no-cache",
	};
	if (isHead) return new Response(null, { status: 200, headers });
	const nodeStream = createReadStream(filePath);
	return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
		status: 200,
		headers,
	});
}

export const Route = createFileRoute("/api/decks/$deck/assets/$")({
	server: {
		handlers: {
			GET: ({ request, params }) => serveAsset(request, params.deck, params._splat ?? ""),
			HEAD: ({ request, params }) => serveAsset(request, params.deck, params._splat ?? ""),
		},
	},
});
