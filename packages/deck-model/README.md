# @slider/deck-model

The data model every other package speaks. Types, operations, validation, and HTML
interchange for 1920x1080 decks. Pure TypeScript whose only dependencies are Zod and
parse5 (the HTML parser) — no React, DOM, database, or network. Import the root and work with typed values.

```ts
import { applyOps, parseDeckDocument, serializeSlide } from "@slider/deck-model";
```

[`src/index.ts`](src/index.ts) lists the public surface by name. Schemas and helpers it
does not list are internal to the package.

## The document

A [`DeckDocument`](src/document.ts) is a typed structure treated as immutable:
it is read whole, and every change produces a new value. It carries `theme`, `faces`
(font references), `slideOrder`, `slides` (keyed by id, each holding `rootIds` plus
an element map), and `sections`. Elements are a discriminated union on `type`:
`text`, `container`, `group`, `shape`, `connector`, `icon`, `image`, `svg`, `video`,
`table`, `code`, and `diagram`. Coordinates live in a 1920x1080 space (`SLIDE_WIDTH` x `SLIDE_HEIGHT`),
and `emptyDeck`, `emptySlide` and `makeTextElement` build minimal starting points.
Start from `defaultTheme`, `defaultInsets`, `defaultStyle`, and `defaultTypography` for
sensible values rather than hand-building them; these and the builders live in
[`defaults.ts`](src/defaults.ts), and the theme presets (`THEME_PRESETS`) in
[`themes.ts`](src/themes.ts). [`fixtures.ts`](src/fixtures.ts) is for tests
only (`fixtureId`, `twoSlideDeck`, `heavyClips`, and the clip playback fixture `clipDeck`
with its builders and `POSE_TOLERANCE`). Numeric ranges the schemas enforce
are named in `BOUNDS` (build and transition timing included), count caps in `LIMITS`. To walk a slide's element tree use
`walkElements`, `childIdsOf`, `isParentElement` and `parentOf` instead of testing for
`container`/`group` by hand; `resolveColor(theme, paint)` resolves a token paint.

A `video` element has `source`, `fit` (`contain` | `cover`), and `alt`. `source` is
`{ kind: "upload", assetId }` or `{ kind: "youtube", videoId }`, where `videoId` is
11 characters of `[A-Za-z0-9_-]`; the model never stores a video URL. Videos always
play with manual controls and audio on, so there is no autoplay, loop, or mute
field. Animated GIFs stay `image` elements. `parseYouTubeUrl(url)` turns a pasted
https link on youtube.com (bare, `www`, `m`, `music`: `/watch?v=`, `/shorts/`,
`/embed/`, `/live/`) or `youtu.be` into a `videoId`, and returns `null` for anything
else, including links with credentials, other hosts, and malformed ids.
`slideAssetRefs` returns an uploaded video's nested `source` object, so rewriting
`assetId` on it updates the video.

An element's optional `motionKey` is unique on its slide. A slide `transition`
is `none`, `fade`, `push`, or `magic`. The model stores `magic`. Playback in the
app currently crossfades it the same way as `fade`. `slide.sources` is the legacy
transcript-link list. It is still part of the document. The transcript UI is gone.

A `diagram` element holds `source` (Mermaid text, up to 10,000 characters) and `padding`.
The model stores the text only; renderers draw it with Pele, and the store rejects a write
whose new or changed diagram does not parse.

A `code` element holds `code` (up to 20,000 characters), a `language` from
`CODE_LANGUAGES` and a `theme` from `CODE_THEMES` (Shiki ids; `CODE_LANGUAGE_LABELS` and
`CODE_THEME_LABELS` name them), `fontSize`, `lineHeight`, `padding`, `lineNumbers`, and
`whitespace` (draw spaces and tabs). `highlights` is a list of 1-based line ranges
(`"3"`, `"2-4"`, `"1,5-7"`) of up to 20 entries: the first is emphasized on the slide (`""`
emphasizes nothing; use `[]`, not `[""]`, for no highlight) and each later entry is one
presentation step. `parseLineRanges` and `normalizeLineRanges` read the grammar. `steps` (default `[]`, up to 30) are later versions of the code,
`{ title, code }`, each a complete snapshot as in the Code Steps plugin's format.
[`codeFrames`](src/code.ts) is the one reading of both lists: frame 0 is the slide, then one
frame per highlight after the first, then one per hunk (`diffLines`: a block of contiguous
changed lines) of each code step. A frame carries the code, a key per line that survives
while the line is unchanged, and the lines the current step has changed so far.
`codeStepCount` is the number of presentation steps, and `codeSnapshotFrame` the frame that
shows a step complete. [`codesteps.ts`](src/codesteps.ts) reads the plugin's
`.codesteps/<name>/presentation.yaml` (`parseCodeStepsManifest`, `readCodeSteps`) and
`codeStepsImport` turns the snapshots into `code` and `steps`, optionally cropped to a line
range of the first snapshot that `mapLineSpan` carries through every change; it throws an
error with a user-facing message when a step is too long.

