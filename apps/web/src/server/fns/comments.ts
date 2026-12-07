import { uuid } from "@slides/deck-model";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
	type CommentThreadView,
	commentAnchorSchema,
	submissionViaSchema,
} from "~/lib/schemas";

export const listComments = createServerFn({ method: "GET" })
	.validator(
		z.object({
			deck: z.string().min(1),
			state: z.enum(["open", "resolved", "all"]).default("all"),
		}),
	)
	.handler(async ({ data }): Promise<{ threads: CommentThreadView[]; rev: string }> => {
		const { getSlidesRuntime } = await import("../runtime");
		const { comments } = getSlidesRuntime();
		const { loaded, threads } = await comments.list(data.deck, { state: data.state });
		return { threads, rev: loaded.rev };
	});

export const createComment = createServerFn({ method: "POST" })
	.validator(
		z.object({
			deck: z.string().min(1),
			anchors: z.array(commentAnchorSchema).min(1).max(20),
			body: z.string().min(1).max(8000),
			sendToAgent: z.boolean().default(true),
			via: submissionViaSchema.default("clipboard"),
			requestId: z.string().min(1).max(120).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { comments, service } = getSlidesRuntime();
		const res = await comments.create(data.deck, data);
		if (data.sendToAgent) service.sealAgentGroup(res.loaded.doc.id);
		return {
			ok: true as const,
			thread: res.thread as CommentThreadView,
			handoff: res.handoff ?? "",
		};
	});

export const submitComments = createServerFn({ method: "POST" })
	.validator(
		z.object({
			deck: z.string().min(1),
			commentIds: z.array(uuid).optional(),
			slideId: uuid.optional(),
			via: submissionViaSchema.default("clipboard"),
			requestId: z.string().min(1).max(120).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { comments, service } = getSlidesRuntime();
		const res = await comments.submit(data.deck, data);
		service.sealAgentGroup(res.loaded.doc.id);
		return {
			ok: true as const,
			count: res.threads.length,
			threads: res.threads as CommentThreadView[],
			handoff: res.handoff,
		};
	});

export const editComment = createServerFn({ method: "POST" })
	.validator(
		z.object({
			deck: z.string().min(1),
			commentId: uuid,
			body: z.string().min(1).max(8000),
			commentVersion: z.number().int().min(1).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { comments } = getSlidesRuntime();
		const thread = await comments.edit(data.deck, data.commentId, {
			body: data.body,
			commentVersion: data.commentVersion,
		});
		return { ok: true as const, thread: thread as CommentThreadView };
	});

export const moveComment = createServerFn({ method: "POST" })
	.validator(
		z.object({
			deck: z.string().min(1),
			commentId: uuid,
			anchors: z.array(commentAnchorSchema).min(1).max(20),
			commentVersion: z.number().int().min(1).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { comments } = getSlidesRuntime();
		const thread = await comments.move(data.deck, data.commentId, {
			anchors: data.anchors,
			commentVersion: data.commentVersion,
		});
		return { ok: true as const, thread: thread as CommentThreadView };
	});

export const replyComment = createServerFn({ method: "POST" })
	.validator(
		z.object({
			deck: z.string().min(1),
			commentId: uuid,
			body: z.string().min(1).max(8000),
			sendToAgent: z.boolean().default(true),
			via: submissionViaSchema.default("clipboard"),
			requestId: z.string().min(1).max(120).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { comments, service } = getSlidesRuntime();
		const res = await comments.reply(data.deck, data.commentId, {
			author: "user",
			body: data.body,
			sendToAgent: data.sendToAgent,
			via: data.via,
			requestId: data.requestId,
		});
		if (data.sendToAgent) service.sealAgentGroup(res.loaded.doc.id);
		return {
			ok: true as const,
			thread: res.thread as CommentThreadView,
			reply: res.reply,
			handoff: res.handoff ?? "",
		};
	});

export const resolveComment = createServerFn({ method: "POST" })
	.validator(z.object({ deck: z.string().min(1), commentId: uuid }))
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { comments } = getSlidesRuntime();
		const thread = await comments.setState(data.deck, data.commentId, "resolved");
		return { ok: true as const, thread: thread as CommentThreadView };
	});

export const reopenComment = createServerFn({ method: "POST" })
	.validator(z.object({ deck: z.string().min(1), commentId: uuid }))
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { comments } = getSlidesRuntime();
		const thread = await comments.setState(data.deck, data.commentId, "open");
		return { ok: true as const, thread: thread as CommentThreadView };
	});

export const deleteComment = createServerFn({ method: "POST" })
	.validator(z.object({ deck: z.string().min(1), commentId: uuid }))
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { comments } = getSlidesRuntime();
		await comments.delete(data.deck, data.commentId);
		return { ok: true as const };
	});

/** Format comments without recording a submission (preview / copy-without-send if needed). */
export const formatComments = createServerFn({ method: "POST" })
	.validator(
		z.object({
			deck: z.string().min(1),
			commentIds: z.array(uuid).optional(),
			slideId: uuid.optional(),
			state: z.enum(["open", "resolved", "all"]).default("open"),
		}),
	)
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { formatCommentsHandoff } = await import("@slides/deck-store");
		const { comments } = getSlidesRuntime();
		const { loaded, threads } = await comments.list(data.deck, { state: data.state });
		const wanted = data.commentIds?.length ? new Set(data.commentIds) : null;
		const filtered = threads.filter((t) => {
			if (t.orphaned) return false;
			if (wanted) return wanted.has(t.id);
			if (data.slideId) return t.anchors.some((a) => a.slideId === data.slideId);
			return true;
		});
		return {
			count: filtered.length,
			text: formatCommentsHandoff(loaded, filtered),
		};
	});
