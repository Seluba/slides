import {
	DECK_MODEL_SCHEMA_VERSION,
	type DeckDocument,
	theme,
	uuid,
} from "@slides/deck-model";
import { z } from "zod";

export const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export const deckSlug = z
	.string()
	.regex(SLUG_RE, "deck slug must be lowercase letters, numbers, hyphens, or underscores");

export const slideManifestEntry = z.object({
	id: uuid,
	file: z.string().min(1).max(160),
	title: z.string().max(300).default(""),
	status: z.enum(["pending", "ready"]).default("ready"),
	skipped: z.boolean().default(false),
});
export type SlideManifestEntry = z.infer<typeof slideManifestEntry>;

export const deckManifest = z.object({
	schemaVersion: z.literal(DECK_MODEL_SCHEMA_VERSION),
	id: uuid,
	title: z.string().max(300),
	theme,
	faces: z
		.array(
			z.object({
				fontId: z.string().min(1).max(64),
				family: z.string().min(1).max(120),
				assetHash: z.string().nullable().default(null),
			}),
		)
		.default([]),
	sections: z
		.array(
			z.object({
				id: uuid,
				title: z.string().max(300),
				description: z.string().max(1000).default(""),
				startSlideId: uuid,
			}),
		)
		.default([]),
	thumbnailSlideId: uuid.nullable().optional().default(null),
	slides: z.array(slideManifestEntry),
});
export type DeckManifest = z.infer<typeof deckManifest>;

// --- BASE_LAYER §4: Comments v2 (+ v1 migration) ---

export const animationContext = z.object({
	step: z.number().int().min(0),
	timeMs: z.number().int().min(0).max(600_000).default(0),
	totalSteps: z.number().int().min(0).optional(),
});
export type AnimationContext = z.infer<typeof animationContext>;

export const commentAnchor = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("slide"),
		slideId: uuid,
		animation: animationContext.optional(),
	}),
	z.object({
		kind: z.literal("element"),
		slideId: uuid,
		elementId: uuid,
		pin: z
			.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
			.nullable()
			.default(null),
		animation: animationContext.optional(),
	}),
	z.object({
		kind: z.literal("node"),
		slideId: uuid,
		elementId: uuid,
		nodeId: uuid,
		animation: animationContext.optional(),
	}),
	z.object({
		kind: z.literal("region"),
		slideId: uuid,
		rect: z.object({
			x: z.number().min(0).max(1),
			y: z.number().min(0).max(1),
			width: z.number().min(0).max(1),
			height: z.number().min(0).max(1),
		}),
		animation: animationContext.optional(),
	}),
]);
export type CommentAnchor = z.infer<typeof commentAnchor>;

export const commentReply = z.object({
	id: uuid,
	author: z.enum(["user", "agent"]),
	body: z.string().min(1).max(8000),
	createdAt: z.string(),
	requestId: z.string().max(128).optional(),
	runId: z.string().nullable().optional(),
	version: z.number().int().positive().optional(),
});
export type CommentReply = z.infer<typeof commentReply>;

export const submissionVia = z.enum(["agent-run", "pane", "clipboard", "mcp-prompt"]);
export type SubmissionVia = z.infer<typeof submissionVia>;

export const commentSubmission = z.object({
	requestId: z.string().min(1).max(128),
	at: z.string(),
	via: submissionVia,
	status: z.string().optional(),
});
export type CommentSubmission = z.infer<typeof commentSubmission>;

export const commentThread = z.object({
	id: uuid,
	state: z.enum(["open", "resolved"]).default("open"),
	anchors: z.array(commentAnchor).min(1).max(20),
	body: z.string().min(1).max(8000),
	replies: z.array(commentReply).default([]),
	submissions: z.array(commentSubmission).default([]),
	commentVersion: z.number().int().min(1).default(1),
	createdAt: z.string(),
	updatedAt: z.string(),
});
export type CommentThread = z.infer<typeof commentThread>;

export const commentsFileV2 = z.object({
	version: z.literal(2),
	threads: z.array(commentThread).default([]),
});
export type CommentsFileV2 = z.infer<typeof commentsFileV2>;

// Legacy v1 schema for transparent read-time migration
const legacyV1Thread = z.object({
	id: uuid,
	state: z.enum(["open", "resolved"]).default("open"),
	anchor: commentAnchor,
	body: z.string().min(1).max(8000),
	replies: z.array(commentReply).default([]),
	createdAt: z.string(),
	updatedAt: z.string(),
});
const commentsFileV1 = z.object({
	version: z.literal(1),
	threads: z.array(legacyV1Thread).default([]),
});

