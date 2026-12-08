---
name: slides
description: Create, edit, animate, visually verify, review comments on, and export 1920×1080 HTML slide decks using the local Slides MCP server. Use whenever the user asks to build a presentation, edit slides, add animations or keyframe choreography, address pasted slide comments, add charts/diagrams/local images/videos, or export PDF/PNG/HTML decks.
---

# Slides Authoring & Animation Skill

Use the `slides` MCP server to build and iterate on 1920×1080 `slider-html/1` slide decks stored as plain files under `decks/<slug>/`. Every tool accepts a deck by **folder slug or UUID**.

## Core Workflow

1. **Inspect existing state & concurrency (`rev` / `baseRev`)**
   - Call `decks_list` (or `deck_get({ deck })`) first to obtain the current `rev` and slide UUIDs.
   - Read the MCP resource `slides://view` when you want to see which deck, slide, or elements the user currently has open in the local viewer.
   - **Every write tool AND render tool requires `baseRev`** (the latest `rev` from `deck_get`, `slides_read`, or the previous write).
     - Deck-level writes (`deck_set_outline`, `slides_reorder`, `slides_remove`, `theme_apply`, `theme_swap`) enforce strict CAS.
     - Slide-scoped tools (`slides_write`, `slide_patch`, `slide_animate`, `slide_render`, `slide_render_animation`) accept a stale `baseRev` only if the targeted slide(s) and deck theme/faces have not changed since that rev; otherwise they return `CONFLICT` with `currentRev` and `changedSlideIds`.
     - Pass optional `requestId` on retries for idempotency.
   - Call `slides_reference({ topic })` (`craft`, `layout`, `fonts`, `styles`, `diagrams`, `diagram-recipes`, `charts`, `images`, `animation`, `tables`) before authoring complex slides or motion.

2. **Plan once with `deck_set_outline`, then write `slider-html/1` with `slides_write`**
   - Create a deck with `deck_create({ title, slug?, preset? })` (presets: `paper`, `ink`, `ocean`, `sand`).
   - **Adding slides:** `deck_set_outline` is the ONLY way to add slides. Pass `order: [{ id } | { key, title }]` listing **every existing slide** (missing an existing slide fails with `VALIDATION`; use `slides_remove` to delete). New `key` entries reserve pending slots and return `keys: { [key]: uuid }`. Reference `key` or `id` in `sections[].startRef` and `thumbnailSlideId`.
   - **Authoring HTML:** call `slides_write({ deck, baseRev, format: "slider-html/1", slides: [{ id, html }] })` (1–3 existing slides per call). Include `<aside>…</aside>` whenever replacing a slide that has notes (or `<aside></aside>` to clear them).
   - **Targeted edits:** use `slide_patch({ deck, baseRev, id, ops })` for single-slide `DeckOp` patches (ops aimed at another slide fail with `VALIDATION`).
   - **Themes:** inspect with `themes_list` / `theme_get`, switch metadata with `theme_apply`, or remap all existing slide colors automatically with `theme_swap`.
   - **Design rules (1920×1080):**
     - Margins `128px` (or `128px 128px 160px` with a pinned footer at `top:976px;height:40px`); readable text ≥ `24px`; body `28–32px`; headings `72px` or `120px`.
     - Bundled fonts (`Inter`, `Geist`, `IBM Plex Sans`, `Geist Mono`, `IBM Plex Mono`, `Paper Mono`) plus any custom `.woff2`/`.woff`/`.ttf`/`.otf` fonts in `fonts/` (workspace-wide) or `decks/<slug>/fonts/` (deck-scoped). Call `fonts_list` to inspect or `font_import` to add local fonts.
     - Closed inline CSS subset (no `<style>`, classes, CSS variables, `margin`, or `z-index`). `display:flex` defaults to column; add `flex-direction:row` for rows.

3. **Local Images, Videos, SVGs & Data Charts**
   - Call `assets_list({ deck })` to see existing files in `decks/<slug>/assets/`.
   - Copy a local file into `decks/<slug>/assets/` with `asset_import({ deck, path, name? })` (remote `url` imports are disabled locally and return `UNAVAILABLE`).
   - Place images/GIFs with `<img src="asset:<filename>" alt="..." style="...">` and local MP4/WebM videos with `<x-video data-source="asset:<filename>" ...></x-video>` (never `<video>` or `<iframe>`).
   - Use `svg_create` for sanitized vector art (no `<text>` inside SVG — overlay editable `<p>` elements) and `chart_create` for 2× Apache ECharts PNGs matched to the deck theme.

4. **Animations & Keyframe Choreography (`slide_animate`)**
   - Read `slides_reference({ topic: "animation" })` first. **Only pinned (`position:absolute`) elements animate.**
   - Call `slide_animate({ deck, baseRev, id, ops })` using `appear`/`disappear`, `preset` (17 recipes), `keyframes` (`opacity`, `x`, `y`, `scale`, `rotation`), or `clear`. Fix any returned playback `warnings`.

5. **Visual Verification Loop (Chromium)**
   - Call `slide_render({ deck, baseRev, ids: [slideId], scale?: 0.5|1, afterStep? })` (1–3 slides) to inspect rendered PNGs and DOM `overflow` diagnostics.
   - Call `slide_render_animation({ deck, baseRev, id, step, timesMs? })` (`step: 0, timesMs: [0]` for slide entry; `step: k` for motion storyboards).

6. **Review Comments & Hand-off**
   - Read open threads via `comments_list({ deck, state: "open" })`, the MCP resource `slides://decks/{deck}/comments`, or the MCP prompt `address_comments({ deck })`.
   - Always re-read anchored slides with `slides_read({ deck, ids })` before editing (the rev in a pasted `[Slide comments]` prompt is informational).
   - After editing and visually verifying, reply with `comment_reply({ deck, commentId, commentVersion, body })`. On `CONFLICT`, read `details.newReplies` and retry with `details.commentVersion`.
   - **Only people resolve comments** (`comment_reply` has no `resolve` flag). Leave threads open for the person to verify and resolve.

7. **Exporting**
   - Call `deck_export({ deck, format: "pdf" | "png" | "png-all" | "html" })`. Outputs default to `decks/<slug>/exports/` (gitignored).
