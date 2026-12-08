import { createHash, randomUUID } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
	type DeckDocument,
	type DeckOp,
	type Slide,
	applyOps,
	parseDeckDocument,
	parseSlideHtml,
} from "@slides/deck-model";
import { diagramDiagnostics } from "./diagrams";
import { StoreError } from "./errors";
import type { DeckEventBus, DeckWatcher } from "./events";
import { atomicWriteFile } from "./lock";
import { replaceSlideOps } from "./slide-replace";
import type { DeckStore } from "./store";
import { type JournalEntry, type LoadedDeck, journalEntry } from "./types";

const MAX_SNAPSHOTS = 60;
const MAX_RECEIPTS = 500;
const MAX_REV_CACHE = 200;

interface RevSnapshot {
	rev: string;
	metaHash: string;
	slideHashes: Record<string, string>;
}

interface ReceiptEntry {
	tool: string;
	inputHash: string;
	result: unknown;
}

export interface ApplyCommandInput {
	deck: string;
	baseRev: string;
	requestId?: string;
	tool?: string;
	ops?: DeckOp[];
	replaceSlides?: Array<{ id: string; html: string }>;
	label: string;
	actor: "user" | "agent";
	sessionId?: string;
	/** Slide-scoped writes may list their targeted slide IDs to allow stale-baseRev acceptance (§5). */
	targetSlideIds?: string[];
}

export interface ApplyCommandResult {
	loaded: LoadedDeck;
	rev: string;
	changedSlideIds: string[];
	historyGroupId: string;
	replayed: boolean;
	preservedClips?: Record<string, string[]>;
	parseWarnings?: unknown[];
}

function hashInput(tool: string, payload: unknown): string {
	return createHash("sha256")
		.update(tool)
		.update("\0")
		.update(JSON.stringify(payload))
		.digest("hex");
}

/**
 * L3 Command Service (BASE_LAYER §5, §12, N4, lesson A26–A27):
 * - Single write path for UI server fns and MCP tools alike.
 * - Enforces CAS on `baseRev` with optional slide-scoped stale-`baseRev` acceptance.
 * - Keeps per-session `requestId` idempotency receipts (same input replays; different input -> VALIDATION).
 * - Writes `.history/journal.jsonl` + `.history/snapshots/<rev>.json` under `.lock`.
 * - Groups consecutive agent commits in the same session into one undo group until a user commit or hand-off seals it.
 */
export class DeckService {
	private readonly revCache = new Map<string, RevSnapshot>();
	private readonly receipts = new Map<string, ReceiptEntry>();
	private readonly activeAgentGroup = new Map<string, { sessionId: string; groupId: string }>();

	constructor(
		public readonly store: DeckStore,
		public readonly events?: DeckEventBus,
		public readonly watcher?: DeckWatcher,
	) {}

	/** Remember per-slide hashes for a rev handed out in this session (enables slide-scoped CAS). */
	rememberRev(loaded: LoadedDeck): void {
		const key = `${loaded.doc.id}:${loaded.rev}`;
		this.revCache.set(key, {
			rev: loaded.rev,
			metaHash: loaded.metaHash,
			slideHashes: { ...loaded.slideHashes },
		});
		if (this.revCache.size > MAX_REV_CACHE) {
			const first = this.revCache.keys().next().value;
			if (first) this.revCache.delete(first);
		}
	}

	/** Seals any open agent history group for `deckId` (called on hand-off or user commit). */
	sealAgentGroup(deckId: string): void {
		this.activeAgentGroup.delete(deckId);
	}

	/** Check/retrieve a session receipt for `requestId`, throwing VALIDATION if reused with different input. */
	checkReceipt<T>(requestId: string | undefined, tool: string, inputForHash: unknown): T | null {
		if (!requestId) return null;
		const existing = this.receipts.get(requestId);
		if (!existing) return null;
		const h = hashInput(tool, inputForHash);
		if (existing.tool !== tool || existing.inputHash !== h) {
			throw new StoreError(
				"VALIDATION",
				`requestId "${requestId}" was already used for a different tool or input`,
			);
		}
		return existing.result as T;
	}

	saveReceipt(requestId: string | undefined, tool: string, inputForHash: unknown, result: unknown): void {
		if (!requestId) return;
		this.receipts.set(requestId, {
			tool,
			inputHash: hashInput(tool, inputForHash),
			result,
		});
		if (this.receipts.size > MAX_RECEIPTS) {
			const first = this.receipts.keys().next().value;
			if (first) this.receipts.delete(first);
		}
	}

