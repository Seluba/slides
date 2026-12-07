import { existsSync, mkdirSync, watch } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { DeckStore } from "./store";
import {
	type CommentAction,
	type CommentChangedPayload,
	type CommentThread,
	type CommitActor,
	type DeckBusEvent,
	type DeckChangedPayload,
	journalEntry,
} from "./types";

const RING_CAPACITY = 500;

type Listener = (event: DeckBusEvent) => void;

/**
 * In-process L3 event bus with a bounded per-deck ring buffer for SSE `?after=` / `Last-Event-ID`
 * replay and `reset` on eviction or server restart (BASE_LAYER §8, §11.4, lesson A29).
 */
export class DeckEventBus {
	private seq = 0;
	private readonly buffers = new Map<string, DeckBusEvent[]>();
	private readonly listeners = new Map<string, Set<Listener>>();
	private readonly globalListeners = new Set<Listener>();

	publish(
		deckId: string,
		kind: "deck.changed",
		payload: DeckChangedPayload,
	): DeckBusEvent;
	publish(
		deckId: string,
		kind: "comment.changed",
		payload: CommentChangedPayload,
	): DeckBusEvent;
	publish(
		deckId: string,
		kind: "deck.changed" | "comment.changed",
		payload: DeckChangedPayload | CommentChangedPayload,
	): DeckBusEvent {
		const seq = ++this.seq;
		const event = {
			seq,
			deckId,
			kind,
			payload,
			createdAt: new Date().toISOString(),
		} as DeckBusEvent;
		const buf = this.buffers.get(deckId) ?? [];
		buf.push(event);
		if (buf.length > RING_CAPACITY) buf.splice(0, buf.length - RING_CAPACITY);
		this.buffers.set(deckId, buf);

		for (const fn of this.listeners.get(deckId) ?? []) fn(event);
		for (const fn of this.globalListeners) fn(event);
		return event;
	}

	currentSeq(): number {
		return this.seq;
	}

	/**
	 * Replay events for `deckId` with `seq > afterSeq`.
	 * Returns `{ reset: true }` if `afterSeq` is older than the buffer window or ahead of this
	 * server's current sequence (e.g. after a server restart).
	 */
	replayAfter(
		deckId: string,
		afterSeq: number,
	): { reset: boolean; events: DeckBusEvent[]; currentSeq: number } {
		if (!Number.isInteger(afterSeq) || afterSeq < 0) {
			return { reset: false, events: [], currentSeq: this.seq };
		}
		if (afterSeq > this.seq) {
			return { reset: true, events: [], currentSeq: this.seq };
		}
		const buf = this.buffers.get(deckId) ?? [];
		if (buf.length === 0) {
			return { reset: afterSeq > 0 && afterSeq < this.seq, events: [], currentSeq: this.seq };
		}
		const oldest = buf[0]!.seq;
		if (afterSeq > 0 && afterSeq < oldest - 1) {
			return { reset: true, events: [], currentSeq: this.seq };
		}
		return {
			reset: false,
			events: buf.filter((e) => e.seq > afterSeq),
			currentSeq: this.seq,
		};
	}

	subscribe(deckId: string, fn: Listener): () => void {
		let set = this.listeners.get(deckId);
		if (!set) {
			set = new Set();
			this.listeners.set(deckId, set);
		}
		set.add(fn);
		return () => {
			set!.delete(fn);
			if (set!.size === 0) this.listeners.delete(deckId);
		};
	}

	subscribeAll(fn: Listener): () => void {
		this.globalListeners.add(fn);
		return () => {
			this.globalListeners.delete(fn);
		};
	}
}

interface CachedDeckSnapshot {
	deckId: string;
	rev: string;
	slideHashes: Record<string, string>;
	comments: Map<string, { state: string; version: number; replies: number; submissions: number }>;
}

/**
 * Watches `decks/` on disk, diffs against cached hashes and `.history/journal.jsonl`,
 * and publishes accurate `deck.changed` (with actor `"user"|"agent"|"external"`) and
 * `comment.changed` events onto the shared `DeckEventBus` (BASE_LAYER §8, §12, N4).
 */
export class DeckWatcher {
	private watcher: ReturnType<typeof watch> | undefined;
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
	private readonly cache = new Map<string, CachedDeckSnapshot>();

	constructor(
		private readonly store: DeckStore,
		private readonly bus: DeckEventBus,
	) {}

	async prime(): Promise<void> {
		const decks = await this.store.listDecks();
		for (const d of decks) {
			await this.snapshotSlug(d.slug).catch(() => undefined);
		}
	}

