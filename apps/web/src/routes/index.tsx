import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	ArrowRight,
	Layers,
	MessageSquare,
	Plus,
	Sparkles,
} from "lucide-react";
import { useState } from "react";
import { McpStatusButton, useWorkspaceStatus } from "~/components/WorkspaceStatus";
import { useDeckClient } from "~/lib/deck-client";
import { listDecks } from "~/server/fns/decks";

export const Route = createFileRoute("/")({
	loader: () => listDecks(),
	component: DeckListPage,
});

function DeckListPage() {
	const initial = Route.useLoaderData();
	const client = useDeckClient();
	const queryClient = useQueryClient();
	const navigate = useNavigate();

	const { data } = useQuery({
		queryKey: ["decks"],
		queryFn: () => client.listDecks(),
		initialData: initial,
	});

	const [creating, setCreating] = useState(false);
	const [title, setTitle] = useState("");
	const [preset, setPreset] = useState<"paper" | "ink" | "ocean" | "sand">("paper");
	const [busy, setBusy] = useState(false);

	const handleCreate = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!title.trim() || busy) return;
		setBusy(true);
		try {
			const res = await client.createDeck({ title: title.trim(), preset });
			await queryClient.invalidateQueries({ queryKey: ["decks"] });
			setTitle("");
			setCreating(false);
			void navigate({ to: "/decks/$deck", params: { deck: res.slug } });
		} finally {
			setBusy(false);
		}
	};

	const decks = data?.decks ?? [];
	const workspace = useWorkspaceStatus().data;

	return (
		<div className="min-h-dvh bg-canvas text-foreground">
			<header className="border-b border-border bg-background">
				<div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
					<div className="flex items-center gap-2.5">
						<span className="inline-flex size-7 items-center justify-center rounded-md bg-primary font-mono text-xs font-bold text-primary-foreground">
							S
						</span>
						<div>
							<h1 className="text-sm font-semibold tracking-tight">Slides</h1>
							<p className="font-mono text-[11px] text-muted-foreground">
								Saved as files in{" "}
								<span title="Every edit is written here immediately">
									{workspace?.decksDir ?? "decks/"}
								</span>
							</p>
						</div>
					</div>
					<div className="flex items-center gap-2">
					<McpStatusButton />
					<button
						type="button"
						onClick={() => setCreating((v) => !v)}
						className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
					>
						<Plus className="size-3.5" /> New deck
					</button>
					</div>
				</div>
			</header>

			<main className="mx-auto max-w-5xl px-6 py-8">
				{creating ? (
					<form
						onSubmit={handleCreate}
						className="mb-6 flex flex-wrap items-end gap-3 rounded-lg border border-border-strong bg-background p-4 shadow-sm"
					>
						<div className="min-w-60 flex-1">
							<label
								htmlFor="deck-title"
								className="mb-1 block text-xs font-medium text-foreground-2"
							>
								Deck title
							</label>
							<input
								id="deck-title"
								autoFocus
								type="text"
								value={title}
								onChange={(e) => setTitle(e.target.value)}
								placeholder="Q4 Architecture Review"
								className="w-full rounded-md border border-input bg-surface-2 px-3 py-1.5 text-sm text-foreground focus:border-brand focus:outline-none"
							/>
						</div>
						<div>
							<label
								htmlFor="deck-preset"
								className="mb-1 block text-xs font-medium text-foreground-2"
							>
								Theme preset
							</label>
							<select
								id="deck-preset"
								value={preset}
								onChange={(e) =>
									setPreset(e.target.value as "paper" | "ink" | "ocean" | "sand")
								}
								className="rounded-md border border-input bg-surface-2 px-2.5 py-1.5 text-sm text-foreground"
							>
								<option value="paper">Paper (light)</option>
								<option value="ink">Ink (dark)</option>
								<option value="ocean">Ocean (dark)</option>
								<option value="sand">Sand (warm light)</option>
							</select>
						</div>
						<div className="flex items-center gap-1.5">
							<button
								type="button"
								onClick={() => setCreating(false)}
								className="rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-surface-2"
							>
								Cancel
							</button>
							<button
								type="submit"
								disabled={!title.trim() || busy}
								className="rounded-md bg-brand px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
							>
								{busy ? "Creating…" : "Create"}
							</button>
						</div>
					</form>
				) : null}

				{decks.length === 0 ? (
					<div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border-strong bg-background px-6 py-16 text-center">
						<Sparkles className="mb-3 size-8 text-muted-foreground" />
						<h2 className="text-sm font-semibold">No local decks yet</h2>
						<p className="mt-1 max-w-md text-xs text-muted-foreground">
							Create a deck here or ask your coding agent to call{" "}
							<code className="rounded bg-surface-2 px-1 py-0.5 font-mono">
								deck_create
							</code>{" "}
							via MCP.
						</p>
					</div>
				) : (
					<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
						{decks.map((d) => (
							<Link
								key={d.slug}
								to="/decks/$deck"
								params={{ deck: d.slug }}
								className="group flex flex-col justify-between rounded-lg border border-border bg-background p-4 shadow-sm transition-all hover:border-brand/60 hover:shadow-md"
							>
								<div>
									<div className="flex items-start justify-between gap-2">
										<h2 className="text-sm font-semibold text-foreground group-hover:text-brand">
											{d.title}
										</h2>
										<ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-brand" />
									</div>
									<p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
										decks/{d.slug}
									</p>
								</div>
								<div className="mt-4 flex items-center gap-3 border-t border-border pt-2.5 font-mono text-[11px] text-muted-foreground">
									<span className="inline-flex items-center gap-1">
										<Layers className="size-3" /> {d.slideCount} slide
										{d.slideCount === 1 ? "" : "s"}
									</span>
									<span>{d.themeName}</span>
									{d.openCommentCount > 0 ? (
										<span className="ml-auto inline-flex items-center gap-1 rounded bg-brand-subtle px-1.5 py-0.5 font-semibold text-brand">
											<MessageSquare className="size-2.5" />{" "}
											{d.openCommentCount}
										</span>
									) : null}
								</div>
							</Link>
						))}
					</div>
				)}
			</main>
		</div>
	);
}
