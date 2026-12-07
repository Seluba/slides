import { serializeSlide, uuid } from "@slides/deck-model";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { DeckListEntry, LoadedDeck } from "@slides/deck-store";

export interface LoadedDeckPayload {
	slug: string;
	rev: string;
	doc: LoadedDeck["doc"];
	slideFiles: Record<string, string>;
	slideHtml: Record<string, string>;
	warnings: string[];
	canUndo: boolean;
	canRedo: boolean;
	lastAgentSlideId: string | null;
}

export const listDecks = createServerFn({ method: "GET" }).handler(
	async (): Promise<{ decks: DeckListEntry[] }> => {
		const { getSlidesRuntime } = await import("../runtime");
		const { store } = getSlidesRuntime();
		const decks = await store.listDecks();
		return { decks };
	},
);

export const getDeck = createServerFn({ method: "GET" })
	.validator(z.object({ deck: z.string().min(1) }))
	.handler(async ({ data }): Promise<LoadedDeckPayload> => {
		const { getSlidesRuntime } = await import("../runtime");
		const { service } = getSlidesRuntime();
		const loaded = await service.load(data.deck);
		const history = await service.getHistory(loaded.slug);
		const slideHtml: Record<string, string> = {};
		for (const id of loaded.doc.slideOrder) {
			const s = loaded.doc.slides[id];
			if (s) slideHtml[id] = serializeSlide(s, { doc: loaded.doc });
		}
		return {
			slug: loaded.slug,
			rev: loaded.rev,
			doc: loaded.doc,
			slideFiles: loaded.slideFiles,
			slideHtml,
			warnings: loaded.warnings,
			canUndo: history.canUndo,
			canRedo: history.canRedo,
			lastAgentSlideId: history.lastAgentSlideId,
		};
	});

export const createDeck = createServerFn({ method: "POST" })
	.validator(
		z.object({
			title: z.string().min(1).max(300),
			slug: z.string().min(1).max(64).optional(),
			preset: z.enum(["paper", "ink", "ocean", "sand"]).default("paper"),
		}),
	)
	.handler(async ({ data }): Promise<{ slug: string; id: string; rev: string }> => {
		const { getSlidesRuntime } = await import("../runtime");
		const { store, service } = getSlidesRuntime();
		const loaded = await store.createDeck({
			title: data.title,
			slug: data.slug,
			preset: data.preset,
		});
		service.rememberRev(loaded);
		return { slug: loaded.slug, id: loaded.doc.id, rev: loaded.rev };
	});

export const updateSlideNotes = createServerFn({ method: "POST" })
	.validator(
		z.object({
			deck: z.string().min(1),
			baseRev: z.string().min(1),
			slideId: uuid,
			notes: z.string().max(10_000),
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
				tool: "updateSlideNotes",
				ops: [{ type: "slide.set", slideId: data.slideId, changes: { notes: data.notes } }],
				label: "Update speaker notes",
				actor: "user",
				targetSlideIds: [data.slideId],
			});
			return { ok: true as const, rev: res.rev, changedSlideIds: res.changedSlideIds };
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
