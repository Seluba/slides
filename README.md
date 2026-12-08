<img src="assets/icon.svg" width="64" height="64" alt="">

# slides

Local-first, git-friendly **HTML presentation template** built on the shared 1920×1080 `slider-html/1` model and TanStack Start web stack — with an **MCP server (stdio + optional Streamable HTTP `/mcp`)**, **Agent Skill**, **visual comment pins with one-step hand-off**, **structured animation & keyframe tools**, **local images & videos**, **fullscreen presenter**, and **PDF / PNG / standalone HTML exports**.

No auth. No database. No cloud storage. No upload flow. Every deck is plain files in `decks/<slug>/`.

## What's inside

- **Local HTML decks (`decks/<slug>/`)**
  - `deck.json` — deck UUID, title, theme preset/colors, bundled fonts, sections, `thumbnailSlideId`, and slide order
  - `slides/01-*.html` — deterministic, git-diffable `slider-html/1` `<section>` files with `<aside>` speaker notes
  - `assets/` — local images (`PNG`, `JPEG`, `WebP`, animated `GIF`, `SVG`) and videos (`MP4`, `WebM`)
  - `comments.json` — v2 review threads (`anchors[]`, `submissions[]`, `commentVersion`, ISO 8601 timestamps)
  - `.history/` (gitignored) — append-only `journal.jsonl` and snapshots powering session-grouped undo/redo
  - `exports/` (gitignored) — PDF, PNG, and standalone HTML outputs
- **Local Web Viewer, Commenting & Presenter (`apps/web` — TanStack Start on Vite + Nitro)**
  - Live-reloads automatically over SSE (`/api/decks/$deck/events`) with `Last-Event-ID` / `?after=` replay and `reset` recovery
  - **Viewer Selection & Comment Mode (`C`)**: click elements to select (`Shift`/`⌘`/`Ctrl`+click for multi-select, `C` to comment on selection), or enter Comment Mode to pin an element (model-frame 0..1 coordinates), drop a point pin, or drag a region (≥16×16 slide px)
  - **Comment Hand-off**: `Enter` in a draft saves and copies a `[Slide comments]` hand-off prompt to your clipboard (recording a `clipboard` submission); `Shift+Enter` inserts a newline; **Save only** stores without copying; **Copy**, **Copy slide comments**, and **Copy all open (N)** buttons in the comments pane; derived **copied** and **answered** badges; only people resolve threads
  - **Session-grouped Undo/Redo (`⌘/Ctrl+Z`, `⌘/Ctrl+Shift+Z`)**: reverts an uninterrupted stretch of agent commits in one step; rail highlights the last slide updated by an agent
  - **Animation Preview & Fullscreen Presenter (`P` / `/decks/$deck/present`)**: WAAPI build & keyframe playback, transitions, speaker notes (`N`), laser pointer (`L`), blackout (`B`), fullscreen (`F`), timer, and HTTP Range-seeking video playback
- **MCP Server (`packages/mcp-server`) & Agent Skill (`.agents/skills/slides/SKILL.md`, `.claude/skills/slides/SKILL.md`)**
  - Runs over **stdio** (`pnpm --silent mcp`) by default, and is also mounted as an optional **Streamable HTTP** endpoint at `/mcp` inside the web server
  - Ships `guide-core.md` + slides workflow instructions in MCP `instructions`, plus MCP resources (`slides://view`, `slides://decks/{deck}/comments`, `slides://decks/{deck}/comments/{id}`), prompt `address_comments(deck)`, and `notifications/resources/updated`
- **Dev Container & Local ready**
  - Pre-configured `.devcontainer/` with Node 24, pnpm, Playwright Chromium, and auto-forwarded port `4321`

## Security model (local mode)

`apps/web` runs in **local mode** with no authentication:

