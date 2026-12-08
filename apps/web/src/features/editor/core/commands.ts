import {
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	type DeckDocument,
	type DeckOp,
	type Element,
	type Slide,
	alignDeltas,
	defaultStyle,
	distributeDeltas,
	emptySlide,
	frameBounds,
	unionRects,
} from "@slides/deck-model";
import {
	type PinnedElement,
	cloneElementsForInsert,
	insertOpsForClones,
	isPinned,
} from "./elements";
import {
	type EditorState,
	type EditorStore,
	activeSlide,
	editableElements,
	isReadOnly,
	selectedElements,
} from "./store";

/** What a command acts on: the active slide and its selection. */
export interface CommandContext {
	store: EditorStore;
	slide: Slide;
	selected: Element[];
	/** `selected` without locked elements. */
	editable: Element[];
	readOnly: boolean;
}

/** The context for the store's current view, or for the given pieces of it; null without a slide. */
export function commandContext(
	store: EditorStore,
	s: Pick<EditorState, "doc" | "activeSlideId" | "selection" | "preview"> = store.getState(),
): CommandContext | null {
	const slide = activeSlide(s);
	if (!slide) return null;
	const selected = selectedElements(s);
	return {
		store,
		slide,
		selected,
		editable: editableElements(selected),
		readOnly: isReadOnly(s),
	};
}

export interface Command {
	label: string;
	/** Shown beside the label in menus. */
	shortcut?: string;
	/** The key press that runs it. */
	key?: (e: KeyboardEvent) => boolean;
	/**
	 * Whether the key is still taken while the command is disabled, because the browser's own
	 * shortcut would do harm (⌘D bookmarks, ⌘G finds next, Backspace may navigate back).
	 */
	keepsKey?: (e: KeyboardEvent) => boolean;
	/** The one rule every surface (keys, context menu, selection toolbar) enables it by. */
	enabled: (ctx: CommandContext) => boolean;
	run: (ctx: CommandContext) => void;
}

const mod = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+";
export const isMod = (e: KeyboardEvent) => e.metaKey || e.ctrlKey;
const modKey = (e: KeyboardEvent, key: string) => isMod(e) && e.key.toLowerCase() === key;
const always = () => true;

const canEdit = (ctx: CommandContext) => !ctx.readOnly && ctx.editable.length > 0;

/** The unlocked selected elements at the top of the slide: what reordering moves. */
const reorderable = ({ slide, editable }: CommandContext) =>
	slide.rootIds.filter((id) => editable.some((el) => el.id === id));

/** The unlocked, pinned, top-level selected elements: what grouping takes. */
const groupMembers = ({ slide, editable }: CommandContext) =>
	editable.filter(isPinned).filter((el) => slide.rootIds.includes(el.id));

/** The unlocked selected groups that ungrouping dissolves. */
const ungroupable = ({ editable }: CommandContext) =>
	editable.filter((el) => el.type === "group" && isPinned(el));

/**
 * The element commands. The key handler, the stage's context menu and the selection toolbar
 * all read this table, so a command is enabled, labelled and run the same way everywhere.
 * Locked elements are copied but never cut, duplicated, reordered, grouped or deleted.
 */
