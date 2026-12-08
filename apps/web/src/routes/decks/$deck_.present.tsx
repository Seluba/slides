import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useRef } from "react";
import { z } from "zod";
import { PresenterView } from "~/components/PresenterView";
import { useDeckClient } from "~/lib/deck-client";
import { getDeck } from "~/server/fns/decks";

const presentSearch = z.object({
	role: z.enum(["presenter", "audience"]).default("presenter"),
	from: z.string().optional(),
});

export const Route = createFileRoute("/decks/$deck_/present")({
	validateSearch: presentSearch,
	loader: ({ params }) => getDeck({ data: { deck: params.deck } }),
	head: ({ loaderData }) => ({
		links: loaderData
			? [
					{
						rel: "stylesheet",
						href: `/api/decks/${encodeURIComponent(loaderData.slug)}/fonts/stylesheet.css`,
					},
				]
			: [],
	}),
	component: DeckPresentPage,
});

function DeckPresentPage() {
	const loaded = Route.useLoaderData();
	const search = Route.useSearch();
	const navigate = useNavigate();
	const client = useDeckClient();

	const surfaceIdRef = useRef<string>(
		typeof crypto !== "undefined" && "randomUUID" in crypto
			? crypto.randomUUID()
			: `present-${Math.random().toString(36).slice(2)}`,
	);

	const initialSlideId =
		search.from && loaded.doc.slides[search.from]
			? search.from
			: (loaded.doc.slideOrder[0] ?? "");

	const assetUrl = useCallback(
		(assetId: string) =>
			`/api/decks/${encodeURIComponent(loaded.slug)}/assets/${encodeURIComponent(assetId)}`,
		[loaded.slug],
	);

	const handleSlideChange = useCallback(
		(slideId: string, step: number, totalSteps: number) => {
			void client
				.heartbeatView({
					surfaceId: surfaceIdRef.current,
					deck: loaded.slug,
					deckId: loaded.doc.id,
					rev: loaded.rev,
					mode: "present",
					slideId,
					slideIndex: Math.max(0, loaded.doc.slideOrder.indexOf(slideId)),
					slideCount: loaded.doc.slideOrder.length,
					step: totalSteps > 0 ? step : undefined,
					selection: [],
					openThreadId: null,
				})
				.catch(() => {});
		},
		[client, loaded.slug, loaded.doc.id, loaded.rev],
	);

	return (
		<PresenterView
			doc={loaded.doc}
			initialSlideId={initialSlideId}
			role={search.role}
			assetUrl={assetUrl}
			onSlideChange={handleSlideChange}
			onExit={(currentSlideId) => {
				void navigate({
					to: "/decks/$deck",
					params: { deck: loaded.slug },
					search: { slide: currentSlideId },
				});
			}}
		/>
	);
}
