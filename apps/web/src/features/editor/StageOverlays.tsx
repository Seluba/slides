import { type Element, type Frame, type Rect, type Slide, frameBounds } from "@slides/deck-model";
import type { RefObject } from "react";
import type { InsertTool } from "./core/store";
import type { SnapFeedback } from "./core/snapping";

export type RubberBand = { x0: number; y0: number; x1: number; y1: number } & (
	| { kind: "marquee" }
	| { kind: "comment" }
	| { kind: "insert"; tool: InsertTool }
);

export const isConnectorTool = (tool: InsertTool) => tool === "line" || tool === "connector";

/** The rectangle a rubber band spans, whichever way it was dragged. */
export function bandRect(band: { x0: number; y0: number; x1: number; y1: number }) {
	return {
		x: Math.min(band.x0, band.x1),
		y: Math.min(band.y0, band.y1),
		width: Math.abs(band.x1 - band.x0),
		height: Math.abs(band.y1 - band.y0),
	};
}

/**
 * Screen-space stage overlays: hover outline, selection outlines, multi-selection bounds,
 * alignment snap guides, and rubber-band drafts (marquee, insert box/line, comment region).
 */
export function StageOverlays({
	slide,
	zoom,
	selection,
	singleId,
	showTransform,
	hoverId,
	transforming,
	moveStart,
	multiBounds,
	selectionLayer,
	guides,
	band,
	measuredFrame,
}: {
	slide: Slide;
	zoom: number;
	selection: string[];
	singleId: string | undefined;
	showTransform: boolean;
	hoverId: string | null;
	transforming: boolean;
	moveStart: { starts: Map<string, Frame>; bounds: Frame } | null;
	multiBounds: Rect | null;
	selectionLayer: RefObject<HTMLDivElement | null>;
	guides: SnapFeedback;
	band: RubberBand | null;
	measuredFrame: (el: Element) => Frame;
}) {
	const commentArea = band?.kind === "comment" ? band : null;
	const marquee = band?.kind === "marquee" ? band : null;
	const insertDraft = band?.kind === "insert" ? band : null;
	const drawnBand = band && bandRect(band);
	const bandStyle = drawnBand
		? {
				left: drawnBand.x * zoom,
				top: drawnBand.y * zoom,
				width: drawnBand.width * zoom,
				height: drawnBand.height * zoom,
			}
		: undefined;

	return (
		<>
			{hoverId && !selection.includes(hoverId) && slide.elements[hoverId] && !transforming
				? (() => {
						const b = frameBounds(measuredFrame(slide.elements[hoverId]!));
						return (
							<div
								data-testid="hover-outline"
								className="absolute outline-2 outline-brand"
								style={{
									left: b.x * zoom,
									top: b.y * zoom,
									width: b.width * zoom,
									height: b.height * zoom,
								}}
							/>
						);
					})()
				: null}
			<div ref={selectionLayer} className="pointer-events-none absolute inset-0">
				{selection.map((id) => {
					const el = slide.elements[id];
					// The transform handles draw their own frame for a single editable element.
					if (!el || (id === singleId && showTransform)) return null;
					// Mid-move the DOM already carries the drag offset; outline the start frame
					// and let the layer's translate move it.
					const b = frameBounds(moveStart?.starts.get(id) ?? measuredFrame(el));
					return (
						<div
							key={id}
							className="absolute outline-2 outline-brand"
							data-testid="selection-outline"
							style={{
								left: b.x * zoom,
								top: b.y * zoom,
								width: b.width * zoom,
								height: b.height * zoom,
							}}
						/>
					);
				})}
				{multiBounds ? (
					<div
						className="absolute outline-1 outline-brand/60 outline-dashed"
						style={{
							left: (moveStart?.bounds.x ?? multiBounds.x) * zoom,
							top: (moveStart?.bounds.y ?? multiBounds.y) * zoom,
							width: multiBounds.width * zoom,
							height: multiBounds.height * zoom,
						}}
					/>
				) : null}
			</div>
			{guides.guides.map((g, i) => {
				// Object alignment: solid magenta segment between the aligned objects; slide
				// center/edges: solid full line; content margins: dashed full line.
				const color = g.kind === "margin" ? "border-brand" : "border-[#e5389b]";
				const dashed = g.kind === "margin" ? "border-dashed" : "border-solid";
				return (
					<div
						key={`g${i}`}
						data-testid="snap-guide"
						data-kind={g.kind}
						className={`pointer-events-none absolute ${color} ${dashed}`}
						style={
							g.axis === "x"
								? {
										left: g.at * zoom - 0.5,
										top: g.from * zoom,
										height: (g.to - g.from) * zoom,
										borderLeftWidth: 1,
									}
								: {
										top: g.at * zoom - 0.5,
										left: g.from * zoom,
										width: (g.to - g.from) * zoom,
										borderTopWidth: 1,
									}
						}
					/>
				);
			})}
			{guides.spacing.map((s, i) => {
				const len = Math.round(s.to - s.from);
				const horizontal = s.axis === "x";
				return (
					<div
						key={`s${i}`}
						data-testid="snap-spacing"
						className="pointer-events-none absolute flex items-center justify-center"
						style={
							horizontal
								? { left: s.from * zoom, top: s.cross * zoom - 0.5, width: (s.to - s.from) * zoom, height: 1 }
								: { top: s.from * zoom, left: s.cross * zoom - 0.5, height: (s.to - s.from) * zoom, width: 1 }
						}
					>
						<div
							className={`absolute bg-[#e5389b] ${horizontal ? "inset-x-0 top-0 h-px" : "inset-y-0 left-0 w-px"}`}
						/>
						<span className="relative rounded bg-[#e5389b] px-1 py-px font-mono text-[10px] leading-none text-white tabular-nums">
							{len}
						</span>
					</div>
				);
			})}
			{commentArea ? (
				<div
					className="pointer-events-none absolute rounded-sm border-2 border-dashed border-brand bg-brand/5"
					data-testid="comment-area-draft"
					style={bandStyle}
				/>
			) : null}
			{marquee ? (
				<div className="absolute border border-brand bg-brand/10" style={bandStyle} />
			) : null}
			{insertDraft && isConnectorTool(insertDraft.tool) ? (
				<ConnectorPreview draft={insertDraft} zoom={zoom} />
			) : insertDraft ? (
				<div
					data-testid="insert-draft"
					className="absolute border border-dashed border-brand"
					style={bandStyle}
				/>
			) : null}
		</>
	);
}

/** Live preview of a line or arrow being drawn, in screen pixels. */
function ConnectorPreview({
	draft,
	zoom,
}: {
	draft: { tool: InsertTool; x0: number; y0: number; x1: number; y1: number };
	zoom: number;
}) {
	const x1 = draft.x0 * zoom;
	const y1 = draft.y0 * zoom;
	const x2 = draft.x1 * zoom;
	const y2 = draft.y1 * zoom;
	const arrow = draft.tool === "connector";
	return (
		<svg
			aria-hidden
			data-testid="insert-draft"
			className="pointer-events-none absolute inset-0 size-full overflow-visible"
		>
			<defs>
				<marker
					id="insert-draft-head"
					viewBox="0 0 10 10"
					refX="9"
					refY="5"
					markerWidth={5}
					markerHeight={5}
					orient="auto-start-reverse"
				>
					<path d="M 0 0 L 10 5 L 0 10 z" fill="var(--accent)" />
				</marker>
			</defs>
			<line
				x1={x1}
				y1={y1}
				x2={x2}
				y2={y2}
				stroke="var(--accent)"
				strokeWidth={2}
				strokeLinecap="round"
				markerEnd={arrow ? "url(#insert-draft-head)" : undefined}
			/>
		</svg>
	);
}
