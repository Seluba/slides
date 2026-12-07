import { BOUNDS } from "@slides/deck-model";

export const SLIDES_CRAFT = `You are a presentation designer, not a web designer. Design each 1920×1080 slide like a poster, for narrative flow and back-of-the-room readability.
- Commit to a direction for THIS brief and decide once: the outline (one sentence per section), length (keep a deck under about 50 slides), audience, the layout of each slide type you will repeat, and the palette and typefaces. Use the deck's existing theme and visual vocabulary unless the user asks for a new look.
- One idea per slide. Turn dense text into tables, diagrams, quotes, images, card rows or big numbers. Split overcrowded slides; nothing shrinks to fit. Never invent a statistic or a quote; use explicit bracketed placeholders for missing facts.
- Solve empty areas through composition: content fills about 70% of its column, or spreads with justify-content:space-between or a flex-grow:1 spacer; open space low on a statement slide is correct. Targeted changes stay targeted: preserve all other layout, spacing, margins, type, positions, colors and content.
- Use one dark tone, one light tone and 1–2 accents from the theme. Set a background on every slide. Aim for 4.5:1 text contrast (3:1 at 44px+); explicit user or brand choices take precedence. Status is also stated in text; color never says it alone.
- Use four or five font sizes, for example 120 / 72 / 44 / 32 / 24px. Keep all readable text at least 24px. Emphasize with weight, italic or color rather than another size. Use only the bundled fonts (Inter, Geist, IBM Plex Sans, Geist Mono, IBM Plex Mono, Paper Mono).
- Standard margins: 128px, leaving 1664×824px. Heading height ≈ font-size × lines × 1.1; table row height ≈ 2.1 × font-size per text line; a card needs lines × font-size × line-height + padding. Box width must accommodate its longest word (≈ 0.6 × font-size per character).
- Keep repeated headings and footers in the same place. Spread the body below the heading; do not vertically center a heading-and-body column. Statements and quotes without a separate heading can be centered. For a footer, reserve 160px bottom padding (792px inner height), keep content at y≤920, and pin one 24px footer row at top:976px with width:1664px and height:40px.
- Speaker notes go inside <aside>…</aside> at the end of each <section>. Preserve existing notes during unrelated edits.`;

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
	craft: SLIDES_CRAFT,
	layout: `Compose in flow unless pinning is necessary. A flex column with gap stacks content; a row (display:flex;flex-direction:row — display:flex alone is a column in slider-html/1) with explicit column widths or flex-grow:1 on children divides it. Accepts flex-grow:0|1, not the flex shorthand. Use one grid with row-major children for a matrix so corresponding rows align; grid tracks use px or fr only (for example 1fr 1fr 1fr or 480px 1fr), without auto, repeat(), minmax, named areas or grid-column spans.
Keep the heading at the top margin on content slides. Use justify-content:space-between or a flex-grow:1 spacer to spread the body. Center a statement or quote only when it has no separate heading above it. Put sentences in an 800–1000px column; display lines can be about 1400px wide.
Pinned objects require position:absolute and left/top/width/height in px; right/bottom pins are unsupported. Put labels over an image in a display:block container with explicit width/height: display:block is the free layout, and every child in it is pinned. A div without display is a flex column even with position:relative. Keep source order as paint order: backdrop first, labels later. Preserve data-group and existing data-id attributes.
A footer (page number, source or logo) is one pinned row of 24px text at left:128px;top:976px;width:1664px;height:40px, with section padding:128px 128px 160px. Other content ends at y≤920.
The section accepts background, padding and layout styles; put font-family, font-size and color on text objects, not the section. Flow text height may be auto; pinned text needs a height large enough for its lines.
Animate only when requested; then use slide_animate and read slides_reference("animation"). Note that only pinned (position:absolute) objects animate.`,
	fonts: `Choose from the bundled fonts: inter (Inter), geist (Geist), ibm-plex-sans (IBM Plex Sans), geist-mono (Geist Mono), ibm-plex-mono (IBM Plex Mono), paper-mono (Paper Mono). Do not fetch external Google Fonts.
Choose one heading face and one body face (or one face with different weights), at most three overall. Use one scale of four or five sizes: 120 / 72 / 44 / 32 / 24px is a starting point. Body text is 28–32px, agenda points 40–48px, and small labels 24–28px. Never reduce below 24px to fit more copy.
Use real typographic punctuation (curly quotes, en dashes for ranges, em dashes, × for dimensions, − for minus). For icons, use <x-icon name="..."> instead of text symbols or emoji.`,
	styles: `Choose the palette once: one dark, one light, one or two accents, toned whites and blacks (#fbfbf8, #14213d) unless stark contrast is intended. Use theme_apply to update the deck's theme or switch presets (paper, ink, ocean, sand).
Pick ONE surface treatment for the deck (flat with 1px hairlines, soft shadows, or tinted panels) and use it consistently. Radius: 8–16px on cards; a circle is a square with radius = half its size (border-radius takes px only, at most 540).
Borders apply to all four sides; there is no border-top or border-left per side. A left accent bar is a 6–8px wide painted div beside or pinned over the card; a rule under a heading is a 2–4px tall painted div.
Styles are a closed subset; unsupported CSS declarations reject the write. No classes, style sheets, CSS variables, margin or z-index. Source order is paint order. Only rotate(Ndeg) transforms; filter and backdrop-filter take blur(Npx) only.`,
	diagrams: `Use editable boxes, <x-connector> edges and separate deck text labels for flowcharts, timelines, trees and system maps. Branching, cross-links or more than four leaves need pinned boxes in a display:block host with explicit width/height (for example 1664×700px under a 72px heading). Put background and connectors before boxes and labels in source order.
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
	images: `All images and videos are local files inside decks/<slug>/assets/. Call assets_list to inspect available local files.
- Images (PNG, JPEG, WebP, GIF): <img src="asset:FILENAME" alt="..." style="position:absolute;left:...;top:...;width:...;height:...;object-fit:cover"> (animated GIFs play automatically).
- SVGs created via svg_create or placed in assets/: add data-svg and data-view-box="0 0 W H" on <img>.
- Local videos (MP4, WebM): <x-video data-source="asset:FILENAME" alt="..." style="position:absolute;left:160px;top:180px;width:1280px;height:720px;object-fit:contain"></x-video>. YouTube videos also work via data-source="youtube:11_CHAR_ID". Never write raw <video> or <iframe> tags.
- Never use remote URLs or data URIs in img src.`,
	animation: `Animate when requested for motion, builds, or step-by-step reveals; a still slide is the default. Use slide_animate (one slide per call, atomic ops) instead of rewriting HTML, then verify visually with slide_render_animation.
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
- Visual verification: call slide_render_animation with step:0, timesMs:[0] to inspect entry artwork, then step:k with timesMs (or default 9 samples) to inspect motion choreography and timing synchronization before claiming completion.`,
	tables: `Use <table> with optional <colgroup><col style="width:N%"></colgroup>, then <tr> rows of <th> or <td>. Every row has the same cell count (no colspan/rowspan). Put typography on each cell; <tr> takes only background for row striping. Right-align numbers and keep cells ≥24px.`,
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
