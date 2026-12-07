import { createFileRoute } from "@tanstack/react-router";
import type { DeckBusEvent } from "@slides/deck-store";
import { getSlidesRuntime } from "~/server/runtime";

const HEARTBEAT_MS = 25_000;
const MAX_STREAM_MS = 5 * 60_000; // Lesson A29: cap stream lifetime; client reconnects with Last-Event-ID

export const Route = createFileRoute("/api/decks/$deck/events")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const { store, events } = getSlidesRuntime();
				let deckId: string;
				try {
					const loaded = await store.loadDeck(params.deck);
					deckId = loaded.doc.id;
				} catch {
					return new Response("Deck not found", { status: 404 });
				}

				const url = new URL(request.url);
				const afterRaw =
					request.headers.get("last-event-id") ?? url.searchParams.get("after") ?? "0";
				const parsedAfter = Number(afterRaw);
				const after = Number.isSafeInteger(parsedAfter) && parsedAfter >= 0 ? parsedAfter : 0;

				const encoder = new TextEncoder();
				let cleanup: (() => void) | undefined;

				const stream = new ReadableStream<Uint8Array>({
					start(controller) {
						let closed = false;
						let lastSeq = after;
						let replaying = true;
						const buffered: DeckBusEvent[] = [];

						const enqueue = (chunk: string) => {
							if (closed) return;
							try {
								controller.enqueue(encoder.encode(chunk));
							} catch {
								closeStream();
							}
						};

						const sendEvent = (e: DeckBusEvent) => {
							if (e.seq <= lastSeq) return;
							lastSeq = e.seq;
							enqueue(
								`id: ${e.seq}\nevent: ${e.kind}\ndata: ${JSON.stringify({
									schemaVersion: 1,
									deckId: e.deckId,
									seq: e.seq,
									kind: e.kind,
									createdAt: e.createdAt,
									payload: e.payload,
								})}\n\n`,
							);
						};

						const closeStream = () => {
							if (closed) return;
							closed = true;
							cleanup?.();
							try {
								controller.close();
							} catch {
								// already closed
							}
						};

						// Subscribe BEFORE replay so no events between replay and live are dropped
						const unsub = events.subscribe(deckId, (e) => {
							if (replaying) buffered.push(e);
							else sendEvent(e);
						});

						const heartbeatTimer = setInterval(() => {
							enqueue(`: heartbeat ${Date.now()}\n\n`);
						}, HEARTBEAT_MS);

						const lifetimeTimer = setTimeout(() => {
							closeStream();
						}, MAX_STREAM_MS);

						const onAbort = () => closeStream();
						request.signal.addEventListener("abort", onAbort, { once: true });

						cleanup = () => {
							unsub();
							clearInterval(heartbeatTimer);
							clearTimeout(lifetimeTimer);
							request.signal.removeEventListener("abort", onAbort);
						};

						enqueue(`: connected\n\n`);
						const replay = events.replayAfter(deckId, after);
						if (replay.reset) {
							enqueue(`event: reset\ndata: ${JSON.stringify({ reason: "evicted" })}\n\n`);
						} else {
							for (const e of replay.events) sendEvent(e);
						}
						replaying = false;
						for (const e of buffered.sort((a, b) => a.seq - b.seq)) sendEvent(e);
					},
					cancel() {
						cleanup?.();
					},
				});

				return new Response(stream, {
					status: 200,
					headers: {
						"content-type": "text/event-stream; charset=utf-8",
						"cache-control": "no-cache, no-transform",
						connection: "keep-alive",
					},
				});
			},
		},
	},
});
