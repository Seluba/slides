import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BOUNDS } from "@slides/deck-model";

const EMBEDDED_GUIDE_KEY = Symbol.for("slides.embedded.guideCore.v1");

function loadGuideCore(): string {
	const embedded = (globalThis as Record<symbol, string | undefined>)[EMBEDDED_GUIDE_KEY];
	if (typeof embedded === "string" && embedded.trim().length > 0) {
		return embedded.replace(/^<!--[\s\S]*?-->\s*/, "").trim();
	}
	const candidates: string[] = [];
	try {
		candidates.push(fileURLToPath(new URL("../guide-core.md", import.meta.url)));
	} catch {
		// ignore
	}
	if (process.env.SLIDES_ROOT) {
		candidates.push(join(resolve(process.env.SLIDES_ROOT), "packages/deck-store/guide-core.md"));
	}
	let dir = resolve(process.cwd());
	for (let i = 0; i < 6; i++) {
		candidates.push(join(dir, "packages/deck-store/guide-core.md"));
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	for (const p of candidates) {
		if (existsSync(p)) {
			return readFileSync(p, "utf8")
				.replace(/^<!--[\s\S]*?-->\s*/, "")
				.trim();
		}
	}
	return "Follow slider-html/1 format rules, 1920x1080 poster proportions, bundled fonts, and visual verification via slide_render.";
}

/**
 * Shared guide-core.md (BASE_LAYER §10, §17.12, N11) stripped of its leading HTML comment header.
 */
export const GUIDE_CORE = loadGuideCore();

/**
 * Local `slides` adapter addendum appended to `GUIDE_CORE` for MCP `instructions`,
 * `slides_reference("craft")`, and agent skills.
 */
export const SLIDES_ADDENDUM = `# Local Slides MCP Workflow
- Decks live on disk under \`decks/<slug>/\` (\`deck.json\`, \`slides/NN-*.html\`, \`assets/\`, \`comments.json\`).
- Every deck-scoped tool accepts \`deck\` as either the folder slug or the deck UUID.
- **Outline first, then write:** call \`deck_create\` or \`deck_set_outline\` (using \`key\` entries to reserve new \`pending\` slots) before calling \`slides_write\` (1–3 existing slides per call, \`format: "slider-html/1"\`). Use \`slide_patch\` for single-slide \`DeckOp\` edits.
- **Concurrency:** every write and render tool requires \`baseRev\` (the opaque \`rev\` string from the last read/write). On \`CONFLICT\`, inspect \`currentRev\` / \`changedSlideIds\`, re-read affected slides, and retry. Optional \`requestId\` makes writes idempotent within an MCP session.
- **Local media:** images (PNG/JPEG/WebP/GIF), SVGs, and videos (MP4/WebM/MOV) live in \`decks/<slug>/assets/\` and are referenced as \`asset:<filename>\` (or \`asset:<uuid>\`). Call \`assets_list\`, \`asset_import\` (local path only; remote URLs are disabled), \`chart_create\`, or \`svg_create\`.
- **Comments & review:** inspect comments via \`comments_list\` (defaults to \`open\`), \`slides://decks/{deck}/comments\`, or the \`address_comments\` prompt. Check the user's current slide/selection via \`slides://view\`. Always pass \`commentVersion\` to \`comment_reply\`. **Only people resolve threads** — never attempt to resolve a thread yourself; leave it open after replying.
- **Verification & exports:** call \`slide_render\` / \`slide_render_animation\` (with \`baseRev\`) to visually verify slides and motion in Chromium, and \`deck_export\` (\`pdf\`, \`png\`, \`png-all\`, \`html\`) to export into \`decks/<slug>/exports/\`.`;

export const SLIDES_MCP_INSTRUCTIONS = `${GUIDE_CORE}\n\n${SLIDES_ADDENDUM}`;

export const SLIDES_REFERENCE_TOPICS = [
	"craft",
	"layout",
	"fonts",
	"styles",
	"diagrams",
	"diagram-recipes",
	"charts",
	"images",
	"animation",
	"tables",
] as const;
export type SlidesReferenceTopic = (typeof SLIDES_REFERENCE_TOPICS)[number];

export const SLIDES_REFERENCES: Record<SlidesReferenceTopic, string> = {
	craft: SLIDES_MCP_INSTRUCTIONS,
	layout: `Compose in flow unless pinning is necessary. A flex column with gap stacks content; a row (display:flex;flex-direction:row — display:flex alone is a column in slider-html/1) with explicit column widths or flex-grow:1 on children divides it. Accepts flex-grow:0|1, not the flex shorthand. Use one grid with row-major children for a matrix so corresponding rows align; grid tracks use px or fr only (for example 1fr 1fr 1fr or 480px 1fr), without auto, repeat(), minmax, named areas or grid-column spans.
Keep the heading at the top margin on content slides. Use justify-content:space-between or a flex-grow:1 spacer to spread the body. Center a statement or quote only when it has no separate heading above it. Put sentences in an 800–1000px column; display lines can be about 1400px wide.
Pinned objects require position:absolute and left/top/width/height in px; right/bottom pins are unsupported. Put labels over an image in a display:block container with explicit width/height: display:block is the free layout, and every child in it is pinned. A div without display is a flex column even with position:relative. Keep source order as paint order: backdrop first, labels later. Preserve data-group and existing data-id attributes.
A footer (page number, source or logo) is one pinned row of 24px text at left:128px;top:976px;width:1664px;height:40px, with section padding:128px 128px 160px. Other content ends at y≤920.
The section accepts background, padding and layout styles; put font-family, font-size and color on text objects, not the section. Flow text height may be auto; pinned text needs a height large enough for its lines.
Animate only when requested; then use slide_animate and read slides_reference("animation"). Note that only pinned (position:absolute) objects animate.`,
	fonts: `Choose from the bundled fonts: inter (Inter), geist (Geist), ibm-plex-sans (IBM Plex Sans), geist-mono (Geist Mono), ibm-plex-mono (IBM Plex Mono), paper-mono (Paper Mono) — OR any custom fonts placed in \`fonts/\` (workspace-wide) or \`decks/<slug>/fonts/\` (deck-scoped) as .woff2, .woff, .ttf, or .otf files (call \`fonts_list\` to inspect available custom fonts, or \`font_import\` to add one). Do not fetch external Google Fonts.
Choose one heading face and one body face (or one face with different weights), at most three overall. Use one scale of four or five sizes: 120 / 72 / 44 / 32 / 24px is a starting point. Body text is 28–32px, agenda points 40–48px, and small labels 24–28px. Never reduce below 24px to fit more copy.
Use real typographic punctuation (curly quotes, en dashes for ranges, em dashes, × for dimensions, − for minus). For icons, use <x-icon name="..."> instead of text symbols or emoji.`,
	styles: `Choose the palette once: one dark, one light, one or two accents, toned whites and blacks (#fbfbf8, #14213d) unless stark contrast is intended. Use themes_list / theme_get / theme_apply / theme_swap to inspect or switch themes.
Pick ONE surface treatment for the deck (flat with 1px hairlines, soft shadows, or tinted panels) and use it consistently. Radius: 8–16px on cards; a circle is a square with radius = half its size (border-radius takes px only, at most 540).
Borders apply to all four sides; there is no border-top or border-left per side. A left accent bar is a 6–8px wide painted div beside or pinned over the card; a rule under a heading is a 2–4px tall painted div.
Styles are a closed subset; unsupported CSS declarations reject the write. No classes, style sheets, CSS variables, margin or z-index. Source order is paint order. Only rotate(Ndeg) transforms; filter and backdrop-filter take blur(Npx) only.`,
	diagrams: `Two ways to draw a diagram. Pick <x-diagram> when the structure is what matters (flows with branches, sequences, state machines, class/ER models, gantt, timelines, mindmaps, git graphs, quadrants, pies) and layout can be automatic; pick boxes and connectors when positions, sizes or per-part animation matter.

<x-diagram>: Mermaid text laid out by Pele. <x-diagram style="position:absolute;left:128px;top:288px;width:1664px;height:560px;padding:32px;border-radius:16px">, then the Mermaid source as escaped text on its own lines (write --> as --&gt;, <br/> as &lt;br/&gt;, & as &amp;), then </x-diagram>. It takes placement, background, border, border-radius, box-shadow, opacity and padding only; no attributes beyond the common ones.
- The first line names the type: flowchart LR|TD, sequenceDiagram, classDiagram, stateDiagram-v2, erDiagram, gantt, pie, mindmap, timeline, gitGraph, quadrantChart, xychart-beta, journey, kanban, architecture-beta and the other Mermaid 12 types. Invalid Mermaid rejects the write with the parser's line and column.
- The drawing scales to fill its box and keeps its aspect ratio, so text size follows from how much you draw: text is 16px at natural size. Match the box to the diagram's shape (LR flows in a wide box, TD flows and sequences in a tall one) and keep it small enough to read: about 5 nodes along the long axis of a 1664px box and short labels (1–3 words) keep text at 24px or more. Split a larger diagram over two slides.
- Colors come from the box's background (or the slide's when it has none) and the theme accent, and read on light and dark alike; text uses the theme's body font. Leave Mermaid theme config, classDef and style lines out unless the user asks for specific colors. Links, click handlers and images in the source are ignored.
- A diagram is one object: it builds and animates as a whole. Always check it with slide_render.

Boxes and connectors: use editable boxes, <x-connector> edges and separate deck text labels for flowcharts, timelines, trees and system maps. Branching, cross-links or more than four leaves need pinned boxes in a display:block host with explicit width/height (for example 1664×700px under a 72px heading). Put background and connectors before boxes and labels in source order.
1. Size each box to its text: at least 200px wide for 24px text, plus ~16px per char of longest word, and lines × font-size × 1.3 + 32px tall.
2. Route every edge from one box's edge midpoint to another's using straight, hv, vh, or elbow. Pin each connector at left:0px;top:0px with the host's full width/height and set x1/y1/x2/y2 in host coordinates. Stroke is border:Npx solid|dashed COLOR; head-start/head-end = none|open|filled; optional sketch="architect|artist|cartoonist".
3. Use svg_create only for curves or illustrations, and put text labels in real deck <p> elements over the SVG.`,
	"diagram-recipes": `Coordinates below are in a 1664×700 display:block host. A slide holds at most 200 elements.
- Rows (trees/org charts): up to 6 leaves in one row at 24px text: six 240px boxes at lefts 0, 285, 570, 854, 1139, 1424; five 300px at 0, 341, 682, 1023, 1364; four 380px at 0, 428, 856, 1284. Row tops: 3 rows of 120px at 0/290/580; 4 rows of 96px at 0/200/400/600.
- Bus joins: parent bottom at y=P, center x=PC; children tops at y=C, centers C1..Cn; bus at y=B=C-24: drop (PC,P)->(PC,B) head-end="none", bar (C1,B)->(Cn,B) head-end="none", stubs (Ci,B)->(Ci,C) head-end="filled".
- Swimlanes: 3 lanes 200px tall at tops 0/215/430; 4 lanes 150px at 0/160/320/480. Same column lefts in every lane.
- Timelines: flow row over a 4px painted rail, or pinned milestones at one regular pitch.`,
	charts: `Use chart_create for data-driven graphs (bar, line, area, scatter, pie, doughnut). It renders Apache ECharts in-process at 2× PNG resolution using the deck's colors and bundled fonts, and saves the file into decks/<slug>/assets/.
Place the returned assetId as <img src="asset:FILENAME" alt="..." style="width:1200px;height:640px;object-fit:contain"> without data-svg. Keep slide headings and source lines as editable deck text.`,
	images: `All images and videos are local files inside decks/<slug>/assets/. Call assets_list to inspect available local files or asset_import (local path only; remote URLs return UNAVAILABLE) to copy a file into assets/.
- Images (PNG, JPEG, WebP, GIF): <img src="asset:FILENAME" alt="..." style="position:absolute;left:...;top:...;width:...;height:...;object-fit:cover"> (animated GIFs play automatically).
- SVGs created via svg_create or placed in assets/: add data-svg and data-view-box="0 0 W H" on <img>.
- Local videos (MP4, WebM, MOV): <x-video data-source="asset:FILENAME" alt="..." style="position:absolute;left:160px;top:180px;width:1280px;height:720px;object-fit:contain"></x-video>. YouTube videos also work via data-source="youtube:11_CHAR_ID". Never write raw <video> or <iframe> tags.
- Never use remote URLs or data URIs in img src.`,
	animation: `Animate when requested for motion, builds, or step-by-step reveals; a still slide is the default. Use slide_animate (one slide per call, atomic ops, requires baseRev) instead of rewriting HTML, then verify visually with slide_render_animation.
- Only pinned (position:absolute) objects animate; flow objects are rejected.
- Steps are numbered 1..N (1-based). Each step triggers on "click" or "after" (plays automatically after the previous step; step 1 with trigger "after" plays when the slide opens).
- Four op kinds:
  1. appear / disappear: Simple builds {elementIds, effect: fade|rise|drop|left|right|scale|pop, step?, trigger?, durationMs 0..${BOUNDS.buildDurationMs}?, delayMs 0..${BOUNDS.buildDelayMs}?}. Builds hide the element until appear / after disappear. For videos, always use disappear (exit presets don't stop video playback).
  2. preset: Named keyframe recipes {elementIds, preset, step?, trigger?, durationMs?, delayMs?, staggerMs?, distance?}.
     Entrances (start hidden at 0ms, land at designed layout): slide-in-left, slide-in-right, slide-in-up, slide-in-down, zoom-in, fade-in.
     Exits (relative to resting pose): fly-out-left, fly-out-right, fly-out-up, fly-out-down, zoom-out, fade-out.
     Emphasis (relative to resting pose, return to it): pulse, shake, spin, float, emphasize.
  3. keyframes: Custom tracks {elementId, step?, trigger?, tracks:[{property: opacity|x|y|scale|rotation, keyframes:[{timeMs, value, easing: linear|ease-in|ease-out|ease-in-out|step}]}]}.
     Ranges: opacity 0..1, x -3840..3840, y -2160..2160, scale 0..4, rotation -3600..3600, timeMs 0..30000.
     A keyframe at timeMs=0 on an element's first clip holds from slide entry (use opacity:0 at 0ms for entrance choreography).
     Rotation and scale pivot around the element box's center.
  4. clear: {elementIds, what: builds|clips|both}.
- Visual verification: call slide_render_animation with baseRev, step:0, timesMs:[0] to inspect entry artwork, then step:k with timesMs (or default 9 samples) to inspect motion choreography and timing synchronization before claiming completion.`,
	tables: `Use <table> with optional <colgroup><col style="width:N%"></colgroup>, then <tr> rows of <th> or <td>. Column percentages within 1% of 100% are normalized automatically (e.g. 33.33% × 3). Every row has the same cell count (no colspan/rowspan). Put typography on each cell; <tr> takes only background for row striping. Right-align numbers and keep cells ≥24px.`,
};

export const SLIDES_EXAMPLES: Partial<Record<SlidesReferenceTopic, string>> = {
	layout: `<section id="SLIDE_ID" data-slider-format="1" style="background:#fbfbf8;padding:128px 128px 160px;display:flex;flex-direction:column;gap:48px">
  <h2 style="font-size:72px;line-height:1.1;color:#14213d">Two options</h2>
  <div style="display:flex;flex-direction:row;gap:32px">
    <div style="width:816px;display:flex;flex-direction:column;gap:16px;padding:32px;background:#eef0ef;border-radius:12px">
      <h3 style="font-size:44px;color:#14213d">Option one</h3>
      <p style="font-size:32px;color:#4a5568">A short explanation of the first option.</p>
    </div>
    <div style="width:816px;display:flex;flex-direction:column;gap:16px;padding:32px;background:#eef0ef;border-radius:12px">
      <h3 style="font-size:44px;color:#14213d">Option two</h3>
      <p style="font-size:32px;color:#4a5568">A short explanation of the second option.</p>
    </div>
  </div>
  <p style="position:absolute;left:128px;top:976px;width:1664px;height:40px;font-size:24px;line-height:1.4;color:#4a5568">Footer note</p>
  <aside>Speaker notes go here.</aside>
</section>`,
	diagrams: `<section id="SLIDE_ID" data-slider-format="1" style="background:#fbfbf8;padding:128px;display:flex;flex-direction:column;gap:40px">
  <h2 style="font-size:72px;line-height:1.1;color:#14213d">How a request is handled</h2>
  <x-diagram style="width:1664px;height:560px;padding:32px;background:#ffffff;border:1px solid #d9dcd8;border-radius:16px">
flowchart LR
  A[Request] --&gt; B{Cached?}
  B --&gt;|yes| C[Serve copy]
  B --&gt;|no| D[Render page]
  D --&gt; C
</x-diagram>
  <aside></aside>
</section>

Boxes and connectors:
<section id="SLIDE_ID" data-slider-format="1" style="background:#fbfbf8;padding:128px;display:flex;flex-direction:column;gap:40px">
  <h2 style="font-size:72px;line-height:1.1;color:#14213d">A two-step process</h2>
  <div style="display:block;width:1664px;height:500px">
    <x-connector x1="480" y1="160" x2="880" y2="160" route="straight" head-end="filled" sketch="artist" style="position:absolute;left:0px;top:0px;width:1664px;height:500px;border:3px solid #14213d"></x-connector>
    <x-shape kind="rounded" style="position:absolute;left:160px;top:100px;width:320px;height:120px;background:#eef0ef;border:1px solid #d9dcd8;border-radius:12px"></x-shape>
    <x-shape kind="rounded" style="position:absolute;left:880px;top:100px;width:320px;height:120px;background:#eef0ef;border:1px solid #d9dcd8;border-radius:12px"></x-shape>
    <p style="position:absolute;left:192px;top:140px;width:256px;height:48px;font-size:32px;color:#14213d">Input</p>
    <p style="position:absolute;left:912px;top:140px;width:256px;height:48px;font-size:32px;color:#14213d">Decision</p>
  </div>
  <aside></aside>
</section>`,
};

export function readSlidesReference(topic: SlidesReferenceTopic): string {
	const body = SLIDES_REFERENCES[topic];
	const example = SLIDES_EXAMPLES[topic];
	return example ? `${body}\n\nExample:\n${example}` : body;
}
