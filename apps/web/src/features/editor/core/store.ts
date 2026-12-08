import {
	type DeckDocument,
	type DeckOp,
	DeckValidationError,
	type Element,
	OpError,
	type Slide,
	applyOps,
} from "@slides/deck-model";
import { useSyncExternalStore } from "react";
import type { CommandResult, DeckClient, LoadedDeckPayload } from "~/lib/deck-client";
import type { CommentAnchor } from "~/lib/schemas";
import type { AutosaveStatus, AutosaveTask } from "./autosave";
import { type OpenGroup, groupKey, groupTtl, joinsGroup } from "./historyGroup";

interface Viewport {
	zoom: number;
	panX: number;
	panY: number;
	fit: boolean;
}

type EditorMode =
	| { kind: "select" }
	| { kind: "text"; elementId: string }
	| { kind: "tableCell"; elementId: string; cellId: string }
	| { kind: "insert"; tool: InsertTool }
	| { kind: "pan" }
	| { kind: "comment" };
export type InsertTool = "text" | "rect" | "rounded" | "ellipse" | "diamond" | "line" | "connector";

/** Undo/redo heads as the deck's journal reports them (labels are generic: the journal is per group). */
export interface HistoryHeads {
	undo: { label: string } | null;
	redo: { label: string } | null;
}

/** The deck file metadata the route needs beside the document (file names, agent marker). */
export interface DeckMeta {
	slideFiles: Record<string, string>;
	lastAgentSlideId: string | null;
	warnings: string[];
}

export interface EditorState {
	doc: DeckDocument;
	/** The deck revision the document on screen is based on (CAS token for the next write). */
	rev: string;
	meta: DeckMeta;
	activeSlideId: string | null;
	selection: string[];
	mode: EditorMode;
	viewport: Viewport;
	history: HistoryHeads;
	saving: "idle" | "saving" | "error" | "conflict" | "busy";
	draftSaving: AutosaveStatus;
	/** A document save failed and its edits are still on screen, waiting to be applied or discarded. */
	failedEdits: boolean;
	errorMessage: string | null;
	/** Kept for the ported components; this repo has no agent run lease. */
	leased: { runId: string } | null;
	/** The slide an agent changed last; the rail marks it. */
	agentSlideId: string | null;
	/** Screen-reader progress line. */
	announcement: string;
	/** Always null here: version previews are replaced by the undo/redo journal. */
	preview: { version: string; createdAt: number | null } | null;
	/** Non-error status line next to Undo/Redo; clears itself. */
	notice: string | null;
	/** Dropped comment target and its slide-space click point while the composer is open. */
	commentDraft: { anchors: CommentAnchor[]; at: { x: number; y: number }; body?: string } | null;
	/** The thread whose card is open beside its pin on the stage. */
	openCommentId: string | null;
	/** Slides selected in the grid view while it is open, in deck order. */
	gridSelection: string[] | null;
	rightTab: RightTab;
	/** Whether the right-hand inspector (properties/animate/comments) is shown. */
	inspectorOpen: boolean;
	/** A code element's highlight step drawn on the stage instead of its first (inspector preview). */
	codePreview: { elementId: string; step: number } | null;
	/**
	 * The Animate tab's preview playing over the stage. It plays a snapshot of the document
	 * taken when it started, and never edits it; `run` restarts it for a replay.
	 */
	motionPreview: MotionPreview | null;
}

export interface MotionPreview {
	doc: DeckDocument;
	slideId: string;
	/** Completed steps to start from. */
	fromStep: number;
	/** Play only the next click's worth of steps (one step plus the automatic ones after it). */
	single: boolean;
	run: number;
}

export type RightTab = "properties" | "animate" | "comments";

/** People and Claude can edit together; historical previews are read-only. */
export const isReadOnly = (s: Pick<EditorState, "preview">): boolean => !!s.preview;

type SlideSelection = Pick<EditorState, "doc" | "activeSlideId" | "selection">;

export const activeSlide = (s: Pick<SlideSelection, "doc" | "activeSlideId">): Slide | undefined =>
	s.activeSlideId ? s.doc.slides[s.activeSlideId] : undefined;

