import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import {
	CODE_CHANGE_MS,
	CODE_FADE_MS,
	CODE_MOVE_MS,
	CODE_TRANSITION_MS,
	type CodeLanguage,
	type CodeTheme,
	type DeckDocument,
	type Element,
	codeFrames,
	parseLineRanges,
} from "@slides/deck-model";
import type {
	HighlighterCore,
	LanguageRegistration,
	ThemedToken,
	ThemeRegistration,
} from "@shikijs/core";
import { type CodePalette, codePalette } from "./code-palettes";

export { type CodePalette, codePalette };

type CodeElement = Extract<Element, { type: "code" }>;

/** Bundled with the app and embedded in exports, so code renders the same everywhere. */
const CODE_FONT_FAMILY = '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const TAB_SIZE = 4;
const DIM_OPACITY = 0.32;

type GrammarLoader = () => Promise<{ default: LanguageRegistration[] }>;
type ThemeLoader = () => Promise<{ default: ThemeRegistration }>;

/**
 * Dynamic Shiki grammar and theme loaders for every id the document model allows, so an id
 * added there without one here does not compile and grammars/themes load only when used.
 * `text` is plain text and needs no Shiki grammar.
 */
const GRAMMAR_LOADERS = {
	text: null,
	c: () => import("@shikijs/langs/c"),
	cpp: () => import("@shikijs/langs/cpp"),
	csharp: () => import("@shikijs/langs/csharp"),
	css: () => import("@shikijs/langs/css"),
	diff: () => import("@shikijs/langs/diff"),
	dockerfile: () => import("@shikijs/langs/docker"),
	go: () => import("@shikijs/langs/go"),
	graphql: () => import("@shikijs/langs/graphql"),
	html: () => import("@shikijs/langs/html"),
	java: () => import("@shikijs/langs/java"),
	javascript: () => import("@shikijs/langs/javascript"),
	json: () => import("@shikijs/langs/json"),
	jsx: () => import("@shikijs/langs/jsx"),
	kotlin: () => import("@shikijs/langs/kotlin"),
	markdown: () => import("@shikijs/langs/markdown"),
	php: () => import("@shikijs/langs/php"),
	python: () => import("@shikijs/langs/python"),
	ruby: () => import("@shikijs/langs/ruby"),
	rust: () => import("@shikijs/langs/rust"),
	shellscript: () => import("@shikijs/langs/shellscript"),
	sql: () => import("@shikijs/langs/sql"),
	swift: () => import("@shikijs/langs/swift"),
	toml: () => import("@shikijs/langs/toml"),
	tsx: () => import("@shikijs/langs/tsx"),
	typescript: () => import("@shikijs/langs/typescript"),
	yaml: () => import("@shikijs/langs/yaml"),
} satisfies Record<CodeLanguage, GrammarLoader | null>;

const THEME_LOADERS = {
	"catppuccin-latte": () => import("@shikijs/themes/catppuccin-latte"),
	"catppuccin-mocha": () => import("@shikijs/themes/catppuccin-mocha"),
	dracula: () => import("@shikijs/themes/dracula"),
	"github-dark": () => import("@shikijs/themes/github-dark"),
	"github-light": () => import("@shikijs/themes/github-light"),
	monokai: () => import("@shikijs/themes/monokai"),
	"night-owl": () => import("@shikijs/themes/night-owl"),
	nord: () => import("@shikijs/themes/nord"),
	"one-dark-pro": () => import("@shikijs/themes/one-dark-pro"),
	"one-light": () => import("@shikijs/themes/one-light"),
	"rose-pine-dawn": () => import("@shikijs/themes/rose-pine-dawn"),
	"solarized-light": () => import("@shikijs/themes/solarized-light"),
	"tokyo-night": () => import("@shikijs/themes/tokyo-night"),
	"vitesse-dark": () => import("@shikijs/themes/vitesse-dark"),
	"vitesse-light": () => import("@shikijs/themes/vitesse-light"),
} satisfies Record<CodeTheme, ThemeLoader>;

let highlighter: HighlighterCore | undefined;
let corePromise: Promise<HighlighterCore> | undefined;
const loadedLangs = new Set<CodeLanguage>(["text"]);
const loadedThemes = new Set<CodeTheme>();
const pendingLoads = new Map<string, Promise<void>>();

function ensureCore(): Promise<HighlighterCore> {
	if (highlighter) return Promise.resolve(highlighter);
	corePromise ??= Promise.all([import("@shikijs/core"), import("@shikijs/engine-javascript")])
		.then(([core, engine]) => {
			highlighter ??= core.createHighlighterCoreSync({
				engine: engine.createJavaScriptRegexEngine({ forgiving: true }),
				langs: [],
				themes: [],
			});
			return highlighter;
		})
		.catch((err) => {
			corePromise = undefined;
			throw err;
		});
	return corePromise;
}