	start(): void {
		if (this.watcher) return;
		if (!existsSync(this.store.decksDir)) mkdirSync(this.store.decksDir, { recursive: true });
		try {
			this.watcher = watch(this.store.decksDir, { recursive: true }, (_event, filename) => {
				if (!filename) return;
				const str = String(filename).replace(/\\/g, "/");
				const slug = str.split("/")[0];
				if (!slug || slug.startsWith(".")) return;
				if (str.endsWith(".lock") || str.includes(".tmp.")) return;
				const prev = this.timers.get(slug);
				if (prev) clearTimeout(prev);
				this.timers.set(
					slug,
					setTimeout(() => {
						this.timers.delete(slug);
						void this.diffSlug(slug);
					}, 120),
				);
			});
		} catch {
			// Recursive fs.watch may not be available on every filesystem
		}
	}

	stop(): void {
		for (const t of this.timers.values()) clearTimeout(t);
		this.timers.clear();
		this.watcher?.close();
		this.watcher = undefined;
	}

	/** Called by in-process services right after a commit so the watcher doesn't double-emit. */
	async recordLocalState(slug: string): Promise<void> {
		await this.snapshotSlug(slug).catch(() => undefined);
	}

	private async snapshotSlug(slug: string): Promise<CachedDeckSnapshot | null> {
		try {
			const loaded = await this.store.loadDeckBySlug(slug);
			const threads = await this.store.loadCommentsBySlug(slug);
			const snap: CachedDeckSnapshot = {
				deckId: loaded.doc.id,
				rev: loaded.rev,
				slideHashes: { ...loaded.slideHashes },
				comments: new Map(
					threads.map((t) => [
						t.id,
						{
							state: t.state,
							version: t.commentVersion,
							replies: t.replies.length,
							submissions: t.submissions.length,
						},
					]),
				),
			};
			this.cache.set(slug, snap);
			return snap;
		} catch {
			return null;
		}
	}

	private async readLastJournalForRev(
		slug: string,
		rev: string,
	): Promise<{ actor: CommitActor; historyGroupId?: string; changedSlideIds?: string[] }> {
		try {
			const raw = await readFile(join(this.store.historyDir(slug), "journal.jsonl"), "utf8");
			const lines = raw.trim().split("\n").filter(Boolean);
			for (let i = lines.length - 1; i >= Math.max(0, lines.length - 10); i--) {
				const parsed = journalEntry.safeParse(JSON.parse(lines[i]!));
				if (parsed.success && parsed.data.rev === rev) {
					return {
						actor: parsed.data.actor,
						historyGroupId: parsed.data.historyGroupId,
						changedSlideIds: parsed.data.changedSlideIds,
					};
				}
			}
		} catch {
			// No journal -> external hand edit
		}
		return { actor: "external" };
	}

	async diffSlug(slug: string): Promise<void> {
		const prev = this.cache.get(slug);
		const next = await this.snapshotSlug(slug);
		if (!next) return;
		if (!prev) {
			this.bus.publish(next.deckId, "deck.changed", {
				deckId: next.deckId,
				rev: next.rev,
				changedSlideIds: Object.keys(next.slideHashes),
				actor: "external",
			});
			return;
		}

		// Deck diff
		if (prev.rev !== next.rev) {
			const changed = new Set<string>();
			for (const [id, hash] of Object.entries(next.slideHashes)) {
				if (prev.slideHashes[id] !== hash) changed.add(id);
			}
			for (const id of Object.keys(prev.slideHashes)) {
				if (!(id in next.slideHashes)) changed.add(id);
			}
			const journal = await this.readLastJournalForRev(slug, next.rev);
			this.bus.publish(next.deckId, "deck.changed", {
				deckId: next.deckId,
				rev: next.rev,
				changedSlideIds: journal.changedSlideIds ?? [...changed],
				actor: journal.actor,
				...(journal.historyGroupId ? { historyGroupId: journal.historyGroupId } : {}),
			});
		}

		// Comments diff
		const emitComment = (commentId: string, action: CommentAction) => {
			this.bus.publish(next.deckId, "comment.changed", {
				deckId: next.deckId,
				commentId,
				action,
			});
		};
		for (const [id, cur] of next.comments) {
			const old = prev.comments.get(id);
			if (!old) {
				emitComment(id, "created");
			} else if (cur.replies > old.replies) {
				emitComment(id, "replied");
			} else if (cur.state !== old.state) {
				emitComment(id, cur.state === "resolved" ? "resolved" : "reopened");
			} else if (cur.version !== old.version) {
				emitComment(id, "edited");
			}
		}
		for (const id of prev.comments.keys()) {
			if (!next.comments.has(id)) emitComment(id, "deleted");
		}
	}
}

export type { CommentThread };
