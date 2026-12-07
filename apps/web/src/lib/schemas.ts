import { uuid } from "@slides/deck-model";
import { z } from "zod";

/** Browser-safe mirror of BASE_LAYER §4 comment anchor & view-state schemas (no node: imports). */
export const unitCoord = z.number().min(0).max(1);

export const animationAnchorSchema = z.object({
	step: z.number().int().min(0),
	timeMs: z.number().int().min(0),
	totalSteps: z.number().int().min(0).optional(),
});

export const commentAnchorSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("slide"),
		slideId: uuid,
		animation: animationAnchorSchema.optional(),
	}),
	z.object({
		kind: z.literal("element"),
		slideId: uuid,
		elementId: uuid,
		pin: z.object({ x: unitCoord, y: unitCoord }).nullable().default(null),
		animation: animationAnchorSchema.optional(),
	}),
	z.object({
		kind: z.literal("node"),
		slideId: uuid,
		elementId: uuid,
		nodeId: z.string().min(1),
		animation: animationAnchorSchema.optional(),
	}),
	z.object({
		kind: z.literal("region"),
		slideId: uuid,
		rect: z.object({
			x: unitCoord,
			y: unitCoord,
			width: unitCoord,
			height: unitCoord,
		}),
		animation: animationAnchorSchema.optional(),
	}),
]);

export type CommentAnchor = z.infer<typeof commentAnchorSchema>;

export const submissionViaSchema = z.enum([
	"agent-run",
	"clipboard",
	"mcp-prompt",
	"pane",
]);
export type SubmissionVia = z.infer<typeof submissionViaSchema>;

export interface CommentReply {
	id: string;
	author: "user" | "agent";
	body: string;
	createdAt: string;
	requestId?: string;
	runId?: string | null;
	version?: number;
}

export interface CommentSubmission {
	requestId: string;
	at: string;
	via: SubmissionVia;
	runId?: string;
}

export interface CommentThreadView {
	id: string;
	state: "open" | "resolved";
	anchors: CommentAnchor[];
	body: string;
	replies: CommentReply[];
	submissions: CommentSubmission[];
	commentVersion: number;
	createdAt: string;
	updatedAt: string;
	orphaned: boolean;
	sent: boolean;
	answered: boolean;
}

export const viewStateInputSchema = z.object({
	surfaceId: z.string().min(1).max(80),
	deck: z.string().min(1),
	deckId: uuid.optional(),
	rev: z.string().optional(),
	mode: z.enum(["edit", "view", "comment", "present", "grid"]).default("view"),
	slideId: uuid.nullable().optional(),
	slideIndex: z.number().int().min(0).optional(),
	slideCount: z.number().int().min(0).optional(),
	step: z.number().int().min(0).optional(),
	selection: z.array(uuid).default([]),
	selected: z
		.array(
			z.object({
				id: uuid,
				kind: z.string(),
				label: z.string().max(120),
			}),
		)
		.optional(),
	openThreadId: uuid.nullable().optional(),
});
export type ViewStateInput = z.infer<typeof viewStateInputSchema>;
