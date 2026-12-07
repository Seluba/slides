import { type DeckDocument, type Theme, theme as themeSchema } from "./document";
import { defaultTheme } from "./defaults";
import type { PaintColor } from "./primitives";

/** Bundled theme presets (§12 default deck design): editable snapshots, never live links. */
export const THEME_PRESETS: Record<string, Theme> = {
	paper: defaultTheme,
	ink: {
		...defaultTheme,
		name: "Ink",
		colors: {
			background: "#0f0f10",
			surface: "#1a1a1c",
			foreground: "#ededef",
			muted: "#9a9aa3",
			accent: "#3b82f6",
			accentForeground: "#ffffff",
			border: "#2a2a2e",
		},
		background: { kind: "solid", color: { token: "background", fallback: "#0f0f10" } },
	},
	ocean: {
		...defaultTheme,
		name: "Ocean",
		colors: {
			background: "#f3f8fb",
			surface: "#e3eef5",
			foreground: "#0b2a3a",
			muted: "#4e6b7c",
			accent: "#0e7490",
			accentForeground: "#ffffff",
			border: "#c7d9e4",
		},
		background: { kind: "solid", color: { token: "background", fallback: "#f3f8fb" } },
	},
	sand: {
		...defaultTheme,
		name: "Sand",
		colors: {
			background: "#fbf7f0",
			surface: "#f1eadf",
			foreground: "#2a2118",
			muted: "#7a6a58",
			accent: "#b45309",
			accentForeground: "#ffffff",
			border: "#e3d8c7",
		},
		background: { kind: "solid", color: { token: "background", fallback: "#fbf7f0" } },
	},
};

/** The CSS color a paint shows under `theme`: its literal, or its token's color (else the fallback). */
export function resolveColor(theme: Pick<Theme, "colors">, c: PaintColor): string {
	return "value" in c
		? c.value
		: ((theme.colors as Record<string, string>)[c.token] ?? c.fallback);
}

type ColorRole = keyof Theme["colors"];
type PaintContext = "text" | "fill" | "border";
type Paint = { value: string } | { token: string; fallback: string };

function isPaint(v: unknown): v is Paint {
	if (!v || typeof v !== "object" || Array.isArray(v)) return false;
	const keys = Object.keys(v).sort().join(",");
	const o = v as Record<string, unknown>;
	return (
		(keys === "value" && typeof o.value === "string" && o.value.startsWith("#")) ||
		(keys === "fallback,token" && typeof o.token === "string" && typeof o.fallback === "string")
	);
}

/**
 * A theme read off the deck's slides: the colors and fonts they really use, whether bound
 * to tokens or written literally, voted by how often each appears (slide backgrounds and
 * headings weigh more). Decks built with literal colors keep their look this way when
 * saved as a theme or handed to another deck; a deck whose slides only use tokens, or has
 * none, yields its current theme. Roles, spacing and the name stay those of the current
 * theme; provenance is dropped because the result is a new theme.
 */
export function themeFromDeck(doc: DeckDocument, name = doc.theme.name): Theme {
	const base = structuredClone(doc.theme);
	delete base.sourceDesignId;
	delete base.sourceDesignVersion;
	const votes: Record<PaintContext | "slide", Votes> = {
		text: new Votes(),
		fill: new Votes(),
		border: new Votes(),
		slide: new Votes(),
	};
	const fonts = { heading: new Votes(), body: new Votes() };
	const current = doc.theme;
	const tokenColor = (token: string) => (current.colors as Record<string, string>)[token];
	const tokenFont = (token: string) => current.fonts[token];
	let seen = 0;
	for (const slideId of doc.slideOrder) {
		const slide = doc.slides[slideId];
		if (!slide) continue;
		collectPaints(slide.background, "fill", (p) => {
			const hex = paintHex(p, tokenColor);
			if (hex) votes.slide.add(hex, 3);
		});
		for (const el of Object.values(slide.elements)) {
			seen++;
			collectPaints(el, "fill", (p, ctx) => {
				const hex = paintHex(p, tokenColor);
				if (hex) votes[ctx].add(hex, 1);
			});
			if (el.type !== "text") continue;
			const font = el.typography.font;
			const fontId = "fontId" in font ? font.fontId : tokenFont(font.token);
			if (!fontId) continue;
			const heading =
				el.typography.size >= 44 ||
				el.text.paragraphs.some(
					(pg) => pg.tag === "h1" || pg.tag === "h2" || pg.tag === "h3",
				);
			// Weighted by text length: a paragraph in the body face outvotes a few mono chips.
			const chars = el.text.paragraphs.reduce(
				(n, pg) => n + pg.runs.reduce((m, r) => m + r.text.length, 0),
				0,
			);
			(heading ? fonts.heading : fonts.body).add(fontId, Math.max(1, chars));
		}
	}
	if (seen === 0) return { ...base, name };

	const background = votes.slide.top() ?? current.colors.background;
	const far = (a: string, b: string, d = 40) => distance(a, b) > d;
	const foreground =
		votes.text.find((c) => contrast(c, background) >= 3) ?? current.colors.foreground;
	// Roles nothing voted for keep the current theme's color while it still fits the new
	// background, else a mix of the new tones.
	const keep = (role: ColorRole, fits: (c: string) => boolean, derived: string) =>
		fits(current.colors[role]) ? current.colors[role] : derived;
	const muted =
		votes.text.find(
			(c) =>
				far(c, foreground) &&
				contrast(c, background) >= 2 &&
				contrast(c, background) < contrast(foreground, background),
		) ?? keep("muted", (c) => contrast(c, background) >= 2, mix(foreground, background, 0.45));
	const accent =
		votes.fill.find((c) => saturation(c) >= 0.25 && far(c, background) && far(c, foreground)) ??
		votes.border.find(
			(c) => saturation(c) >= 0.25 && far(c, background) && far(c, foreground),
		) ??
		votes.text.find((c) => saturation(c) >= 0.25 && far(c, foreground)) ??
		current.colors.accent;
	const accentForeground =
		contrast(foreground, accent) >= contrast("#ffffff", accent) ? foreground : "#ffffff";
	const surface =
		votes.fill.find(
			(c) =>
				saturation(c) < 0.25 &&
				distance(c, background) > 6 &&
				contrast(c, background) < 1.6,
		) ??
		keep("surface", (c) => contrast(c, background) < 1.6, mix(background, foreground, 0.06));
	const border =
		votes.border.find(
			(c) =>
				saturation(c) < 0.3 &&
				contrast(c, background) >= 1.15 &&
				contrast(c, background) < 4,
		) ??
		keep(
			"border",
			(c) => contrast(c, background) >= 1.15 && contrast(c, background) < 4,
			mix(background, foreground, 0.2),
		);
	const colors: Theme["colors"] = {
		background,
		surface,
		foreground,
		muted,
		accent,
		accentForeground,
		border,
	};
	const nextFonts = { ...base.fonts };
	const heading = fonts.heading.top() ?? fonts.body.top();
	const body = fonts.body.top() ?? heading;
	if (heading) nextFonts.heading = heading;
	if (body) nextFonts.body = body;
	const roles = { ...base.roles };
	for (const key of Object.keys(roles) as Array<keyof Theme["roles"]>) {
		const role = roles[key];
		if ("token" in role.font && nextFonts[role.font.token])
			roles[key] = {
				...role,
				font: { token: role.font.token, fallbackFontId: nextFonts[role.font.token]! },
			};
	}
	return themeSchema.parse({
		...base,
		name,
		colors,
		fonts: nextFonts,
		roles,
		background: { kind: "solid", color: { token: "background", fallback: background } },
	});
}

