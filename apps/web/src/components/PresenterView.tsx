import { type DeckDocument, presentableSlideIds } from "@slides/deck-model";
import {
	ChevronLeft,
	ChevronRight,
	CircleDot,
	FileText,
	Maximize2,
	Moon,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { matchPresentAction } from "~/lib/actions";
import {
	type Playback,
	activeEffect,
	createSequencer,
	deadline,
	idlePlayback,
	slideTimings,
} from "~/lib/playback";
import { FittedSlide } from "./FittedSlide";

export function PresenterView({
	doc,
	initialSlideId,
	role = "presenter",
	assetUrl,
	onSlideChange,
	onExit,
}: {
	doc: DeckDocument;
	initialSlideId: string;
	role?: "presenter" | "audience";
	assetUrl: (assetId: string) => string | null;
	onSlideChange?: (slideId: string, step: number, totalSteps: number) => void;
	onExit: (currentSlideId: string) => void;
}) {
	const ids = useMemo(() => presentableSlideIds(doc), [doc]);
	const startId = ids.includes(initialSlideId) ? initialSlideId : (ids[0] ?? initialSlideId);
	const timing = useMemo(() => slideTimings(doc, ids), [doc, ids]);
	const seqRef = useRef(createSequencer(timing, "present"));

	const [playback, setPlayback] = useState<Playback>(() => {
		const initial = idlePlayback(startId, null, 0, performance.now());
		return seqRef.current.chain(initial, performance.now());
	});
	const [showNotes, setShowNotes] = useState(false);
	const [notesFontSize, setNotesFontSize] = useState(14);
	const [blackout, setBlackout] = useState(false);
	const [laser, setLaser] = useState(false);
	const [laserPos, setLaserPos] = useState<{ x: number; y: number } | null>(null);
	const [elapsedSec, setElapsedSec] = useState(0);

	useEffect(() => {
		const start = Date.now();
		const id = window.setInterval(
			() => setElapsedSec(Math.floor((Date.now() - start) / 1000)),
			1000,
		);
		return () => window.clearInterval(id);
	}, []);

	useEffect(() => {
		const end = deadline(playback);
		if (end === null) return;
		const wait = Math.max(0, end - performance.now());
		const id = window.setTimeout(() => {
			setPlayback((p) => seqRef.current.advance(p, performance.now()));
		}, wait);
		return () => window.clearTimeout(id);
	}, [playback]);

	const totalSteps = timing[playback.slideId]?.steps.length ?? 0;
	useEffect(() => {
		onSlideChange?.(playback.slideId, playback.step, totalSteps);
	}, [playback.slideId, playback.step, totalSteps, onSlideChange]);

	const next = useCallback(() => {
		setBlackout(false);
		setPlayback((p) => {
			const now = performance.now();
			const advanced = seqRef.current.next(p, now);
			if (advanced) return advanced;
			const idx = ids.indexOf(p.slideId);
			const nextSlideId = ids[idx + 1];
			if (!nextSlideId) return p;
			return seqRef.current.enter(p, nextSlideId, now, "start");
		});
	}, [ids]);

	const prev = useCallback(() => {
		setBlackout(false);
		setPlayback((p) => {
			const now = performance.now();
			const rest = seqRef.current.restingBefore(p);
			if (rest !== null) return idlePlayback(p.slideId, p.previousSlideId, rest, now);
			const idx = ids.indexOf(p.slideId);
			const prevSlideId = ids[idx - 1];
			if (!prevSlideId) return p;
			return seqRef.current.enter(p, prevSlideId, now, "end");
		});
	}, [ids]);

	const jumpToIndex = useCallback(
		(idx: number) => {
			const target = ids[idx];
			if (!target) return;
			setBlackout(false);
			setPlayback((p) => seqRef.current.enter(p, target, performance.now(), "start"));
		},
		[ids],
	);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const matched = matchPresentAction(e, { role });
			if (!matched) return;
			e.preventDefault();
			switch (matched.action) {
				case "present.exit":
					if (document.fullscreenElement) void document.exitFullscreen();
					onExit(playback.slideId);
					break;
				case "present.next":
					next();
					break;
				case "present.prev":
					prev();
					break;
				case "present.first":
					jumpToIndex(0);
					break;
				case "present.last":
					jumpToIndex(ids.length - 1);
					break;
				case "present.jump":
					if ("index" in matched) jumpToIndex(matched.index);
					break;
				case "present.laser":
					setLaser((v) => !v);
					break;
				case "present.notes":
					setShowNotes((v) => !v);
					break;
				case "present.notesSize":
					if ("delta" in matched) {
						setNotesFontSize((s) => Math.max(12, Math.min(24, s + matched.delta * 2)));
					}
					break;
				case "present.blackout":
					setBlackout((v) => !v);
					break;
				case "present.fullscreen":
					if (!document.fullscreenElement)
						void document.documentElement.requestFullscreen?.();
					else void document.exitFullscreen?.();
					break;
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [next, prev, jumpToIndex, ids.length, onExit, playback.slideId, role]);

	const slideIdx = ids.indexOf(playback.slideId);
	const slide = doc.slides[playback.slideId];
	const mm = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
	const ss = String(elapsedSec % 60).padStart(2, "0");

	return (
		<div
			className={`fixed inset-0 z-50 flex flex-col bg-[#0b0b0c] text-white ${
				laser ? "cursor-none" : ""
			}`}
			onMouseMove={(e) => {
				if (laser) setLaserPos({ x: e.clientX, y: e.clientY });
			}}
			onMouseLeave={() => setLaserPos(null)}
		>
			<div
				className="relative flex-1"
				onClick={(e) => {
					const target = e.target as HTMLElement;
					if (target.closest("video, iframe, button")) return;
					next();
				}}
			>
				{blackout ? (
					<div className="flex h-full w-full items-center justify-center bg-black text-xs text-white/30">
						Screen blacked out — press B or click to resume
					</div>
				) : (
					<FittedSlide
						doc={doc}
						slideId={playback.slideId}
						step={playback.step}
						effect={activeEffect(playback)}
						animate
						mediaPlayback
						assetUrl={assetUrl}
					/>
				)}

				{laser && laserPos ? (
					<div
						className="pointer-events-none fixed z-50 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-500 shadow-[0_0_16px_4px_rgba(239,68,68,0.85)]"
						style={{ left: laserPos.x, top: laserPos.y }}
					/>
				) : null}

				{showNotes && role === "presenter" ? (
					<div
						onClick={(e) => e.stopPropagation()}
						className="absolute bottom-16 left-5 z-40 max-h-56 w-[460px] overflow-y-auto rounded-lg border border-white/15 bg-black/85 p-4 leading-relaxed text-white/90 backdrop-blur-md"
						style={{ fontSize: notesFontSize }}
					>
						<div className="mb-1.5 font-mono text-[11px] text-white/50 uppercase">
							Speaker Notes — Slide {slideIdx + 1}
						</div>
						<p className="whitespace-pre-wrap">
							{slide?.notes || "No speaker notes for this slide."}
						</p>
					</div>
				) : null}

				<div
					onClick={(e) => e.stopPropagation()}
					className="absolute right-5 bottom-4 z-40 flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/75 px-2.5 py-1.5 font-mono text-xs text-white/90 backdrop-blur-md"
				>
					<button
						type="button"
						onClick={prev}
						className="rounded p-1 hover:bg-white/15"
						title="Previous (←)"
					>
						<ChevronLeft className="size-4" />
					</button>
					<span className="px-1.5">
						{slideIdx + 1} / {ids.length}
						{totalSteps > 0 ? ` · step ${playback.step}/${totalSteps}` : ""}
					</span>
					<button
						type="button"
						onClick={next}
						className="rounded p-1 hover:bg-white/15"
						title="Next (→ / Space)"
					>
						<ChevronRight className="size-4" />
					</button>
					<span className="mx-1 h-3.5 w-px bg-white/20" />
					<span className="text-white/60">
						{mm}:{ss}
					</span>
					<span className="mx-1 h-3.5 w-px bg-white/20" />
					<button
						type="button"
						onClick={() => setLaser((v) => !v)}
						className={`rounded p-1 ${laser ? "bg-red-500/30 text-red-300" : "hover:bg-white/15"}`}
						title="Laser pointer (L)"
					>
						<CircleDot className="size-3.5" />
					</button>
					{role === "presenter" ? (
						<button
							type="button"
							onClick={() => setShowNotes((v) => !v)}
							className={`rounded p-1 ${showNotes ? "bg-white/20" : "hover:bg-white/15"}`}
							title="Speaker notes (N)"
						>
							<FileText className="size-3.5" />
						</button>
					) : null}
					<button
						type="button"
						onClick={() => setBlackout((v) => !v)}
						className={`rounded p-1 ${blackout ? "bg-white/20" : "hover:bg-white/15"}`}
						title="Blackout (B)"
					>
						<Moon className="size-3.5" />
					</button>
					<button
						type="button"
						onClick={() => {
							if (!document.fullscreenElement)
								void document.documentElement.requestFullscreen?.();
							else void document.exitFullscreen?.();
						}}
						className="rounded p-1 hover:bg-white/15"
						title="Fullscreen (F)"
					>
						<Maximize2 className="size-3.5" />
					</button>
					<button
						type="button"
						onClick={() => {
							if (document.fullscreenElement) void document.exitFullscreen();
							onExit(playback.slideId);
						}}
						className="ml-1 rounded p-1 hover:bg-white/15"
						title="Exit presentation (Esc)"
					>
						<X className="size-4" />
					</button>
				</div>
			</div>
		</div>
	);
}
