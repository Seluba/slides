import { preloadDeckCodeSyntax, SlideStyles } from "@slides/slide-renderer";
import type { CommentAnchor, CommentThread, DeckListEntry } from "@slides/deck-store";
import {
	Check,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	Code2,
	Download,
	FileCode,
	FileImage,
	FileText,
	MessageSquare,
	MessageSquarePlus,
	Moon,
	Play,
	Plus,
	Presentation,
	RotateCcw,
	SkipBack,
	SkipForward,
	Sun,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BottomDrawer, type DrawerTab } from "./components/BottomDrawer";
import { CommentsSidebar } from "./components/CommentsSidebar";
import { PresenterView } from "./components/PresenterView";
import { SlideRail } from "./components/SlideRail";
import { SlideStage } from "./components/SlideStage";
import { type DeckPayload, api } from "./lib/api";
import { copyToClipboard } from "./lib/clipboard";
import {
	type Playback,
	activeEffect,
	createSequencer,
	deadline,
	idlePlayback,
	slideTimings,
} from "./lib/playback";

export function App() {
	const [theme, setTheme] = useState<"light" | "dark">(() =>
		typeof window !== "undefined" && localStorage.getItem("slides-theme") === "dark"
			? "dark"
			: "light",
	);
	const [decks, setDecks] = useState<DeckListEntry[]>([]);
	const [activeSlug, setActiveSlug] = useState<string>(() => {
		const params = new URLSearchParams(window.location.search);
		return params.get("deck") ?? "";
	});
	const [deck, setDeck] = useState<DeckPayload | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);

	const [activeSlideId, setActiveSlideId] = useState<string>("");
	const [commentMode, setCommentMode] = useState(false);
	const [showComments, setShowComments] = useState(true);
	const [openCommentId, setOpenCommentId] = useState<string | null>(null);
	const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(null);
	const [presenting, setPresenting] = useState(false);

	// Dropdowns & modals
	const [exportMenuOpen, setExportMenuOpen] = useState(false);
	const [newDeckModal, setNewDeckModal] = useState(false);
	const [newDeckTitle, setNewDeckTitle] = useState("");
	const [newDeckPreset, setNewDeckPreset] = useState<"paper" | "ink" | "ocean" | "sand">("paper");
	const [toast, setToast] = useState<string | null>(null);
	const [fallbackMarkdown, setFallbackMarkdown] = useState<string | null>(null);

	// Animation preview state on the main stage
	const [previewing, setPreviewing] = useState(false);
	const [previewPlayback, setPreviewPlayback] = useState<Playback | null>(null);
	const previewSeqRef = useRef<ReturnType<typeof createSequencer> | null>(null);

	useEffect(() => {
		document.documentElement.setAttribute("data-theme", theme);
		localStorage.setItem("slides-theme", theme);
	}, [theme]);

	const showToast = useCallback((msg: string) => {
		setToast(msg);
		window.setTimeout(() => {
			setToast((cur) => (cur === msg ? null : cur));
		}, 2800);
	}, []);

	const refreshDecks = useCallback(async () => {
		const res = await api.listDecks();
		setDecks(res.decks);
		return res.decks;
	}, []);

	const loadDeck = useCallback(async (slug: string, opts?: { silent?: boolean }) => {
		if (!slug) return;
		if (!opts?.silent) setLoading(true);
		try {
			const data = await api.getDeck(slug);
			await preloadDeckCodeSyntax(data.doc, data.doc.slideOrder);
			setDeck(data);
			setError(null);
			setActiveSlideId((prev) =>
				prev && data.doc.slides[prev] ? prev : (data.doc.slideOrder[0] ?? ""),
			);
			const url = new URL(window.location.href);
			url.searchParams.set("deck", slug);
			window.history.replaceState({}, "", url);
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		} finally {
			if (!opts?.silent) setLoading(false);
		}
	}, []);

	// Initial bootstrap
	useEffect(() => {
		let cancelled = false;
		(async () => {
			try {
				const list = await refreshDecks();
				if (cancelled) return;
				const initial =
					activeSlug && list.some((d) => d.slug === activeSlug)
						? activeSlug
						: (list[0]?.slug ?? "");
				if (initial) {
					setActiveSlug(initial);
					await loadDeck(initial);
				} else {
					setLoading(false);
				}
			} catch (e) {
				if (!cancelled) {
					setError(e instanceof Error ? e.message : String(e));
					setLoading(false);
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	}, []); // eslint-disable-line react-hooks/exhaustive-deps

	// SSE live reload when agent updates files in decks/
	useEffect(() => {
		const es = new EventSource("/api/events");
		es.addEventListener("change", () => {
			void refreshDecks();
			if (activeSlug) void loadDeck(activeSlug, { silent: true });
		});
		return () => es.close();
	}, [activeSlug, loadDeck, refreshDecks]);

	// Reset animation preview when switching slides
	const timing = useMemo(
		() => (deck ? slideTimings(deck.doc, deck.doc.slideOrder) : {}),
		[deck],
	);
	useEffect(() => {
		previewSeqRef.current = createSequencer(timing, "stage");
		setPreviewing(false);
		setPreviewPlayback(null);
	}, [activeSlideId, timing]);

	useEffect(() => {
		if (!previewing || !previewPlayback) return;
		const end = deadline(previewPlayback);
		if (end === null) return;
		const wait = Math.max(0, end - performance.now());
		const id = window.setTimeout(() => {
			setPreviewPlayback((p) =>
				p && previewSeqRef.current ? previewSeqRef.current.advance(p, performance.now()) : p,
			);
		}, wait);
		return () => window.clearTimeout(id);
	}, [previewing, previewPlayback]);

	const totalSteps = activeSlideId ? (timing[activeSlideId]?.steps.length ?? 0) : 0;
	const shownStep = previewing && previewPlayback ? previewPlayback.step : Infinity;

	const startPreview = (atStep = 0, autoPlayNext = true) => {
		if (!activeSlideId || !previewSeqRef.current) return;
		const now = performance.now();
		setPreviewing(true);
		const base = idlePlayback(activeSlideId, null, atStep, now);
		if (atStep === 0 && autoPlayNext) {
			const chained = previewSeqRef.current.chain(base, now);
			if (chained.phase !== "idle") {
				setPreviewPlayback(chained);
			} else {
				const stepped = previewSeqRef.current.next(base, now);
				setPreviewPlayback(stepped ?? base);
			}
		} else {
			setPreviewPlayback(base);
		}
	};

	const previewNext = () => {
		if (!activeSlideId || !previewSeqRef.current) return;
		const now = performance.now();
		if (!previewing || !previewPlayback) {
			startPreview(0, true);
			return;
		}
		const next = previewSeqRef.current.next(previewPlayback, now);
		if (next) setPreviewPlayback(next);
	};

	const previewPrev = () => {
		if (!activeSlideId || !previewSeqRef.current) return;
		const now = performance.now();
		if (!previewing || !previewPlayback) {
			setPreviewing(true);
			setPreviewPlayback(idlePlayback(activeSlideId, null, Math.max(0, totalSteps - 1), now));
			return;
		}
		const rest = previewSeqRef.current.restingBefore(previewPlayback);
		if (rest !== null) {
			setPreviewPlayback(idlePlayback(activeSlideId, null, rest, now));
		}
	};

	const stopPreview = () => {
		setPreviewing(false);
		setPreviewPlayback(null);
	};

	// Clipboard copy helper
	const copyFormatted = useCallback(
		async (
			opts: { commentIds?: string[]; slideId?: string },
			emptyMsg: string,
		) => {
			if (!deck) return;
			const res = await api.formatComments(deck.slug, opts);
			if (!res.markdown) {
				showToast(emptyMsg);
				return;
			}
			const copied = await copyToClipboard(res.markdown);
			if (copied) {
				showToast(
					`Copied ${res.count} comment${res.count === 1 ? "" : "s"} to clipboard`,
				);
			} else {
				setFallbackMarkdown(res.markdown);
			}
		},
		[deck, showToast],
	);

	// Global keyboard shortcuts
	useEffect(() => {
		if (presenting || newDeckModal || fallbackMarkdown) return;
		const onKey = (e: KeyboardEvent) => {
			const tag = (e.target as HTMLElement | null)?.tagName;
			const isEditing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
			if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "c") {
				e.preventDefault();
				void copyFormatted({}, "No open comments to copy");
				return;
			}
			if (isEditing) return;
			if (e.key === "Escape") {
				setCommentMode(false);
				setOpenCommentId(null);
				setExportMenuOpen(false);
			} else if (e.key === "c" || e.key === "C") {
				e.preventDefault();
				setCommentMode((v) => !v);
				setShowComments(true);
			} else if (e.key === "p" || e.key === "P") {
				e.preventDefault();
				if (deck && deck.doc.slideOrder.length > 0) setPresenting(true);
			} else if ((e.key === "ArrowRight" || e.key === "ArrowDown") && deck) {
				const idx = deck.doc.slideOrder.indexOf(activeSlideId);
				if (idx >= 0 && idx < deck.doc.slideOrder.length - 1) {
					setActiveSlideId(deck.doc.slideOrder[idx + 1]!);
				}
			} else if ((e.key === "ArrowLeft" || e.key === "ArrowUp") && deck) {
				const idx = deck.doc.slideOrder.indexOf(activeSlideId);
				if (idx > 0) {
					setActiveSlideId(deck.doc.slideOrder[idx - 1]!);
				}
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [presenting, newDeckModal, fallbackMarkdown, deck, activeSlideId, copyFormatted]);

	// Comment mutations
	const handleCreateComment = async (anchor: CommentAnchor, body: string) => {
		if (!deck) return;
		const { thread } = await api.addComment(deck.slug, { anchor, body });
		setDeck((prev) => (prev ? { ...prev, comments: [...prev.comments, thread] } : prev));
		setOpenCommentId(thread.id);
		setCommentMode(false);
		setShowComments(true);
	};

	const handleMoveComment = async (id: string, anchor: CommentAnchor) => {
		if (!deck) return;
		const { thread } = await api.updateComment(deck.slug, id, { anchor });
		setDeck((prev) =>
			prev
				? { ...prev, comments: prev.comments.map((c) => (c.id === id ? thread : c)) }
				: prev,
		);
	};

	const handleResolveComment = async (id: string, resolved: boolean) => {
		if (!deck) return;
		const { thread } = await api.updateComment(deck.slug, id, {
			state: resolved ? "resolved" : "open",
		});
		setDeck((prev) =>
			prev
				? { ...prev, comments: prev.comments.map((c) => (c.id === id ? thread : c)) }
				: prev,
		);
		if (resolved && openCommentId === id) setOpenCommentId(null);
	};

	const handleReplyComment = async (id: string, body: string) => {
		if (!deck) return;
		const { thread } = await api.replyComment(deck.slug, id, body);
		setDeck((prev) =>
			prev
				? { ...prev, comments: prev.comments.map((c) => (c.id === id ? thread : c)) }
				: prev,
		);
	};

	const handleDeleteComment = async (id: string) => {
		if (!deck) return;
		await api.deleteComment(deck.slug, id);
		setDeck((prev) =>
			prev ? { ...prev, comments: prev.comments.filter((c) => c.id !== id) } : prev,
		);
		if (openCommentId === id) setOpenCommentId(null);
	};

	const handleJumpToComment = (thread: CommentThread) => {
		setActiveSlideId(thread.anchor.slideId);
		setOpenCommentId(thread.id);
		if (thread.anchor.animation) {
			startPreview(thread.anchor.animation.step, false);
		}
	};

	const handleSaveNotes = async (notes: string) => {
		if (!deck || !activeSlideId) return;
		await api.updateNotes(deck.slug, activeSlideId, notes);
		await loadDeck(deck.slug, { silent: true });
		showToast("Speaker notes saved");
	};

	const handleCreateDeck = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!newDeckTitle.trim()) return;
		const created = await api.createDeck({ title: newDeckTitle.trim(), preset: newDeckPreset });
		setNewDeckModal(false);
		setNewDeckTitle("");
		await refreshDecks();
		setActiveSlug(created.slug);
		await loadDeck(created.slug);
	};

	const assetUrl = useMemo(
		() => (deck ? api.assetUrl(deck.slug) : () => null),
		[deck],
	);

	const activeSlide = deck && activeSlideId ? deck.doc.slides[activeSlideId] : undefined;
	const activeSlideIndex = deck && activeSlideId ? deck.doc.slideOrder.indexOf(activeSlideId) : -1;
	const openCommentCount = deck ? deck.comments.filter((c) => c.state === "open").length : 0;

	return (
		<div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
			<SlideStyles />

			{/* Top Header Bar */}
			<header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-3">
				{/* Left: Deck Picker + Slide Counter */}
				<div className="flex min-w-0 items-center gap-2">
					<div className="flex items-center gap-1.5">
						<span className="font-display text-sm font-semibold tracking-tight">
							slides
						</span>
						<span className="text-faint">/</span>
						<select
							aria-label="Select deck"
							value={activeSlug}
							onChange={(e) => {
								const next = e.target.value;
								setActiveSlug(next);
								void loadDeck(next);
							}}
							className="max-w-48 truncate rounded-md border border-border bg-surface-2 px-2 py-1 text-xs font-medium text-foreground hover:border-border-strong focus:border-brand focus:outline-none"
						>
							{decks.map((d) => (
								<option key={d.slug} value={d.slug}>
									{d.title} ({d.slideCount})
								</option>
							))}
						</select>
						<button
							type="button"
							onClick={() => setNewDeckModal(true)}
							title="Create new deck"
							className="inline-flex size-7 items-center justify-center rounded-md border border-border bg-surface-2 text-muted-foreground hover:bg-surface-3 hover:text-foreground"
						>
							<Plus className="size-3.5" />
						</button>
					</div>

					{deck && activeSlideIndex >= 0 ? (
						<div className="ml-2 hidden items-center gap-1 font-mono text-xs text-muted-foreground sm:flex">
							<button
								type="button"
								disabled={activeSlideIndex <= 0}
								onClick={() =>
									setActiveSlideId(deck.doc.slideOrder[activeSlideIndex - 1]!)
								}
								className="rounded p-1 hover:bg-surface-2 disabled:opacity-30"
								title="Previous slide (←)"
							>
								<ChevronLeft className="size-3.5" />
							</button>
							<span>
								{activeSlideIndex + 1} / {deck.doc.slideOrder.length}
							</span>
							<button
								type="button"
								disabled={activeSlideIndex >= deck.doc.slideOrder.length - 1}
								onClick={() =>
									setActiveSlideId(deck.doc.slideOrder[activeSlideIndex + 1]!)
								}
								className="rounded p-1 hover:bg-surface-2 disabled:opacity-30"
								title="Next slide (→)"
							>
								<ChevronRight className="size-3.5" />
							</button>
						</div>
					) : null}
				</div>

				{/* Center: Comment Mode & Animation Preview Controls */}
				<div className="flex items-center gap-1.5">
					<button
						type="button"
						onClick={() => {
							setCommentMode((v) => !v);
							setShowComments(true);
						}}
						className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
							commentMode
								? "border-brand bg-brand text-white"
								: "border-border bg-surface-2 text-foreground hover:bg-surface-3"
						}`}
						title="Toggle comment mode (C)"
					>
						<MessageSquarePlus className="size-3.5" />
						Comment
						<kbd
							className={`rounded px-1 font-mono text-[10px] ${
								commentMode ? "bg-white/20 text-white" : "bg-background text-muted-foreground"
							}`}
						>
							C
						</kbd>
					</button>

					{totalSteps > 0 ? (
						<div className="flex items-center gap-0.5 rounded-md border border-border bg-surface-2 p-0.5">
							<button
								type="button"
								onClick={() => startPreview(0, true)}
								className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-foreground hover:bg-background"
								title="Play animations from start"
							>
								<Play className="size-3" /> Play
							</button>
							<button
								type="button"
								onClick={previewPrev}
								className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
								title="Previous animation step"
							>
								<SkipBack className="size-3" />
							</button>
							<span className="px-1.5 font-mono text-[11px] text-foreground-2">
								{previewing && previewPlayback
									? `${previewPlayback.step}/${totalSteps}`
									: `All (${totalSteps})`}
							</span>
							<button
								type="button"
								onClick={previewNext}
								className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
								title="Next animation step"
							>
								<SkipForward className="size-3" />
							</button>
							{previewing ? (
								<button
									type="button"
									onClick={stopPreview}
									className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
									title="Show slide at rest"
								>
									<RotateCcw className="size-3" />
								</button>
							) : null}
						</div>
					) : null}
				</div>

				{/* Right: Inspector, Comments toggle, Export, Present, Theme */}
				<div className="flex items-center gap-1.5">
					<button
						type="button"
						onClick={() => setDrawerTab((cur) => (cur ? null : "notes"))}
						className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
							drawerTab
								? "bg-surface-3 text-foreground"
								: "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
						}`}
						title="Speaker notes, animations & HTML inspector"
					>
						<Code2 className="size-3.5" />
						<span className="hidden md:inline">Inspect</span>
					</button>

					<button
						type="button"
						onClick={() => setShowComments((v) => !v)}
						className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
							showComments
								? "bg-surface-3 text-foreground"
								: "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
						}`}
						title="Toggle comments panel"
					>
						<MessageSquare className="size-3.5" />
						<span className="font-mono text-[11px]">{openCommentCount}</span>
					</button>

					{/* Export Menu */}
					<div className="relative">
						<button
							type="button"
							disabled={!deck}
							onClick={() => setExportMenuOpen((v) => !v)}
							className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-2 px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-3 disabled:opacity-40"
						>
							<Download className="size-3.5" />
							Export
							<ChevronDown className="size-3 opacity-70" />
						</button>
						{exportMenuOpen && deck ? (
							<div
								className="absolute right-0 z-50 mt-1.5 w-56 rounded-lg border border-border-strong bg-popover p-1 shadow-lg"
								onMouseLeave={() => setExportMenuOpen(false)}
							>
								<a
									href={api.exportUrl(deck.slug, "pdf")}
									onClick={() => setExportMenuOpen(false)}
									className="flex items-center gap-2 rounded-md px-2.5 py-2 text-xs text-foreground hover:bg-surface-2"
								>
									<FileText className="size-3.5 text-muted-foreground" />
									<div>
										<div className="font-medium">Export PDF</div>
										<div className="text-[11px] text-muted-foreground">
											1920×1080 multi-page PDF
										</div>
									</div>
								</a>
								<a
									href={api.exportUrl(deck.slug, "png", activeSlideId)}
									onClick={() => setExportMenuOpen(false)}
									className="flex items-center gap-2 rounded-md px-2.5 py-2 text-xs text-foreground hover:bg-surface-2"
								>
									<FileImage className="size-3.5 text-muted-foreground" />
									<div>
										<div className="font-medium">Export PNG (this slide)</div>
										<div className="text-[11px] text-muted-foreground">
											1920×1080 crisp image
										</div>
									</div>
								</a>
								<a
									href={api.exportUrl(deck.slug, "html")}
									onClick={() => setExportMenuOpen(false)}
									className="flex items-center gap-2 rounded-md px-2.5 py-2 text-xs text-foreground hover:bg-surface-2"
								>
									<FileCode className="size-3.5 text-muted-foreground" />
									<div>
										<div className="font-medium">Export Standalone HTML</div>
										<div className="text-[11px] text-muted-foreground">
											Single offline file + animations
										</div>
									</div>
								</a>
							</div>
						) : null}
					</div>

					<button
						type="button"
						disabled={!deck || deck.doc.slideOrder.length === 0}
						onClick={() => setPresenting(true)}
						className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
						title="Present fullscreen (P)"
					>
						<Presentation className="size-3.5" />
						Present
					</button>

					<button
						type="button"
						onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
						className="rounded-md p-1.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
						title="Toggle light/dark chrome"
					>
						{theme === "light" ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}
					</button>
				</div>
			</header>

			{/* Main Content Area */}
			{loading ? (
				<div className="flex flex-1 items-center justify-center bg-canvas text-sm text-muted-foreground">
					Loading deck…
				</div>
			) : error ? (
				<div className="flex flex-1 flex-col items-center justify-center gap-3 bg-canvas p-6 text-center">
					<p className="text-sm font-medium text-destructive">{error}</p>
					<button
						type="button"
						onClick={() => void loadDeck(activeSlug)}
						className="rounded-md border border-border-strong bg-background px-3 py-1.5 text-xs font-medium"
					>
						Retry
					</button>
				</div>
			) : !deck || !activeSlide ? (
				<div className="flex flex-1 flex-col items-center justify-center gap-3 bg-canvas p-6 text-center">
					<p className="text-sm text-muted-foreground">
						No decks found in <code className="font-mono">decks/</code>.
					</p>
					<button
						type="button"
						onClick={() => setNewDeckModal(true)}
						className="rounded-md bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground"
					>
						Create your first deck
					</button>
				</div>
			) : (
				<div className="flex min-h-0 flex-1 overflow-hidden">
					<div className="flex min-w-0 flex-1 flex-col overflow-hidden">
						<SlideStage
							doc={deck.doc}
							slideId={activeSlideId}
							step={shownStep}
							totalSteps={totalSteps}
							effect={previewing && previewPlayback ? activeEffect(previewPlayback) : null}
							animate={previewing}
							assetUrl={assetUrl}
							commentMode={commentMode}
							comments={deck.comments}
							openCommentId={openCommentId}
							onSelectComment={setOpenCommentId}
							onCreateComment={handleCreateComment}
							onMoveComment={handleMoveComment}
							onResolveComment={handleResolveComment}
							onDeleteComment={handleDeleteComment}
							onCopyComment={(id) =>
								copyFormatted({ commentIds: [id] }, "Nothing to copy")
							}
							onExitCommentMode={() => setCommentMode(false)}
						/>

						{drawerTab ? (
							<BottomDrawer
								slide={activeSlide}
								slideFile={deck.slideFiles[activeSlideId]}
								html={deck.slideHtml[activeSlideId] ?? ""}
								tab={drawerTab}
								onTabChange={setDrawerTab}
								onClose={() => setDrawerTab(null)}
								onSaveNotes={handleSaveNotes}
								onJumpStep={(step) => startPreview(step, false)}
							/>
						) : null}

						<SlideRail
							doc={deck.doc}
							activeSlideId={activeSlideId}
							comments={deck.comments}
							assetUrl={assetUrl}
							onSelectSlide={(id) => {
								setActiveSlideId(id);
								setOpenCommentId(null);
							}}
						/>
					</div>

					{showComments ? (
						<CommentsSidebar
							doc={deck.doc}
							activeSlideId={activeSlideId}
							comments={deck.comments}
							openCommentId={openCommentId}
							onJumpToComment={handleJumpToComment}
							onReply={handleReplyComment}
							onResolve={handleResolveComment}
							onDelete={handleDeleteComment}
							onCopyOne={(id) =>
								copyFormatted({ commentIds: [id] }, "Nothing to copy")
							}
							onCopySlide={() =>
								copyFormatted(
									{ slideId: activeSlideId },
									"No open comments on this slide",
								)
							}
							onCopyAll={() => copyFormatted({}, "No open comments to copy")}
							onStartCommentMode={() => setCommentMode(true)}
						/>
					) : null}
				</div>
			)}

			{/* Presenter Fullscreen Overlay */}
			{presenting && deck && activeSlideId ? (
				<PresenterView
					doc={deck.doc}
					initialSlideId={activeSlideId}
					assetUrl={assetUrl}
					onExit={(lastSlideId) => {
						setPresenting(false);
						if (lastSlideId && deck.doc.slides[lastSlideId]) {
							setActiveSlideId(lastSlideId);
						}
					}}
				/>
			) : null}

			{/* New Deck Modal */}
			{newDeckModal ? (
				<div
					className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
					onClick={() => setNewDeckModal(false)}
				>
					<form
						onSubmit={handleCreateDeck}
						onClick={(e) => e.stopPropagation()}
						className="w-full max-w-sm rounded-xl border border-border-strong bg-popover p-4 shadow-lg"
					>
						<div className="mb-3 flex items-center justify-between">
							<h2 className="text-sm font-semibold">New Deck</h2>
							<button
								type="button"
								onClick={() => setNewDeckModal(false)}
								className="rounded p-1 text-muted-foreground hover:bg-surface-2"
							>
								<X className="size-4" />
							</button>
						</div>
						<label className="mb-1 block text-xs font-medium text-foreground-2">
							Title
						</label>
						<input
							autoFocus
							type="text"
							value={newDeckTitle}
							onChange={(e) => setNewDeckTitle(e.target.value)}
							placeholder="Q4 Architecture Review"
							className="mb-3 w-full rounded-md border border-input bg-surface-2 px-3 py-1.5 text-sm text-foreground focus:border-brand focus:outline-none"
						/>
						<label className="mb-1 block text-xs font-medium text-foreground-2">
							Theme Preset
						</label>
						<div className="mb-4 grid grid-cols-4 gap-1.5">
							{(["paper", "ink", "ocean", "sand"] as const).map((p) => (
								<button
									key={p}
									type="button"
									onClick={() => setNewDeckPreset(p)}
									className={`rounded-md border px-2 py-1.5 text-xs capitalize ${
										newDeckPreset === p
											? "border-brand bg-brand-subtle font-medium text-brand"
											: "border-border bg-surface-2 text-foreground-2 hover:bg-surface-3"
									}`}
								>
									{p}
								</button>
							))}
						</div>
						<div className="flex justify-end gap-2">
							<button
								type="button"
								onClick={() => setNewDeckModal(false)}
								className="rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-surface-2"
							>
								Cancel
							</button>
							<button
								type="submit"
								disabled={!newDeckTitle.trim()}
								className="rounded-md bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
							>
								Create deck
							</button>
						</div>
					</form>
				</div>
			) : null}

			{/* Fallback Manual Copy Modal (if browser blocks clipboard) */}
			{fallbackMarkdown ? (
				<div
					className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
					onClick={() => setFallbackMarkdown(null)}
				>
					<div
						onClick={(e) => e.stopPropagation()}
						className="flex w-full max-w-2xl flex-col rounded-xl border border-border-strong bg-popover p-4 shadow-lg"
					>
						<div className="mb-2 flex items-center justify-between">
							<h2 className="text-sm font-semibold">Copy Comments Markdown</h2>
							<button
								type="button"
								onClick={() => setFallbackMarkdown(null)}
								className="rounded p-1 text-muted-foreground hover:bg-surface-2"
							>
								<X className="size-4" />
							</button>
						</div>
						<textarea
							readOnly
							rows={14}
							value={fallbackMarkdown}
							onFocus={(e) => e.currentTarget.select()}
							className="w-full rounded-md border border-input bg-surface-2 p-3 font-mono text-xs text-foreground"
						/>
					</div>
				</div>
			) : null}

			{/* Toast */}
			{toast ? (
				<div className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-border-strong bg-primary px-4 py-2 text-xs font-medium text-primary-foreground shadow-lg">
					<Check className="size-3.5" />
					{toast}
				</div>
			) : null}
		</div>
	);
}