function isSyntaxReady(language: CodeLanguage, theme: CodeTheme): boolean {
	return (
		language === "text" ||
		(highlighter !== undefined && loadedLangs.has(language) && loadedThemes.has(theme))
	);
}

/**
 * Loads the Shiki core plus only the requested languages and themes into the shared
 * synchronous highlighter. Safe to call concurrently; already-loaded entries are a no-op.
 */
export async function preloadCodeSyntax(
	languages: Iterable<CodeLanguage>,
	themes: Iterable<CodeTheme>,
): Promise<void> {
	const neededLangs = [...new Set(languages)].filter(
		(lang) => lang !== "text" && !loadedLangs.has(lang),
	);
	const neededThemes = [...new Set(themes)].filter((theme) => !loadedThemes.has(theme));
	if (neededLangs.length === 0 && neededThemes.length === 0) return;

	const core = await ensureCore();
	const tasks: Promise<void>[] = [];

	for (const lang of neededLangs) {
		const key = `lang:${lang}`;
		let task = pendingLoads.get(key);
		if (!task) {
			const loader = GRAMMAR_LOADERS[lang];
			task = (async () => {
				if (loader) {
					const mod = await loader();
					core.loadLanguageSync(mod.default);
				}
				loadedLangs.add(lang);
			})().finally(() => {
				pendingLoads.delete(key);
			});
			pendingLoads.set(key, task);
		}
		tasks.push(task);
	}

	for (const theme of neededThemes) {
		const key = `theme:${theme}`;
		let task = pendingLoads.get(key);
		if (!task) {
			task = (async () => {
				const mod = await THEME_LOADERS[theme]();
				core.loadThemeSync(mod.default);
				loadedThemes.add(theme);
			})().finally(() => {
				pendingLoads.delete(key);
			});
			pendingLoads.set(key, task);
		}
		tasks.push(task);
	}

	await Promise.all(tasks);
}

/**
 * Preloads the Shiki grammars and themes used by code elements on the given slides (or the
 * whole deck when `slideIds` is omitted). Returns immediately when no code blocks are present.
 */
export async function preloadDeckCodeSyntax(
	doc: Pick<DeckDocument, "slides">,
	slideIds?: Iterable<string>,
): Promise<void> {
	const langs = new Set<CodeLanguage>();
	const themes = new Set<CodeTheme>();
	const ids = slideIds ?? Object.keys(doc.slides);
	for (const id of ids) {
		const slide = doc.slides[id];
		if (!slide) continue;
		for (const el of Object.values(slide.elements)) {
			if (el.type !== "code") continue;
			if (el.language !== "text") {
				langs.add(el.language);
				themes.add(el.theme);
			}
		}
	}
	if (langs.size === 0) return;
	await preloadCodeSyntax(langs, themes);
}

const tokenCache = new Map<string, ThemedToken[][]>();
const TOKEN_CACHE_SIZE = 64;

function plainLines(code: string): ThemedToken[][] {
	return code.split("\n").map((content) => [{ content, offset: 0 }]);
}

/** Highlighted lines (most recently used kept), falling back to plain lines while loading or on grammar errors. */
export function codeLines(code: string, language: CodeLanguage, theme: CodeTheme): ThemedToken[][] {
	if (language === "text") return plainLines(code);
	if (!isSyntaxReady(language, theme)) return plainLines(code);
	const key = `${language}\u0000${theme}\u0000${code}`;
	const hit = tokenCache.get(key);
	if (hit) {
		tokenCache.delete(key);
		tokenCache.set(key, hit);
		return hit;
	}
	let lines: ThemedToken[][];
	try {
		lines = highlighter!.codeToTokensBase(code, {
			lang: language,
			theme,
		});
	} catch {
		lines = plainLines(code);
	}
	tokenCache.set(key, lines);
	if (tokenCache.size > TOKEN_CACHE_SIZE) tokenCache.delete(tokenCache.keys().next().value!);
	return lines;
}

/** The frame (`codeFrames`) to draw: clamped into range, 0 when the caller does not say. */
function codeStepIndex(el: CodeElement, step: number | undefined): number {
	return Math.min(Math.max(0, Math.floor(step ?? 0)), codeFrames(el).length - 1);
}

