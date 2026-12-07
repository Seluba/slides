import {
	type DeckDocument,
	type DeckOp,
	type Theme,
	THEME_PRESETS,
	availableFonts,
	elementChanges,
	fill,
	insets,
	slideMetadataChanges,
	theme as themeSchema,
	themeColors,
	themeFromDeck,
	typographyRole,
} from "@slides/deck-model";
import { z } from "zod";
import { StoreError } from "./errors";

export { themeFromDeck };

/** Ported from slider's `services/themes.ts` (BASE_LAYER §6 & §16.6). */
export const themeSource = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("current") }),
	z.strictObject({ kind: z.literal("deck") }),
	z.strictObject({ kind: z.literal("preset"), id: z.string().min(1).max(64) }),
	z.strictObject({ kind: z.literal("design"), id: z.uuid() }),
]);
export type ThemeSource = z.infer<typeof themeSource>;

const rolePatch = typographyRole.partial();
export const themePatch = z.strictObject({
	name: z.string().min(1).max(120).optional(),
	colors: themeColors.partial().optional(),
	fonts: z.record(z.string().min(1).max(64), z.string().min(1).max(64)).optional(),
	roles: z
		.strictObject({
			h1: rolePatch.optional(),
			h2: rolePatch.optional(),
			h3: rolePatch.optional(),
			body: rolePatch.optional(),
			caption: rolePatch.optional(),
		})
		.optional(),
	spacing: z
		.strictObject({ padding: insets.optional(), gap: z.number().min(0).max(512).optional() })
		.optional(),
	background: fill.optional(),
});
export type ThemePatch = z.infer<typeof themePatch>;

export function resolveThemeSource(doc: DeckDocument, source: ThemeSource): Theme {
	if (source.kind === "current") return structuredClone(doc.theme);
	if (source.kind === "deck") return themeFromDeck(doc);
	if (source.kind === "preset") {
		const preset = THEME_PRESETS[source.id];
		if (!preset)
			throw new StoreError(
				"NOT_FOUND",
				`unknown preset ${source.id}; presets: ${Object.keys(THEME_PRESETS).join(", ")}`,
			);
		return structuredClone(preset);
	}
	throw new StoreError(
		"UNAVAILABLE",
		`saved design library is not enabled in local slides (source design ${source.id})`,
	);
}

export function applyThemePatch(base: Theme, patch: ThemePatch | undefined): Theme {
	if (!patch) return base;
	const roles = { ...base.roles };
	for (const [k, v] of Object.entries(patch.roles ?? {}))
		if (v) roles[k as keyof Theme["roles"]] = { ...roles[k as keyof Theme["roles"]], ...v };
	const result = themeSchema.safeParse({
		...base,
		name: patch.name ?? base.name,
		colors: { ...base.colors, ...patch.colors },
		fonts: { ...base.fonts, ...patch.fonts },
		roles,
		spacing: { ...base.spacing, ...patch.spacing },
		background: patch.background ?? base.background,
	});
	if (!result.success)
		throw new StoreError("VALIDATION", "theme is invalid", { issues: result.error.issues });
	return result.data;
}

export function assertThemeFonts(doc: DeckDocument, t: Theme): void {
	const faces = new Set(availableFonts(doc).map((f) => f.fontId));
	const missing = Object.entries(t.fonts).filter(([, id]) => !faces.has(id));
	if (missing.length)
		throw new StoreError(
			"VALIDATION",
			`theme fonts ${missing.map(([k, id]) => `${k}→${id}`).join(", ")} are not available in this deck; available fontIds: ${[...faces].join(", ")}`,
		);
}

export function resolveDeckTheme(
	doc: DeckDocument,
	source: ThemeSource,
	changes?: ThemePatch,
): Theme {
	const next = applyThemePatch(resolveThemeSource(doc, source), changes);
	assertThemeFonts(doc, next);
	return next;
}

type ColorRole = keyof Theme["colors"];
type PaintContext = "text" | "fill" | "border";

const ROLE_PRIORITY: Record<PaintContext, ColorRole[]> = {
	text: ["foreground", "muted", "accent", "accentForeground", "background", "surface", "border"],
	fill: ["background", "surface", "accent", "border", "muted", "foreground", "accentForeground"],
	border: [
		"border",
		"muted",
		"accent",
		"foreground",
		"surface",
		"background",
		"accentForeground",
	],
};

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

function remapPaint(p: Paint, ctx: PaintContext, from: Theme, to: Theme): Paint {
	const toColors = to.colors as Record<string, string>;
	if ("token" in p) {
		const next = toColors[p.token];
		return next && next !== p.fallback ? { token: p.token, fallback: next } : p;
	}
	const rgb = p.value.slice(0, 7);
	const alpha = p.value.slice(7);
	const role = ROLE_PRIORITY[ctx].find((r) => from.colors[r] === rgb);
	if (!role) return p;
	return alpha ? { value: to.colors[role] + alpha } : { token: role, fallback: to.colors[role] };
}

function remapDeep<T>(value: T, ctx: PaintContext, from: Theme, to: Theme): T {
	if (isPaint(value)) return remapPaint(value, ctx, from, to) as T;
	if (Array.isArray(value)) return value.map((v) => remapDeep(v, ctx, from, to)) as T;
	if (!value || typeof value !== "object") return value;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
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
		out[k] = remapDeep(v, next, from, to);
	}
	return out as T;
}

export function swapColorOps(
	doc: DeckDocument,
	from: Theme,
	to: Theme,
): { ops: DeckOp[]; elements: number; slides: number; skipped: number } {
	const ops: DeckOp[] = [];
	let elements = 0;
	let skipped = 0;
	const touched = new Set<string>();
	for (const slideId of doc.slideOrder) {
		const slide = doc.slides[slideId]!;
		for (const el of Object.values(slide.elements)) {
			const next = remapDeep(el, "fill", from, to) as typeof el;
			const changes: Record<string, unknown> = { type: el.type };
			for (const key of Object.keys(el) as Array<keyof typeof el>)
				if (JSON.stringify(el[key]) !== JSON.stringify(next[key])) changes[key] = next[key];
			if (Object.keys(changes).length === 1) continue;
			const parsed = elementChanges.safeParse(changes);
			if (!parsed.success) {
				skipped++;
				continue;
			}
			ops.push({ type: "element.set", slideId, elementId: el.id, changes: parsed.data });
			elements++;
			touched.add(slideId);
		}
		const meta: Record<string, unknown> = {};
		const bg = remapDeep(slide.background, "fill", from, to);
		if (JSON.stringify(bg) !== JSON.stringify(slide.background)) meta.background = bg;
		if (slide.backgroundImage) {
			const img = remapDeep(slide.backgroundImage, "fill", from, to);
			if (JSON.stringify(img) !== JSON.stringify(slide.backgroundImage))
				meta.backgroundImage = img;
		}
		if (Object.keys(meta).length) {
			ops.push({ type: "slide.set", slideId, changes: slideMetadataChanges.parse(meta) });
			touched.add(slideId);
		}
	}
	return { ops, elements, slides: touched.size, skipped };
}
