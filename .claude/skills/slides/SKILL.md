---
name: slides
description: Create, edit, animate, visually verify, review comments on, and export 1920×1080 HTML slide decks using the local Slides MCP server. Use whenever the user asks to build a presentation, edit slides, add animations or keyframe choreography, address pasted slide comments, add charts/diagrams/local images/videos, or export PDF/PNG/HTML decks.
---

# Slides Authoring & Animation Skill

Use the `slides` MCP server to build and iterate on 1920×1080 `slider-html/1` slide decks stored as plain files under `decks/<slug>/`.

## Core Workflow

1. **Inspect existing state first**
   - Call `decks_list` (or `deck_get` if you know the deck slug) before creating or editing slides.
   - Call `assets_list` whenever a deck includes local images, GIFs, SVGs, or videos in `decks/<slug>/assets/`.
   - Load topic-specific rules with `slides_reference` (`craft`, `layout`, `fonts`, `styles`, `diagrams`, `diagram-recipes`, `charts`, `images`, `animation`, `tables`) before writing complex slides or animations.

2. **Plan once, then author clean HTML slides**
   - Create a deck with `deck_create` (presets: `paper`, `ink`, `ocean`, `sand`) or set up the slide list with `deck_set_outline`.
   - Write slides with `slides_write` using strict `slider-html/1` markup (`<section id="UUID" data-slider-format="1" style="...">…</section>` with an optional final `<aside>speaker notes</aside>`).
   - Design like a poster for 1920×1080 back-of-the-room legibility:
     - Margins: `128px` (or `128px 128px 160px` with a pinned footer at `top:976px;height:40px`).
     - Readable text ≥ `24px`; body `28–32px`; headings `72px` or `120px`.
     - Bundled fonts only: `Inter`, `Geist`, `IBM Plex Sans`, `Geist Mono`, `IBM Plex Mono`, `Paper Mono`.
     - Closed CSS subset: inline `style` only (no `<style>`, no CSS classes, no CSS variables, no `margin`, no `z-index` — source order is paint order).
     - `display:flex` defaults to a column; add `flex-direction:row` for rows. Use `display:block` for free-positioned canvases (`position:absolute;left:...;top:...;width:...;height:...`).
   - Use `slide_patch` for targeted single-element edits without rewriting the whole slide.

3. **Local Images, Videos, SVGs & Data Charts**
   - **Images / GIFs**: place files in `decks/<slug>/assets/` and reference them with `<img src="asset:<filename>" alt="..." style="...">`. Animated GIFs play automatically.
   - **Local Videos (MP4 / WebM)**: place files in `decks/<slug>/assets/` and embed with `<x-video data-source="asset:<filename>" alt="..." style="position:absolute;left:...;top:...;width:...;height:...;object-fit:contain"></x-video>` (never raw `<video>` or `<iframe>`). YouTube IDs also work via `data-source="youtube:<11-char-id>"`.
   - **Vector illustrations**: call `svg_create` to sanitize and save an SVG (no `<text>` inside SVG — put editable `<p>` labels over it), then reference with `<img src="asset:<name>.svg" data-svg data-view-box="..." ...>`.
   - **Data charts**: call `chart_create` (`bar`, `line`, `area`, `scatter`, `pie`, `doughnut`) to generate a 2× theme-matched PNG in `assets/`, then place it with `<img src="asset:<name>.png" ...>` (without `data-svg`).

4. **Animations & Keyframe Choreography (`slide_animate`)**
   - Read `slides_reference("animation")` before authoring motion.
   - **Only pinned (`position:absolute`) elements animate.** Flow elements are rejected.
   - Use `slide_animate` (atomic ops on one slide) instead of hand-editing `data-clips`:
     - `appear` / `disappear`: standard builds (`fade`, `rise`, `drop`, `left`, `right`, `scale`, `pop`). Use `disappear` (not exit presets) to hide videos and stop playback.
     - `preset`: 17 named keyframe recipes (`slide-in-{left,right,up,down}`, `fly-out-{left,right,up,down}`, `zoom-in`, `zoom-out`, `fade-in`, `fade-out`, `pulse`, `shake`, `spin`, `float`, `emphasize`) with optional `durationMs`, `delayMs`, `staggerMs`, `distance`.
     - `keyframes`: custom property tracks (`opacity` 0..1, `x` −3840..3840, `y` −2160..2160, `scale` 0..4, `rotation` −3600..3600) with easings `linear | ease-in | ease-out | ease-in-out | step`. A `timeMs: 0` keyframe on an element's first clip holds from slide entry (use `opacity: 0` at `0ms` for entrances).
     - `clear`: remove `builds`, `clips`, or `both`.
   - Always read back the returned `steps` and fix any playback `warnings` (`CLIP_WHILE_HIDDEN`, `BUILD_HIDDEN_BY_CLIP`, `CLIP_OVERRIDES_BUILD`).

5. **Visual Verification Loop (Chromium)**
   - After creating or editing slides, call `slide_render` to visually inspect the rendered 1920×1080 PNG and check for DOM `overflow` diagnostics. Fix any clipping, overlap, or cramped spacing before finishing.
   - After authoring animations, call `slide_render_animation`:
     - First `step: 0, timesMs: [0]` to verify the opening frame.
     - Then `step: k` (default 9 samples, or targeted `timesMs` around critical moments) to verify choreography, resting poses, and reveal synchronization on the labelled contact sheet.

6. **Handling Pasted Comments from the Viewer**
   - The user can drop numbered pins / regions in the local web viewer (`pnpm dev`) and click **Copy all open comments** to paste structured Markdown containing the deck slug, slide file, `slideId`, element `data-id` or pixel region, and animation step.
   - You can also inspect local comments directly with `comments_list` and record replies/resolutions with `comment_reply`.
   - Read the target slide (`slides_read`) before making minimal, targeted edits (`slide_patch`, `slides_write`, or `slide_animate`), then visually verify with `slide_render` / `slide_render_animation`.

7. **Exporting**
   - Call `deck_export` with `format: "pdf"`, `"png"`, `"png-all"`, or `"html"` (standalone self-contained interactive deck with embedded assets and WAAPI animations). Outputs are written under `exports/<slug>/`.