export function CodeBlock({
	element: el,
	step,
	base,
	data,
}: {
	element: CodeElement;
	step: number | undefined;
	base: CSSProperties;
	data: Record<string, string>;
}): ReactNode {
	const syntaxReady = isSyntaxReady(el.language, el.theme);
	const [, setSyntaxTick] = useState(0);
	useEffect(() => {
		if (syntaxReady) return;
		let cancelled = false;
		void preloadCodeSyntax([el.language], [el.theme])
			.then(() => {
				if (!cancelled) setSyntaxTick((n) => n + 1);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [syntaxReady, el.language, el.theme]);
	const palette = codePalette(el.theme);
	const frames = codeFrames(el);
	const index = codeStepIndex(el, step);
	const frame = frames[index]!;
	// A change animates only when playback moves one frame forward: the first render, Back
	// and jumps show the frame at rest, as do exports and captures.
	// The latch drops when the animation is over or the frame's code is edited, so a later
	// render at the same frame never replays it and the removed lines leave the DOM.
	const [seen, setSeen] = useState({ index, code: frame.code, forward: false });
	if (seen.index !== index || seen.code !== frame.code)
		setSeen({
			index,
			code: frame.code,
			forward: index === seen.index + 1 && frame.change !== undefined,
		});
	const animating = seen.index === index && seen.code === frame.code && seen.forward;
	useEffect(() => {
		if (!animating) return;
		const timer = setTimeout(
			() => setSeen((s) => (s.forward ? { ...s, forward: false } : s)),
			CODE_CHANGE_MS + 50,
		);
		return () => clearTimeout(timer);
	}, [animating, index]);
	const change = animating ? frame.change : undefined;

	const lines = codeLines(frame.code, el.language, el.theme);
	const emphasized = parseLineRanges(frame.highlight, lines.length);
	const focus = emphasized.size > 0;
	const lineHeightPx = el.fontSize * el.lineHeight;
	const { top, right, bottom, left } = el.padding;
	const longest = el.steps.length ? Math.max(...frames.map((f) => f.keys.length)) : lines.length;
	const gutter = el.lineNumbers ? String(longest).length : 0;
	const transition = `opacity ${CODE_TRANSITION_MS}ms ease, background-color ${CODE_TRANSITION_MS}ms ease, box-shadow ${CODE_TRANSITION_MS}ms ease`;

	// When the code is taller than the frame, slide the emphasized or changed lines into view.
	let offset = 0;
	const target = frame.change
		? {
				first: frame.change.start + 1,
				last: frame.change.start + Math.max(1, frame.change.inserted),
			}
		: focus
			? { first: Math.min(...emphasized), last: Math.max(...emphasized) }
			: undefined;
	if (target && el.placement.kind === "absolute") {
		const viewport = el.placement.frame.height - top - bottom;
		const content = lines.length * lineHeightPx;
		if (content > viewport) {
			const { first, last } = target;
			const center = ((first - 1 + last) / 2) * lineHeightPx;
			const span = (last - first + 1) * lineHeightPx;
			const y = span > viewport ? (first - 1) * lineHeightPx : center - viewport / 2;
			// Whole lines, so no half-cut line sits at the top edge.
			offset = Math.min(
				Math.max(0, Math.round(y / lineHeightPx) * lineHeightPx),
				content - viewport,
			);
		}
	}

	const gutterCell = (n: number, on: boolean) =>
		gutter ? (
			<span
				aria-hidden
				style={{
					flexShrink: 0,
					width: `${gutter}ch`,
					marginRight: "1.5ch",
					textAlign: "right",
					color: on ? palette.foreground : palette.lineNumber,
					userSelect: "none",
				}}
			>
				{n}
			</span>
		) : null;

	// The lines this change removed stay mounted (same keys as in the previous frame) so
	// they can fade and collapse; the lines it added grow into the gap and fade in.
	const fadeOut = change?.removed ? CODE_FADE_MS : 0;
	const ghosts: ReactNode[] = [];
	if (change?.removed) {
		const previous = frames[index - 1]!;
		const previousLines = codeLines(previous.code, el.language, el.theme);
		for (let i = change.start; i < change.start + change.removed; i++)
			ghosts.push(
				<div
					key={previous.keys[i]}
					data-code-line={i + 1}
					data-code-removed=""
					aria-hidden
					style={{
						display: "flex",
						height: 0,
						overflow: "hidden",
						paddingLeft: left,
						paddingRight: right,
						opacity: 0,
						backgroundColor: "transparent",
						boxShadow: "inset 0 0 0 transparent",
						transition: `opacity ${CODE_FADE_MS}ms ease-in, height ${CODE_MOVE_MS}ms ease-in-out ${CODE_FADE_MS}ms`,
					}}
				>
					{gutterCell(i + 1, false)}
					<span>
						<LineTokens
							tokens={previousLines[i] ?? []}
							whitespace={el.whitespace}
							palette={palette}
						/>
					</span>
				</div>,
			);
	}

	// One flat keyed list: a removed line must stay the same node it was as a normal line.
	const rows: ReactNode[] = [];
	lines.forEach((tokens, i) => {
		const n = i + 1;
		const on = focus && emphasized.has(n);
		const changed = frame.changed.has(frame.keys[i]!);
		const entering =
			change !== undefined && i >= change.start && i < change.start + change.inserted;
		if (change && i === change.start) rows.push(...ghosts);
		rows.push(
			<div
				key={frame.keys[i]}
				data-code-line={n}
				data-emphasized={on ? "" : undefined}
				data-code-changed={changed ? "" : undefined}
				style={{
					display: "flex",
					height: lineHeightPx,
					overflow: entering ? "hidden" : undefined,
					paddingLeft: left,
					paddingRight: right,
					opacity: focus && !on ? DIM_OPACITY : 1,
					backgroundColor: on
						? palette.highlight
						: changed
							? palette.changed
							: "transparent",
					boxShadow: on ? `inset 6px 0 0 ${palette.accent}` : "inset 0 0 0 transparent",
					transition,
					animation: entering
						? `slider-code-grow ${CODE_MOVE_MS}ms ease-in-out ${fadeOut}ms backwards, slider-code-fade ${CODE_FADE_MS}ms ease-out ${fadeOut + CODE_MOVE_MS}ms backwards`
						: undefined,
				}}
			>
				{gutterCell(n, on)}
				<span>
					<LineTokens tokens={tokens} whitespace={el.whitespace} palette={palette} />
				</span>
			</div>,
		);
	});
	// A change at the very end has no line to sit before.
	if (change && change.start >= lines.length) rows.push(...ghosts);

	return (
		<div
			{...data}
			data-code-step={index}
			style={{
				...base,
				background: base.background ?? palette.background,
				overflow: "hidden",
				padding: `${top}px 0 ${bottom}px 0`,
				fontFamily: CODE_FONT_FAMILY,
				fontSize: el.fontSize,
				lineHeight: el.lineHeight,
				color: palette.foreground,
				whiteSpace: "pre",
				tabSize: TAB_SIZE,
				textAlign: "left",
				fontVariantLigatures: "none",
			}}
		>
			{/* Clips at the padding, so scrolled lines never show in it. */}
			<div style={{ height: "100%", overflow: "hidden" }}>
				<div
					data-code-scroll=""
					style={{
						transform: offset ? `translateY(${-offset}px)` : undefined,
						transition: `transform ${CODE_TRANSITION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`,
					}}
				>
					{rows}
				</div>
			</div>
		</div>
	);
}

function LineTokens({
	tokens,
	whitespace,
	palette,
}: {
	tokens: ThemedToken[];
	whitespace: boolean;
	palette: CodePalette;
}): ReactNode {
	let column = 0;
	return tokens.map((t, i) => {
		const style = tokenStyle(t);
		if (!whitespace)
			return (
				<span key={i} style={style}>
					{t.content}
				</span>
			);
		const parts: ReactNode[] = [];
		for (const [j, part] of t.content.split(/( +|\t)/).entries()) {
			if (!part) continue;
			if (part === "\t") {
				const width = TAB_SIZE - (column % TAB_SIZE);
				parts.push(
					<span key={j} style={{ color: palette.whitespace }}>
						{"→".padEnd(width, " ")}
					</span>,
				);
				column += width;
			} else if (part[0] === " ") {
				parts.push(
					<span key={j} style={{ color: palette.whitespace }}>
						{"·".repeat(part.length)}
					</span>,
				);
				column += part.length;
			} else {
				parts.push(part);
				column += part.length;
			}
		}
		return (
			<span key={i} style={style}>
				{parts}
			</span>
		);
	});
}

function tokenStyle(t: ThemedToken): CSSProperties | undefined {
	if (!t.color && !t.fontStyle) return undefined;
	const style: CSSProperties = { color: t.color };
	const fs = t.fontStyle ?? 0;
	if (fs > 0) {
		if (fs & 1) style.fontStyle = "italic";
		if (fs & 2) style.fontWeight = 600;
		const deco = [fs & 4 ? "underline" : "", fs & 8 ? "line-through" : ""].filter(Boolean);
		if (deco.length) style.textDecoration = deco.join(" ");
	}
	return style;
}