export const COMMANDS = {
	cut: {
		label: "Cut",
		shortcut: `${mod}X`,
		key: (e) => modKey(e, "x"),
		enabled: canEdit,
		run: ({ store, slide, selected }) => {
			copySelection(slide, selected);
			removeElements(store, slide.id, selected, "Cut");
		},
	},
	copy: {
		label: "Copy",
		shortcut: `${mod}C`,
		key: (e) => modKey(e, "c") && !e.shiftKey && !e.altKey,
		enabled: (ctx) => ctx.selected.length > 0,
		run: ({ slide, selected }) => copySelection(slide, selected),
	},
	paste: {
		label: "Paste",
		shortcut: `${mod}V`,
		key: (e) => modKey(e, "v") && !e.shiftKey,
		enabled: (ctx) => !ctx.readOnly && clipboard !== null,
		run: ({ store, slide }) => pasteClipboard(store, slide.id),
	},
	duplicate: {
		label: "Duplicate",
		shortcut: `${mod}D`,
		key: (e) => modKey(e, "d"),
		keepsKey: always,
		enabled: canEdit,
		run: ({ store, slide, editable }) => duplicate(store, slide.id, editable),
	},
	bringToFront: {
		label: "Bring to front",
		shortcut: "]",
		key: (e) => e.key === "]",
		// With a modifier the browser would navigate history forward.
		keepsKey: isMod,
		enabled: (ctx) => !ctx.readOnly && reorderable(ctx).length > 0,
		run: (ctx) => reorder(ctx.store, ctx.slide, reorderable(ctx), "front"),
	},
	sendToBack: {
		label: "Send to back",
		shortcut: "[",
		key: (e) => e.key === "[",
		// With a modifier the browser would navigate history back.
		keepsKey: isMod,
		enabled: (ctx) => !ctx.readOnly && reorderable(ctx).length > 0,
		run: (ctx) => reorder(ctx.store, ctx.slide, reorderable(ctx), "back"),
	},
	group: {
		label: "Group",
		shortcut: `${mod}G`,
		key: (e) => modKey(e, "g") && !e.shiftKey,
		keepsKey: always,
		enabled: (ctx) => !ctx.readOnly && groupMembers(ctx).length >= 2,
		run: (ctx) => group(ctx.store, ctx.slide, groupMembers(ctx)),
	},
	ungroup: {
		label: "Ungroup",
		shortcut: `⇧${mod}G`,
		key: (e) => modKey(e, "g") && e.shiftKey,
		keepsKey: always,
		enabled: (ctx) => !ctx.readOnly && ungroupable(ctx).length > 0,
		run: (ctx) => ungroup(ctx.store, ctx.slide.id, ungroupable(ctx)),
	},
	properties: {
		label: "Properties",
		enabled: (ctx) => ctx.selected.length > 0,
		run: ({ store }) => store.setRightTab("properties"),
	},
	delete: {
		label: "Delete",
		shortcut: "⌫",
		key: (e) => e.key === "Delete" || e.key === "Backspace",
		keepsKey: (e) => e.key === "Backspace",
		enabled: canEdit,
		run: ({ store, slide, selected }) => removeElements(store, slide.id, selected),
	},
} satisfies Record<string, Command>;

export type CommandId = keyof typeof COMMANDS;

/** Moves `moving` (top-level ids) to the front or back of the slide's stacking order. */
function reorder(
	store: EditorStore,
	slide: { id: string; rootIds: string[] },
	moving: string[],
	direction: "front" | "back",
) {
	if (!moving.length) return;
	const rest = slide.rootIds.filter((id) => !moving.includes(id));
	void store.commit(
		[
			{
				type: "elements.order",
				slideId: slide.id,
				parentId: null,
				ids: direction === "front" ? [...rest, ...moving] : [...moving, ...rest],
			},
		],
		direction === "front" ? COMMANDS.bringToFront.label : COMMANDS.sendToBack.label,
	);
}

/** One undo step per press; a held key's auto-repeats join it (docs/HISTORY-PLAN.md §3). */
export function nudge(
	store: EditorStore,
	slideId: string,
	selected: Element[],
	dx: number,
	dy: number,
	repeat: boolean,
) {
	const ops: DeckOp[] = [];
	for (const el of selected) {
		if (el.locked || !isPinned(el)) continue;
		const f = el.placement.frame;
		ops.push({
			type: "element.set",
			slideId,
			elementId: el.id,
			changes: {
				type: el.type,
				placement: { kind: "absolute", frame: { ...f, x: f.x + dx, y: f.y + dy } },
			},
		});
	}
	if (!ops.length) return;
	if (!repeat) store.sealGroup();
	// The first auto-repeat follows the OS initial delay; later repeats arrive within 150 ms.
	void store.commit(ops, "Nudge", { group: "nudge", groupTtlMs: repeat ? 150 : 1_000 });
}

/** Removes the unlocked elements of `selected` as one undo step; `verb` labels it (Delete, Cut). */
function removeElements(store: EditorStore, slideId: string, selected: Element[], verb = "Delete") {
	const removable = editableElements(selected);
	if (!removable.length) return;
	store.setMode({ kind: "select" });
	void store.commit(
		removable.map((el) => ({ type: "element.remove" as const, slideId, elementId: el.id })),
		removable.length === 1 ? `${verb} element` : `${verb} ${removable.length} elements`,
	);
	store.setSelection([]);
}

/** Duplicates `elements` beside the originals. */
function duplicate(store: EditorStore, slideId: string, elements: Element[]) {
	const slide = store.getState().doc.slides[slideId]!;
	insertClones(
		store,
		slideId,
		slide,
		elements.map((e) => e.id),
		{ x: 24, y: 24 },
		COMMANDS.duplicate.label,
	);
}

/** Elements copied or cut in this tab: a snapshot of their slide, so a paste survives edits. */
let clipboard: { slide: Slide; ids: string[] } | null = null;

function copySelection(slide: Slide, selected: Element[]) {
	if (!selected.length) return;
	clipboard = { slide: structuredClone(slide), ids: selected.map((e) => e.id) };
}