	async load(deck: string): Promise<LoadedDeck> {
		const loaded = await this.store.loadDeck(deck);
		this.rememberRev(loaded);
		return loaded;
	}

	private async saveSnapshot(slug: string, rev: string, doc: DeckDocument): Promise<void> {
		const snapDir = join(this.store.historyDir(slug), "snapshots");
		await mkdir(snapDir, { recursive: true });
		await atomicWriteFile(join(snapDir, `${rev}.json`), JSON.stringify(doc), "utf8");
		// Prune old snapshots beyond MAX_SNAPSHOTS
		try {
			const files = await readdir(snapDir);
			if (files.length > MAX_SNAPSHOTS) {
				// Keep newest by journal order
				const entries = await this.readJournal(slug);
				const keep = new Set<string>([rev]);
				for (let i = entries.length - 1; i >= 0 && keep.size < MAX_SNAPSHOTS; i--) {
					keep.add(entries[i]!.rev);
					if (entries[i]!.parentRev) keep.add(entries[i]!.parentRev!);
				}
				for (const f of files) {
					const r = f.replace(/\.json$/, "");
					if (!keep.has(r)) await rm(join(snapDir, f), { force: true });
				}
			}
		} catch {
			// Best-effort pruning
		}
	}

	private async loadSnapshot(slug: string, rev: string): Promise<DeckDocument | null> {
		try {
			const raw = await readFile(
				join(this.store.historyDir(slug), "snapshots", `${rev}.json`),
				"utf8",
			);
			return parseDeckDocument(JSON.parse(raw));
		} catch {
			return null;
		}
	}

	async readJournal(idOrSlug: string): Promise<JournalEntry[]> {
		const slug = await this.store.resolveDeckSlug(idOrSlug);
		try {
			const raw = await readFile(join(this.store.historyDir(slug), "journal.jsonl"), "utf8");
			const out: JournalEntry[] = [];
			for (const line of raw.split("\n")) {
				if (!line.trim()) continue;
				const parsed = journalEntry.safeParse(JSON.parse(line));
				if (parsed.success) out.push(parsed.data);
			}
			return out;
		} catch {
			return [];
		}
	}

	private async appendJournal(slug: string, entry: JournalEntry): Promise<void> {
		const dir = this.store.historyDir(slug);
		await mkdir(dir, { recursive: true });
		await appendFile(join(dir, "journal.jsonl"), `${JSON.stringify(entry)}\n`, "utf8");
	}

	private changedSlidesBetween(prev: RevSnapshot | undefined, cur: LoadedDeck): string[] {
		if (!prev) return Object.keys(cur.slideHashes);
		const changed = new Set<string>();
		for (const [id, hash] of Object.entries(cur.slideHashes)) {
			if (prev.slideHashes[id] !== hash) changed.add(id);
		}
		for (const id of Object.keys(prev.slideHashes)) {
			if (!(id in cur.slideHashes)) changed.add(id);
		}
		return [...changed];
	}

	/** Public CAS check for slide-scoped render tools (`slide_render`, `slide_render_animation`, BASE_LAYER §5). */
	assertBaseRev(
		loaded: LoadedDeck,
		baseRev: string,
		targetSlideIds?: readonly string[],
	): void {
		this.assertCas(loaded, baseRev, targetSlideIds);
	}

	private assertCas(
		loaded: LoadedDeck,
		baseRev: string,
		targetSlideIds: readonly string[] | undefined,
	): void {
		if (loaded.rev === baseRev) return;
		const cached = this.revCache.get(`${loaded.doc.id}:${baseRev}`);
		// Slide-scoped acceptance (BASE_LAYER §5): accept stale baseRev ONLY when:
		// 1. write is slide-scoped (`targetSlideIds` provided and non-empty),
		// 2. we remember `baseRev`'s hashes in this session,
		// 3. deck-level metadata (theme/faces/order/sections/title) did not change, and
		// 4. none of the targeted slides changed since `baseRev`.
		if (
			cached &&
			targetSlideIds &&
			targetSlideIds.length > 0 &&
			cached.metaHash === loaded.metaHash &&
			targetSlideIds.every(
				(id) => cached.slideHashes[id] !== undefined && cached.slideHashes[id] === loaded.slideHashes[id],
			)
		) {
			return;
		}
		const changedSlideIds = this.changedSlidesBetween(cached, loaded);
		throw new StoreError(
			"CONFLICT",
			`Deck changed since baseRev "${baseRev}" (current rev "${loaded.rev}")`,
			{ baseRev, currentRev: loaded.rev, changedSlideIds },
			{ currentRev: loaded.rev, changedSlideIds },
		);
	}