/** The active slide's selected elements, in selection order. */
export function selectedElements(s: SlideSelection): Element[] {
	const slide = activeSlide(s);
	return slide
		? s.selection.map((id) => slide.elements[id]).filter((el): el is Element => !!el)
		: [];
}

/** The elements an edit may change: locked ones are left alone. */
export const editableElements = (elements: Element[]): Element[] =>
	elements.filter((el) => !el.locked);

const ZOOM_MIN = 0.1;
const ZOOM_MAX = 4;
const ZOOM_STEP = 1.25;

export const clampZoom = (zoom: number): number => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom));

const NOTICE_MS = 5_000;

type Listener = () => void;

const uuid = () => crypto.randomUUID();

function isDocUnchanged(
	prev: DeckDocument,
	next: DeckDocument,
	changedSlideIds: readonly string[],
): boolean {
	if (
		prev.title !== next.title ||
		prev.thumbnailSlideId !== next.thumbnailSlideId ||
		prev.slideOrder.length !== next.slideOrder.length ||
		prev.slideOrder.some((id, i) => id !== next.slideOrder[i])
	)
		return false;
	if (prev.theme !== next.theme && JSON.stringify(prev.theme) !== JSON.stringify(next.theme))
		return false;
	if (prev.faces !== next.faces && JSON.stringify(prev.faces) !== JSON.stringify(next.faces))
		return false;
	if (
		prev.sections !== next.sections &&
		JSON.stringify(prev.sections) !== JSON.stringify(next.sections)
	)
		return false;
	for (const id of changedSlideIds) {
		const a = prev.slides[id];
		const b = next.slides[id];
		if (a === b) continue;
		if (!a || !b || JSON.stringify(a) !== JSON.stringify(b)) return false;
	}
	return true;
}

/**
 * A reloaded document is a fresh parse; keep the previous slide, theme and faces objects where
 * their content is unchanged so reference-memoised views (rail thumbnails) skip them, as they
 * do for documents produced by applyOps.
 */
function shareUnchanged(prev: DeckDocument, next: DeckDocument): DeckDocument {
	const same = <T>(a: T | undefined, b: T): T =>
		a !== undefined && JSON.stringify(a) === JSON.stringify(b) ? a : b;
	const slides: DeckDocument["slides"] = {};
	for (const [id, slide] of Object.entries(next.slides))
		slides[id] = same(prev.slides[id], slide);
	return {
		...next,
		slides,
		theme: same(prev.theme, next.theme),
		faces: same(prev.faces, next.faces),
	};
}

const historyHeads = (h: { canUndo: boolean; canRedo: boolean }): HistoryHeads => ({
	undo: h.canUndo ? { label: "last change" } : null,
	redo: h.canRedo ? { label: "last undone change" } : null,
});

const metaOf = (p: LoadedDeckPayload): DeckMeta => ({
	slideFiles: p.slideFiles,
	lastAgentSlideId: p.lastAgentSlideId,
	warnings: p.warnings,
});

/** A failed server result as an error carrying the envelope code (CONFLICT, VALIDATION, …). */
function commandError(result: CommandResult): Error & { code?: string } {
	return Object.assign(new Error(result.errors?.[0]?.message ?? "Changes could not be saved"), {
		code: result.code ?? "ERROR",
	});
}

/** Reconcile reads after the last queued save are coalesced by this delay. */
const RECONCILE_DELAY_MS = 250;
/** How many own revisions to remember for ignoring the SSE echo of our own saves. */
const OWN_REV_MEMORY = 200;

/**
 * Editor state and the write path (ported from slider's EditorStore). Edits apply optimistically
 * with `applyOps`, then go to the server through `DeckClient.applyCommand` keyed by deck slug and
 * the string `baseRev` CAS token. Commits are serialized. On CONFLICT the unsaved ops are re-applied
 * onto the latest deck and retried once; only when that fails do they stay on screen for the user
 * to apply or discard. Remote changes (agent via MCP, external file edits) reload the document, but
 * never while local work is pending or a text/table cell is being edited: they are deferred.
 */