- **Loopback by default**: binds to `127.0.0.1` (`HOST=127.0.0.1`, port `4321`) unless `HOST` is overridden (for example inside `.devcontainer/devcontainer.json`).
- **Host allowlist & Origin checks on every route**: every HTTP route — HTML pages, server functions, SSE (`/api/decks/$deck/events`), asset bytes (`/api/decks/$deck/assets/$asset`), exports (`/api/decks/$deck/export`), and Streamable HTTP MCP (`/mcp`) — rejects unrecognized `Host` or `Origin` headers with `403`.
  - Allowed by default: `localhost`, `127.0.0.1`, `[::1]`, and devcontainer/Codespaces forwarding hosts (`*.app.github.dev`, `*.preview.app.github.dev`, `*.githubpreview.dev`, `*.gitpod.io`).
  - Add extra trusted hostnames or `*.suffix` patterns via `SLIDES_ALLOWED_HOSTS` (comma-separated).
- **Local trust assumption**: because there is no login or token in local mode, **any local process on your machine (or anything able to reach your forwarded port with an allowed Host) can read and modify decks via the web API or `/mcp`**. Do not expose the server directly to an untrusted network.

## Portable Single Binary (macOS Apple Silicon & Linux)

You don't need to copy this repository into your presentation projects. Build a self-contained `slides` binary once (targets: `darwin-arm64`, `linux-x64`, `linux-arm64`) and run it inside **any** folder:

```bash
pnpm build:binary      # builds dist/slides (current host)
pnpm build:binaries    # builds dist/slides-darwin-arm64, slides-linux-x64, slides-linux-arm64
```

Install onto your `PATH` (e.g. `cp dist/slides /usr/local/bin/slides`), then use it in any project:

```bash
cd ~/projects/my-talk
slides init --starter   # creates decks/, fonts/, .mcp.json, and .agents/skills/slides/SKILL.md
slides                  # starts local viewer, presenter, and HTTP /mcp for ./decks
slides mcp              # stdio MCP server pointed at the current directory (or --root <dir>)
slides export my-deck --format pdf   # pdf | png | png-all | html
slides setup            # verifies system Chrome/Chromium or downloads chrome-headless-shell
slides doctor           # checks workspace, custom fonts, Chromium, and native canvas
```

Visual captures (`slide_render`, `slide_render_animation`) and PDF/PNG exports talk to Chrome/Chromium directly over Chrome DevTools Protocol (CDP) — no Playwright driver required. `slides` automatically uses an installed Chrome/Chromium/Brave/Edge, a cached Playwright browser, or the headless shell downloaded by `slides setup`.

## Portable Docker Image (`linux/amd64` & `linux/arm64`)

The root [`Dockerfile`](Dockerfile) builds a self-contained runtime image containing the compiled `slides` binary + Debian Chromium (no Node, pnpm, or source code in the final image), and [`.github/workflows/release-binaries.yml`](.github/workflows/release-binaries.yml) publishes multi-arch images to `ghcr.io/<owner>/<repo>` on `v*` tags.

Build locally (or pull from GHCR):

```bash
docker build -t slides .
```

Run against **any** presentation folder on your machine (pass `-u "$(id -u):$(id -g)"` so created files match your host user):

```bash
# Viewer + presenter + HTTP /mcp on http://127.0.0.1:4321
docker run --rm -it \
  -p 127.0.0.1:4321:4321 \
  -u "$(id -u):$(id -g)" \
  -v "$PWD:/work" \
  slides

# Scaffold a new project (decks/, fonts/, .mcp.json, agent skill)
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/work" slides init --starter --mcp http

# Export PDF / PNG / standalone HTML without installing Chromium on the host
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/work" slides export my-deck --format pdf

# Stdio MCP directly inside the container
docker run --rm -i -u "$(id -u):$(id -g)" -v "$PWD:/work" slides mcp
```

## Custom Fonts

Alongside the 6 bundled fonts (`Inter`, `Geist`, `IBM Plex Sans`, `Geist Mono`, `IBM Plex Mono`, `Paper Mono`), drop `.woff2`, `.woff`, `.ttf`, or `.otf` files into either:

- **`fonts/`** (workspace-wide, available to every deck in the project)
- **`decks/<slug>/fonts/`** (deck-scoped; overrides workspace fonts with the same `fontId`/weight/style)