	async applyCommand(input: ApplyCommandInput): Promise<ApplyCommandResult> {
		const toolName = input.tool ?? "applyCommand";
		const hashPayload = {
			deck: input.deck,
			baseRev: input.baseRev,
			ops: input.ops,
			replaceSlides: input.replaceSlides,
			label: input.label,
		};
		const cachedReceipt = this.checkReceipt<ApplyCommandResult>(
			input.requestId,
			toolName,
			hashPayload,
		);
		if (cachedReceipt) {
			return { ...cachedReceipt, replayed: true };
		}

		const result = await this.store.withLock(input.deck, async (slug) => {
			const loaded = await this.store.loadDeckBySlug(slug);
			this.assertCas(loaded, input.baseRev, input.targetSlideIds);

			const ops: DeckOp[] = [...(input.ops ?? [])];
			const preservedClips: Record<string, string[]> = {};
			const parseWarnings: unknown[] = [];

			if (input.replaceSlides && input.replaceSlides.length > 0) {
				for (const item of input.replaceSlides) {
					const existing = loaded.doc.slides[item.id];
					if (!existing) {
						throw new StoreError("NOT_FOUND", `Slide ${item.id} not found`);
					}
					const parsed = parseSlideHtml(item.html, {
						doc: loaded.doc,
						slideId: item.id,
						existing,
						newId: () => randomUUID(),
					});
					if (!parsed.ok) {
						throw new StoreError(
							"VALIDATION",
							`Invalid slider-html/1 for slide ${item.id}: ${parsed.diagnostics.map((d) => d.message).join("; ")}`,
							{ slideId: item.id, diagnostics: parsed.diagnostics },
							{
								errors: parsed.diagnostics.map((d) => ({
									message: d.message,
									path: d.path,
									code: d.code,
									slideId: item.id,
								})),
							},
						);
					}
					if (parsed.preservedClips.length) preservedClips[item.id] = parsed.preservedClips;
					if (parsed.warnings.length) parseWarnings.push(...parsed.warnings);
					const nextSlide: Slide = {
						...parsed.slide,
						title: existing.title,
						skipped: existing.skipped,
						status: "ready",
					};
					ops.push(...replaceSlideOps(existing, nextSlide, { status: "ready" }));
				}
			}

			if (ops.length === 0) {
				return {
					loaded,
					rev: loaded.rev,
					changedSlideIds: [],
					historyGroupId: randomUUID(),
					replayed: false,
				};
			}

			// Save pre-commit snapshot so undo can always restore cleanly
			await this.saveSnapshot(slug, loaded.rev, loaded.doc);

			let applied: ReturnType<typeof applyOps>;
			try {
				applied = applyOps(loaded.doc, ops);
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				throw new StoreError("VALIDATION", msg);
			}

			const diagramErrors = await diagramDiagnostics(
				loaded.doc,
				applied.doc,
				applied.changedSlideIds,
			);
			if (diagramErrors.length) {
				const errors = diagramErrors.map((d) => ({
					message: `Mermaid: ${d.message}${d.line ? ` (diagram line ${d.line}, column ${d.column})` : ""}`,
					path: `x-diagram[data-id="${d.elementId}"]`,
					code: "INVALID_VALUE",
					slideId: d.slideId,
				}));
				throw new StoreError(
					"VALIDATION",
					`Invalid diagram: ${errors.map((e) => e.message).join("; ")}`,
					{ diagnostics: errors },
					{ errors },
				);
			}

			const saved = await this.store.saveDeckUnlocked(slug, applied.doc, {
				preserveFiles: loaded.slideFiles,
				ownedFiles: Object.values(loaded.slideFiles),
			});
			await this.saveSnapshot(slug, saved.rev, saved.doc);

			// Group consecutive agent commits in one session until a user commit seals the group (§12)
			let historyGroupId: string;
			if (input.actor === "agent" && input.sessionId) {
				const open = this.activeAgentGroup.get(saved.doc.id);
				if (open && open.sessionId === input.sessionId) {
					historyGroupId = open.groupId;
				} else {
					historyGroupId = randomUUID();
					this.activeAgentGroup.set(saved.doc.id, {
						sessionId: input.sessionId,
						groupId: historyGroupId,
					});
				}
			} else {
				this.sealAgentGroup(saved.doc.id);
				historyGroupId = randomUUID();
			}

			const entry: JournalEntry = {
				rev: saved.rev,
				parentRev: loaded.rev,
				actor: input.actor,
				label: input.label,
				...(input.requestId ? { requestId: input.requestId } : {}),
				...(input.sessionId ? { sessionId: input.sessionId } : {}),
				historyGroupId,
				changedSlideIds: applied.changedSlideIds,
				at: new Date().toISOString(),
			};
			await this.appendJournal(slug, entry);
			this.rememberRev(saved);
			await this.watcher?.recordLocalState(slug);
			this.events?.publish(saved.doc.id, "deck.changed", {
				deckId: saved.doc.id,
				rev: saved.rev,
				changedSlideIds: applied.changedSlideIds,
				actor: input.actor,
				historyGroupId,
			});

			return {
				loaded: saved,
				rev: saved.rev,
				changedSlideIds: applied.changedSlideIds,
				historyGroupId,
				replayed: false,
				...(Object.keys(preservedClips).length ? { preservedClips } : {}),
				...(parseWarnings.length ? { parseWarnings } : {}),
			};
		});

		this.saveReceipt(input.requestId, toolName, hashPayload, result);
		return result;
	}