/** Pastes the copied elements onto `slideId`: offset on their own slide, in place elsewhere. */
function pasteClipboard(store: EditorStore, slideId: string) {
	if (!clipboard) return;
	const sameSlide = clipboard.slide.id === slideId;
	insertClones(
		store,
		slideId,
		clipboard.slide,
		clipboard.ids,
		sameSlide ? { x: 24, y: 24 } : { x: 0, y: 0 },
		COMMANDS.paste.label,
	);
}

/**
 * Inserts a new element at the top of `slideId` as one undo step. It is selected only while
 * that slide is still open: after an upload the user may have moved on.
 */
export async function insertElement(
	store: EditorStore,
	slideId: string,
	element: Element,
	label: string,
): Promise<boolean> {
	const ok = await store.commit(
		[{ type: "element.insert", slideId, parentId: null, beforeId: null, element }],
		label,
	);
	if (ok && store.getState().activeSlideId === slideId) store.setSelection([element.id]);
	return ok;
}

function insertClones(
	store: EditorStore,
	slideId: string,
	source: Slide,
	ids: string[],
	offset: { x: number; y: number },
	label: string,
) {
	const clones = cloneElementsForInsert(source, ids, offset);
	const newIds = clones.map((clone) => clone.element.id);
	void store
		.commit(insertOpsForClones(slideId, clones), label)
		.then((ok) => ok && store.setSelection(newIds));
}

function group(store: EditorStore, slide: Slide, members: PinnedElement[]) {
	if (members.length < 2) return;
	const slideId = slide.id;
	const bounds = unionRects(members.map((el) => frameBounds(el.placement.frame)));
	const groupId = crypto.randomUUID();
	const ops: DeckOp[] = [
		{
			type: "element.insert",
			slideId,
			parentId: null,
			beforeId:
				slide.rootIds[Math.max(...members.map((m) => slide.rootIds.indexOf(m.id))) + 1] ??
				null,
			element: {
				id: groupId,
				type: "group",
				name: "",
				placement: {
					kind: "absolute",
					frame: {
						x: bounds.x,
						y: bounds.y,
						width: bounds.width,
						height: bounds.height,
						rotation: 0,
					},
				},
				style: defaultStyle,
				locked: false,
				visible: true,
				builds: [],
				clips: [],
				layout: { kind: "free" },
				childIds: [],
			},
		},
	];
	for (const el of members) {
		const f = el.placement.frame;
		ops.push({
			type: "element.reparent",
			slideId,
			elementId: el.id,
			parentId: groupId,
			beforeId: null,
			placement: { kind: "absolute", frame: { ...f, x: f.x - bounds.x, y: f.y - bounds.y } },
		});
	}
	void store.commit(ops, COMMANDS.group.label).then((ok) => ok && store.setSelection([groupId]));
}

/** Dissolves the groups among `elements`. */
function ungroup(store: EditorStore, slideId: string, elements: Element[]) {
	const slide = store.getState().doc.slides[slideId]!;
	const ops: DeckOp[] = [];
	const freed: string[] = [];
	for (const g of elements) {
		if (g.type !== "group" || g.placement.kind !== "absolute") continue;
		const gf = g.placement.frame;
		const beforeId = slide.rootIds[slide.rootIds.indexOf(g.id) + 1] ?? null;
		for (const childId of g.childIds) {
			const child = slide.elements[childId];
			if (!child || child.placement.kind !== "absolute") continue;
			const cf = child.placement.frame;
			ops.push({
				type: "element.reparent",
				slideId,
				elementId: childId,
				parentId: null,
				beforeId,
				placement: {
					kind: "absolute",
					frame: {
						...cf,
						x: cf.x + gf.x,
						y: cf.y + gf.y,
						rotation: cf.rotation + gf.rotation,
					},
				},
			});
			freed.push(childId);
		}
		ops.push({ type: "element.remove", slideId, elementId: g.id });
	}
	if (ops.length)
		void store
			.commit(ops, COMMANDS.ungroup.label)
			.then((ok) => ok && store.setSelection(freed));
}

const alignable = (selected: Element[]) =>
	selected
		.filter(isPinned)
		.filter((el) => !el.locked)
		.map((el) => ({ id: el.id, bounds: frameBounds(el.placement.frame) }));

export function align(
	store: EditorStore,
	slideId: string,
	selected: Element[],
	kind: Parameters<typeof alignDeltas>[1],
) {
	const items = alignable(selected);
	if (!items.length) return;
	const target =
		items.length === 1
			? { x: 0, y: 0, width: SLIDE_WIDTH, height: SLIDE_HEIGHT }
			: unionRects(items.map((i) => i.bounds));
	const deltas = alignDeltas(items, kind, target);
	applyDeltas(store, slideId, selected, deltas, "Align");
}