export class EditorStore {
	private state: EditorState;
	private listeners = new Set<Listener>();
	private queue: Promise<unknown> = Promise.resolve();
	private pendingCommands = 0;
	editCount = 0;
	private autoRetry = false;
	private unsavedOps: DeckOp[][] = [];
	/** A remote change arrived while local work was pending; reload once it settles. */
	private reloadWanted = false;
	private reloading: Promise<LoadedDeckPayload> | null = null;
	private autosaves = new Map<symbol, AutosaveTask>();
	private openGroup: OpenGroup | null = null;
	private noticeTimer: ReturnType<typeof setTimeout> | null = null;
	private reconcileTimer: ReturnType<typeof setTimeout> | null = null;
	/** Revisions written by this tab, so their SSE echo does not reload the deck. */
	private ownRevs = new Set<string>();
	readonly deckId: string;
	readonly deck: string;

	constructor(
		payload: LoadedDeckPayload,
		private readonly client: DeckClient,
		initialSlideId?: string | null,
	) {
		this.deckId = payload.doc.id;
		this.deck = payload.slug;
		const doc = payload.doc;
		this.state = {
			doc,
			rev: payload.rev,
			meta: metaOf(payload),
			activeSlideId:
				initialSlideId && doc.slides[initialSlideId]
					? initialSlideId
					: (doc.slideOrder[0] ?? null),
			selection: [],
			mode: { kind: "select" },
			viewport: { zoom: 0.5, panX: 0, panY: 0, fit: true },
			history: historyHeads(payload),
			saving: "idle",
			draftSaving: "idle",
			failedEdits: false,
			errorMessage: null,
			leased: null,
			agentSlideId: payload.lastAgentSlideId,
			announcement: "",
			preview: null,
			notice: null,
			commentDraft: null,
			openCommentId: null,
			gridSelection: null,
			rightTab: "properties",
			inspectorOpen: true,
			codePreview: null,
			motionPreview: null,
		};
	}

	/** Comment tool: a click on the stage drops the target and opens the composer there. */
	openCommentComposer(
		anchor: CommentAnchor | CommentAnchor[],
		at: { x: number; y: number },
		body?: string,
	) {
		this.set({
			commentDraft: { anchors: Array.isArray(anchor) ? anchor : [anchor], at, body },
			openCommentId: null,
		});
	}
	closeCommentComposer() {
		if (this.state.commentDraft) this.set({ commentDraft: null });
	}
	/** Opens a thread's card beside its pin (from the pin or the comments panel). */
	openCommentThread(id: string | null) {
		this.set({ openCommentId: id, commentDraft: null });
	}
	closeCommentThread() {
		if (this.state.openCommentId) this.set({ openCommentId: null });
	}
	/** The grid view reports its selection; null when the grid closes. */
	setGridSelection(ids: string[] | null) {
		const ordered = ids && this.state.doc.slideOrder.filter((id) => ids.includes(id));
		if (JSON.stringify(ordered) !== JSON.stringify(this.state.gridSelection))
			this.set({ gridSelection: ordered });
	}
	setRightTab(tab: RightTab) {
		this.set({ rightTab: tab, inspectorOpen: true });
	}
	setInspectorOpen(open: boolean) {
		this.set({ inspectorOpen: open });
	}
	setCodePreview(preview: EditorState["codePreview"]) {
		const c = this.state.codePreview;
		if (c?.elementId !== preview?.elementId || c?.step !== preview?.step)
			this.set({ codePreview: preview });
	}

	/** Plays the active slide's builds over the stage, after saving any pending drafts. */
	async startMotionPreview(options: { fromStep?: number; single?: boolean } = {}) {
		await this.flushAutosaves();
		const slideId = this.state.activeSlideId;
		if (!slideId || !this.state.doc.slides[slideId]) return;
		this.set({
			motionPreview: {
				doc: this.state.doc,
				slideId,
				fromStep: options.fromStep ?? 0,
				single: options.single ?? false,
				run: (this.state.motionPreview?.run ?? 0) + 1,
			},
			mode: { kind: "select" },
			commentDraft: null,
		});
	}
	stopMotionPreview() {
		if (this.state.motionPreview) this.set({ motionPreview: null });
	}

