import { serializeSlide } from "@slides/deck-model";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	ArrowLeft,
	Check,
	Code2,
	Download,
	MessageSquare,
	MessageSquarePlus,
	Moon,
	Play,
	Sun,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { BottomDrawer, type DrawerTab } from "~/components/BottomDrawer";
import { CommentsSidebar } from "~/components/CommentsSidebar";
import { DeckLocationButton, McpStatusButton } from "~/components/WorkspaceStatus";
import { TooltipProvider } from "~/components/ui/tooltip";
import { EditorShell } from "~/features/editor/Editor";
import { type CommentsBridge, CommentsBridgeProvider } from "~/features/editor/comments";
import { setUploadDeck } from "~/features/editor/core/assets";
import { EditorProvider } from "~/features/editor/core/EditorContext";
import { EditorStore, useEditorState } from "~/features/editor/core/store";
import { setAssetDeck } from "~/lib/asset-url";
import { copyToClipboard } from "~/lib/clipboard";
import { type DeckClient, type LoadedDeckPayload, useDeckClient } from "~/lib/deck-client";
import { elementLabel } from "~/lib/pins";
import type { CommentAnchor, CommentThreadView } from "~/lib/schemas";
import { shouldHandleKey } from "~/lib/textInput";
import { useDeckEvents } from "~/lib/useDeckEvents";
import { listComments } from "~/server/fns/comments";
import { getDeck } from "~/server/fns/decks";

const viewerSearch = z.object({
	slide: z.string().optional(),
	historyVersion: z.string().optional(),
});

export const Route = createFileRoute("/decks/$deck")({
	validateSearch: viewerSearch,
	loader: async ({ params }) => {
		const [deck, commentsRes] = await Promise.all([
			getDeck({ data: { deck: params.deck } }),
			listComments({ data: { deck: params.deck, state: "all" } }),
		]);
		return { deck, comments: commentsRes.threads };
	},
	head: ({ loaderData }) => ({
		links: loaderData
			? [
					{
						rel: "stylesheet",
						href: `/api/decks/${encodeURIComponent(loaderData.deck.slug)}/fonts/stylesheet.css`,
					},
				]
			: [],
	}),
	component: DeckEditorRoute,
});

/** One editor store per deck: switching decks remounts the page with a fresh store. */
function DeckEditorRoute() {
	const initial = Route.useLoaderData();
	return <DeckEditorPage key={initial.deck.slug} initial={initial} />;
}

function createStore(payload: LoadedDeckPayload, client: DeckClient, slide?: string) {
	// Asset URLs and uploads resolve against the open deck (one deck per page).
	setAssetDeck(payload.slug);
	setUploadDeck(payload.slug);
	return new EditorStore(payload, client, slide);
}