/** Parses `comments.json` v2 or transparently migrates v1 to v2. */
export function parseCommentsFile(raw: unknown): { threads: CommentThread[]; migrated: boolean } {
	const v2 = commentsFileV2.safeParse(raw);
	if (v2.success) return { threads: v2.data.threads, migrated: false };
	const v1 = commentsFileV1.safeParse(raw);
	if (v1.success) {
		const threads: CommentThread[] = v1.data.threads.map((t) => ({
			id: t.id,
			state: t.state,
			anchors: [t.anchor],
			body: t.body,
			replies: t.replies,
			submissions: [],
			commentVersion: 1,
			createdAt: t.createdAt,
			updatedAt: t.updatedAt,
		}));
		return { threads, migrated: true };
	}
	// Let v2 parse throw a clear ZodError
	return { threads: commentsFileV2.parse(raw).threads, migrated: false };
}

export interface CommentThreadView extends CommentThread {
	orphaned: boolean;
	sent: boolean;
	answered: boolean;
}

// --- Journal, History & Events (BASE_LAYER §8, §12) ---

export type CommitActor = "user" | "agent" | "external";

export const journalEntry = z.object({
	rev: z.string().min(1),
	parentRev: z.string().nullable().default(null),
	actor: z.enum(["user", "agent"]),
	label: z.string().default(""),
	requestId: z.string().optional(),
	sessionId: z.string().optional(),
	historyGroupId: uuid,
	changedSlideIds: z.array(z.string()),
	undoesGroupId: uuid.optional(),
	redoesGroupId: uuid.optional(),
	at: z.string(),
});
export type JournalEntry = z.infer<typeof journalEntry>;

export const commentAction = z.enum([
	"created",
	"edited",
	"moved",
	"replied",
	"resolved",
	"reopened",
	"deleted",
]);
export type CommentAction = z.infer<typeof commentAction>;

export type DeckEventKind = "deck.changed" | "comment.changed";

export interface DeckChangedPayload {
	deckId: string;
	rev: string;
	changedSlideIds: string[];
	actor: CommitActor;
	historyGroupId?: string;
}

export interface CommentChangedPayload {
	deckId: string;
	commentId: string;
	action: CommentAction;
}

export type DeckBusEvent =
	| {
			seq: number;
			deckId: string;
			kind: "deck.changed";
			payload: DeckChangedPayload;
			createdAt: string;
	  }
	| {
			seq: number;
			deckId: string;
			kind: "comment.changed";
			payload: CommentChangedPayload;
			createdAt: string;
	  };

// --- View State Heartbeat (BASE_LAYER §13.2) ---

export const viewSelectionItem = z.object({
	id: uuid,
	kind: z.string(),
	label: z.string().max(120),
});

export const viewStateSchema = z.object({
	deck: z.string().min(1),
	deckId: uuid.optional(),
	rev: z.string().optional(),
	mode: z.enum(["edit", "view", "comment", "present", "grid"]).default("view"),
	slideId: uuid.nullable().optional(),
	slideIndex: z.number().int().min(0).optional(),
	slideCount: z.number().int().min(0).optional(),
	step: z.number().int().min(0).optional(),
	selection: z.array(uuid).default([]),
	selected: z.array(viewSelectionItem).optional(),
	openThreadId: uuid.nullable().optional(),
});
export type ViewState = z.infer<typeof viewStateSchema>;

export const viewHeartbeatSchema = z.object({
	surfaceId: z.string().min(1).max(128),
	surface: z.string().default("slides-web"),
	updatedAt: z.string(),
	view: viewStateSchema,
});
export type ViewHeartbeat = z.infer<typeof viewHeartbeatSchema>;

// --- Deck Store runtime shapes ---

export interface LoadedDeck {
	slug: string;
	dir: string;
	rev: string;
	doc: DeckDocument;
	slideFiles: Record<string, string>;
	/** Per-slide SHA-256 content hashes (used for slide-scoped stale-baseRev acceptance). */
	slideHashes: Record<string, string>;
	/** SHA-256 hash of deck-level metadata (theme, faces, title, sections, order, thumbnail). */
	metaHash: string;
	/** Non-fatal warnings (e.g. unlisted .html files found in slides/). */
	warnings: string[];
}

export interface DeckListEntry {
	slug: string;
	id: string;
	title: string;
	slideCount: number;
	themeName: string;
	colors: DeckDocument["theme"]["colors"];
	openCommentCount: number;
	updatedAt: string;
}

export interface LocalAssetInfo {
	assetId: string;
	kind: "image" | "svg" | "video";
	mimeType: string;
	sizeBytes: number;
	width?: number;
	height?: number;
	viewBox?: [number, number, number, number];
}
