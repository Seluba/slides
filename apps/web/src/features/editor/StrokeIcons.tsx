import type { Border, Sketch } from "@slides/deck-model";
import { roughLinePath, sketchOptions } from "@slides/slide-renderer";
import type { ConnectorHead } from "./core/elements";

/** A short stroke drawn at the given sloppiness. */
export function SketchIcon({ sketch }: { sketch: Sketch }) {
	return (
		<svg viewBox="0 0 16 16" aria-hidden className="shrink-0 overflow-visible">
			<path
				d={roughLinePath(2, 8, 14, 8, { seed: sketch, ...sketchOptions(sketch) })}
				fill="none"
				stroke="currentColor"
				strokeWidth={1.5}
				strokeLinecap="round"
			/>
		</svg>
	);
}

/** A horizontal stroke sample at the given weight (clamped so 8px still fits a 16px icon). */
export function StrokeWidthIcon({ width }: { width: number }) {
	return (
		<svg viewBox="0 0 16 16" aria-hidden className="shrink-0">
			<line
				x1="2"
				y1="8"
				x2="14"
				y2="8"
				stroke="currentColor"
				strokeWidth={Math.min(6, Math.max(1, width))}
				strokeLinecap="round"
			/>
		</svg>
	);
}

export function StrokeStyleIcon({ style }: { style: Border["style"] }) {
	return (
		<svg viewBox="0 0 16 16" aria-hidden className="shrink-0">
			<line
				x1="2"
				y1="8"
				x2="14"
				y2="8"
				stroke="currentColor"
				strokeWidth={1.75}
				strokeLinecap={style === "dotted" ? "round" : "butt"}
				strokeDasharray={
					style === "dashed" ? "3.5 2" : style === "dotted" ? "0.1 3" : undefined
				}
			/>
		</svg>
	);
}

/** Arrowhead sample: a line with the head at the left (start) or right (end). */
export function HeadIcon({ head, start }: { head: ConnectorHead; start: boolean }) {
	const tip = start ? "M 7 4 L 2 8 L 7 12" : "M 9 4 L 14 8 L 9 12";
	return (
		<svg viewBox="0 0 16 16" aria-hidden className="shrink-0">
			<line x1="2" y1="8" x2="14" y2="8" stroke="currentColor" strokeWidth={1.75} />
			{head === "none" ? null : (
				<path
					d={head === "filled" ? `${tip} Z` : tip}
					fill={head === "filled" ? "currentColor" : "none"}
					stroke="currentColor"
					strokeWidth={1.75}
					strokeLinejoin="round"
				/>
			)}
		</svg>
	);
}
