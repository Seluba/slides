import type { DeckDocument } from "@slides/deck-model";
import type { CommentAnchor, CommentThread, DeckListEntry, LocalAssetInfo } from "@slides/deck-store";

export interface DeckPayload {
	slug: string;
	rev: string;
	doc: DeckDocument;
	slideFiles: Record<string, string>;
	slideHtml: Record<string, string>;
	comments: CommentThread[];
	assets: LocalAssetInfo[];
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, {
		...init,
		headers: {
			...(init?.body ? { "Content-Type": "application/json" } : {}),
			...init?.headers,
		},
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		throw new Error((data as { message?: string }).message ?? `Request failed (${res.status})`);
	}
	return data as T;
}

export const api = {
	listDecks: () => req<{ decks: DeckListEntry[] }>("/api/decks"),
	createDeck: (input: { title: string; slug?: string; preset?: "paper" | "ink" | "ocean" | "sand" }) =>
		req<{ slug: string; title: string }>("/api/decks", {
			method: "POST",
			body: JSON.stringify(input),
		}),
	getDeck: (slug: string) => req<DeckPayload>(`/api/decks/${encodeURIComponent(slug)}`),
	updateNotes: (slug: string, slideId: string, notes: string) =>
		req<{ ok: true; rev: string }>(
			`/api/decks/${encodeURIComponent(slug)}/slides/${encodeURIComponent(slideId)}/notes`,
			{ method: "PATCH", body: JSON.stringify({ notes }) },
		),
	addComment: (slug: string, input: { anchor: CommentAnchor; body: string }) =>
		req<{ thread: CommentThread }>(`/api/decks/${encodeURIComponent(slug)}/comments`, {
			method: "POST",
			body: JSON.stringify(input),
		}),
	updateComment: (
		slug: string,
		id: string,
		patch: { body?: string; state?: "open" | "resolved"; anchor?: CommentAnchor },
	) =>
		req<{ thread: CommentThread }>(
			`/api/decks/${encodeURIComponent(slug)}/comments/${encodeURIComponent(id)}`,
			{ method: "PATCH", body: JSON.stringify(patch) },
		),
	replyComment: (slug: string, id: string, body: string) =>
		req<{ thread: CommentThread }>(
			`/api/decks/${encodeURIComponent(slug)}/comments/${encodeURIComponent(id)}/replies`,
			{ method: "POST", body: JSON.stringify({ body }) },
		),
	deleteComment: (slug: string, id: string) =>
		req<{ ok: true }>(
			`/api/decks/${encodeURIComponent(slug)}/comments/${encodeURIComponent(id)}`,
			{ method: "DELETE" },
		),
	formatComments: (
		slug: string,
		opts: { commentIds?: string[]; slideId?: string; includeResolved?: boolean },
	) =>
		req<{ count: number; markdown: string }>(
			`/api/decks/${encodeURIComponent(slug)}/comments/format`,
			{ method: "POST", body: JSON.stringify(opts) },
		),
	assetUrl: (slug: string) => (assetId: string) =>
		`/api/decks/${encodeURIComponent(slug)}/assets/${assetId.split("/").map(encodeURIComponent).join("/")}`,
	exportUrl: (slug: string, format: "pdf" | "png" | "html", slideId?: string) => {
		const params = new URLSearchParams({ format });
		if (slideId) params.set("slideId", slideId);
		return `/api/decks/${encodeURIComponent(slug)}/export?${params.toString()}`;
	},
};
