import { slideMotion } from "@slides/deck-model";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	ArrowLeft,
	Check,
	Code2,
	Download,
	FileText,
	MessageSquare,
	MessageSquarePlus,
	Moon,
	Play,
	Redo2,
	RotateCcw,
	Sparkles,
	StepForward,
	Sun,
	Undo2,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { BottomDrawer, type DrawerTab } from "~/components/BottomDrawer";
import { CommentsSidebar } from "~/components/CommentsSidebar";
import { SlideRail } from "~/components/SlideRail";
import { type DraftComment, SlideStage } from "~/components/SlideStage";
import { matchViewerAction } from "~/lib/actions";
import { copyToClipboard } from "~/lib/clipboard";
import { type LoadedDeckPayload, useDeckClient } from "~/lib/deck-client";
import { elementLabel } from "~/lib/pins";
import {
	type Playback,
	activeEffect,
	createSequencer,
	deadline,
	idlePlayback,
	slideTimings,
} from "~/lib/playback";
import type { CommentAnchor, CommentThreadView } from "~/lib/schemas";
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
	component: DeckViewerPage,
});

function DeckViewerPage() {
	const { deck: deckParam } = Route.useParams();
	const search = Route.useSearch();
	const initial = Route.useLoaderData();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const client = useDeckClient();

	const [loaded, setLoaded] = useState<LoadedDeckPayload>(initial.deck);
	const [activeSlideId, setActiveSlideId] = useState<string>(() => {
		if (search.slide && initial.deck.doc.slides[search.slide]) return search.slide;
		return initial.deck.doc.slideOrder[0] ?? "";
	});
	const [selection, setSelection] = useState<string[]>([]);
	const [commentMode, setCommentMode] = useState(false);
	const [showComments, setShowComments] = useState(true);
	const [openCommentId, setOpenCommentId] = useState<string | null>(null);
	const [draft, setDraft] = useState<DraftComment | null>(null);
	const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(null);
	const [exportMenuOpen, setExportMenuOpen] = useState(false);
	const [darkTheme, setDarkTheme] = useState(false);
	const [toast, setToast] = useState<string | null>(null);
	const [liveAnnouncement, setLiveAnnouncement] = useState("");
	const [clipboardFallback, setClipboardFallback] = useState<string | null>(null);
	const [lastAgentSlideId, setLastAgentSlideId] = useState<string | null>(
		initial.deck.lastAgentSlideId,
	);

	// Sync when route loader swaps deck
	useEffect(() => {
		setLoaded(initial.deck);
		setLastAgentSlideId(initial.deck.lastAgentSlideId);
		const targetSlide =
			search.slide && initial.deck.doc.slides[search.slide]
				? search.slide
				: (initial.deck.doc.slideOrder[0] ?? "");
		setActiveSlideId(targetSlide);
		setSelection([]);
		setDraft(null);
		setOpenCommentId(null);
	}, [initial.deck.slug]);

	// Keep activeSlideId valid if deck order changes
	useEffect(() => {
		if (activeSlideId && loaded.doc.slides[activeSlideId]) return;
		const fallback = loaded.doc.slideOrder[0] ?? "";
		if (fallback) setActiveSlideId(fallback);
	}, [loaded.doc, activeSlideId]);

	const commentsQuery = useQuery({
		queryKey: ["comments", loaded.slug],
		queryFn: async () => (await client.listComments(loaded.slug, "all")).threads,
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

	const selectSlide = useCallback(
		(slideId: string) => {
			setActiveSlideId(slideId);
			setSelection([]);
			setDraft(null);
			void navigate({
				to: "/decks/$deck",
				params: { deck: deckParam },
				search: (prev) => ({ ...prev, slide: slideId }),
				replace: true,
			});
		},
		[navigate, deckParam],
	);

	const revRef = useRef(loaded.rev);
	revRef.current = loaded.rev;

	const reloadDeck = useCallback(
		async (opts: { newerOnly?: boolean; expectedRev?: string } = {}) => {
			if (opts.newerOnly && opts.expectedRev && opts.expectedRev === revRef.current) return;
			try {
				const next = await client.load(loaded.slug);
				setLoaded(next);
				if (next.lastAgentSlideId) setLastAgentSlideId(next.lastAgentSlideId);
			} catch {
				// Ignore transient reload failure
			}
		},
		[client, loaded.slug],
	);

	// Live SSE subscription (BASE_LAYER §11.4, §17.13g)
	useDeckEvents(loaded.slug, {
		onDeckChanged: (evt) => {
			if (evt.actor === "agent") {
				const last = evt.changedSlideIds[evt.changedSlideIds.length - 1] ?? null;
				if (last) setLastAgentSlideId(last);
				const count = Math.max(1, evt.changedSlideIds.length);
				showToast(`${count} slide${count === 1 ? "" : "s"} updated by agent`);
			} else if (evt.actor === "external") {
				showToast("Reloaded external file edits");
			}
			void reloadDeck({ newerOnly: true, expectedRev: evt.rev });
		},
		onCommentChanged: () => {
			void queryClient.invalidateQueries({ queryKey: ["comments", loaded.slug] });
		},
		onReset: () => {
			void reloadDeck();
			void queryClient.invalidateQueries({ queryKey: ["comments", loaded.slug] });
		},
	});

	// Stage animation playback preview
	const activeSlide = loaded.doc.slides[activeSlideId];
	const totalSteps = useMemo(
		() => (activeSlide ? slideMotion(activeSlide).steps.length : 0),
		[activeSlide],
	);
	const timing = useMemo(
		() => slideTimings(loaded.doc, loaded.doc.slideOrder),
		[loaded.doc],
	);
	const seqRef = useRef(createSequencer(timing, "stage"));
	useEffect(() => {
		seqRef.current = createSequencer(timing, "stage");
	}, [timing]);

	const [preview, setPreview] = useState<Playback>(() =>
		idlePlayback(activeSlideId, null, totalSteps, performance.now()),
	);

	useEffect(() => {
		setPreview(idlePlayback(activeSlideId, null, totalSteps, performance.now()));
	}, [activeSlideId, totalSteps]);

	useEffect(() => {
		const end = deadline(preview);
		if (end === null) return;
		const wait = Math.max(0, end - performance.now());
		const id = window.setTimeout(() => {
			setPreview((p) => seqRef.current.advance(p, performance.now()));
		}, wait);
		return () => window.clearTimeout(id);
	}, [preview]);

	const playStep = () => {
		setPreview((p) => {
			const now = performance.now();
			if (p.step >= totalSteps && p.phase === "idle") {
				const reset = idlePlayback(activeSlideId, null, 0, now);
				return seqRef.current.next(reset, now) ?? reset;
			}
			return seqRef.current.next(p, now) ?? p;
		});
	};

	const resetPreview = () => {
		setPreview(idlePlayback(activeSlideId, null, 0, performance.now()));
	};

	// Theme toggle
	useEffect(() => {
		document.documentElement.dataset.theme = darkTheme ? "dark" : "light";
	}, [darkTheme]);

	// View-state heartbeat for `slides://view` MCP resource (BASE_LAYER §13.2, N8)
	const surfaceIdRef = useRef<string>(
		typeof crypto !== "undefined" && "randomUUID" in crypto
			? crypto.randomUUID()
			: `web-${Math.random().toString(36).slice(2)}`,
	);

	const sendHeartbeat = useCallback(() => {
		const slide = loaded.doc.slides[activeSlideId];
		const selItems: Array<{ id: string; kind: string; label: string }> = [];
		for (const id of selection) {
			const el = slide?.elements[id];
			if (el) selItems.push({ id, kind: el.type, label: elementLabel(el) });
		}
		void client
			.heartbeatView({
				surfaceId: surfaceIdRef.current,
				deck: loaded.slug,
				deckId: loaded.doc.id,
				rev: loaded.rev,
				mode: commentMode ? "comment" : "view",
				slideId: activeSlideId || null,
				slideIndex: Math.max(0, loaded.doc.slideOrder.indexOf(activeSlideId)),
				slideCount: loaded.doc.slideOrder.length,
				step: totalSteps > 0 ? preview.step : undefined,
				selection,
				selected: selItems,
				openThreadId: openCommentId,
			})
			.catch(() => {});
	}, [
		client,
		loaded.slug,
		loaded.doc,
		loaded.rev,
		activeSlideId,
		commentMode,
		selection,
		totalSteps,
		preview.step,
		openCommentId,
	]);

	useEffect(() => {
		sendHeartbeat();
		const id = window.setInterval(sendHeartbeat, 4000);
		return () => window.clearInterval(id);
	}, [sendHeartbeat]);

	// Clipboard helper with fallback modal (R41)
	const copyWithFallback = useCallback(
		async (text: string, successLabel: string) => {
			if (!text) {
				showToast("No sendable comments to copy");
				return;
			}
			const ok = await copyToClipboard(text);
			if (ok) showToast(successLabel);
			else setClipboardFallback(text);
		},
		[showToast],
	);

	// Comment-on-selection action (§13.1, §17.13e)
	const startCommentOnSelection = useCallback(() => {
		if (!activeSlide || selection.length === 0) return;
		const anchors: CommentAnchor[] = selection
			.slice(0, 20)
			.filter((id) => Boolean(activeSlide.elements[id]))
			.map((elementId) => ({
				kind: "element" as const,
				slideId: activeSlideId,
				elementId,
				pin: null,
				...(totalSteps > 0
					? { animation: { step: preview.step, timeMs: 0, totalSteps } }
					: {}),
			}));
		if (anchors.length === 0) return;
		const label =
			anchors.length === 1
				? elementLabel(activeSlide.elements[selection[0]!])
				: `${anchors.length} selected elements`;
		setShowComments(true);
		setDraft({ anchors, pinX: 120, pinY: 80, label });
	}, [activeSlide, activeSlideId, selection, totalSteps, preview.step]);

	// Undo / Redo handlers (§12, §17.13g)
	const handleUndo = useCallback(async () => {
		const res = await client.undo(loaded.slug, loaded.rev);
		if (res.ok) {
			await reloadDeck();
			showToast("Undid last change group");
		} else {
			showToast(res.errors?.[0]?.message ?? "Nothing to undo");
		}
	}, [client, loaded.slug, loaded.rev, reloadDeck, showToast]);

	const handleRedo = useCallback(async () => {
		const res = await client.redo(loaded.slug, loaded.rev);
		if (res.ok) {
			await reloadDeck();
			showToast("Redid change group");
		} else {
			showToast(res.errors?.[0]?.message ?? "Nothing to redo");
		}
	}, [client, loaded.slug, loaded.rev, reloadDeck, showToast]);

	// Window keymap driven by §13.1 named-action table (N9)
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const matched = matchViewerAction(e, {
				hasSelection: selection.length > 0,
				commentMode,
			});
			if (!matched) return;
			const idx = loaded.doc.slideOrder.indexOf(activeSlideId);
			switch (matched.action) {
				case "escape":
					if (clipboardFallback) {
						e.preventDefault();
						setClipboardFallback(null);
					} else if (draft) {
						e.preventDefault();
						setDraft(null);
					} else if (openCommentId) {
						e.preventDefault();
						setOpenCommentId(null);
					} else if (commentMode) {
						e.preventDefault();
						setCommentMode(false);
					} else if (selection.length > 0) {
						e.preventDefault();
						setSelection([]);
					}
					break;
				case "slide.next":
					if (idx >= 0 && idx < loaded.doc.slideOrder.length - 1) {
						e.preventDefault();
						selectSlide(loaded.doc.slideOrder[idx + 1]!);
					}
					break;
				case "slide.prev":
					if (idx > 0) {
						e.preventDefault();
						selectSlide(loaded.doc.slideOrder[idx - 1]!);
					}
					break;
				case "selection.cycle":
					if (activeSlide && activeSlide.rootIds.length > 0 && "direction" in matched) {
						e.preventDefault();
						const ids = Object.keys(activeSlide.elements);
						if (ids.length === 0) break;
						const cur = selection[0] ? ids.indexOf(selection[0]) : -1;
						const nextIdx = (cur + matched.direction + ids.length) % ids.length;
						setSelection([ids[nextIdx]!]);
					}
					break;
				case "tool.select":
					e.preventDefault();
					setCommentMode(false);
					break;
				case "tool.comment":
					e.preventDefault();
					if (selection.length > 0 && !commentMode) {
						startCommentOnSelection();
					} else {
						setCommentMode((v) => !v);
						setShowComments(true);
					}
					break;
				case "history.undo":
					e.preventDefault();
					void handleUndo();
					break;
				case "history.redo":
					e.preventDefault();
					void handleRedo();
					break;
				case "present.start":
					e.preventDefault();
					void navigate({
						to: "/decks/$deck/present",
						params: { deck: loaded.slug },
						search: { role: "presenter", from: activeSlideId },
					});
					break;
				case "present.notes":
					e.preventDefault();
					setDrawerTab((t) => (t === "notes" ? null : "notes"));
					break;
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [
		selection,
		commentMode,
		loaded.doc.slideOrder,
		loaded.slug,
		activeSlide,
		activeSlideId,
		clipboardFallback,
		draft,
		openCommentId,
		selectSlide,
		startCommentOnSelection,
		handleUndo,
		handleRedo,
		navigate,
	]);

	// Asset URL resolver (§11.2 route)
	const assetUrl = useCallback(
		(assetId: string) =>
			`/api/decks/${encodeURIComponent(loaded.slug)}/assets/${encodeURIComponent(assetId)}`,
		[loaded.slug],
	);

	// Comment mutations
	const invalidateComments = () =>
		queryClient.invalidateQueries({ queryKey: ["comments", loaded.slug] });

	const handleCreateComment = async (
		anchors: CommentAnchor[],
		body: string,
		sendToAgent: boolean,
	) => {
		const res = await client.createComment({
			deck: loaded.slug,
			anchors,
			body,
			sendToAgent,
			via: "clipboard",
		});
		await invalidateComments();
		setOpenCommentId(res.thread.id);
		setShowComments(true);
		setCommentMode(false);
		setSelection([]);
		if (sendToAgent && res.handoff) {
			await copyWithFallback(res.handoff, "Posted & copied comment prompt for agent");
		} else {
			showToast("Comment saved");
		}
	};

	const handleMoveComment = async (id: string, anchors: CommentAnchor[]) => {
		await client.moveComment({ deck: loaded.slug, commentId: id, anchors });
		await invalidateComments();
	};

	const handleReply = async (id: string, body: string, sendToAgent: boolean) => {
		const res = await client.replyComment({
			deck: loaded.slug,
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
		await client.editComment({ deck: loaded.slug, commentId: id, body, commentVersion });
		await invalidateComments();
		showToast("Comment updated");
	};

	const handleResolve = async (id: string, resolved: boolean) => {
		if (resolved) await client.resolveComment(loaded.slug, id);
		else await client.reopenComment(loaded.slug, id);
		await invalidateComments();
	};

	const handleDelete = async (id: string) => {
		await client.deleteComment(loaded.slug, id);
		if (openCommentId === id) setOpenCommentId(null);
		await invalidateComments();
	};

	const handleResend = async (commentIds?: string[], slideId?: string) => {
		const res = await client.submitComments({
			deck: loaded.slug,
			commentIds,
			slideId,
			via: "clipboard",
		});
		await invalidateComments();
		await copyWithFallback(
			res.handoff,
			`Sent & copied ${res.count} comment${res.count === 1 ? "" : "s"} to clipboard`,
		);
	};

	const handleCopyOnly = async (commentIds?: string[], slideId?: string) => {
		const res = await client.formatComments({
			deck: loaded.slug,
			commentIds,
			slideId,
			state: commentIds ? "all" : "open",
		});
		await copyWithFallback(
			res.text,
			`Copied ${res.count} comment${res.count === 1 ? "" : "s"} to clipboard`,
		);
	};

	const handleSaveNotes = async (notes: string) => {
		const res = await client.updateNotes({
			deck: loaded.slug,
			baseRev: loaded.rev,
			slideId: activeSlideId,
			notes,
		});
		if (res.ok) {
			await reloadDeck();
			showToast("Speaker notes saved");
		} else {
			showToast(res.errors?.[0]?.message ?? "Could not save notes");
		}
	};

	const openCount = comments.filter((c) => c.state === "open").length;
	const slideIdx = loaded.doc.slideOrder.indexOf(activeSlideId);

	return (
		<div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
			{/* Polite screen-reader live region for agent updates (§17.13g) */}
			<div aria-live="polite" className="sr-only">
				{liveAnnouncement}
			</div>

			{/* Top Toolbar */}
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
					<h1 className="truncate text-sm font-semibold">{loaded.doc.title}</h1>
					<span className="hidden rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
						{slideIdx + 1}/{loaded.doc.slideOrder.length}
					</span>
				</div>

				{/* Center animation preview + undo/redo controls */}
				<div className="flex items-center gap-1">
					<button
						type="button"
						disabled={!loaded.canUndo}
						onClick={() => void handleUndo()}
						title="Undo (⌘/Ctrl+Z)"
						className="rounded p-1.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-35"
					>
						<Undo2 className="size-3.5" />
					</button>
					<button
						type="button"
						disabled={!loaded.canRedo}
						onClick={() => void handleRedo()}
						title="Redo (⌘/Ctrl+Shift+Z)"
						className="rounded p-1.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-35"
					>
						<Redo2 className="size-3.5" />
					</button>

					{totalSteps > 0 ? (
						<>
							<span className="mx-1 h-4 w-px bg-border" />
							<button
								type="button"
								onClick={resetPreview}
								className="rounded p-1.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
								title="Reset to step 0"
							>
								<RotateCcw className="size-3.5" />
							</button>
							<button
								type="button"
								onClick={playStep}
								className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-surface-2 px-2 py-1 font-mono text-[11px] font-medium hover:bg-surface-3"
								title="Step animation forward"
							>
								<StepForward className="size-3.5" />
								Step {preview.step}/{totalSteps}
							</button>
						</>
					) : null}
				</div>

				{/* Right action buttons */}
				<div className="flex items-center gap-1.5">
					<button
						type="button"
						onClick={() => {
							if (selection.length > 0 && !commentMode) {
								startCommentOnSelection();
							} else {
								setCommentMode((v) => !v);
								setShowComments(true);
							}
						}}
						className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
							commentMode
								? "bg-brand text-white"
								: "border border-border-strong bg-surface-2 text-foreground hover:bg-surface-3"
						}`}
						title="Add comment (C)"
					>
						<MessageSquarePlus className="size-3.5" /> Comment
					</button>

					<button
						type="button"
						onClick={() => setShowComments((v) => !v)}
						className={`inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium ${
							showComments
								? "bg-surface-3 text-foreground"
								: "text-muted-foreground hover:bg-surface-2"
						}`}
						title="Toggle comments pane"
					>
						<MessageSquare className="size-3.5" />
						{openCount > 0 ? (
							<span className="font-mono text-[11px]">{openCount}</span>
						) : null}
					</button>

					<button
						type="button"
						onClick={() => setDrawerTab((t) => (t === "notes" ? null : "notes"))}
						className={`rounded-md p-1.5 ${
							drawerTab === "notes"
								? "bg-surface-3 text-foreground"
								: "text-muted-foreground hover:bg-surface-2"
						}`}
						title="Speaker notes (N)"
					>
						<FileText className="size-3.5" />
					</button>
					<button
						type="button"
						onClick={() => setDrawerTab((t) => (t === "motion" ? null : "motion"))}
						className={`rounded-md p-1.5 ${
							drawerTab === "motion"
								? "bg-surface-3 text-foreground"
								: "text-muted-foreground hover:bg-surface-2"
						}`}
						title="Animations inspector"
					>
						<Sparkles className="size-3.5" />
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

					{/* Export dropdown */}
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
									href={`/api/decks/${encodeURIComponent(loaded.slug)}/export?format=pdf`}
									onClick={() => setExportMenuOpen(false)}
									className="block rounded px-2.5 py-1.5 text-xs text-foreground hover:bg-surface-2"
								>
									Download PDF
								</a>
								<a
									href={`/api/decks/${encodeURIComponent(loaded.slug)}/export?format=png&slideId=${encodeURIComponent(activeSlideId)}`}
									onClick={() => setExportMenuOpen(false)}
									className="block rounded px-2.5 py-1.5 text-xs text-foreground hover:bg-surface-2"
								>
									Download current slide PNG
								</a>
								<a
									href={`/api/decks/${encodeURIComponent(loaded.slug)}/export?format=html`}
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
						params={{ deck: loaded.slug }}
						search={{ role: "presenter", from: activeSlideId }}
						className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
						title="Present deck (P)"
					>
						<Play className="size-3.5 fill-current" /> Present
					</Link>
				</div>
			</header>

			{/* Main Content Area */}
			<div className="flex min-h-0 flex-1 overflow-hidden">
				<div className="flex min-w-0 flex-1 flex-col overflow-hidden">
					{activeSlide ? (
						<SlideStage
							doc={loaded.doc}
							slideId={activeSlideId}
							step={preview.step}
							totalSteps={totalSteps}
							effect={activeEffect(preview)}
							animate={preview.phase !== "idle"}
							assetUrl={assetUrl}
							commentMode={commentMode}
							selection={selection}
							onChangeSelection={setSelection}
							comments={comments}
							openCommentId={openCommentId}
							draft={draft}
							onDraftChange={setDraft}
							onSelectComment={setOpenCommentId}
							onCreateComment={handleCreateComment}
							onMoveComment={handleMoveComment}
							onResolveComment={handleResolve}
							onDeleteComment={handleDelete}
							onResendComment={(id) => handleResend([id])}
							onCopyComment={(id) => handleCopyOnly([id])}
							onCommentOnSelection={startCommentOnSelection}
							onExitCommentMode={() => setCommentMode(false)}
						/>
					) : null}

					{drawerTab && activeSlide ? (
						<BottomDrawer
							slide={activeSlide}
							slideFile={loaded.slideFiles[activeSlideId]}
							html={loaded.slideHtml[activeSlideId] ?? ""}
							tab={drawerTab}
							onTabChange={setDrawerTab}
							onClose={() => setDrawerTab(null)}
							onSaveNotes={handleSaveNotes}
							onJumpStep={(stepNum) => {
								setPreview(
									idlePlayback(activeSlideId, null, stepNum, performance.now()),
								);
							}}
						/>
					) : null}

					<SlideRail
						doc={loaded.doc}
						activeSlideId={activeSlideId}
						lastAgentSlideId={lastAgentSlideId}
						comments={comments}
						assetUrl={assetUrl}
						onSelectSlide={selectSlide}
					/>
				</div>

				{showComments ? (
					<CommentsSidebar
						doc={loaded.doc}
						activeSlideId={activeSlideId}
						comments={comments}
						openCommentId={openCommentId}
						onJumpToComment={(t) => {
							const targetSlide = t.anchors[0]?.slideId;
							if (targetSlide && targetSlide !== activeSlideId) {
								selectSlide(targetSlide);
							}
							setOpenCommentId(t.id);
						}}
						onReply={handleReply}
						onEdit={handleEditComment}
						onResolve={handleResolve}
						onDelete={handleDelete}
						onResendOne={(id) => handleResend([id])}
						onCopyOne={(id) => handleCopyOnly([id])}
						onSendSlide={() => handleResend(undefined, activeSlideId)}
						onSendAll={() => handleResend()}
						onCopyAll={() => handleCopyOnly()}
						onStartCommentMode={() => setCommentMode(true)}
					/>
				) : null}
			</div>

			{/* Toast notification */}
			{toast ? (
				<div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-border-strong bg-popover px-4 py-2 text-xs font-medium text-foreground shadow-lg">
					<span className="inline-flex items-center gap-1.5">
						<Check className="size-3.5 text-success" />
						{toast}
					</span>
				</div>
			) : null}

			{/* Clipboard fallback modal (R41) */}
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
	);
}
