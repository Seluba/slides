import type { CSSProperties } from "react";
import type {
	DeckDocument,
	Element,
	Fill,
	FontChoice,
	Insets,
	Layout,
	PaintColor,
	Placement,
	Style,
	Typography,
} from "@slides/deck-model";
import { fontStack, resolveColor, resolveFontId } from "@slides/deck-model";

/** Resolves theme tokens and font ids for one document. */
export interface Resolver {
	color(c: PaintColor): string;
	fontFamily(f: FontChoice): string;
	/** Returns a URL (data:, blob:, same-origin) for an asset id, or null when missing. */
	assetUrl(assetId: string): string | null;
}

export function createResolver(
	doc: Pick<DeckDocument, "theme" | "faces">,
	assetUrl: (assetId: string) => string | null,
): Resolver {
	return {
		color: (c) => resolveColor(doc.theme, c),
		fontFamily: (f) => fontStack(doc, resolveFontId(doc, f)),
		assetUrl,
	};
}

export function fillToCss(fill: Fill, r: Resolver): string {
	switch (fill.kind) {
		case "none":
			return "transparent";
		case "solid":
			return r.color(fill.color);
		case "linear":
			return `linear-gradient(${fill.angle}deg, ${fill.stops.map((s) => `${r.color(s.color)} ${s.position * 100}%`).join(", ")})`;
		case "radial":
			return `radial-gradient(circle ${fill.radius * 100}% at ${fill.cx * 100}% ${fill.cy * 100}%, ${fill.stops.map((s) => `${r.color(s.color)} ${s.position * 100}%`).join(", ")})`;
	}
}

export function insetsToCss(i: Insets): string {
	return `${i.top}px ${i.right}px ${i.bottom}px ${i.left}px`;
}

export function layoutToCss(layout: Layout): CSSProperties {
	switch (layout.kind) {
		case "free":
			return { position: "relative" };
		case "flex":
			return {
				position: "relative",
				display: "flex",
				flexDirection: layout.direction,
				gap: layout.gap,
				alignItems: alignToCss(layout.align),
				justifyContent: justifyToCss(layout.justify),
			};
		case "grid":
			return {
				position: "relative",
				display: "grid",
				gridTemplateColumns: layout.columns.map((t) => `${t.value}${t.unit}`).join(" "),
				gridTemplateRows: layout.rows.map((t) => `${t.value}${t.unit}`).join(" "),
				gap: layout.gap,
				alignItems: alignToCss(layout.align),
				justifyItems: alignToCss(layout.align),
				justifyContent: justifyToCss(layout.justify),
			};
	}
}

type FlexLayout = Extract<Layout, { kind: "flex" }>;
const alignToCss = (a: FlexLayout["align"]) =>
	a === "start" ? "flex-start" : a === "end" ? "flex-end" : a;
const justifyToCss = (j: FlexLayout["justify"]) =>
	j === "start" ? "flex-start" : j === "end" ? "flex-end" : j;

function placementToCss(p: Placement): CSSProperties {
	if (p.kind === "absolute") {
		const { x, y, width, height, rotation } = p.frame;
		return {
			position: "absolute",
			left: x,
			top: y,
			width,
			height,
			transform: rotation ? `rotate(${rotation}deg)` : undefined,
			transformOrigin: "center center",
		};
	}
	return {
		position: "relative",
		width: p.width === "auto" ? undefined : p.width,
		height: p.height === "auto" ? undefined : p.height,
		flexGrow: p.grow,
		flexShrink: 0,
	};
}

function styleToCss(s: Style, r: Resolver): CSSProperties {
	const css: CSSProperties = { opacity: s.opacity, boxSizing: "border-box" };
	if (s.fill.kind !== "none") css.background = fillToCss(s.fill, r);
	if (s.border) css.border = `${s.border.width}px ${s.border.style} ${r.color(s.border.color)}`;
	const { topLeft, topRight, bottomRight, bottomLeft } = s.radius;
	if (topLeft || topRight || bottomRight || bottomLeft)
		css.borderRadius = `${topLeft}px ${topRight}px ${bottomRight}px ${bottomLeft}px`;
	if (s.shadows.length) {
		css.boxShadow = s.shadows
			.map(
				(sh) =>
					`${sh.inset ? "inset " : ""}${sh.x}px ${sh.y}px ${sh.blur}px ${sh.spread}px ${r.color(sh.color)}`,
			)
			.join(", ");
	}
	if (s.blur) css.filter = `blur(${s.blur}px)`;
	if (s.backdropBlur) css.backdropFilter = `blur(${s.backdropBlur}px)`;
	if (s.blendMode !== "normal") css.mixBlendMode = s.blendMode;
	return css;
}

export function typographyToCss(t: Typography, r: Resolver): CSSProperties {
	return {
		fontFamily: r.fontFamily(t.font),
		fontSize: t.size,
		fontWeight: t.weight,
		fontStyle: t.italic ? "italic" : "normal",
		color: r.color(t.color),
		lineHeight: t.lineHeight,
		letterSpacing: t.letterSpacing,
		textAlign: t.align,
		textTransform: t.textTransform,
	};
}

export function elementBaseCss(el: Element, r: Resolver): CSSProperties {
	return {
		...placementToCss(el.placement),
		...styleToCss(el.style, r),
		display: el.visible ? undefined : "none",
	};
}
