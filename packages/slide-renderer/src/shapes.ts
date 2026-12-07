import type { Border, ShapeKind } from "@slides/deck-model";

/** Paths in a 100×100 box; rendered with preserveAspectRatio="none". */
export function shapePath(kind: ShapeKind): string {
	switch (kind) {
		case "rect":
		case "rounded":
			return "M 0 0 H 100 V 100 H 0 Z";
		case "ellipse":
			return "M 50 0 A 50 50 0 1 1 50 100 A 50 50 0 1 1 50 0 Z";
		case "diamond":
			return "M 50 0 L 100 50 L 50 100 L 0 50 Z";
		case "triangle":
			return "M 50 0 L 100 100 L 0 100 Z";
		case "arrow-right":
			return "M 0 30 H 60 V 0 L 100 50 L 60 100 V 70 H 0 Z";
		case "arrow-left":
			return "M 100 30 H 40 V 0 L 0 50 L 40 100 V 70 H 100 Z";
		case "arrow-up":
			return "M 30 100 V 40 H 0 L 50 0 L 100 40 H 70 V 100 Z";
		case "arrow-down":
			return "M 30 0 V 60 H 0 L 50 100 L 100 60 H 70 V 0 Z";
		case "line":
			return "M 0 50 H 100";
	}
}

/**
 * SVG `stroke-dasharray` for a border style, scaled to the stroke width so dashes read the
 * same at any weight; `undefined` for solid strokes.
 */
export function strokeDashArray(
	border: Pick<Border, "width" | "style"> | null,
): string | undefined {
	if (!border || border.style === "solid") return undefined;
	const w = Math.max(1, border.width);
	return border.style === "dashed" ? `${w * 3} ${w * 2}` : `${w} ${w}`;
}