	/**
	 * Undo the most recent un-undone history group (BASE_LAYER §12, lesson A27):
	 * Reverts an entire agent session group in one step and appends a new head commit.
	 */
	async undoCommand(
		deck: string,
		opts: { baseRev?: string } = {},
	): Promise<{ loaded: LoadedDeck; rev: string; undoneGroupId: string; changedSlideIds: string[] }> {
		return this.store.withLock(deck, async (slug) => {
			const loaded = await this.store.loadDeckBySlug(slug);
			if (opts.baseRev && loaded.rev !== opts.baseRev) {
				throw new StoreError("CONFLICT", `Deck changed since baseRev "${opts.baseRev}"`, undefined, {
					currentRev: loaded.rev,
				});
			}
			const journal = await this.readJournal(slug);
			// Compute active (non-undone) groups stack
			const undone = new Set<string>();
			for (const e of journal) {
				if (e.undoesGroupId) undone.add(e.undoesGroupId);
				if (e.redoesGroupId) undone.delete(e.redoesGroupId);
			}
			// Find the latest commit belonging to an active normal group
			let targetGroupId: string | undefined;
			for (let i = journal.length - 1; i >= 0; i--) {
				const e = journal[i]!;
				if (e.undoesGroupId) continue;
				if (!undone.has(e.historyGroupId)) {
					targetGroupId = e.historyGroupId;
					break;
				}
			}
			if (!targetGroupId) throw new StoreError("VALIDATION", "Nothing to undo");
			const groupEntries = journal.filter(
				(e) => e.historyGroupId === targetGroupId && !e.undoesGroupId,
			);
			const earliest = groupEntries[0];
			if (!earliest?.parentRev) {
				throw new StoreError("UNAVAILABLE", "No snapshot available to undo this group");
			}
			const targetDoc = await this.loadSnapshot(slug, earliest.parentRev);
			if (!targetDoc) {
				throw new StoreError("UNAVAILABLE", `Snapshot ${earliest.parentRev} is no longer available`);
			}
			await this.saveSnapshot(slug, loaded.rev, loaded.doc);
			const saved = await this.store.saveDeckUnlocked(slug, targetDoc, {
				ownedFiles: Object.values(loaded.slideFiles),
			});
			await this.saveSnapshot(slug, saved.rev, saved.doc);
			const changedSlideIds = [
				...new Set(groupEntries.flatMap((e) => e.changedSlideIds)),
			];
			const newGroupId = randomUUID();
			await this.appendJournal(slug, {
				rev: saved.rev,
				parentRev: loaded.rev,
				actor: "user",
				label: `Undo ${earliest.label || "changes"}`,
				historyGroupId: newGroupId,
				undoesGroupId: targetGroupId,
				changedSlideIds,
				at: new Date().toISOString(),
			});
			this.sealAgentGroup(saved.doc.id);
			this.rememberRev(saved);
			await this.watcher?.recordLocalState(slug);
			this.events?.publish(saved.doc.id, "deck.changed", {
				deckId: saved.doc.id,
				rev: saved.rev,
				changedSlideIds,
				actor: "user",
				historyGroupId: newGroupId,
			});
			return { loaded: saved, rev: saved.rev, undoneGroupId: targetGroupId, changedSlideIds };
		});
	}