	/**
	 * Slider's "Ask Claude" (⌘J) hand-off. This repo has no chat pane: the request becomes a
	 * comment on the selection (or the slide), whose prompt is copied for the coding agent.
	 */
	prefillChat(text: string) {
		const s = this.state;
		const slide = s.activeSlideId ? s.doc.slides[s.activeSlideId] : undefined;
		if (!slide) return;
		const ids = s.selection.filter((id) => slide.elements[id]).slice(0, 20);
		const anchors: CommentAnchor[] = ids.length
			? ids.map((elementId) => ({
					kind: "element" as const,
					slideId: slide.id,
					elementId,
					pin: null,
				}))
			: [{ kind: "slide" as const, slideId: slide.id }];
		const first = ids[0] ? slide.elements[ids[0]] : undefined;
		const at =
			first?.placement.kind === "absolute"
				? {
						x: first.placement.frame.x + first.placement.frame.width,
						y: first.placement.frame.y,
					}
				: { x: 120, y: 80 };
		this.openCommentComposer(anchors, at, text);
	}

	getState = (): EditorState => this.state;

	subscribe = (l: Listener): (() => void) => {
		this.listeners.add(l);
		return () => this.listeners.delete(l);
	};

	private set(patch: Partial<EditorState>) {
		const prev = this.state;
		const next = { ...prev, ...patch };
		// A motion preview plays one slide: anything that leaves that slide ends it.
		if (next.motionPreview && next.motionPreview.slideId !== next.activeSlideId)
			next.motionPreview = null;
		this.state = next;
		for (const l of this.listeners) l();
	}

	registerAutosave(task: AutosaveTask): () => void {
		const id = Symbol();
		this.autosaves.set(id, task);
		let detached = false;
		const update = () => {
			if (detached && task.getStatus() === "idle") {
				unsubscribe();
				this.autosaves.delete(id);
			}
			const statuses = [...this.autosaves.values()].map((s) => s.getStatus());
			const draftSaving =
				(["conflict", "error", "saving", "dirty"] as const).find((status) =>
					statuses.includes(status),
				) ?? "idle";
			if (draftSaving !== this.state.draftSaving) this.set({ draftSaving });
			this.maybeReloadDeferred();
		};
		const unsubscribe = task.subscribe(update);
		update();
		return () => {
			// Keep failed drafts registered so navigation cannot silently discard them.
			detached = true;
			void task.flush().then(update);
			this.sealGroup();
		};
	}

	/**
	 * Document work not yet saved: commands in flight, failed edits, field drafts. Leaving now
	 * would lose it.
	 */
	hasPendingWork = () =>
		this.pendingCommands > 0 ||
		this.state.failedEdits ||
		[...this.autosaves.values()].some((task) => task.getStatus() !== "idle");

	/** Pending work, or an inline text/table-cell edit a reload would interrupt. */
	private isBusy = () =>
		this.hasPendingWork() ||
		this.state.mode.kind === "text" ||
		this.state.mode.kind === "tableCell";

	async flushAutosaves(): Promise<boolean> {
		if (this.state.failedEdits && this.autoRetry) return this.recoverEdits("retry");
		const results = await Promise.all([...this.autosaves.values()].map((task) => task.flush()));
		let queue;
		do {
			queue = this.queue;
			await queue;
		} while (queue !== this.queue);
		return results.every(Boolean) && !this.hasPendingWork();
	}

	setActiveSlide(slideId: string) {
		if (this.state.doc.slides[slideId])
			this.set({
				activeSlideId: slideId,
				selection: [],
				mode: { kind: "select" },
				...(slideId !== this.state.activeSlideId
					? { openCommentId: null, commentDraft: null }
					: {}),
			});
		this.maybeReloadDeferred();
	}
	setSelection(ids: string[]) {
		this.set({ selection: ids });
	}
	toggleSelection(id: string) {
		const s = this.state.selection;
		this.set({ selection: s.includes(id) ? s.filter((x) => x !== id) : [...s, id] });
	}
	setMode(mode: EditorMode) {
		// Leaving the comment tool drops any open draft.
		this.set(mode.kind === "comment" ? { mode } : { mode, commentDraft: null });
		this.maybeReloadDeferred();
	}
	setViewport(v: Partial<Viewport>) {
		this.set({ viewport: { ...this.state.viewport, ...v } });
	}
	/** One press of zoom in (`1`) or zoom out (`-1`). */
	zoomBy(direction: 1 | -1) {
		const { zoom } = this.state.viewport;
		this.setViewport({
			zoom: clampZoom(direction === 1 ? zoom * ZOOM_STEP : zoom / ZOOM_STEP),
			fit: false,
		});
	}
	setLease(runId: string | null) {
		this.set(runId ? { leased: { runId } } : { leased: null });
	}
	/** An agent changed these slides: mark the last one. */
	noteAgentChange(slideIds: string[]) {
		const last = slideIds.filter((id) => this.state.doc.slides[id]).at(-1) ?? null;
		if (last && last !== this.state.agentSlideId) this.set({ agentSlideId: last });
	}
	announce(message: string) {
		// Re-setting the same text would not be read again; a trailing space makes it new.
		this.set({
			announcement: message === this.state.announcement ? `${message} ` : message,
		});
	}
	setError(message: string) {
		this.set({ errorMessage: message, saving: "error" });
	}
	clearError() {
		if (this.state.failedEdits) return;
		this.set({
			errorMessage: null,
			saving: this.state.saving === "error" ? "idle" : this.state.saving,
		});
	}

