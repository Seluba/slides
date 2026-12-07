import type { DeckDocument, Element, Slide, Theme } from "./document";
import { BUNDLED_FONTS } from "./fonts";
import {
	type Insets,
	type Style,
	type Typography,
	DECK_MODEL_SCHEMA_VERSION,
	SLIDE_HEIGHT,
	SLIDE_WIDTH,
} from "./primitives";

export const defaultInsets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

export const defaultStyle: Style = {
	opacity: 1,
	fill: { kind: "none" },
	border: null,
	radius: { topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 },
	shadows: [],
	blur: 0,
	backdropBlur: 0,
	blendMode: "normal",
};

export function defaultTypography(size: number, weight = 400): Typography {
	return {
		font: { ...defaultTheme.roles.body.font },
		size,
		weight,
		italic: false,
		color: { token: "foreground", fallback: defaultTheme.colors.foreground },
		lineHeight: 1.2,
		letterSpacing: 0,
		align: "left",
		textTransform: "none",
	};
}

export const defaultTheme: Theme = {
	version: 1,
	name: "Paper",
	colors: {
		background: "#ffffff",
		surface: "#f4f4f5",
		foreground: "#111113",
		muted: "#6b6b76",
		accent: "#2563eb",
		accentForeground: "#ffffff",
		border: "#e4e4e7",
	},
	fonts: { body: "inter", heading: "inter", mono: "ibm-plex-mono" },
	roles: {
		h1: {
			font: { token: "heading", fallbackFontId: "inter" },
			size: 96,
			weight: 600,
			lineHeight: 1.1,
			letterSpacing: -1,
		},
		h2: {
			font: { token: "heading", fallbackFontId: "inter" },
			size: 64,
			weight: 600,
			lineHeight: 1.15,
			letterSpacing: -0.5,
		},
		h3: {
			font: { token: "heading", fallbackFontId: "inter" },
			size: 44,
			weight: 600,
			lineHeight: 1.2,
			letterSpacing: 0,
		},
		body: {
			font: { token: "body", fallbackFontId: "inter" },
			size: 32,
			weight: 400,
			lineHeight: 1.4,
			letterSpacing: 0,
		},
		caption: {
			font: { token: "mono", fallbackFontId: "ibm-plex-mono" },
			size: 20,
			weight: 400,
			lineHeight: 1.4,
			letterSpacing: 0,
		},
	},
	spacing: { padding: { top: 128, right: 128, bottom: 128, left: 128 }, gap: 32 },
	background: { kind: "solid", color: { token: "background", fallback: "#ffffff" } },
};

export function makeTextElement(
	id: string,
	text: string,
	tag: "h1" | "h2" | "p",
	paragraphId: string,
): Element {
	const role = defaultTheme.roles[tag === "p" ? "body" : tag];
	return {
		id,
		type: "text",
		name: "",
		placement: { kind: "flow", width: "auto", height: "auto", grow: 0 },
		style: defaultStyle,
		locked: false,
		visible: true,
		builds: [],
		clips: [],
		text: { paragraphs: [{ id: paragraphId, tag, runs: [{ text, marks: {} }] }] },
		typography: defaultTypography(role.size, role.weight),
		padding: defaultInsets,
		fit: "none",
	};
}

export function emptySlide(
	id: string,
	title: string,
	status: "pending" | "ready" = "pending",
): Slide {
	return {
		id,
		title,
		notes: "",
		sources: [],
		status,
		skipped: false,
		background: structuredClone(defaultTheme.background),
		backgroundImage: null,
		layout: {
			kind: "flex",
			direction: "column",
			gap: defaultTheme.spacing.gap,
			align: "start",
			justify: "start",
		},
		padding: { ...defaultTheme.spacing.padding },
		rootIds: [],
		elements: {},
		transition: { kind: "none", durationMs: 0 },
	};
}

export function emptyDeck(id: string, title = "Untitled deck"): DeckDocument {
	return {
		schemaVersion: DECK_MODEL_SCHEMA_VERSION,
		id,
		title,
		width: SLIDE_WIDTH,
		height: SLIDE_HEIGHT,
		theme: defaultTheme,
		// The bundled fonts the theme's tokens name.
		faces: [...new Set(Object.values(defaultTheme.fonts))].map((fontId) => ({
			fontId,
			family: BUNDLED_FONTS.find((f) => f.fontId === fontId)!.family,
			assetHash: null,
		})),
		thumbnailSlideId: null,
		slideOrder: [],
		slides: {},
		sections: [],
	};
}
