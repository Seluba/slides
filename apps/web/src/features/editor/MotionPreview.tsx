import { Play, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "~/components/ui/button";
import { FittedSlide } from "~/components/FittedSlide";
import { assetUrl } from "~/lib/asset-url";
import {
	type Playback,
	activeEffect,
	createSequencer,
	deadline,
	idlePlayback,
	slideTimings,
} from "~/lib/playback";
import type { CommentAnchor } from "~/lib/schemas";
import { useEditor, useEditorStore } from "./core/EditorContext";
import { type MotionPreview as Preview, isReadOnly } from "./core/store";
import { nowMs, runPhaseTimer } from "./phase-timer";

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** The comment anchor for a click on the fitted preview slide: the element under it, else a point. */
function commentTarget(
	slide: { id: string; elements: Record<string, unknown> },
	root: HTMLElement,
	target: EventTarget | null,
	point: { x: number; y: number },
	animation: { step: number; timeMs: number; totalSteps: number },
): { anchor: CommentAnchor; at: { x: number; y: number } } | null {
	const r = root.getBoundingClientRect();
	if (!r.width || !r.height) return null;
	const scale = r.width / 1920;
	const at = { x: (point.x - r.left) / scale, y: (point.y - r.top) / scale };
	if (at.x < 0 || at.y < 0 || at.x > 1920 || at.y > 1080) return null;
	const hit = target instanceof Element ? target.closest<HTMLElement>("[data-id]") : null;
	const id = hit && root.contains(hit) ? hit.dataset.id : undefined;
	if (id && slide.elements[id]) {
		const b = hit!.getBoundingClientRect();
		return {
			anchor: {
				kind: "element",
				slideId: slide.id,
				elementId: id,
				pin: {
					x: clamp01((point.x - b.left) / (b.width || 1)),
					y: clamp01((point.y - b.top) / (b.height || 1)),
				},
				animation,
			},
			at,
		};
	}
	return {
		anchor: {
			kind: "region",
			slideId: slide.id,
			rect: { x: clamp01(at.x / 1920), y: clamp01(at.y / 1080), width: 0, height: 0 },
			animation,
		},
		at,
	};
}

/** How long the preview waits where a presenter would click. */
const CLICK_PAUSE_MS = 700;

/**
 * Plays the slide's builds over the stage with the presenter's own sequencing and
 * renderer, standing in for the clicks. Read-only: it plays a snapshot taken when it
 * started, and the stage underneath stays untouched until it closes.
 */
export function MotionPreview({ preview }: { preview: Preview }) {
	const store = useEditorStore();
	const commenting = useEditor((s) => s.mode.kind === "comment" && !isReadOnly(s));
	const [playback, setPlayback] = useState<Playback | null>(null);
	const [done, setDone] = useState(false);
	const { doc, slideId, fromStep, single, run } = preview;
	const total = slideTimings(doc, [slideId])[slideId]?.steps.length ?? 0;

	useEffect(() => {
		const timing = slideTimings(doc, [slideId]);
		const steps = timing[slideId]?.steps.length ?? 0;
		const sequencer = createSequencer(timing, crypto.randomUUID());
		let current = idlePlayback(slideId, null, Math.min(fromStep, steps), nowMs());
		const click = () => {
			current = sequencer.next(current, nowMs()) ?? current;
		};
		// A single step plays as if clicked, exactly from `fromStep`; a full run starts like the
		// presenter does, so an automatic first step plays by itself.
		if (single) click();
		else current = sequencer.chain(current, nowMs());
		let clickTimer: number | undefined;
		const tick = () => {
			setPlayback(current);
			if (deadline(current) !== null) return phaseTimer.arm();
			if (current.step >= steps || (single && current.step > fromStep)) return setDone(true);
			clickTimer = window.setTimeout(() => {
				click();
				tick();
			}, CLICK_PAUSE_MS);
		};
		const phaseTimer = runPhaseTimer(
			{
				deadline: () => deadline(current),
				advanceTime: (at) => {
					const before = current;
					current = sequencer.advance(current, at);
					return current !== before;
				},
			},
			tick,
		);
		tick();
		return () => {
			phaseTimer.stop();
			window.clearTimeout(clickTimer);
			setDone(false);
		};
	}, [doc, slideId, fromStep, single, run]);

	const effect = playback ? activeEffect(playback) : null;
	const shownStep = effect ? effect.step : (playback?.step ?? fromStep);
	return (
		<div
			className="absolute inset-0 z-20 flex flex-col bg-canvas"
			data-testid="motion-preview"
			data-done={done ? "true" : "false"}
			data-step={shownStep}
			// The stage underneath must not see clicks, drags or wheel zooms meant for the preview.
			onPointerDown={(e) => {
				e.stopPropagation();
				if (!commenting || e.button !== 0) return;
				const root = e.currentTarget.querySelector<HTMLElement>(
					'[data-testid="fitted-slide"]',
				);
				const slide = doc.slides[slideId];
				if (!root || !slide) return;
				const duration =
					slideTimings(doc, [slideId])[slideId]?.steps[shownStep - 1]?.durationMs ?? 0;
				const hit = commentTarget(
					slide,
					root,
					e.target,
					{ x: e.clientX, y: e.clientY },
					{
						step: shownStep,
						timeMs: effect
							? Math.round(Math.min(duration, Math.max(0, nowMs() - effect.anchorMs)))
							: duration,
						totalSteps: total,
					},
				);
				if (!hit) return;
				e.preventDefault();
				store.stopMotionPreview();
				store.openCommentComposer(hit.anchor, hit.at);
			}}
			onPointerMove={(e) => e.stopPropagation()}
			onPointerUp={(e) => e.stopPropagation()}
			onDoubleClick={(e) => e.stopPropagation()}
		>
			<div
				className="min-h-0 flex-1 p-8"
				style={{ cursor: commenting ? "crosshair" : undefined }}
			>
				{playback ? (
					<FittedSlide
						doc={doc}
						slideId={slideId}
						step={playback.step}
						effect={effect}
						assetUrl={assetUrl}
						animate
					/>
				) : null}
			</div>
			<div className="flex shrink-0 items-center justify-center gap-2 pb-4">
				<span
					className="min-w-24 font-mono text-xs text-muted-foreground tabular-nums"
					aria-live="polite"
					data-testid="motion-preview-status"
				>
					{done ? "Done" : `Step ${shownStep} of ${total}`}
				</span>
				<Button
					size="sm"
					variant="secondary"
					aria-pressed={commenting}
					onClick={() =>
						store.setMode(commenting ? { kind: "select" } : { kind: "comment" })
					}
				>
					Comment on animation (C)
				</Button>
				<Button
					size="sm"
					variant="secondary"
					onClick={() => void store.startMotionPreview({ fromStep, single })}
					disabled={!done}
				>
					<Play /> Replay
				</Button>
				<Button
					size="sm"
					variant="secondary"
					onClick={() => store.stopMotionPreview()}
					// oxlint-disable-next-line jsx-a11y/no-autofocus -- the preview overlay takes focus so Esc and Enter reach it
					autoFocus
				>
					<X /> Close
					<kbd className="ml-1 font-mono text-2xs text-muted-foreground">Esc</kbd>
				</Button>
			</div>
		</div>
	);
}
