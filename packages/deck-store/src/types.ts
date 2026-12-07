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
	slides: z.array(slideManifestEntry),
});
export type DeckManifest = z.infer<typeof deckManifest>;

export const animationContext = z.object({
	step: z.number().int().min(0),
	totalSteps: z.number().int().min(0),
});
export type AnimationContext = z.infer<typeof animationContext>;

export const commentAnchor = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("element"),
		slideId: uuid,
		elementId: uuid,
		/** Normalized 0..1 pin position inside the element's bounding box. */
		pin: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
		animation: animationContext.optional(),
	}),
	z.object({
		kind: z.literal("region"),
		slideId: uuid,
		/** Normalized 0..1 rect on the 1920x1080 slide; width=0,height=0 is a point pin. */
		rect: z.object({
			x: z.number().min(0).max(1),
			y: z.number().min(0).max(1),
			width: z.number().min(0).max(1),
			height: z.number().min(0).max(1),
		}),
		animation: animationContext.optional(),
	}),
	z.object({
		kind: z.literal("slide"),
		slideId: uuid,
		animation: animationContext.optional(),
	}),
]);
export type CommentAnchor = z.infer<typeof commentAnchor>;

export const commentReply = z.object({
	id: uuid,
	author: z.enum(["user", "agent"]),
	body: z.string().min(1).max(8000),
	createdAt: z.string(),
});
export type CommentReply = z.infer<typeof commentReply>;

export const commentThread = z.object({
	id: uuid,
	state: z.enum(["open", "resolved"]).default("open"),
	anchor: commentAnchor,
	body: z.string().min(1).max(8000),
	replies: z.array(commentReply).default([]),
	createdAt: z.string(),
	updatedAt: z.string(),
});
export type CommentThread = z.infer<typeof commentThread>;

export const commentsFile = z.object({
	version: z.literal(1).default(1),
	threads: z.array(commentThread).default([]),
});
export type CommentsFile = z.infer<typeof commentsFile>;

export interface LoadedDeck {
	slug: string;
	dir: string;
	rev: string;
	doc: DeckDocument;
	slideFiles: Record<string, string>;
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