Every element carries `builds` (up to one `in` and one `out`: `effect`, `order`, `auto`,
`durationMs`, `delayMs`) and `clips`, its keyframed motion. A clip is `{ order, auto, name?,
tracks }`, with at most one clip per `order` and 8 per element. Each track animates one
`property`: `opacity` (0..1, replaces `style.opacity`), `x`/`y` offsets in px, `scale` (0..4,
multiplies) or `rotation` (degrees, offset). A track holds 1–64 keyframes `{ id, timeMs,
value, easing }`, with times strictly increasing up to 30,000 ms (`LIMITS`).
Parsing defaults `clips` to `[]`. In `element.set` changes, `clips` is optional with no
default, so an unrelated change never clears them; write `clips: []` to clear.
[`motion.ts`](src/motion.ts) is the one interpreter: `slideMotion` turns builds, clips,
code highlights and code steps into numbered steps plus warnings; `hiddenAfter`, `restingAfter` and
`stepPoseAt` give what shows and where after or during a step; and `motionSummary` words
the steps. [`motion-edit.ts`](src/motion-edit.ts) is the authoring side: `editMotion` and
`editClips` return the `element.set` ops for an edit.
`editClips` adds, removes, clears and arranges clips, and upserts keyframes at exact
millisecond times, preserving existing keyframe IDs and easing unless supplied.
A refused edit is a `MotionRejection`: a stable `code` (`MOTION_REJECTION_CODES`), the
sentence the editor shows as `reason`, and the values that sentence interpolates. Key on
the code, never on the sentence.
[`recipes.ts`](src/recipes.ts) compiles the named presets (`PRESET_NAMES`) to tracks;
`presetClipEdit(slide, el, preset, params, placement)` checks the parameters, works out
the pose the element rests at before the step and returns the `editClips` edit.

Every document carries `schemaVersion` (currently `1`, also exported as
`DECK_MODEL_SCHEMA_VERSION`). Nothing auto-migrates an older version at read
time: an unrecognized version fails validation, and you write an explicit
migration instead.

## Editing: operations, not merges

Changes are explicit [`DeckOp`](src/operations.ts) objects rather than recursive
patches, which keeps every intermediate step spelled out and replayable. A
`DeckCommand` carries 1–2,000 of them with its ids, the expected deck version and a
label, and `deckOp` is a discriminated union with these
kinds: `deck.set`, `slide.insert`, `slide.remove`, `slide.set`, `slides.order`,
`element.insert`, `element.set`, `element.remove`, `element.reparent`,
`elements.order`, and `table.cell.set`. Changes to mutable fields use `*Changes`
objects (`slideMetadataChanges`, `elementChanges`, and the table cell changes) — never `set` on
ids, types, or children, which merge-by-value patches cannot express correctly.

[`applyOps`](src/apply.ts) takes a document plus ops and returns an `ApplyResult`
carrying the next document, the changed slide ids, and the **inverse ops** in the
order needed to undo the change. Returning inverses is the only undo mechanism in
the system: the server stores them with each revision, and undo replays a history
group's inverses as a new command at the head (the editor asks the server), so undo/redo is just more history, never a hidden branch.

```ts
const { doc, inverse, changedSlideIds } = applyOps(current, ops);
```

Every result document is re-validated before it is returned: element ids match their
map keys, `rootIds`/`childIds` resolve and reach every element exactly once (no cycles
or orphans), and per-slide and per-deck caps hold. A malformed document throws
`DeckValidationError` carrying structured [`Diagnostic`](src/validation.ts)s — one
violation per row, each with a dotted `path`, a machine `code`, a `severity` and a
human `message`, plus optional `slideId`/`elementId`, `property`, `expected`/`received`,
and `suggestion` — so the same shape drives server responses, tool feedback, and UI.

`parseDeckDocument` is the boundary: it turns unknown JSON (a database row, a
backup file, an uploaded deck) into a validated `DeckDocument`. Design your own
`DeckDocument` values freely, but anything arriving from the outside should go
through it first; `parseSlide` does the same for a single slide. Both throw
`DeckValidationError`. The HTML parser, `parseSlideHtml`, instead returns a
`ParseResult` or a `ParseFailure` carrying `diagnostics`, so you can decide what to do
with a rejected slide rather than having it blow up.

## HTML interchange (`slider-html/1`)

