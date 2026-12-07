<img src="assets/icon.svg" width="64" height="64" alt="">

# slides

Local-first, git-friendly **HTML presentation template** built on `slider`'s 1920×1080 `slider-html/1` model — with an **MCP server**, **Agent Skill**, **visual comment pins with one-click copy to clipboard**, **structured animation & keyframe tools**, **local images & videos**, **fullscreen presenter**, and **PDF / PNG / standalone HTML exports**.

No auth. No database. No cloud storage. No upload flow. Every deck is plain files in `decks/<slug>/`.

## What's inside

- **Local HTML decks (`decks/<slug>/`)**
  - `deck.json` — deck title, theme preset/colors, bundled fonts, sections, and slide order
  - `slides/01-*.html` — deterministic, git-diffable `slider-html/1` `<section>` files with `<aside>` speaker notes
  - `assets/` — drop local images (`PNG`, `JPEG`, `WebP`, animated `GIF`, `SVG`) and videos (`MP4`, `WebM`) straight here
  - `comments.json` — local review comments left in the viewer
- **Local Web Viewer, Commenting & Presenter (`apps/web`)**
  - Live-reloads automatically over SSE when your agent edits slides on disk
  - **Comment Mode (`C`)**: hover-pick any element, drop a point pin, or drag a rectangle; captures the active animation step; pins are draggable
  - **Copy to Clipboard**: copy a single comment, all comments on the current slide, or **Copy all open comments (`⌘⇧C`)** as structured, prompt-ready Markdown (with slide file path, `slideId`, element `data-id` or pixel bounds, and animation step)
  - **Animation Preview**: step through builds, keyframe clips, and code highlight steps right on the stage
  - **Fullscreen Presenter (`P`)**: keyboard navigation, WAAPI build & keyframe playback, slide transitions, speaker notes (`N`), laser pointer (`L`), blackout (`B`), timer, and HTTP Range-seeking video playback
  - **Exports**: download **1920×1080 PDF**, **PNG**, or a **single-file standalone interactive HTML** presentation with embedded fonts, images, and working animations
- **MCP Server (`packages/mcp-server`) & Agent Skill (`.agents/skills/slides/SKILL.md`, `.claude/skills/slides/SKILL.md`)**
  - Works out of the box with Claude Code, Codex, Cursor, Antigravity, T3 Code, VS Code Copilot, and any stdio MCP client
  - **Structured animation tools**: `slide_animate` (builds, 17 named keyframe recipes with stagger, raw property keyframe tracks for `opacity`/`x`/`y`/`scale`/`rotation`), `slide_render` (Chromium visual review + overflow diagnostics), and `slide_render_animation` (timestamped PNG contact-sheet storyboards from real Chromium WAAPI playback)
  - **Data charts & vector art**: `chart_create` (2× Apache ECharts PNGs matched to deck theme & fonts) and `svg_create` (DOMPurify + SVGO sanitized vectors)
- **Dev Container & Local ready**
  - Pre-configured `.devcontainer/` with Node 24, pnpm, Playwright Chromium, and auto-forwarded port `4321`

## Quick start (Local)

Requires **Node ≥ 22** and **pnpm**.

```bash
pnpm install
pnpm playwright:install   # downloads Chromium for visual review & PDF/PNG exports
pnpm dev                  # opens viewer at http://localhost:4321
```

## Quick start (Dev Container)

1. Open this repository in VS Code, Cursor, or GitHub Codespaces.
2. Choose **Reopen in Container** — `.devcontainer/devcontainer.json` installs Node 24, pnpm, Playwright Chromium + Linux dependencies, runs `pnpm install`, and forwards port `4321`.
3. Start the viewer:
   ```bash
   pnpm dev
   ```

## Connect your coding agent (MCP + Skill)

This repo ships both:
- **MCP config**: [`.mcp.json`](.mcp.json) (Claude Code / Cursor / T3 Code / Antigravity) and [`.vscode/mcp.json`](.vscode/mcp.json) (VS Code)
- **Agent Skill**: [`.agents/skills/slides/SKILL.md`](.agents/skills/slides/SKILL.md) and [`.claude/skills/slides/SKILL.md`](.claude/skills/slides/SKILL.md)

The MCP server runs over stdio via:

```bash
pnpm --silent mcp
```

### Manual MCP registration examples

- **Claude Code** (auto-reads `.mcp.json`, or register explicitly):
  ```bash
  claude mcp add slides -- pnpm --silent mcp
  ```
- **Codex CLI**:
  ```bash
  codex mcp add slides -- pnpm --silent mcp
  ```
- **Cursor / Windsurf / Antigravity**: point your MCP config at `{ "command": "pnpm", "args": ["--silent", "mcp"] }` with working directory set to this repo (or set env `SLIDES_ROOT=/abs/path/to/repo`).

## MCP Tools Reference

| Category | Tools |
| --- | --- |
| **Decks & Outline** | `decks_list`, `deck_create`, `deck_get`, `deck_set_outline`, `theme_apply` |
| **HTML Authoring** | `slides_read`, `slides_write`, `slide_patch`, `slides_remove`, `slides_reorder` |
| **Animations** | `slide_animate` (`appear`, `disappear`, `preset`, `keyframes`, `clear`) |
| **Visual Inspection** | `slide_render` (static or `afterStep`), `slide_render_animation` (timestamped WAAPI storyboard) |
| **Local Media & Charts** | `assets_list`, `chart_create` (Apache ECharts 2× PNG), `svg_create` (sanitized SVG) |
| **Comments** | `comments_list`, `comment_reply` |
| **Exports & Docs** | `deck_export` (`pdf`, `png`, `png-all`, `html`), `slides_reference` |

## Local Images & Videos

Drop files directly into `decks/<slug>/assets/` — no upload endpoint or cloud bucket needed:

- **Images & animated GIFs**: `<img src="asset:photo.png" alt="..." style="position:absolute;left:128px;top:240px;width:960px;height:540px;object-fit:cover">`
- **SVGs**: `<img src="asset:diagram.svg" data-svg data-view-box="0 0 240 240" alt="..." style="...">`
- **Local MP4 / WebM videos**: `<x-video data-source="asset:walkthrough.mp4" alt="Demo" style="position:absolute;left:160px;top:180px;width:1280px;height:720px;object-fit:contain"></x-video>` (served with HTTP `206 Partial Content` range seeking in the viewer & presenter; YouTube IDs also supported via `youtube:<11-char-id>`).

## CLI Exports

Export from the viewer's **Export** menu, via the `deck_export` MCP tool, or directly from the terminal:

```bash
pnpm export demo --format pdf       # exports/demo/demo.pdf (1920×1080 pages)
pnpm export demo --format png       # exports/demo/01-cover.png (--slide 2 for slide 2)
pnpm export demo --format png-all   # exports/demo/01-*.png ...
pnpm export demo --format html      # exports/demo/demo.html (single offline file + animations)
```

## Scripts

```bash
pnpm dev          # local viewer + API + SSE live reload (http://localhost:4321)
pnpm build        # build production web bundle
pnpm start        # serve built web bundle + API
pnpm mcp          # start stdio MCP server
pnpm typecheck    # TypeScript check across all packages and web app
pnpm test         # run unit & integration tests across all packages
```
