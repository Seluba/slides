import { type DeckOp, deckOp, uuid } from "@slides/deck-model";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const applyCommand = createServerFn({ method: "POST" })
	.validator(
		z.object({
			deck: z.string().min(1),
			baseRev: z.string().min(1),
			requestId: z.string().min(1).max(120).optional(),
			label: z.string().min(1).max(120),
			ops: z.array(deckOp).optional(),
			replaceSlides: z
				.array(z.object({ id: uuid, html: z.string().min(1) }))
				.optional(),
			targetSlideIds: z.array(uuid).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { toErrorEnvelope } = await import("@slides/deck-store");
		const { service } = getSlidesRuntime();
		try {
			const res = await service.applyCommand({
				deck: data.deck,
				baseRev: data.baseRev,
				requestId: data.requestId,
				tool: "applyCommand",
				ops: data.ops as DeckOp[] | undefined,
				replaceSlides: data.replaceSlides,
				label: data.label,
				actor: "user",
				targetSlideIds: data.targetSlideIds,
			});
			return {
				ok: true as const,
				rev: res.rev,
				changedSlideIds: res.changedSlideIds,
				historyGroupId: res.historyGroupId,
				replayed: res.replayed,
			};
		} catch (err) {
			const env = toErrorEnvelope(err);
			return {
				ok: false as const,
				code: env.code,
				errors: env.errors.map((e) => ({ message: e.message })),
				currentRev: env.currentRev,
				changedSlideIds: env.changedSlideIds,
			};
		}
	});

export const undoCommand = createServerFn({ method: "POST" })
	.validator(
		z.object({
			deck: z.string().min(1),
			baseRev: z.string().optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { toErrorEnvelope } = await import("@slides/deck-store");
		const { service } = getSlidesRuntime();
		try {
			const res = await service.undoCommand(data.deck, { baseRev: data.baseRev });
			return {
				ok: true as const,
				rev: res.rev,
				undoneGroupId: res.undoneGroupId,
				changedSlideIds: res.changedSlideIds,
			};
		} catch (err) {
			const env = toErrorEnvelope(err);
			return {
				ok: false as const,
				code: env.code,
				errors: env.errors.map((e) => ({ message: e.message })),
				currentRev: env.currentRev,
				changedSlideIds: env.changedSlideIds,
			};
		}
	});

export const redoCommand = createServerFn({ method: "POST" })
	.validator(
		z.object({
			deck: z.string().min(1),
			baseRev: z.string().optional(),
		}),
	)
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { toErrorEnvelope } = await import("@slides/deck-store");
		const { service } = getSlidesRuntime();
		try {
			const res = await service.redoCommand(data.deck, { baseRev: data.baseRev });
			return {
				ok: true as const,
				rev: res.rev,
				redoneGroupId: res.redoneGroupId,
				changedSlideIds: res.changedSlideIds,
			};
		} catch (err) {
			const env = toErrorEnvelope(err);
			return {
				ok: false as const,
				code: env.code,
				errors: env.errors.map((e) => ({ message: e.message })),
				currentRev: env.currentRev,
				changedSlideIds: env.changedSlideIds,
			};
		}
	});

export const getHistory = createServerFn({ method: "GET" })
	.validator(z.object({ deck: z.string().min(1) }))
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { service } = getSlidesRuntime();
		return service.getHistory(data.deck);
	});