export function distribute(
	store: EditorStore,
	slideId: string,
	selected: Element[],
	axis: "x" | "y",
) {
	applyDeltas(
		store,
		slideId,
		selected,
		distributeDeltas(alignable(selected), axis),
		"Distribute",
	);
}

function applyDeltas(
	store: EditorStore,
	slideId: string,
	selected: Element[],
	deltas: Map<string, { x: number; y: number }>,
	label: string,
) {
	const ops: DeckOp[] = [];
	for (const el of selected) {
		const d = deltas.get(el.id);
		if (!d || (d.x === 0 && d.y === 0) || !isPinned(el)) continue;
		const f = el.placement.frame;
		ops.push({
			type: "element.set",
			slideId,
			elementId: el.id,
			changes: {
				type: el.type,
				placement: { kind: "absolute", frame: { ...f, x: f.x + d.x, y: f.y + d.y } },
			},
		});
	}
	if (ops.length) void store.commit(ops, label);
}

// Slide actions, shared by the rail, the grid, the inspector and the empty stage with one
// label and one enabled rule each.

/** Adds an empty slide after `afterId` (at the end without one) and opens it at once. */
export function addSlide(store: EditorStore, afterId: string | null) {
	const { doc } = store.getState();
	const slide = emptySlide(crypto.randomUUID(), `Slide ${doc.slideOrder.length + 1}`, "ready");
	const index = afterId ? doc.slideOrder.indexOf(afterId) + 1 : doc.slideOrder.length;
	const beforeId = doc.slideOrder[index] ?? null;
	void store.commit([{ type: "slide.insert", slide, beforeId }], "Add slide");
	store.setActiveSlide(slide.id);
}

/** Copies a slide with its elements right after it and opens the copy. */
export function duplicateSlide(store: EditorStore, id: string) {
	const { doc } = store.getState();
	const src = doc.slides[id];
	if (!src) return;
	const copy = emptySlide(crypto.randomUUID(), `${src.title} (copy)`, src.status);
	Object.assign(copy, {
		notes: src.notes,
		background: src.background,
		backgroundImage: src.backgroundImage,
		layout: src.layout,
		padding: src.padding,
		transition: src.transition,
		skipped: src.skipped,
	});
	const clones = cloneElementsForInsert(src, src.rootIds, { x: 0, y: 0 });
	const beforeId = doc.slideOrder[doc.slideOrder.indexOf(id) + 1] ?? null;
	void store.commit(
		[{ type: "slide.insert", slide: copy, beforeId }, ...insertOpsForClones(copy.id, clones)],
		"Duplicate slide",
	);
	store.setActiveSlide(copy.id);
}

/** Whether these slides can be deleted: some, but not all, since a deck keeps at least one. */
export const canRemoveSlides = (
	doc: Pick<DeckDocument, "slides" | "slideOrder">,
	ids: string[],
) => {
	const existing = ids.filter((id) => doc.slides[id]);
	return existing.length > 0 && existing.length < doc.slideOrder.length;
};

/** Deletes the given slides as one undo step; a deck keeps at least one slide. */
export function removeSlides(store: EditorStore, slideIds: string[]): Promise<boolean> {
	const { doc } = store.getState();
	if (!canRemoveSlides(doc, slideIds)) return Promise.resolve(false);
	const ids = slideIds.filter((id) => doc.slides[id]);
	return store.commit(
		ids.map((id) => ({ type: "slide.remove" as const, slideId: id })),
		ids.length === 1 ? "Delete slide" : `Delete ${ids.length} slides`,
	);
}

/** "Skip slide" / "Include slides": the label of the action and of its undo step. */
export const skipLabel = (skipped: boolean, count = 1) =>
	`${skipped ? "Skip" : "Include"} ${count === 1 ? "slide" : "slides"}`;

/** Skips or includes the slides that are not already so, as one undo step. */
export function setSlidesSkipped(store: EditorStore, slideIds: string[], skipped: boolean) {
	const { slides } = store.getState().doc;
	const ids = slideIds.filter((id) => slides[id] && slides[id].skipped !== skipped);
	void store.commit(
		ids.map((id) => ({ type: "slide.set" as const, slideId: id, changes: { skipped } })),
		skipLabel(skipped, ids.length),
	);
}

export function reorderSlides(store: EditorStore, ids: string[]) {
	void store.commit([{ type: "slides.order", ids }], "Reorder slides");
}

/** Swaps a slide with its neighbour. */
export function moveSlide(store: EditorStore, id: string, delta: -1 | 1) {
	const ids = [...store.getState().doc.slideOrder];
	const i = ids.indexOf(id);
	const j = i + delta;
	if (j < 0 || j >= ids.length) return;
	[ids[i], ids[j]] = [ids[j]!, ids[i]!];
	reorderSlides(store, ids);
}
