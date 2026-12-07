import { useEffect, useRef } from "react";

export interface DeckChangedEvent {
	seq: number;
	deckId: string;
	rev: string;
	changedSlideIds: string[];
	actor: "user" | "agent" | "external";
	historyGroupId?: string;
}

export interface CommentChangedEvent {
	seq: number;
	deckId: string;
	commentId: string;
	action: string;
}

/**
 * Per-deck SSE client (BASE_LAYER §11.4):
 * Tracks `seq`, reconnects with `?after=<seq>`, handles `reset`, `deck.changed`, and `comment.changed`.
 */
export function useDeckEvents(
	deckSlug: string | null,
	handlers: {
		onDeckChanged?: (evt: DeckChangedEvent) => void;
		onCommentChanged?: (evt: CommentChangedEvent) => void;
		onReset?: () => void;
	},
) {
	const handlersRef = useRef(handlers);
	handlersRef.current = handlers;

	useEffect(() => {
		if (!deckSlug || typeof EventSource === "undefined") return;
		let closed = false;
		let lastSeq = 0;
		let source: EventSource | null = null;
		let retryTimer: number | null = null;
		let retryMs = 600;

		const connect = () => {
			if (closed) return;
			const url = `/api/decks/${encodeURIComponent(deckSlug)}/events${
				lastSeq > 0 ? `?after=${lastSeq}` : ""
			}`;
			const es = new EventSource(url);
			source = es;

			es.addEventListener("open", () => {
				retryMs = 600;
			});

			es.addEventListener("deck.changed", (ev) => {
				try {
					const msg = JSON.parse((ev as MessageEvent).data) as {
						seq: number;
						payload: {
							deckId: string;
							rev: string;
							changedSlideIds: string[];
							actor: "user" | "agent" | "external";
							historyGroupId?: string;
						};
					};
					if (typeof msg.seq === "number") lastSeq = Math.max(lastSeq, msg.seq);
					handlersRef.current.onDeckChanged?.({
						seq: msg.seq,
						...msg.payload,
					});
				} catch {
					// Ignore malformed frame
				}
			});

			es.addEventListener("comment.changed", (ev) => {
				try {
					const msg = JSON.parse((ev as MessageEvent).data) as {
						seq: number;
						payload: { deckId: string; commentId: string; action: string };
					};
					if (typeof msg.seq === "number") lastSeq = Math.max(lastSeq, msg.seq);
					handlersRef.current.onCommentChanged?.({
						seq: msg.seq,
						...msg.payload,
					});
				} catch {
					// Ignore malformed frame
				}
			});

			es.addEventListener("reset", () => {
				lastSeq = 0;
				handlersRef.current.onReset?.();
			});

			es.onerror = () => {
				es.close();
				source = null;
				if (closed) return;
				retryTimer = window.setTimeout(() => {
					retryMs = Math.min(8000, retryMs * 1.6);
					connect();
				}, retryMs);
			};
		};

		connect();
		return () => {
			closed = true;
			if (retryTimer !== null) window.clearTimeout(retryTimer);
			source?.close();
		};
	}, [deckSlug]);
}