	/** A short status-bar message; clears itself. */
	showNotice(notice: string) {
		if (this.noticeTimer) clearTimeout(this.noticeTimer);
		this.set({ notice });
		this.noticeTimer = setTimeout(() => {
			this.noticeTimer = null;
			if (this.state.notice === notice) this.set({ notice: null });
		}, NOTICE_MS);
	}

	/** Whether `rev` was written by this tab (its SSE echo needs no reload). */
	isOwnRev = (rev: string) => rev === this.state.rev || this.ownRevs.has(rev);

	private rememberRev(rev: string) {
		this.ownRevs.add(rev);
		if (this.ownRevs.size > OWN_REV_MEMORY) {
			const first = this.ownRevs.values().next().value;
			if (first !== undefined) this.ownRevs.delete(first);
		}
	}

	/**
	 * A `deck.changed` event from the server. Our own saves are ignored; anything else reloads the
	 * deck, deferred while local work is pending or a text/table cell is being edited.
	 */
	onRemoteChange(rev: string): void {
		if (this.isOwnRev(rev)) return;
		if (this.isBusy()) {
			this.reloadWanted = true;
			return;
		}
		void this.reloadFromServer().catch((error: unknown) => {
			console.warn("Could not reload the deck after a change", error);
		});
	}

	private maybeReloadDeferred() {
		if (!this.reloadWanted || this.isBusy()) return;
		this.reloadWanted = false;
		void this.reloadFromServer().catch((error: unknown) => {
			console.warn("Could not reload the deck", error);
		});
	}

	/** Reads the deck from the server and shows it unless local work started meanwhile. */
	async reloadFromServer(): Promise<LoadedDeckPayload> {
		if (!this.reloading) {
			this.reloading = this.client.load(this.deck).finally(() => {
				this.reloading = null;
			});
		}
		const deck = await this.reloading;
		this.replaceDocument(deck);
		return deck;
	}

	/** Replaces the document after a reload (conflict recovery or SSE change). */
	replaceDocument(deck: LoadedDeckPayload) {
		if (this.isBusy()) {
			if (deck.rev !== this.state.rev) this.reloadWanted = true;
			return;
		}
		if (deck.rev !== this.state.rev) this.sealGroup();
		const doc = shareUnchanged(this.state.doc, deck.doc);
		this.set({
			rev: deck.rev,
			meta: metaOf(deck),
			history: historyHeads(deck),
			agentSlideId: deck.lastAgentSlideId ?? this.state.agentSlideId,
			saving: "idle",
			errorMessage: null,
			doc,
			...this.documentView(doc),
		});
	}

	private documentView(doc: DeckDocument): Pick<EditorState, "activeSlideId" | "selection"> {
		const activeSlideId =
			this.state.activeSlideId && doc.slides[this.state.activeSlideId]
				? this.state.activeSlideId
				: (doc.slideOrder[0] ?? null);
		const slide = activeSlideId ? doc.slides[activeSlideId] : undefined;
		const selection = this.state.selection.filter((id) => slide?.elements[id]);
		return { activeSlideId, selection };
	}

