import { type DeckDocument, SLIDE_HEIGHT, SLIDE_WIDTH, slideMotion } from "@slides/deck-model";
import { SlideView } from "@slides/slide-renderer";
import { Bot, MessageSquare, Sparkles } from "lucide-react";
import type { CommentThreadView } from "~/lib/schemas";

const THUMB_W = 160;
const THUMB_H = (THUMB_W * SLIDE_HEIGHT) / SLIDE_WIDTH;
const SCALE = THUMB_W / SLIDE_WIDTH;

export function SlideRail({
	doc,
	activeSlideId,
	lastAgentSlideId,
	comments,
	assetUrl,
	onSelectSlide,
}: {
	doc: DeckDocument;
	activeSlideId: string;
	lastAgentSlideId?: string | null;
	comments: CommentThreadView[];
	assetUrl: (assetId: string) => string | null;
	onSelectSlide: (slideId: string) => void;
}) {
	const openBySlide = new Map<string, number>();
	for (const c of comments) {
		if (c.state === "open") {
			const slidesForThread = new Set(c.anchors.map((a) => a.slideId));
			for (const sid of slidesForThread) {
				openBySlide.set(sid, (openBySlide.get(sid) ?? 0) + 1);
			}
		}
	}

	return (
		<div className="flex h-[132px] shrink-0 items-center gap-3 overflow-x-auto border-t border-border bg-surface-2 px-4 py-2">
			{doc.slideOrder.map((slideId, idx) => {
				const slide = doc.slides[slideId];
				if (!slide) return null;
				const active = slideId === activeSlideId;
				const steps = slideMotion(slide).steps.length;
				const commentCount = openBySlide.get(slideId) ?? 0;
				const updatedByAgent = lastAgentSlideId === slideId;

				return (
					<button
						key={slideId}
						type="button"
						onClick={() => onSelectSlide(slideId)}
						className={`group relative flex shrink-0 flex-col items-start gap-1 text-left focus:outline-none ${
							slide.skipped ? "opacity-50" : ""
						}`}
					>
						<div
							className={`relative overflow-hidden rounded border transition-all ${
								active
									? "border-brand ring-2 ring-brand/30"
									: "border-border-strong group-hover:border-foreground/40"
							}`}
							style={{ width: THUMB_W, height: THUMB_H }}
						>
							<div className="pointer-events-none">
								<SlideView
									doc={doc}
									slideId={slideId}
									assetUrl={assetUrl}
									style={{ transform: `scale(${SCALE})`, transformOrigin: "0 0" }}
								/>
							</div>
							<span className="absolute bottom-1 left-1 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white">
								{idx + 1}
							</span>
							{updatedByAgent ? (
								<span
									title="Last slide updated by agent"
									className="absolute bottom-1 right-1 inline-flex items-center gap-0.5 rounded bg-success px-1 py-0.5 font-mono text-[9px] font-semibold text-white"
								>
									<Bot className="size-2.5" />
								</span>
							) : null}
							<div className="absolute top-1 right-1 flex items-center gap-1">
								{steps > 0 ? (
									<span
										title={`${steps} animation step${steps === 1 ? "" : "s"}`}
										className="inline-flex items-center gap-0.5 rounded bg-black/65 px-1 py-0.5 font-mono text-[9px] text-white"
									>
										<Sparkles className="size-2.5" />
										{steps}
									</span>
								) : null}
								{commentCount > 0 ? (
									<span
										title={`${commentCount} open comment${commentCount === 1 ? "" : "s"}`}
										className="inline-flex items-center gap-0.5 rounded bg-brand px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white"
									>
										<MessageSquare className="size-2.5" />
										{commentCount}
									</span>
								) : null}
							</div>
						</div>
						<span className="w-[160px] truncate text-[11px] text-muted-foreground group-hover:text-foreground">
							{slide.title || `Slide ${idx + 1}`}
						</span>
					</button>
				);
			})}
		</div>
	);
}