	async redoCommand(
		deck: string,
		opts: { baseRev?: string } = {},
	): Promise<{ loaded: LoadedDeck; rev: string; redoneGroupId: string; changedSlideIds: string[] }> {
		return this.store.withLock(deck, async (slug) => {
			const loaded = await this.store.loadDeckBySlug(slug);
			if (opts.baseRev && loaded.rev !== opts.baseRev) {
				throw new StoreError("CONFLICT", `Deck changed since baseRev "${opts.baseRev}"`, undefined, {
					currentRev: loaded.rev,
				});
			}
			const journal = await this.readJournal(slug);
			const undoneStack: string[] = [];
			for (const e of journal) {
				if (e.undoesGroupId) undoneStack.push(e.undoesGroupId);
				else if (e.redoesGroupId) {
					const idx = undoneStack.lastIndexOf(e.redoesGroupId);
					if (idx >= 0) undoneStack.splice(idx, 1);
				} else {
					// A fresh non-undo/redo commit clears the redo stack
					undoneStack.length = 0;
				}
			}
			const targetGroupId = undoneStack.pop();
			if (!targetGroupId) throw new StoreError("VALIDATION", "Nothing to redo");
			const groupEntries = journal.filter(
				(e) => e.historyGroupId === targetGroupId && !e.undoesGroupId,
			);
			const latest = groupEntries[groupEntries.length - 1];
			if (!latest) throw new StoreError("UNAVAILABLE", "Target redo group not found");
			const targetDoc = await this.loadSnapshot(slug, latest.rev);
			if (!targetDoc) {
				throw new StoreError("UNAVAILABLE", `Snapshot ${latest.rev} is no longer available`);
			}
			await this.saveSnapshot(slug, loaded.rev, loaded.doc);
			const saved = await this.store.saveDeckUnlocked(slug, targetDoc, {
				ownedFiles: Object.values(loaded.slideFiles),
			});
			await this.saveSnapshot(slug, saved.rev, saved.doc);
			const changedSlideIds = [...new Set(groupEntries.flatMap((e) => e.changedSlideIds))];
			const newGroupId = randomUUID();
			await this.appendJournal(slug, {
				rev: saved.rev,
				parentRev: loaded.rev,
				actor: "user",
				label: `Redo ${latest.label || "changes"}`,
				historyGroupId: newGroupId,
				redoesGroupId: targetGroupId,
				changedSlideIds,
				at: new Date().toISOString(),
			});
			this.sealAgentGroup(saved.doc.id);
			this.rememberRev(saved);
			await this.watcher?.recordLocalState(slug);
			this.events?.publish(saved.doc.id, "deck.changed", {
				deckId: saved.doc.id,
				rev: saved.rev,
				changedSlideIds,
				actor: "user",
				historyGroupId: newGroupId,
			});
			return { loaded: saved, rev: saved.rev, redoneGroupId: targetGroupId, changedSlideIds };
		});
	}

	async getHistory(deck: string): Promise<{
		entries: JournalEntry[];
		canUndo: boolean;
		canRedo: boolean;
		lastAgentSlideId: string | null;
	}> {
		const journal = await this.readJournal(deck);
		const undone = new Set<string>();
		const undoneStack: string[] = [];
		for (const e of journal) {
			if (e.undoesGroupId) {
				undone.add(e.undoesGroupId);
				undoneStack.push(e.undoesGroupId);
			} else if (e.redoesGroupId) {
				undone.delete(e.redoesGroupId);
				const idx = undoneStack.lastIndexOf(e.redoesGroupId);
				if (idx >= 0) undoneStack.splice(idx, 1);
			} else {
				undoneStack.length = 0;
			}
		}
		const canUndo = journal.some((e) => !e.undoesGroupId && !undone.has(e.historyGroupId));
		const canRedo = undoneStack.length > 0;
		let lastAgentSlideId: string | null = null;
		for (let i = journal.length - 1; i >= 0; i--) {
			const e = journal[i]!;
			if (e.actor === "agent" && e.changedSlideIds.length > 0) {
				lastAgentSlideId = e.changedSlideIds[e.changedSlideIds.length - 1] ?? null;
				break;
			}
		}
		return { entries: journal.slice(-50), canUndo, canRedo, lastAgentSlideId };
	}
}
