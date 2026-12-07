# @slider/slide-renderer

Renders `@slider/deck-model` `DeckDocument`s into React elements or static
HTML. The only package that draws slides; every surface that shows a slide — the
editor stage, dashboard and rail thumbnails, the presenter and audience windows,
server-side PNG/PDF capture — goes through here, so a slide looks identical in all
of them.

```ts
import { SlideStyles, SlideView, renderStaticSlideDocument } from "@slider/slide-renderer";
```

[`src/index.ts`](src/index.ts) lists the public surface by name; anything it does not list
is internal to the package. Besides the views and the static path it lists the helpers the
editor draws with: `typographyToCss` and `insetsToCss`, `connectorPath` and the sketch
strokes (`roughLinePath`, `sketchOptions`) for live connector and toolbar previews, and
`codePalette` for a code theme's colors. For animation it lists the pose helpers
(`poseToCss`, `boundaryStyles`) and the Web Animations compiler in
[`animation.ts`](src/animation.ts) (`compileStep`, `compiledStep`, `playClipAnimations`,
`bezierParam`, `splitBezier`) that the presenter and the agent's animation capture share.

## Two rendering modes

**React, in a browser.** `<SlideView doc slideId />` renders the live slide tree
the editor mounts on its stage. Supply either a prebuilt `Resolver` or an
`assetUrl` callback (SlideView builds a resolver from the document when you pass
only `assetUrl`), plus the optional `dataAttributes` and `elementStyle` hooks the
editor uses for selection targets and animation.
`<ElementView>` renders a single element when a caller needs one. Both are
controlled: they read the document and props and hold no document or selection state
(a code block only latches its running change animation), so pointer handling and
selection live outside them. A surface that mounts `<SlideView>` renders
`<SlideStyles />` once: the `<style>` element carrying `SLIDE_ROOT_CSS`.

**Static HTML, on the server.** [`renderStaticSlideDocument()`](src/html.ts)
returns a complete, self-contained HTML string for one slide: no scripts, no
external resources, inline styles only, and a CSP that allows only `data:` fonts and
`data:`/`blob:` images. With `afterStep` it draws the slide as it stands after that many
animation steps; without it, the slide at rest. `renderStaticSlideMarkup` (the `<section>`
alone) and `staticHtmlDocument` compose several slides into one document, as the PDF
export does. The markup carries no readiness signal; the app's capture code waits for
fonts and images before it screenshots.

## Resolvers — the injection seam

The renderer never reaches for a database, environment, or global store, and — as
the comment on `SLIDE_ROOT_CSS` puts it — deck pixels never depend on application
typography or a CSS preflight. A [`Resolver`](src/styles.ts) has exactly three
members — `color`, `fontFamily`, and `assetUrl` — and `createResolver(doc, assetUrl)`
builds one from a document plus your asset lookup. That seam is how the same deck
renders under a different theme, dataset, or asset host without the renderer ever
learning which.

## Style functions

Style conversion is split into small pure functions in [`styles.ts`](src/styles.ts)
— `fillToCss(fill, resolver)`, `styleToCss(style, resolver)`,
`typographyToCss(typography, resolver)`, `layoutToCss`, `insetsToCss`,
`placementToCss` and `elementBaseCss(element, resolver)`. Each converts one model type
to CSS, and the React and static paths compose the same functions so the two modes
cannot drift apart. The package exports `typographyToCss` and `insetsToCss` (the editor's
inline text editor matches the rendered text with them); the others are internal.
[`SLIDE_ROOT_CSS`](src/Slide.tsx) is the slide-root reset and sizing emitted once per
document (a `1920x1080` root with contained layout), not per element: `<SlideStyles />`
in React, and part of the `css` a caller passes to `staticHtmlDocument`.

Element types dispatch through a single switch in
[`Element.tsx`](src/Element.tsx): `text` through `<RichTextView>`, `container` and
`group` as nested children, `shape` as a `<div>` (with `border-radius` for
ellipses) or an inline `<svg>` whose path comes from
[`shapePath`](src/shapes.ts), `connector` as an `<svg>` path chosen by
`connectorPath`, `table` as an HTML table with the model's column widths and cell
text, and `image`/`svg` as elements the caller's `assetUrl` callback resolves.
That asset callback is the only place the renderer learns where bytes live.
`icon` is a positioned box with `data-icon` set to the icon name, holding the Lucide
glyph that [`icons.ts`](src/icons.ts) bundles for every name in the model's
`SLIDE_ICONS`; a name outside that list renders the empty box.

Connectors with a sketch other than Architect are drawn by [`rough.ts`](src/rough.ts):
the route and both arrowheads become hand-drawn strokes seeded by the element id, so
the editor and a static export share one stroke. Shapes have no sketch.

`video` renders a dark placeholder with a play glyph and the `alt` (or `name`)
label unless the caller passes `mediaPlayback` to `SlideView` (default `false`).
The placeholder loads nothing. With playback on, an upload becomes
`<video controls playsInline preload="metadata">` (never autoplay or muted), and a
YouTube source becomes an iframe on `https://www.youtube-nocookie.com/embed/<id>`
with fullscreen allowed and `referrerPolicy="strict-origin-when-cross-origin"`. The
optional `mediaVisible(el)` callback reports whether an element is currently shown
(for example, after its build step). When it returns `false`, or the element or an
ancestor is hidden, the player unmounts so audio stops. Static HTML never enables
playback, so its markup and CSP do not change.

`code` renders through a synchronous Shiki highlighter (JavaScript regex engine,
every supported grammar and theme bundled) in [`code.tsx`](src/code.tsx), so it works
the same in the browser and in server capture. Tokens become inline colors; the block
uses the theme's background unless the element has a fill, and IBM Plex Mono, which
the app and exports both embed. The optional `codeStep(el)` callback picks which
frame of the model's `codeFrames` is shown (default 0): first the `highlights` entries,
then the hunks of the element's code steps. Lines outside a highlight dim and the
emphasized lines get a tinted bar; when the code is taller than its frame, the content
slides so the emphasis or the change is in view. Highlight moves animate with CSS
transitions (`CODE_TRANSITION_MS`). A code change animates only when the frame moves one
forward on a mounted block: the removed lines stay mounted for that frame, fade out and
collapse, and the new lines grow into the gap and fade in (`CODE_CHANGE_MS`, keyframes in
`SLIDE_ROOT_CSS`). A first render, Back and jumps draw the frame at rest, so static markup
never contains a running animation. `prefers-reduced-motion` turns both off.

## Performance

`<SlideView>` and `<ElementView>` are stateless function components, so the usual
React semantics apply: they re-render together with their parent. Callers that need
finer control (the editor canvas) can memoize the slide subtree themselves, keyed
on the document version or the slide id. Editor chrome lives in
`apps/web/src/features/editor`, never here.

## Boundaries

Source files: [`Slide.tsx`](src/Slide.tsx), [`Element.tsx`](src/Element.tsx),
[`shapes.ts`](src/shapes.ts), [`styles.ts`](src/styles.ts), [`icons.ts`](src/icons.ts),
[`rough.ts`](src/rough.ts), [`code.tsx`](src/code.tsx), [`pose.ts`](src/pose.ts) and
[`animation.ts`](src/animation.ts) (keyframe poses as CSS and Web Animations), and
[`html.ts`](src/html.ts) (the static/render path). No server-only code and no
database or filesystem access belongs here. The package depends on
`@slider/deck-model`, React and React DOM, Lucide's icons and Shiki (core, JavaScript
engine, grammars and themes) and nothing else, and never imports the web app.
Anything environment-specific — fonts, assets, Chromium, auth — is passed in.
