import { easingName, trackProperty } from "../document";
import { LIMITS } from "../primitives";
import { escapeAttr } from "./serialize";

/**
 * Worst-case length of each JSON unit `clipsAttr` emits for a valid clip, through `encode`
 * (identity: the attribute value parse5 hands the parser; `escapeAttr`: the HTML text).
 * Every field takes its longest valid spelling: the longest property and easing names, the
 * largest order and timeMs, a 200-character name of the character whose escape is longest
 * (`"` is 7 escaped as `\&quot;`, a control or lone surrogate 6 as `\u0001`), and the
 * longest finite number in any TRACK_RANGES: 17 significant digits in [1e-6, 1e-5), 25
 * characters (exponent spellings below 1e-6 top out at 24). Each unit counts a trailing
 * comma, so sums over-count by one per array.
 */
function clipUnitChars(encode: (s: string) => string) {
	const json = (v: unknown) => encode(JSON.stringify(v)).length;
	const longest = (names: readonly string[]) =>
		names.reduce((a, b) => (b.length > a.length ? b : a));
	const name = Math.max(
		...['"', "\u0001", "\ud800", "&", "<"].map((c) => json(c.repeat(LIMITS.nameChars))),
	);
	return {
		list: json([]),
		clip:
			json({ order: LIMITS.buildOrderMax, auto: false, name: "", tracks: [] }) -
			json("") +
			name +
			1,
		track: json({ property: longest(trackProperty.options), keyframes: [] }) + 1,
		keyframe:
			json({
				id: "00000000-0000-0000-0000-000000000000",
				timeMs: LIMITS.clipTimeMs,
				value: -0.0000012345678901234567,
				easing: longest(easingName.options),
			}) + 1,
	};
}

const TRACKS_PER_CLIP = trackProperty.options.length;

/**
 * Upper bound on one element's `data-clips` value as parsed (unescaped): 8 clips, 5 tracks
 * each, and the per-slide keyframe cap (below 8 × 5 × 64). Canonical output always fits;
 * the parser rejects longer values before JSON.parse.
 */
export const CLIPS_ATTR_MAX_CHARS = (() => {
	const u = clipUnitChars((s) => s);
	const clips = LIMITS.clipsPerElement;
	const tracks = clips * TRACKS_PER_CLIP;
	const keyframes = Math.min(tracks * LIMITS.keyframesPerTrack, LIMITS.keyframesPerSlide);
	return u.list + clips * u.clip + tracks * u.track + keyframes * u.keyframe;
})();

/**
 * Upper bound on the serialized HTML all `data-clips` attributes of one valid slide add:
 * every element carries the attribute (` data-clips=""` plus the list brackets), and since
 * each clip holds a track and each track a keyframe, clips ≤ min(200 × 8, 2,000) and
 * tracks ≤ 2,000 keyframes. Input caps add this to their clip-free allowance so whatever
 * slides_read returns can be written back.
 */
export const SLIDE_CLIPS_HTML_MAX_CHARS = (() => {
	const u = clipUnitChars(escapeAttr);
	const elements = LIMITS.elementsPerSlide;
	const keyframes = LIMITS.keyframesPerSlide;
	const clips = Math.min(elements * LIMITS.clipsPerElement, keyframes);
	const tracks = Math.min(clips * TRACKS_PER_CLIP, keyframes);
	const attr = ' data-clips=""'.length + u.list;
	return elements * attr + clips * u.clip + tracks * u.track + keyframes * u.keyframe;
})();