function DeckEditorPage({
	initial,
}: {
	initial: { deck: LoadedDeckPayload; comments: CommentThreadView[] };
}) {
	const search = Route.useSearch();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const client = useDeckClient();
	const [store] = useState(() => createStore(initial.deck, client, search.slide));
	const slug = store.deck;

	const doc = useEditorState(store, (s) => s.doc);
	const rev = useEditorState(store, (s) => s.rev);
	const meta = useEditorState(store, (s) => s.meta);
	const activeSlideId = useEditorState(store, (s) => s.activeSlideId) ?? "";
	const selection = useEditorState(store, (s) => s.selection);
	const mode = useEditorState(store, (s) => s.mode);
	const openCommentId = useEditorState(store, (s) => s.openCommentId);
	const inspectorTab = useEditorState(store, (s) => (s.inspectorOpen ? s.rightTab : null));

	const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(null);
	const [exportMenuOpen, setExportMenuOpen] = useState(false);
	const [darkTheme, setDarkTheme] = useState(false);
	const [toast, setToast] = useState<string | null>(null);
	const [liveAnnouncement, setLiveAnnouncement] = useState("");
	const [clipboardFallback, setClipboardFallback] = useState<string | null>(null);

	// A loader refresh of the same deck (e.g. navigation back) brings the newest saved state.
	useEffect(() => {
		if (initial.deck.rev !== store.getState().rev && !store.isOwnRev(initial.deck.rev))
			store.replaceDocument(initial.deck);
	}, [initial.deck, store]);

	// Keep ?slide= in the URL in step with the active slide (deep links, reloads).
	useEffect(() => {
		if (!activeSlideId || search.slide === activeSlideId) return;
		void navigate({
			to: "/decks/$deck",
			params: { deck: slug },
			search: (prev) => ({ ...prev, slide: activeSlideId }),
			replace: true,
		});
	}, [activeSlideId, search.slide, navigate, slug]);
	// …and follow it when the URL changes from outside (back/forward).
	useEffect(() => {
		if (search.slide && search.slide !== store.getState().activeSlideId)
			store.setActiveSlide(search.slide);
	}, [search.slide, store]);

	const commentsQuery = useQuery({
		queryKey: ["comments", slug],
		queryFn: async () => (await client.listComments(slug, "all")).threads,
		initialData: initial.comments,
	});
	const comments: CommentThreadView[] = commentsQuery.data ?? [];

	const showToast = useCallback((msg: string) => {
		setToast(msg);
		setLiveAnnouncement(msg);
		window.setTimeout(() => {
			setToast((cur) => (cur === msg ? null : cur));
		}, 2800);
	}, []);

	// Live SSE subscription: agent (MCP) and external file edits reload the editor's document;
	// the store ignores the echo of its own saves and defers reloads during local edits.
	useDeckEvents(slug, {
		onDeckChanged: (evt) => {
			if (store.isOwnRev(evt.rev)) return;
			if (evt.actor === "agent") {
				store.noteAgentChange(evt.changedSlideIds);
				const count = Math.max(1, evt.changedSlideIds.length);
				showToast(`${count} slide${count === 1 ? "" : "s"} updated by agent`);
			} else if (evt.actor === "external") {
				showToast("Reloaded external file edits");
			}
			store.onRemoteChange(evt.rev);
		},
		onCommentChanged: () => {
			void queryClient.invalidateQueries({ queryKey: ["comments", slug] });
		},
		onReset: () => {
			store.onRemoteChange("reset");
			void queryClient.invalidateQueries({ queryKey: ["comments", slug] });
		},
	});

	// Theme toggle
	useEffect(() => {
		document.documentElement.dataset.theme = darkTheme ? "dark" : "light";
	}, [darkTheme]);

	// View-state heartbeat for the `slides://view` MCP resource.
	const surfaceIdRef = useRef<string>(
		typeof crypto !== "undefined" && "randomUUID" in crypto
			? crypto.randomUUID()
			: `web-${Math.random().toString(36).slice(2)}`,
	);
	const sendHeartbeat = useCallback(() => {
		const slide = doc.slides[activeSlideId];
		const selItems: Array<{ id: string; kind: string; label: string }> = [];
		for (const id of selection) {
			const el = slide?.elements[id];
			if (el) selItems.push({ id, kind: el.type, label: elementLabel(el).slice(0, 120) });
		}
		void client
			.heartbeatView({
				surfaceId: surfaceIdRef.current,
				deck: slug,
				deckId: doc.id,
				rev,
				mode: mode.kind === "comment" ? "comment" : "edit",
				slideId: activeSlideId || null,
				slideIndex: Math.max(0, doc.slideOrder.indexOf(activeSlideId)),
				slideCount: doc.slideOrder.length,
				selection,
				selected: selItems,
				openThreadId: openCommentId,
			})
			.catch(() => {});
	}, [client, slug, doc, rev, activeSlideId, mode.kind, selection, openCommentId]);
	useEffect(() => {
		sendHeartbeat();
		const id = window.setInterval(sendHeartbeat, 4000);
		return () => window.clearInterval(id);
	}, [sendHeartbeat]);

	// Clipboard helper with fallback modal (R41)
	const copyWithFallback = useCallback(
		async (text: string, successLabel: string) => {
			if (!text) {
				showToast("No comments to copy");
				return;
			}
			const ok = await copyToClipboard(text);
			if (ok) showToast(successLabel);
			else setClipboardFallback(text);
		},
		[showToast],
	);

	// Comment mutations
	const invalidateComments = useCallback(
		() => queryClient.invalidateQueries({ queryKey: ["comments", slug] }),
		[queryClient, slug],
	);

	const handleCreateComment = useCallback(
		async (anchors: CommentAnchor[], body: string, sendToAgent: boolean) => {
			// Edits still saving would leave the agent reading an older deck.
			await store.flushAutosaves();
			const res = await client.createComment({
				deck: slug,
				anchors,
				body,
				sendToAgent,
				via: "clipboard",
			});
			await invalidateComments();
			store.openCommentThread(res.thread.id);
			store.setMode({ kind: "select" });
			if (sendToAgent && res.handoff) {
				await copyWithFallback(res.handoff, "Saved & copied comment prompt");
			} else {
				showToast("Comment saved");
			}
		},
		[client, slug, store, invalidateComments, copyWithFallback, showToast],
	);

	const handleReply = async (id: string, body: string, sendToAgent: boolean) => {
		const res = await client.replyComment({
			deck: slug,
			commentId: id,
			body,
			sendToAgent,
			via: "clipboard",
		});
		await invalidateComments();
		if (sendToAgent && res.handoff) {
			await copyWithFallback(res.handoff, "Replied & copied updated thread for agent");
		}
	};

	const handleEditComment = async (id: string, body: string, commentVersion: number) => {
		await client.editComment({ deck: slug, commentId: id, body, commentVersion });
		await invalidateComments();
		showToast("Comment updated");
	};

	const handleResolve = useCallback(
		async (id: string, resolved: boolean) => {
			if (resolved) await client.resolveComment(slug, id);
			else await client.reopenComment(slug, id);
			await invalidateComments();
		},
		[client, slug, invalidateComments],
	);

	const handleDelete = useCallback(
		async (id: string) => {
			await client.deleteComment(slug, id);
			store.closeCommentThread();
			await invalidateComments();
		},
		[client, slug, store, invalidateComments],
	);

	const handleCopyHandoff = useCallback(
		async (commentIds?: string[], slideId?: string) => {
			await store.flushAutosaves();
			const res = await client.submitComments({
				deck: slug,
				commentIds,
				slideId,
				via: "clipboard",
			});
			await invalidateComments();
			await copyWithFallback(
				res.handoff,
				`Copied ${res.count} comment${res.count === 1 ? "" : "s"} to clipboard`,
			);
		},
		[client, slug, store, invalidateComments, copyWithFallback],
	);

	const handleMoveComment = useCallback(
		async (id: string, anchors: CommentAnchor[]) => {
			await client.moveComment({ deck: slug, commentId: id, anchors });
			await invalidateComments();
		},
		[client, slug, invalidateComments],
	);

	const bridge: CommentsBridge = {
		comments,
		create: handleCreateComment,
		move: handleMoveComment,
		resolve: handleResolve,
		remove: handleDelete,
		copy: (id) => handleCopyHandoff([id]),
		panel: () => (
			<CommentsSidebar
				className="flex min-h-0 flex-1 flex-col bg-background"
				doc={doc}
				activeSlideId={activeSlideId}
				comments={comments}
				openCommentId={openCommentId}
				onJumpToComment={(t) => {
					const targetSlide = t.anchors[0]?.slideId;
					if (targetSlide && targetSlide !== store.getState().activeSlideId)
						store.setActiveSlide(targetSlide);
					store.openCommentThread(t.id);
				}}
				onReply={handleReply}
				onEdit={handleEditComment}
				onResolve={handleResolve}
				onDelete={handleDelete}
				onCopyOne={(id) => handleCopyHandoff([id])}
				onCopySlide={() => handleCopyHandoff(undefined, activeSlideId)}
				onCopyAll={() => handleCopyHandoff()}
				onStartCommentMode={() => store.setMode({ kind: "comment" })}
			/>
		),
	};

	// Page-level keys the editor does not own: P presents, Esc closes the clipboard fallback.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape" && clipboardFallback) {
				e.preventDefault();
				setClipboardFallback(null);
				return;
			}
			if (!shouldHandleKey(e) || e.metaKey || e.ctrlKey || e.altKey) return;
			if (e.key.toLowerCase() === "p" && !e.repeat) {
				e.preventDefault();
				void store.flushAutosaves().then(() =>
					navigate({
						to: "/decks/$deck/present",
						params: { deck: slug },
						search: { role: "presenter", from: store.getState().activeSlideId ?? undefined },
					}),
				);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [clipboardFallback, navigate, slug, store]);

	const activeSlide = doc.slides[activeSlideId];
	const slideHtml = useMemo(
		() =>
			drawerTab === "html" && activeSlide ? serializeSlide(activeSlide, { doc }) : "",
		[drawerTab, activeSlide, doc],
	);
	const openCount = comments.filter((c) => c.state === "open").length;
	const slideIdx = doc.slideOrder.indexOf(activeSlideId);
	const commentMode = mode.kind === "comment";

	return (
		<EditorProvider store={store}>
			<TooltipProvider>
			<CommentsBridgeProvider value={bridge}>
				<div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
					<div aria-live="polite" className="sr-only">
						{liveAnnouncement}
					</div>

					<header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-3">
						<div className="flex min-w-0 items-center gap-2">
							<Link
								to="/"
								className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-surface-2 hover:text-foreground"
								title="All decks"
							>
								<ArrowLeft className="size-3.5" /> Decks
							</Link>
							<span className="h-4 w-px bg-border" />
							<h1 className="truncate text-sm font-semibold">{doc.title}</h1>
							<span className="hidden rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
								{slideIdx + 1}/{doc.slideOrder.length}
							</span>
							<DeckLocationButton slug={slug} slideFile={meta.slideFiles[activeSlideId]} />
						</div>

						<div className="flex items-center gap-1.5">
							<McpStatusButton />
							<button
								type="button"
								onClick={() => {
									if (selection.length > 0 && !commentMode) store.prefillChat("");
									else store.setMode(commentMode ? { kind: "select" } : { kind: "comment" });
								}}
								className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
									commentMode
										? "bg-brand text-white"
										: "border border-border-strong bg-surface-2 text-foreground hover:bg-surface-3"
								}`}
								title={selection.length > 0 ? "Comment on selection (C)" : "Comment mode (C)"}
								data-testid="header-comment"
							>
								<MessageSquarePlus className="size-3.5" /> Comment
							</button>
							<button
								type="button"
								onClick={() =>
									inspectorTab === "comments"
										? store.setRightTab("properties")
										: store.setRightTab("comments")
								}
								className={`inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium ${
									inspectorTab === "comments"
										? "bg-surface-3 text-foreground"
										: "text-muted-foreground hover:bg-surface-2"
								}`}
								title="Comments"
								data-testid="toggle-comments"
							>
								<MessageSquare className="size-3.5" />
								{openCount > 0 ? (
									<span className="font-mono text-[11px]">{openCount}</span>
								) : null}
							</button>
							<button
								type="button"
								onClick={() => setDrawerTab((t) => (t === "html" ? null : "html"))}
								className={`rounded-md p-1.5 ${
									drawerTab === "html"
										? "bg-surface-3 text-foreground"
										: "text-muted-foreground hover:bg-surface-2"
								}`}
								title="Inspect slider-html/1 source"
							>
								<Code2 className="size-3.5" />
							</button>

							<div className="relative">
								<button
									type="button"
									onClick={() => setExportMenuOpen((v) => !v)}
									className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-surface-2 hover:text-foreground"
									title="Export deck"
								>
									<Download className="size-3.5" />
								</button>
								{exportMenuOpen ? (
									<div
										onMouseLeave={() => setExportMenuOpen(false)}
										className="absolute right-0 z-50 mt-1 w-48 rounded-lg border border-border-strong bg-popover p-1 shadow-lg"
									>
										<a
											href={`/api/decks/${encodeURIComponent(slug)}/export?format=pdf`}
											onClick={() => setExportMenuOpen(false)}
											className="block rounded px-2.5 py-1.5 text-xs text-foreground hover:bg-surface-2"
										>
											Download PDF
										</a>
										<a
											href={`/api/decks/${encodeURIComponent(slug)}/export?format=png&slideId=${encodeURIComponent(activeSlideId)}`}
											onClick={() => setExportMenuOpen(false)}
											className="block rounded px-2.5 py-1.5 text-xs text-foreground hover:bg-surface-2"
										>
											Download current slide PNG
										</a>
										<a
											href={`/api/decks/${encodeURIComponent(slug)}/export?format=html`}
											onClick={() => setExportMenuOpen(false)}
											className="block rounded px-2.5 py-1.5 text-xs text-foreground hover:bg-surface-2"
										>
											Download standalone HTML
										</a>
									</div>
								) : null}
							</div>

							<button
								type="button"
								onClick={() => setDarkTheme((v) => !v)}
								className="rounded-md p-1.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
								title="Toggle light/dark UI"
							>
								{darkTheme ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
							</button>

							<Link
								to="/decks/$deck/present"
								params={{ deck: slug }}
								search={{ role: "presenter", from: activeSlideId }}
								className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
								title="Present deck (P)"
							>
								<Play className="size-3.5 fill-current" /> Present
							</Link>
						</div>
					</header>

					<EditorShell />

					{drawerTab && activeSlide ? (
						<BottomDrawer
							slide={activeSlide}
							slideFile={meta.slideFiles[activeSlideId]}
							html={slideHtml}
							tab={drawerTab}
							onTabChange={setDrawerTab}
							onClose={() => setDrawerTab(null)}
							onSaveNotes={async (notes) => {
								const ok = await store.commit(
									[{ type: "slide.set", slideId: activeSlideId, changes: { notes } }],
									"Edit notes",
								);
								showToast(ok ? "Speaker notes saved" : "Could not save notes");
							}}
							onJumpStep={(step) => void store.startMotionPreview({ fromStep: step })}
						/>
					) : null}

					{toast ? (
						<div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-border-strong bg-popover px-4 py-2 text-xs font-medium text-foreground shadow-lg">
							<span className="inline-flex items-center gap-1.5">
								<Check className="size-3.5 text-success" />
								{toast}
							</span>
						</div>
					) : null}

					{clipboardFallback ? (
						<div
							role="dialog"
							aria-modal="true"
							className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
							onClick={() => setClipboardFallback(null)}
						>
							<div
								onClick={(e) => e.stopPropagation()}
								className="w-full max-w-2xl rounded-lg border border-border-strong bg-popover p-4 shadow-xl"
							>
								<div className="mb-2 flex items-center justify-between">
									<h2 className="text-sm font-semibold">Copy comment prompt</h2>
									<button
										type="button"
										onClick={() => setClipboardFallback(null)}
										className="rounded p-1 text-muted-foreground hover:bg-surface-2"
									>
										<X className="size-4" />
									</button>
								</div>
								<p className="mb-2 text-xs text-muted-foreground">
									Clipboard access was blocked by the browser. Select and copy the prompt below:
								</p>
								<textarea
									readOnly
									rows={12}
									value={clipboardFallback}
									onFocus={(e) => e.currentTarget.select()}
									className="w-full rounded-md border border-input bg-surface-2 p-2.5 font-mono text-xs text-foreground"
								/>
							</div>
						</div>
					) : null}
				</div>
			</CommentsBridgeProvider>
			</TooltipProvider>
		</EditorProvider>
	);
}