	/**
	 * After the save queue drains, re-read the deck once: picks up file names of new slides,
	 * the undo/redo heads, and anything the server normalized differently from the optimistic doc.
	 */
	private scheduleReconcile() {
		if (this.reconcileTimer) clearTimeout(this.reconcileTimer);
		this.reconcileTimer = setTimeout(() => {
			this.reconcileTimer = null;
			if (this.pendingCommands > 0) return;
			void this.client
				.load(this.deck)
				.then((deck) => {
					if (this.pendingCommands > 0) return;
					if (deck.rev === this.state.rev && !this.isBusy()) {
						// Same revision: adopt the server's parse (shares unchanged slides by reference).
						this.replaceDocument(deck);
					} else if (deck.rev === this.state.rev) {
						this.set({ meta: metaOf(deck), history: historyHeads(deck) });
					} else {
						this.reloadWanted = true;
						this.maybeReloadDeferred();
					}
				})
				.catch(() => {});
		}, RECONCILE_DELAY_MS);
	}

	async recoverEdits(action: "apply" | "discard" | "retry"): Promise<boolean> {
		if (!this.state.failedEdits || this.pendingCommands > 0) return false;
		this.autoRetry = false;
		this.pendingCommands++;
		this.set({ saving: "saving" });
		try {
			const deck = await this.client.load(this.deck);
			if (action === "retry" && deck.rev !== this.state.rev)
				throw Object.assign(new Error("The deck changed. Review your unsaved edits."), {
					code: "CONFLICT",
				});
			if (action !== "discard") {
				const ops = this.unsavedOps.flat();
				const doc = applyOps(deck.doc, ops).doc;
				const result = await this.client.applyCommand({
					deck: this.deck,
					baseRev: deck.rev,
					requestId: uuid(),
					label: "Restore unsaved edits",
					ops,
				});
				if (!result.ok || !result.rev) throw commandError(result);
				this.rememberRev(result.rev);
				this.set({ doc, rev: result.rev, ...this.documentView(doc) });
			} else {
				for (const task of this.autosaves.values()) task.cancel();
				this.unsavedOps = [];
				this.pendingCommands--;
				this.set({ failedEdits: false });
				this.replaceDocument(deck);
				this.pendingCommands++;
				this.set({ mode: { kind: "select" } });
			}
			this.unsavedOps = [];
			this.sealGroup();
			this.set({ failedEdits: false, saving: "idle", errorMessage: null });
		} catch (e) {
			return this.handleCommitError(e);
		} finally {
			this.pendingCommands--;
			this.scheduleReconcile();
			this.maybeReloadDeferred();
		}
		return this.flushAutosaves();
	}

	/**
	 * Applies ops optimistically, then commits through the server with CAS. Commands are
	 * serialized. Each commit is its own undo step; `group` joins one continuous gesture (colour
	 * drag, numeric scrub, held arrow key) on screen only: every save is still journaled.
	 */
	commit(
		ops: DeckOp[],
		label: string,
		options: { group?: string; groupTtlMs?: number } = {},
	): Promise<boolean> {
		if (isReadOnly(this.state) || this.state.failedEdits) return Promise.resolve(false);
		if (ops.length === 0) return Promise.resolve(true);
		let applied;
		try {
			applied = applyOps(this.state.doc, ops);
		} catch (e) {
			const message =
				e instanceof DeckValidationError
					? (e.diagnostics[0]?.message ?? e.message)
					: e instanceof OpError
						? e.message
						: (e as Error).message;
			this.set({ errorMessage: message, saving: "error" });
			return Promise.resolve(false);
		}
		if (
			this.pendingCommands === 0 &&
			isDocUnchanged(this.state.doc, applied.doc, applied.changedSlideIds)
		)
			return Promise.resolve(true);
		this.editCount += 1;
		this.unsavedOps.push(ops);
		this.pendingCommands++;
		this.set({ doc: applied.doc, saving: "saving", errorMessage: null, notice: null });
		const now = Date.now();
		const key = options.group ? groupKey(options.group, label, ops) : null;
		const groupId = joinsGroup(this.openGroup, key, now) ? this.openGroup!.id : uuid();
		this.openGroup = key
			? { id: groupId, key, expiresAt: now + groupTtl(options.groupTtlMs) }
			: null;
		const run = this.queue.then(async () => {
			try {
				if (this.state.failedEdits) return false;
				const send = (baseRev: string) =>
					this.client.applyCommand({
						deck: this.deck,
						baseRev,
						requestId: uuid(),
						label,
						ops,
					});
				let result = await send(this.state.rev);
				if (!result.ok && result.code === "CONFLICT") {
					// Someone else (an agent, another tab, a file edit) wrote first: re-apply every
					// unsaved edit onto the latest deck and retry once with its revision.
					const latest = await this.client.load(this.deck);
					const rebased = applyOps(latest.doc, this.unsavedOps.flat()).doc;
					const shared = shareUnchanged(this.state.doc, rebased);
					this.set({
						doc: shared,
						rev: latest.rev,
						meta: metaOf(latest),
						...this.documentView(shared),
					});
					this.announce("The deck changed elsewhere; your edit was re-applied on top.");
					result = await send(latest.rev);
				}
				if (!result.ok || !result.rev) throw commandError(result);
				this.unsavedOps.shift();
				this.rememberRev(result.rev);
				this.set({
					rev: result.rev,
					failedEdits: false,
					saving: this.pendingCommands > 1 ? "saving" : "idle",
					history: { ...this.state.history, undo: { label }, redo: null },
				});
				return true;
			} catch (e) {
				this.autoRetry = e instanceof Error && !("code" in e);
				return this.handleCommitError(e);
			} finally {
				this.pendingCommands--;
				if (this.pendingCommands === 0) this.scheduleReconcile();
				this.maybeReloadDeferred();
			}
		});
		this.queue = run;
		return run;
	}