Family names, weights, and italic styles are inferred automatically from filenames (e.g. `SpaceGrotesk-Bold.woff2`, `Fraunces-SemiBoldItalic.ttf`, `BrandSans[wght].woff2`), or you can add an optional `fonts.json` manifest in the same folder:

```json
[
  {
    "fontId": "brand-sans",
    "family": "ACME Sans",
    "file": "ACME-Bold.woff2",
    "weight": "700",
    "style": "normal"
  }
]
```

Custom fonts work automatically across the web viewer & presenter, editor font pickers, Chromium `slide_render` captures, ECharts `chart_create`, Pele Mermaid diagrams, PDF/PNG exports, standalone offline HTML exports, and MCP (`fonts_list` / `font_import`).

## Quick start (Local dev)

Requires **Node ≥ 22** (Node 24 recommended) and **pnpm**.

```bash
pnpm install
pnpm playwright:install   # downloads Chromium for visual review & PDF/PNG exports
pnpm dev                  # opens viewer at http://127.0.0.1:4321
```

## Quick start (Dev Container or Docker — no local deps)

### Option A: VS Code / Cursor / Codespaces Dev Container
1. Open this repository and choose **Reopen in Container**.
2. `.devcontainer/devcontainer.json` builds an image with Node 24, pnpm, and Playwright Chromium pre-installed, runs `pnpm install`, auto-starts the viewer + `/mcp` via `.devcontainer/start-dev.sh`, and forwards port `4321` (auto-opening the preview).

### Option B: Docker Compose (run server + Chromium in Docker, drive from host agent)
```bash
docker compose up
```
This binds **`127.0.0.1:4321`** on your host for both the web viewer (`http://127.0.0.1:4321`) and Streamable HTTP MCP (`http://127.0.0.1:4321/mcp`), sharing `decks/` live with your workspace without installing Node, pnpm, or Chromium on the host.

## Connect your coding agent (MCP + Skill)

This repo ships:
- **MCP config**: [`.mcp.json`](.mcp.json) (Claude Code / Cursor / T3 Code / Antigravity) and [`.vscode/mcp.json`](.vscode/mcp.json) (VS Code) — pre-configured for the in-webserver Streamable HTTP endpoint at `http://127.0.0.1:4321/mcp`, so both host and containerized agents work without extra setup.
- **Agent Skill**: [`.agents/skills/slides/SKILL.md`](.agents/skills/slides/SKILL.md) and [`.claude/skills/slides/SKILL.md`](.claude/skills/slides/SKILL.md)

### Manual MCP registration examples

- **Streamable HTTP (recommended when viewer/container is running):**
  - **Claude Code**: `claude mcp add --transport http slides http://127.0.0.1:4321/mcp`
  - **Cursor / VS Code / T3 Code / Antigravity**: auto-reads `.mcp.json` / `.vscode/mcp.json` (`http://127.0.0.1:4321/mcp`).
- **Stdio (headless, no web server needed):**
  - **Claude Code**: `claude mcp add slides -- pnpm --silent mcp`
  - **Codex CLI**: `codex mcp add slides -- pnpm --silent mcp`
  - **Other MCP clients**: `{ "command": "pnpm", "args": ["--silent", "mcp"] }` with working directory set to this repo (or `SLIDES_ROOT=/abs/path/to/repo`).

## MCP Tools, Resources & Prompts

