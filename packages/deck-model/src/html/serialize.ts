import {
	type Clip,
	type DeckDocument,
	type Element,
	type Paragraph,
	type RichText,
	type Slide,
	type VideoSource,
} from "../document";
import {
	type Border,
	type Fill,
	type FontChoice,
	type Insets,
	type Layout,
	type PaintColor,
	type Placement,
	type Style,
	type Typography,
} from "../primitives";
import { fontFamilyOf, resolveFontId } from "../fonts";
import { resolveColor } from "../themes";
import { fillToCss, px, serializeDeclarations } from "./css";
import { HTML_DEFAULTS, HTML_FORMAT } from "./format";

/**
 * slider-html/1 serializer (§3.6): pure, deterministic, stable attribute order,
 * canonical units, escaped text. One <section> per slide, one final <aside> with notes.
 */

function escapeText(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
export function escapeAttr(s: string): string {
	return escapeText(s).replace(/"/g, "&quot;");
}

export interface SerializeOptions {
	/** Resolve theme tokens to literals for the inline CSS (bindings travel in data-bindings). */
	doc: DeckDocument;
}

export function serializeSlide(slide: Slide, options: SerializeOptions): string {
	const r = makeResolver(options.doc);
	const attrs: Array<[string, string | undefined]> = [
		["id", slide.id],
		["data-slider-format", HTML_FORMAT],
		["data-transition", slide.transition.kind === "none" ? undefined : slide.transition.kind],
		[
			"data-transition-ms",
			slide.transition.kind === "none" ? undefined : String(slide.transition.durationMs),
		],
		[
			"data-background-image",
			slide.backgroundImage ? JSON.stringify(slide.backgroundImage) : undefined,
		],
		["data-bindings", bindingsAttr([["background", fillBinding(slide.background)]])],
		[
			"style",
			serializeDeclarations([
				["background", fillToCss(slide.background, r.color)],
				...layoutDecls(slide.layout),
				["padding", insetsCss(slide.padding)],
			]),
		],
	];
	const children = slide.rootIds.map((id) => serializeElement(slide, id, r, 1)).join("");
	return `<section${attrString(attrs)}>${children}\n  <aside>${escapeText(slide.notes)}</aside>\n</section>`;
}

type Resolver = {
	color: (c: PaintColor) => string;
	font: (f: FontChoice) => string;
	fontId: (f: FontChoice) => string;
};

function makeResolver(doc: DeckDocument): Resolver {
	return {
		color: (c) => resolveColor(doc.theme, c),
		font: (f) => fontFamilyOf(doc, resolveFontId(doc, f)),
		fontId: (f) => resolveFontId(doc, f),
	};
}

const BOOLEAN_ATTRS = new Set([
	"data-text",
	"data-group",
	"data-svg",
	"data-line-numbers",
	"data-whitespace",
]);

function attrString(attrs: Array<[string, string | undefined]>): string {
	return attrs
		.filter(
			(a): a is [string, string] =>
				a[1] !== undefined && (a[1] !== "" || BOOLEAN_ATTRS.has(a[0])),
		)
		.map(([k, v]) => (BOOLEAN_ATTRS.has(k) && v === "" ? ` ${k}` : ` ${k}="${escapeAttr(v)}"`))
		.join("");
}

function insetsCss(i: Insets): string {
	if (i.top === i.right && i.right === i.bottom && i.bottom === i.left) return px(i.top);
	return `${px(i.top)} ${px(i.right)} ${px(i.bottom)} ${px(i.left)}`;
}

function layoutDecls(layout: Layout): Array<[string, string | undefined]> {
	switch (layout.kind) {
		case "free":
			// The parser defaults a missing display to flex; block is how free layout reads back.
			return [["display", "block"]];
		case "flex":
			return [
				["display", "flex"],
				["flex-direction", layout.direction],
				["gap", px(layout.gap)],
				["align-items", alignCss(layout.align)],
				["justify-content", justifyCss(layout.justify)],
			];
		case "grid":
			return [
				["display", "grid"],
				[
					"grid-template-columns",
					layout.columns.map((t) => `${t.value}${t.unit}`).join(" "),
				],
				["grid-template-rows", layout.rows.map((t) => `${t.value}${t.unit}`).join(" ")],
				["gap", px(layout.gap)],
				["align-items", alignCss(layout.align)],
				["justify-content", justifyCss(layout.justify)],
			];
	}
}
const alignCss = (a: string) => (a === "start" ? "flex-start" : a === "end" ? "flex-end" : a);
const justifyCss = (j: string) => (j === "start" ? "flex-start" : j === "end" ? "flex-end" : j);

function placementDecls(p: Placement): Array<[string, string | undefined]> {
	if (p.kind === "absolute") {
		return [
			["position", "absolute"],
			["left", px(p.frame.x)],
			["top", px(p.frame.y)],
			["width", px(p.frame.width)],
			["height", px(p.frame.height)],
			["transform", p.frame.rotation ? `rotate(${p.frame.rotation}deg)` : undefined],
		];
	}
	return [
		["position", "relative"],
		["width", p.width === "auto" ? undefined : px(p.width)],
		["height", p.height === "auto" ? undefined : px(p.height)],
		["flex-grow", p.grow ? "1" : undefined],
	];
}

function styleDecls(
	s: Style,
	r: Resolver,
	opts: { fillAsBackground: boolean },
): Array<[string, string | undefined]> {
	const out: Array<[string, string | undefined]> = [];
	if (opts.fillAsBackground) out.push(["background", fillToCss(s.fill, r.color)]);
	if (s.border) out.push(["border", borderCss(s.border, r)]);
	const { topLeft, topRight, bottomRight, bottomLeft } = s.radius;
	if (topLeft || topRight || bottomRight || bottomLeft) {
		out.push([
			"border-radius",
			topLeft === topRight && topRight === bottomRight && bottomRight === bottomLeft
				? px(topLeft)
				: `${px(topLeft)} ${px(topRight)} ${px(bottomRight)} ${px(bottomLeft)}`,
		]);
	}
	if (s.opacity !== 1) out.push(["opacity", String(s.opacity)]);
	if (s.shadows.length)
		out.push([
			"box-shadow",
			s.shadows
				.map(
					(sh) =>
						`${sh.inset ? "inset " : ""}${px(sh.x)} ${px(sh.y)} ${px(sh.blur)} ${px(sh.spread)} ${r.color(sh.color)}`,
				)
				.join(","),
		]);
	if (s.blur) out.push(["filter", `blur(${px(s.blur)})`]);
	if (s.backdropBlur) out.push(["backdrop-filter", `blur(${px(s.backdropBlur)})`]);
	if (s.blendMode !== "normal") out.push(["mix-blend-mode", s.blendMode]);
	return out;
}

const borderCss = (b: Border, r: Resolver) => `${px(b.width)} ${b.style} ${r.color(b.color)}`;

function typographyDecls(t: Typography, r: Resolver): Array<[string, string | undefined]> {
	return [
		["font-family", r.font(t.font)],
		["font-size", px(t.size)],
		["font-weight", String(t.weight)],
		["font-style", t.italic ? "italic" : undefined],
		["color", r.color(t.color)],
		["line-height", String(t.lineHeight)],
		["letter-spacing", t.letterSpacing ? px(t.letterSpacing) : undefined],
		["text-align", t.align === "left" ? undefined : t.align],
		["text-transform", t.textTransform === "none" ? undefined : t.textTransform],
	];
}

function commonAttrs(el: Element): Array<[string, string | undefined]> {
	const builds = (phase: "in" | "out") => el.builds.find((b) => b.phase === phase);
	const bi = builds("in");
	const bo = builds("out");
	const buildAttr = (b: typeof bi) =>
		b ? `${b.effect}${b.order !== 1 ? ` ${b.order}` : ""}${b.auto ? " auto" : ""}` : undefined;
	const durationAttr = (b: typeof bi) =>
		b && b.durationMs !== HTML_DEFAULTS.buildDurationMs ? String(b.durationMs) : undefined;
	return [
		["data-id", el.id],
		["data-name", el.name || undefined],
		["data-locked", el.locked ? "true" : undefined],
		["data-motion-key", el.motionKey],
		["data-build-in", buildAttr(bi)],
		["data-build-in-ms", durationAttr(bi)],
		["data-build-in-delay-ms", bi && bi.delayMs ? String(bi.delayMs) : undefined],
		["data-build-out", buildAttr(bo)],
		["data-build-out-ms", durationAttr(bo)],
		["data-build-out-delay-ms", bo && bo.delayMs ? String(bo.delayMs) : undefined],
		["data-clips", clipsAttr(el.clips)],
		["data-bindings", bindingsAttr(elementBindings(el))],
	];
}

/**
 * `data-clips` JSON with keys in schema order, so the bytes depend only on the values and
 * serialize∘parse∘serialize is stable; omitted when there are no clips.
 */
function clipsAttr(clips: Clip[]): string | undefined {
	if (!clips.length) return undefined;
	return JSON.stringify(
		clips.map((c) => ({
			order: c.order,
			auto: c.auto,
			name: c.name,
			tracks: c.tracks.map((t) => ({
				property: t.property,
				keyframes: t.keyframes.map((k) => ({
					id: k.id,
					timeMs: k.timeMs,
					value: k.value,
					easing: k.easing,
				})),
			})),
		})),
	);
}

/** A theme-token binding as `data-bindings` carries it (lossless extension). */
type Binding = { token: string; fallback: string };
type BindingEntry = [path: string, binding: Binding | undefined];

const paintBinding = (c: PaintColor | undefined): Binding | undefined =>
	c && "token" in c ? { token: c.token, fallback: c.fallback } : undefined;
const fillBinding = (f: Fill): Binding | undefined =>
	f.kind === "solid" ? paintBinding(f.color) : undefined;
const fontBinding = (f: FontChoice): Binding | undefined =>
	"token" in f ? { token: f.token, fallback: f.fallbackFontId } : undefined;

/** `data-bindings` JSON of the bindings present, keys in the order given; omitted when none. */
function bindingsAttr(entries: BindingEntry[]): string | undefined {
	const present = entries.filter(([, binding]) => binding);
	return present.length ? JSON.stringify(Object.fromEntries(present)) : undefined;
}

function elementBindings(el: Element): BindingEntry[] {
	return [
		["style.fill.color", fillBinding(el.style.fill)],
		["style.border.color", paintBinding(el.style.border?.color)],
		...(el.type === "text" ? typographyBindings(el.typography) : []),
	];
}

const typographyBindings = (t: Typography): BindingEntry[] => [
	["typography.color", paintBinding(t.color)],
	["typography.font", fontBinding(t.font)],
];

function visibilityDecl(el: Element): [string, string | undefined] {
	return ["display", el.visible ? undefined : "none"];
}

function serializeElement(slide: Slide, id: string, r: Resolver, depth: number): string {
	const el = slide.elements[id];
	if (!el) return "";
	const nl = `\n${"  ".repeat(depth)}`;
	const hidden = el.visible
		? []
		: ([
				["data-layout", el.type === "container" ? JSON.stringify(el.layout) : undefined],
			] as Array<[string, string | undefined]>);
	switch (el.type) {
		case "text": {
			const style = serializeDeclarations([
				...placementDecls(el.placement),
				...styleDecls(el.style, r, { fillAsBackground: true }),
				["padding", insetsNonZero(el.padding)],
				...typographyDecls(el.typography, r),
				visibilityDecl(el),
			]);
			const attrs: Array<[string, string | undefined]> = [
				...commonAttrs(el),
				["data-text", ""],
				["data-fit", el.fit === "grow" ? "grow" : undefined],
				["style", style],
			];
			return `${nl}<div${attrString(attrs)}>${serializeRichText(el.text, r, depth + 1)}${nl}</div>`;
		}
		case "container": {
			const style = serializeDeclarations([
				...placementDecls(el.placement),
				...layoutDecls(el.layout),
				...styleDecls(el.style, r, { fillAsBackground: true }),
				["padding", insetsNonZero(el.padding)],
				visibilityDecl(el),
			]);
			const attrs: Array<[string, string | undefined]> = [
				...commonAttrs(el),
				...hidden,
				["style", style],
			];
			return `${nl}<div${attrString(attrs)}>${el.childIds.map((c) => serializeElement(slide, c, r, depth + 1)).join("")}${nl}</div>`;
		}
		case "group": {
			const style = serializeDeclarations([
				...placementDecls(el.placement),
				["position", "absolute"],
				...styleDecls(el.style, r, { fillAsBackground: true }),
				visibilityDecl(el),
			]);
			const attrs: Array<[string, string | undefined]> = [
				...commonAttrs(el),
				["data-group", ""],
				["style", style],
			];
			return `${nl}<div${attrString(attrs)}>${el.childIds.map((c) => serializeElement(slide, c, r, depth + 1)).join("")}${nl}</div>`;
		}
		case "shape": {
			const style = serializeDeclarations([
				...placementDecls(el.placement),
				...styleDecls(el.style, r, { fillAsBackground: true }),
				visibilityDecl(el),
			]);
			return `${nl}<x-shape${attrString([...commonAttrs(el), ["kind", el.shape], ["style", style]])}></x-shape>`;
		}
		case "connector": {
			const style = serializeDeclarations([
				...placementDecls(el.placement),
				...styleDecls(el.style, r, { fillAsBackground: false }),
				visibilityDecl(el),
			]);
			const attrs: Array<[string, string | undefined]> = [
				...commonAttrs(el),
				["x1", String(el.x1)],
				["y1", String(el.y1)],
				["x2", String(el.x2)],
				["y2", String(el.y2)],
				["route", el.route],
				["head-start", el.headStart],
				["head-end", el.headEnd],
				["sketch", el.sketch],
				["style", style],
			];
			return `${nl}<x-connector${attrString(attrs)}></x-connector>`;
		}
		case "icon": {
			const style = serializeDeclarations([
				...placementDecls(el.placement),
				[
					"color",
					el.style.fill.kind === "solid" ? r.color(el.style.fill.color) : undefined,
				],
				...styleDecls(el.style, r, { fillAsBackground: false }),
				visibilityDecl(el),
			]);
			return `${nl}<x-icon${attrString([...commonAttrs(el), ["name", el.iconName], ["stroke-width", String(el.strokeWidth)], ["style", style]])}></x-icon>`;
		}
		case "image": {
			const style = serializeDeclarations([
				...placementDecls(el.placement),
				...styleDecls(el.style, r, { fillAsBackground: true }),
				["object-fit", el.fit],
				visibilityDecl(el),
			]);
			return `${nl}<img${attrString([...commonAttrs(el), ["src", `asset:${el.assetId}`], ["alt", el.alt], ["data-focal-point", `${el.focalPoint.x} ${el.focalPoint.y}`], ["style", style]])}>`;
		}
		case "svg": {
			const style = serializeDeclarations([
				...placementDecls(el.placement),
				...styleDecls(el.style, r, { fillAsBackground: true }),
				visibilityDecl(el),
			]);
			return `${nl}<img${attrString([...commonAttrs(el), ["src", `asset:${el.assetId}`], ["alt", el.alt], ["data-svg", ""], ["data-view-box", el.viewBox.join(" ")], ["style", style]])}>`;
		}
		case "video": {
			const style = serializeDeclarations([
				...placementDecls(el.placement),
				...styleDecls(el.style, r, { fillAsBackground: true }),
				["object-fit", el.fit],
				visibilityDecl(el),
			]);
			return `${nl}<x-video${attrString([...commonAttrs(el), ["data-source", videoSourceAttr(el.source)], ["alt", el.alt], ["style", style]])}></x-video>`;
		}
		case "code": {
			const style = serializeDeclarations([
				...placementDecls(el.placement),
				...styleDecls(el.style, r, { fillAsBackground: true }),
				["padding", insetsNonZero(el.padding)],
				["font-size", px(el.fontSize)],
				["line-height", String(el.lineHeight)],
				visibilityDecl(el),
			]);
			const attrs: Array<[string, string | undefined]> = [
				...commonAttrs(el),
				["language", el.language],
				["theme", el.theme],
				["data-line-numbers", el.lineNumbers ? "" : undefined],
				["data-whitespace", el.whitespace ? "" : undefined],
				["data-highlights", el.highlights.length ? el.highlights.join("|") : undefined],
				// Keys in schema order, so the bytes depend only on the values.
				[
					"data-steps",
					el.steps.length
						? JSON.stringify(el.steps.map((s) => ({ title: s.title, code: s.code })))
						: undefined,
				],
				["style", style],
			];
			// The code sits between newlines the parser strips, so its own whitespace survives.
			return `${nl}<x-code${attrString(attrs)}>\n${escapeText(el.code)}\n</x-code>`;
		}
		case "diagram": {
			const style = serializeDeclarations([
				...placementDecls(el.placement),
				...styleDecls(el.style, r, { fillAsBackground: true }),
				["padding", insetsNonZero(el.padding)],
				visibilityDecl(el),
			]);
			// The source sits between newlines the parser strips, so its own whitespace survives.
			return `${nl}<x-diagram${attrString([...commonAttrs(el), ["style", style]])}>\n${escapeText(el.source)}\n</x-diagram>`;
		}
		case "table": {
			const style = serializeDeclarations([
				...placementDecls(el.placement),
				...styleDecls(el.style, r, { fillAsBackground: true }),
				visibilityDecl(el),
			]);
			const cols = `${nl}  <colgroup>${el.columnWidths.map((w) => `<col style="width:${Math.round(w * 10000) / 100}%">`).join("")}</colgroup>`;
			const rows = el.rows
				.map((row) => {
					const cells = row.cells
						.map((c) => {
							const tag = c.header ? "th" : "td";
							const cellStyle = serializeDeclarations([
								["background", fillToCss(c.fill, r.color)],
								["border", c.border ? borderCss(c.border, r) : undefined],
								["padding", insetsNonZero(c.padding)],
								...typographyDecls(c.typography, r),
							]);
							return `${nl}    <${tag}${attrString([
								["data-node-id", c.id],
								[
									"data-bindings",
									bindingsAttr([
										...typographyBindings(c.typography),
										["style.fill.color", fillBinding(c.fill)],
									]),
								],
								["style", cellStyle],
							])}>${serializeRichText(c.text, r, depth + 3)}${nl}    </${tag}>`;
						})
						.join("");
					return `${nl}  <tr${attrString([
						["data-node-id", row.id],
						[
							"style",
							serializeDeclarations([["background", fillToCss(row.fill, r.color)]]),
						],
					])}>${cells}${nl}  </tr>`;
				})
				.join("");
			return `${nl}<table${attrString([...commonAttrs(el), ["style", style]])}>${cols}${rows}${nl}</table>`;
		}
	}
}

/** `asset:<uuid>` or `youtube:<id>`; never a URL. The parser accepts exactly these forms. */
function videoSourceAttr(source: VideoSource): string {
	return source.kind === "upload" ? `asset:${source.assetId}` : `youtube:${source.videoId}`;
}

function insetsNonZero(i: Insets): string | undefined {
	return i.top || i.right || i.bottom || i.left ? insetsCss(i) : undefined;
}

function serializeRichText(text: RichText, r: Resolver, depth: number): string {
	const nl = `\n${"  ".repeat(depth)}`;
	const out: string[] = [];
	let i = 0;
	while (i < text.paragraphs.length) {
		const p = text.paragraphs[i]!;
		if (p.list) {
			const tag = p.list === "bullet" ? "ul" : "ol";
			const items: string[] = [];
			let j = i;
			while (j < text.paragraphs.length && text.paragraphs[j]!.list === p.list) {
				const q = text.paragraphs[j]!;
				items.push(`${nl}  <li data-node-id="${q.id}">${serializeRuns(q.runs, r)}</li>`);
				j++;
			}
			out.push(`${nl}<${tag}>${items.join("")}${nl}</${tag}>`);
			i = j;
		} else {
			out.push(
				`${nl}<${p.tag} data-node-id="${p.id}">${serializeRuns(p.runs, r)}</${p.tag}>`,
			);
			i++;
		}
	}
	return out.join("");
}

function serializeRuns(runs: Paragraph["runs"], r: Resolver): string {
	return runs
		.map((run) => {
			let inner = escapeText(run.text).replace(/\n/g, "<br>");
			const m = run.marks;
			const spanDecls = serializeDeclarations([
				["color", m.color ? r.color(m.color) : undefined],
				["font-family", m.font ? r.fontId(m.font) : undefined],
				["font-size", m.size ? px(m.size) : undefined],
			]);
			const bindings = bindingsAttr([
				["marks.color", paintBinding(m.color)],
				["marks.font", m.font && fontBinding(m.font)],
			]);
			if (m.bold) inner = `<b>${inner}</b>`;
			if (m.italic) inner = `<i>${inner}</i>`;
			if (m.underline) inner = `<u>${inner}</u>`;
			if (m.strike) inner = `<s>${inner}</s>`;
			if (spanDecls)
				inner = `<span${attrString([
					["data-bindings", bindings],
					["style", spanDecls],
				])}>${inner}</span>`;
			if (m.link) inner = `<a href="${escapeAttr(m.link)}">${inner}</a>`;
			return inner;
		})
		.join("");
}