	/** Ends the open gesture group (blur, unmount, a fresh key press). */
	sealGroup() {
		this.openGroup = null;
	}

	private handleCommitError(e: unknown): false {
		const code = (e as { code?: string }).code;
		const message =
			e instanceof DeckValidationError
				? (e.diagnostics[0]?.message ?? e.message)
				: (e as Error).message;
		this.set({
			failedEdits: this.unsavedOps.length > 0,
			saving: code === "CONFLICT" ? "conflict" : code === "BUSY" ? "busy" : "error",
			errorMessage: message,
		});
		this.openGroup = null;
		return false;
	}

	async undo(): Promise<void> {
		if (this.state.failedEdits) return;
		if (!(await this.flushAutosaves())) return;
		this.openGroup = null;
		await this.runHistory("undo");
	}

	async redo(): Promise<void> {
		if (this.state.failedEdits) return;
		if (!(await this.flushAutosaves())) return;
		this.openGroup = null;
		await this.runHistory("redo");
	}

	private runHistory(kind: "undo" | "redo"): Promise<boolean> {
		this.pendingCommands++;
		this.editCount += 1;
		const run = this.queue.then(async () => {
			this.set({ saving: "saving", notice: null });
			try {
				const result =
					kind === "undo"
						? await this.client.undo(this.deck, this.state.rev)
						: await this.client.redo(this.deck, this.state.rev);
				if (!result.ok || !result.rev) {
					if (result.code === "CONFLICT") this.reloadWanted = true;
					throw commandError(result);
				}
				this.rememberRev(result.rev);
				const deck = await this.client.load(this.deck);
				this.rememberRev(deck.rev);
				const doc = shareUnchanged(this.state.doc, deck.doc);
				this.set({
					failedEdits: false,
					doc,
					rev: deck.rev,
					meta: metaOf(deck),
					history: historyHeads(deck),
					saving: this.pendingCommands > 1 ? "saving" : "idle",
					errorMessage: null,
					mode:
						this.state.mode.kind === "text" || this.state.mode.kind === "tableCell"
							? { kind: "select" }
							: this.state.mode,
					...this.documentView(doc),
				});
				this.showNotice(kind === "undo" ? "Undid last change" : "Redid change");
				return true;
			} catch (e) {
				const message = (e as Error).message;
				this.set({
					saving: "idle",
					errorMessage: null,
				});
				this.showNotice(message || (kind === "undo" ? "Nothing to undo" : "Nothing to redo"));
				return false;
			} finally {
				this.pendingCommands--;
				this.maybeReloadDeferred();
			}
		});
		this.queue = run;
		return run;
	}
}

export function useEditorState<T>(store: EditorStore, selector: (s: EditorState) => T): T {
	return useSyncExternalStore(
		store.subscribe,
		() => selector(store.getState()),
		() => selector(store.getState()),
	);
}