| Category | Tools / Surfaces |
| --- | --- |
| **Decks & Outline** | `decks_list`, `deck_create`, `deck_get`, `deck_set_outline` (`baseRev`, `order` with `id`/`key`, `sections`, `thumbnailSlideId`) |
| **HTML Authoring** | `slides_read` (1–3 `ids`), `slides_write` (1–3 existing slides, `format: "slider-html/1"`, `baseRev`), `slide_patch` (single slide `id`, `baseRev`), `slides_remove`, `slides_reorder` |
| **Themes** | `themes_list`, `theme_get`, `theme_apply`, `theme_swap` (remaps slide colors) |
| **Animations** | `slide_animate` (`id`, `baseRev`, `appear`/`disappear`/`preset`/`keyframes`/`clear`) |
| **Visual Inspection** | `slide_render` (`baseRev`, 1–3 `ids`, static or `afterStep`), `slide_render_animation` (`baseRev`, `id`, timestamped WAAPI storyboard) |
| **Local Media & Charts** | `assets_list`, `asset_import` (local `path` copy; `url` returns `UNAVAILABLE`), `fonts_list`, `font_import`, `chart_create` (Apache ECharts 2× PNG), `svg_create` (sanitized SVG) |
| **Comments** | `comments_list`, `comment_reply` (requires `commentVersion`; only people resolve) |
| **Exports & Docs** | `deck_export` (`pdf`, `png`, `png-all`, `html` → `decks/<slug>/exports/`), `slides_reference` |
| **MCP Resources** | `slides://view` (active viewer context), `slides://decks/{deck}/comments`, `slides://decks/{deck}/comments/{id}` |
| **MCP Prompt** | `address_comments(deck)` (records `mcp-prompt` submission and returns §7 hand-off text) |

## Local Images & Videos

Drop files into `decks/<slug>/assets/` or copy them with `asset_import`:

- **Images & animated GIFs**: `<img src="asset:photo.png" alt="..." style="position:absolute;left:128px;top:240px;width:960px;height:540px;object-fit:cover">`
- **SVGs**: `<img src="asset:diagram.svg" data-svg data-view-box="0 0 240 240" alt="..." style="...">`
- **Local MP4 / WebM videos**: `<x-video data-source="asset:walkthrough.mp4" alt="Demo" style="position:absolute;left:160px;top:180px;width:1280px;height:720px;object-fit:contain"></x-video>` (served with HTTP `206 Partial Content` range seeking in the viewer & presenter; YouTube IDs also supported via `youtube:<11-char-id>`).

## Diagrams & Code

- **Mermaid diagrams**: `<x-diagram style="position:absolute;left:128px;top:288px;width:1664px;height:560px;padding:32px">` holding Mermaid text (escape `<`, `>` and `&`). Rendered to SVG by [Pele](https://pele.run), Obsidian's Mermaid-compatible renderer, in the viewer, presenter and every export; scaled to fit the box, colored from the box or slide background and the deck theme, and typeset in the theme's body font. Invalid Mermaid is rejected on write with the parser's line and column.
- **Syntax-highlighted code**: `<x-code language="typescript" theme="github-dark" data-line-numbers data-highlights="|2|4-5">` is highlighted by [Shiki](https://shiki.style) (27 languages, 15 themes), with stepped line highlights and code steps while presenting.

## CLI Exports

Export from the viewer's **Export** menu, via `deck_export`, or directly from the terminal (writes under `decks/<slug>/exports/` by default):

```bash
pnpm export demo --format pdf       # decks/demo/exports/demo.pdf (1920×1080 pages)
pnpm export demo --format png       # decks/demo/exports/01-cover.png (--slide 2 for slide 2)
pnpm export demo --format png-all   # decks/demo/exports/01-*.png ...
pnpm export demo --format html      # decks/demo/exports/demo.html (single offline file + animations)
```

## Scripts

```bash
pnpm dev             # TanStack Start dev server + SSE + /mcp (http://127.0.0.1:4321)
pnpm build           # production Vite + Nitro build (.output/server/index.mjs)
pnpm build:binary    # single native binary for current host (dist/slides)
pnpm build:binaries  # native binaries for darwin-arm64, linux-x64, and linux-arm64
pnpm start           # run built Nitro server
pnpm mcp             # start stdio MCP server
pnpm typecheck       # TypeScript check across all packages and web app
pnpm test            # run unit & integration tests across all packages
```

## License

Copyright (C) 2026 Raphael Lüthy

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. See [LICENSE](LICENSE) for the full text.

The bundled Paper Mono fonts are licensed separately under the SIL Open Font License 1.1 (see `PaperMono-OFL.txt`).
