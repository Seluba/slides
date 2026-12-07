import {
	type DeckDocument,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
	codeStepsAfter,
	hiddenAfter,
	slideMotion,
} from "@slides/deck-model";
import {
	SlideView,
	boundaryStyles,
	compiledStep,
	playClipAnimations,
} from "@slides/slide-renderer";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type ActiveEffect, TRANSITION_KEYFRAMES, type TransitionKind } from "../lib/playback";

const HIDDEN: CSSProperties = { opacity: 0, pointerEvents: "none" };

export function FittedSlide({
	doc,
	slideId,
	step = Infinity,
	effect = null,
	animate = false,
	mediaPlayback = false,
	assetUrl,
	onSize,
}: {
	doc: DeckDocument;
	slideId: string;
	step?: number;
	effect?: ActiveEffect | null;
	animate?: boolean;
	mediaPlayback?: boolean;
	assetUrl: (assetId: string) => string | null;
	onSize?: (size: { width: number; height: number; scale: number }) => void;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const slideRef = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ width: 0, height: 0, scale: 0 });
	const slide = doc.slides[slideId];
	const motion = useMemo(() => (slide ? slideMotion(slide) : null), [slide]);
	const shownStep = effect ? effect.step : step;
	const hidden = useMemo(
		() => (motion ? hiddenAfter(motion, shownStep) : new Set<string>()),
		[motion, shownStep],
	);
	const styles = useMemo(
		() =>
			motion ? boundaryStyles(motion, shownStep, HIDDEN) : new Map<string, CSSProperties>(),
		[motion, shownStep],
	);
	const codeSteps = useMemo(
		() => (motion ? codeStepsAfter(motion, shownStep) : new Map<string, number>()),
		[motion, shownStep],
	);
	const leaving = useMemo(() => {
		const items = effect && motion ? (motion.steps[effect.step - 1]?.items ?? []) : [];
		return new Set(items.filter((i) => i.phase === "out").map((i) => i.elementId));
	}, [effect, motion]);

	const shown = useRef<{
		slideId: string;
		styles: Map<string, CSSProperties>;
		codeSteps: Map<string, number>;
	} | null>(null);
	const [ghost, setGhost] = useState<{
		slideId: string;
		styles: Map<string, CSSProperties>;
		codeSteps: Map<string, number>;
		kind: TransitionKind;
		durationMs: number;
	} | null>(null);

	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		const update = () => {
			const r = el.getBoundingClientRect();
			const scale = Math.min(r.width / SLIDE_WIDTH, r.height / SLIDE_HEIGHT);
			const next = { width: SLIDE_WIDTH * scale, height: SLIDE_HEIGHT * scale, scale };
			setSize(next);
			onSize?.(next);
		};
		update();
		const ro = new ResizeObserver(update);
		ro.observe(el);
		return () => ro.disconnect();
	}, [onSize]);

	useLayoutEffect(() => {
		const before = shown.current;
		if (!animate || !before || before.slideId === slideId || reducedMotion()) return;
		const leavingSlide = doc.slides[before.slideId];
		const kind = leavingSlide?.transition.kind ?? "none";
		const durationMs = leavingSlide?.transition.durationMs ?? 0;
		if (kind === "none" || durationMs <= 0) return;
		setGhost({ ...before, kind, durationMs });
		const anim = slideRef.current?.animate(TRANSITION_KEYFRAMES[kind].in, {
			duration: durationMs,
			easing: "ease-out",
		});
		const timer = window.setTimeout(() => setGhost(null), durationMs);
		return () => {
			window.clearTimeout(timer);
			anim?.cancel();
		};
	}, [slideId, animate, doc]);

	useLayoutEffect(() => {
		shown.current = { slideId, styles, codeSteps };
	}, [slideId, styles, codeSteps]);

	const effectId = effect?.id ?? null;
	useLayoutEffect(() => {
		if (!animate || !effect || !slide || !motion || reducedMotion()) return;
		const root = slideRef.current;
		const compiled = compiledStep(slide, effect.step - 1);
		if (!root || compiled.elements.size === 0) return;
		const elapsed = Math.max(0, performance.now() - effect.anchorMs);
		const running: Animation[] = [];
		for (const [elementId, anims] of compiled.elements) {
			const node = root.querySelector<HTMLElement>(`[data-id="${CSS.escape(elementId)}"]`);
			if (node) running.push(...playClipAnimations(node, anims, compiled.durationMs, elapsed));
		}
		return () => running.forEach((a) => a.cancel());
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [effectId, animate, slideId, motion]);

	return (
		<div
			ref={ref}
			className="relative flex h-full w-full items-center justify-center overflow-hidden"
		>
			<div
				data-testid="fitted-slide"
				data-step={shownStep}
				style={{
					position: "relative",
					width: size.width,
					height: size.height,
					overflow: "hidden",
					boxShadow: "var(--slide-shadow)",
					borderRadius: 4,
				}}
			>
				{ghost ? (
					<div
						className="pointer-events-none absolute inset-0"
						ref={(el) => {
							if (el && !el.dataset.animated) {
								el.dataset.animated = "1";
								el.animate(TRANSITION_KEYFRAMES[ghost.kind].out, {
									duration: ghost.durationMs,
									easing: "ease-in",
									fill: "both",
								});
							}
						}}
					>
						<SlideView
							doc={doc}
							slideId={ghost.slideId}
							assetUrl={assetUrl}
							codeStep={(el) => ghost.codeSteps.get(el.id)}
							elementStyle={(el) => ghost.styles.get(el.id)}
							style={{ transform: `scale(${size.scale})`, transformOrigin: "0 0" }}
						/>
					</div>
				) : null}
				<div ref={slideRef} className="absolute inset-0">
					<SlideView
						key={slideId}
						doc={doc}
						slideId={slideId}
						assetUrl={assetUrl}
						mediaPlayback={mediaPlayback}
						mediaVisible={(el) => !hidden.has(el.id) || leaving.has(el.id)}
						codeStep={(el) => codeSteps.get(el.id)}
						elementStyle={(el) => styles.get(el.id)}
						style={{ transform: `scale(${size.scale})`, transformOrigin: "0 0" }}
					/>
				</div>
			</div>
		</div>
	);
}

function reducedMotion(): boolean {
	return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
