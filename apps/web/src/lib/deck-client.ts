import type { DeckOp } from "@slides/deck-model";
import { createContext, useContext } from "react";
import type {
	CommentAnchor,
	CommentThreadView,
	SubmissionVia,
	ViewStateInput,
} from "./schemas";
import {
	applyCommand as applyCommandFn,
	getHistory as getHistoryFn,
	redoCommand as redoCommandFn,
	undoCommand as undoCommandFn,
} from "~/server/fns/commands";
import {
	createComment as createCommentFn,
	deleteComment as deleteCommentFn,
	editComment as editCommentFn,
	formatComments as formatCommentsFn,
	listComments as listCommentsFn,
	moveComment as moveCommentFn,
	reopenComment as reopenCommentFn,
	replyComment as replyCommentFn,
	resolveComment as resolveCommentFn,
	submitComments as submitCommentsFn,
} from "~/server/fns/comments";
import {
	type LoadedDeckPayload,
	createDeck as createDeckFn,
	getDeck as getDeckFn,
	listDecks as listDecksFn,
	updateSlideNotes as updateSlideNotesFn,
} from "~/server/fns/decks";
import { heartbeatView as heartbeatViewFn } from "~/server/fns/view";

export type { LoadedDeckPayload };

export interface CommandResult {
	ok: boolean;
	rev?: string;
	changedSlideIds?: string[];
	historyGroupId?: string;
	code?: string;
	currentRev?: string;
	errors?: Array<{ message: string }>;
}

/**
 * UI-layer data port (BASE_LAYER §11.6):
 * Viewer components talk only to `DeckClient` rather than calling server functions directly.
 */
export interface DeckClient {
	listDecks(): ReturnType<typeof listDecksFn>;
	load(deck: string): Promise<LoadedDeckPayload>;
	createDeck(input: {
		title: string;
		slug?: string;
		preset?: "paper" | "ink" | "ocean" | "sand";
	}): Promise<{ slug: string; id: string; rev: string }>;
	applyCommand(input: {
		deck: string;
		baseRev: string;
		label: string;
		ops?: DeckOp[];
		replaceSlides?: Array<{ id: string; html: string }>;
		targetSlideIds?: string[];
		requestId?: string;
	}): Promise<CommandResult>;
	undo(deck: string, baseRev?: string): Promise<CommandResult>;
	redo(deck: string, baseRev?: string): Promise<CommandResult>;
	getHistory(deck: string): Promise<{
		canUndo: boolean;
		canRedo: boolean;
		lastAgentSlideId: string | null;
	}>;
	updateNotes(input: {
		deck: string;
		baseRev: string;
		slideId: string;
		notes: string;
	}): Promise<CommandResult>;
	listComments(
		deck: string,
		state?: "open" | "resolved" | "all",
	): Promise<{ threads: CommentThreadView[]; rev: string }>;
	createComment(input: {
		deck: string;
		anchors: CommentAnchor[];
		body: string;
		sendToAgent: boolean;
		via?: SubmissionVia;
		requestId?: string;
	}): Promise<{ ok: true; thread: CommentThreadView; handoff: string }>;
	submitComments(input: {
		deck: string;
		commentIds?: string[];
		slideId?: string;
		via?: SubmissionVia;
		requestId?: string;
	}): Promise<{ ok: true; count: number; threads: CommentThreadView[]; handoff: string }>;
	editComment(input: {
		deck: string;
		commentId: string;
		body: string;
		commentVersion?: number;
	}): Promise<{ ok: true; thread: CommentThreadView }>;
	moveComment(input: {
		deck: string;
		commentId: string;
		anchors: CommentAnchor[];
		commentVersion?: number;
	}): Promise<{ ok: true; thread: CommentThreadView }>;
	replyComment(input: {
		deck: string;
		commentId: string;
		body: string;
		sendToAgent: boolean;
		via?: SubmissionVia;
		requestId?: string;
	}): Promise<{ ok: true; thread: CommentThreadView; handoff: string }>;
	resolveComment(deck: string, commentId: string): Promise<{ ok: true; thread: CommentThreadView }>;
	reopenComment(deck: string, commentId: string): Promise<{ ok: true; thread: CommentThreadView }>;
	deleteComment(deck: string, commentId: string): Promise<{ ok: true }>;
	formatComments(input: {
		deck: string;
		commentIds?: string[];
		slideId?: string;
		state?: "open" | "resolved" | "all";
	}): Promise<{ count: number; text: string }>;
	heartbeatView(input: ViewStateInput): Promise<{ ok: true; updatedAt: string }>;
}

export function createServerFnDeckClient(): DeckClient {
	return {
		listDecks: () => listDecksFn(),
		load: (deck) => getDeckFn({ data: { deck } }),
		createDeck: (input) => createDeckFn({ data: input }),
		applyCommand: (input) => applyCommandFn({ data: input }) as Promise<CommandResult>,
		undo: (deck, baseRev) => undoCommandFn({ data: { deck, baseRev } }) as Promise<CommandResult>,
		redo: (deck, baseRev) => redoCommandFn({ data: { deck, baseRev } }) as Promise<CommandResult>,
		getHistory: (deck) => getHistoryFn({ data: { deck } }),
		updateNotes: (input) => updateSlideNotesFn({ data: input }) as Promise<CommandResult>,
		listComments: (deck, state = "all") => listCommentsFn({ data: { deck, state } }),
		createComment: (input) => createCommentFn({ data: input }),
		submitComments: (input) => submitCommentsFn({ data: input }),
		editComment: (input) => editCommentFn({ data: input }),
		moveComment: (input) => moveCommentFn({ data: input }),
		replyComment: (input) => replyCommentFn({ data: input }),
		resolveComment: (deck, commentId) => resolveCommentFn({ data: { deck, commentId } }),
		reopenComment: (deck, commentId) => reopenCommentFn({ data: { deck, commentId } }),
		deleteComment: (deck, commentId) => deleteCommentFn({ data: { deck, commentId } }),
		formatComments: (input) => formatCommentsFn({ data: input }),
		heartbeatView: (input) => heartbeatViewFn({ data: input }),
	};
}

const defaultClient = createServerFnDeckClient();
export const DeckClientContext = createContext<DeckClient>(defaultClient);

export function useDeckClient(): DeckClient {
	return useContext(DeckClientContext);
}