/** Weighted votes for a value, with near-identical colors merged into the first seen. */
class Votes {
	private counts = new Map<string, number>();
	add(value: string, weight: number) {
		let key = value;
		for (const k of this.counts.keys())
			if (k !== value && /^#/.test(value) && distance(k, value) <= 12) {
				key = k;
				break;
			}
		this.counts.set(key, (this.counts.get(key) ?? 0) + weight);
	}
	private sorted() {
		return [...this.counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
	}
	top(): string | undefined {
		return this.sorted()[0];
	}
	find(pick: (value: string) => boolean): string | undefined {
		return this.sorted().find(pick);
	}
}

function collectPaints(
	value: unknown,
	ctx: PaintContext,
	visit: (paint: Paint, ctx: PaintContext) => void,
): void {
	if (isPaint(value)) return visit(value, ctx);
	if (Array.isArray(value)) {
		for (const v of value) collectPaints(v, ctx, visit);
		return;
	}
	if (!value || typeof value !== "object") return;
	for (const [k, v] of Object.entries(value)) {
		// Builds and clips hold effects and keyframe numbers, never paints.
		if (k === "clips" || k === "builds") continue;
		const next: PaintContext =
			k === "typography" || k === "text" || k === "marks"
				? "text"
				: k === "border"
					? "border"
					: k === "fill" || k === "background" || k === "stops"
						? ctx === "text"
							? "text"
							: "fill"
						: ctx;
		collectPaints(v, next, visit);
	}
}

/** The opaque #rrggbb a paint shows: the token's current color, or the literal without alpha. */
function paintHex(p: Paint, tokenColor: (token: string) => string | undefined): string | null {
	if ("token" in p) return tokenColor(p.token) ?? p.fallback.slice(0, 7);
	// Translucent literals are tints of something else, not palette colors.
	return p.value.length === 7 ? p.value : null;
}

const rgb = (hex: string): [number, number, number] => [
	Number.parseInt(hex.slice(1, 3), 16),
	Number.parseInt(hex.slice(3, 5), 16),
	Number.parseInt(hex.slice(5, 7), 16),
];
const hex2 = (n: number) =>
	Math.round(Math.max(0, Math.min(255, n)))
		.toString(16)
		.padStart(2, "0");

function distance(a: string, b: string): number {
	const [r1, g1, b1] = rgb(a);
	const [r2, g2, b2] = rgb(b);
	return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

function saturation(hex: string): number {
	const [r, g, b] = rgb(hex);
	const max = Math.max(r, g, b);
	return max === 0 ? 0 : (max - Math.min(r, g, b)) / max;
}

function luminance(hex: string): number {
	const [r, g, b] = rgb(hex).map((c) => {
		const s = c / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1..21. */
function contrast(a: string, b: string): number {
	const la = luminance(a);
	const lb = luminance(b);
	return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** `amount` of `b` mixed into `a`. */
function mix(a: string, b: string, amount: number): string {
	const [r1, g1, b1] = rgb(a);
	const [r2, g2, b2] = rgb(b);
	return `#${hex2(r1 + (r2 - r1) * amount)}${hex2(g1 + (g2 - g1) * amount)}${hex2(b1 + (b2 - b1) * amount)}`;
}
