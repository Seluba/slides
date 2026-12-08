import { type Element, type Rect, type Slide, slideMotion } from "@slides/deck-model";
import { Diamond } from "lucide-react";

type Mark = { kind: "in" | "out" | "clip"; step: number };

const TITLES = { in: "Appears", out: "Disappears", clip: "Moves with keyframes" } as const;

/**
 * Step numbers on the canvas while the Animate tab is open: a filled chip for the step an
 * object appears in, an outlined one for the step it disappears in, and an outlined chip
 * with a diamond for a step whose keyframes move it. Screen pixels.
 */
export function MotionBadges({
	slide,
	zoom,
	bounds,
}: {
	slide: Slide;
	zoom: number;
	bounds: (el: Element) => Rect;
}) {
	const byElement = new Map<string, Mark[]>();
	const mark = (id: string, m: Mark) => byElement.set(id, [...(byElement.get(id) ?? []), m]);
	slideMotion(slide).steps.forEach((step, index) => {
		for (const item of step.items) mark(item.elementId, { kind: item.phase, step: index + 1 });
		for (const item of step.clips) mark(item.elementId, { kind: "clip", step: index + 1 });
	});
	const marks = [...byElement];
	return (
		<>
			{marks.map(([id, list]) => {
				const el = slide.elements[id];
				if (!el) return null;
				const b = bounds(el);
				return (
					<div
						key={id}
						className="absolute flex -translate-x-1/2 -translate-y-1/2 gap-0.5"
						style={{ left: b.x * zoom, top: b.y * zoom }}
						data-testid="motion-badge"
						data-element-id={id}
					>
						{list.map(({ kind, step }) => (
							<span
								key={`${kind}:${step}`}
								title={`${TITLES[kind]} in step ${step}`}
								className={`flex h-[18px] min-w-[18px] items-center justify-center gap-0.5 rounded-xs border border-brand px-1 font-mono text-2xs leading-none tabular-nums ${kind === "in" ? "bg-brand text-brand-foreground" : "bg-background text-brand"}`}
								data-kind={kind}
							>
								{kind === "clip" ? (
									<Diamond aria-hidden className="size-2.5" />
								) : null}
								{step}
							</span>
						))}
					</div>
				);
			})}
		</>
	);
}