The format a user can paste and read, and the format agent tools both consume and
emit. One `<section>` per slide with inline styles only, a final `<aside>` holding
speaker notes, plus custom elements for shapes, icons, connectors, and videos.
A video is `<x-video data-source="asset:<uuid>" alt="…" style="…;object-fit:contain">`
or `data-source="youtube:<id>"`, with no children. The parser rejects URLs in
`data-source`, `src`/`autoplay` attributes, and `<video>`/`<iframe>` tags.
A code block is `<x-code language="typescript" theme="github-dark" data-line-numbers
data-whitespace data-highlights="|2|4-5" style="…;font-size:32px;line-height:1.5">` with
the escaped code as its only content. Like `<pre>`, one newline after the opening tag and
one before the closing tag (with that line's indentation) are formatting, so the
serializer's output round-trips exactly. Short language names (`ts`, `py`, `sh`, …) are
accepted and stored canonically. Code steps are one JSON attribute,
`data-steps='[{"title":"…","code":"…"}]'`, omitted when there are none. When replacing a slide
(`existing`), a present attribute is authoritative and `data-steps=""` clears; an `<x-code>`
that omits it keeps the steps of the existing code element with the same `data-id`.
A diagram is `<x-diagram style="…;padding:32px">` with the escaped Mermaid text as its only
content, under the same newline rule as `<x-code>`.
Builds are `data-build-in`/`data-build-out="<effect> [order] [auto]"`, with optional
`-ms` and `-delay-ms` attributes. An omitted duration means 300 ms. `order` is the stored
value, not the 1-based step number. Clips are one JSON attribute, `data-clips='[…]'`, which
is omitted when there are none. When replacing a slide (`existing`), a present attribute is
authoritative and `data-clips=""` clears. An element that omits it keeps the clips of the
existing element with the same `data-id`, and its id is listed in `preservedClips`. An
existing element with clips whose id is gone yields a `CLIPS_DROPPED` warning.

```ts
const html = serializeSlide(slide, { doc });
const parsed = parseSlideHtml(html, { doc, slideId, existing?, newId? });
if (parsed.ok) use(parsed.slide); else report(parsed.diagnostics);
```

Both work on one slide: `serializeSlide` takes the `Slide` plus the `doc` for theme
resolution, and `parseSlideHtml` takes the HTML plus the `doc` (theme and faces) and the
id the parsed slide gets.

[`serialize.ts`](src/html/serialize.ts) is deterministic: stable attribute order,
canonical units, escaped text. Regenerating the same deck yields identical bytes,
and two structurally equal documents never differ — which is what makes the
document safe to hash, cache, and diff.

[`parseSlideHtml`](src/html/parse/index.ts) is strict: nothing visible is silently
dropped, so an unknown tag, property or unit is an error and rejects the whole slide.
Omitted attributes and declarations take the documented defaults (`HTML_DEFAULTS`). A
rejected parse returns `ParseFailure` carrying `diagnostics`; a parse that succeeds may
still return `warnings` you should read rather than discard.

Colors are stored as `PaintColor` — either a literal `{ value: color }` or a token
reference `{ token, fallback }`. The inline styles in the HTML are always the
resolved literal value; when a paint comes from a token, `data-bindings` records
which token it was and its fallback, so the binding survives a re-theme without the
markup needing to change. Inline run marks do the same on their `<span>`
(`data-bindings` keys `marks.color` and `marks.font`); a span without it reads as
literal marks. Color tokens resolve against `Theme.colors` and font
tokens against `Theme.fonts`, which maps font ids declared in the deck's `faces`.
`THEME_PRESETS` are editable snapshots, deliberately never live links to a deck's
current theme.

The CSS handling the serializer and parser share lives in [`html/css.ts`](src/html/css.ts)
(`parseDeclarations`, `serializeDeclarations`, `parseColor`/`colorToCss`, `parsePx`/`px`,
`parseBoxShorthand`, and `parseFill`/`fillToCss`, whose gradients take a `resolve`
callback for paint colors). It is internal to the package.

## Geometry

[`geometry.ts`](src/geometry.ts) provides the shared primitives the editor and the
align tools all build on: `frameBounds` for rotated frames, `unionRects` for
multi-selection bounds,
`snapBounds`/`snapCandidates` for snap math,
`alignDeltas` and `distributeDeltas` for align and distribute. All are pure and
frame-in/frame-out.

## Notes for callers

- `Diagnostic.path` is a dotted path into the document (for example
  `slides.<id>.elements.<id>.placement`), stable across releases — prefer
  matching it over parsing the human `message` if you key on diagnostics.
- JSON columns, wire payloads, and backup files all re-run through this model. The
  model trumps stored bytes: if the two disagree the document is invalid, and no
  auto-migration runs at read time — write an explicit migration instead.
- The bounded primitive schemas in [`primitives.ts`](src/primitives.ts) (`color`
  as canonical `#rrggbb`/`#rrggbbaa`, `num(min, max)`, `uuid`, `insets`, `layout`,
  `fill`, `track`, `style`) are reused by every other schema here, so changing a
  range means one edit, not a sweep. The package exports the ones callers validate
  with (`uuid`, `insets`, `fill`, `border`, `typography`; from `document.ts` also
  `theme`, `transition`, …); the rest are internal.
- `element.set` changes take every field optional. A field the document schema
  defaults (`clips`, `steps`) is taken without that default and undo writes the
  default back for an element that lacked it. A field the document may omit
  (`motionKey`, `sketch`) also takes `null`, which removes it, and undo writes `null` for
  an element that lacked it. All of this is derived from the schema, so a new defaulted
  or optional element field is declared once, in [`document.ts`](src/document.ts).
- The browser renderer is a separate package (`@slider/slide-renderer`). This one
  never emits React or HTML.

Connectors (`<x-connector>`) take `x1 y1 x2 y2`, `route`, `head-start`, `head-end` and an optional
`sketch="architect|artist|cartoonist"` (hand-drawn rendering, seeded by the element id; absent means
architect).
