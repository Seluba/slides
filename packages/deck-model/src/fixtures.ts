import { defaultStyle, emptyDeck, emptySlide, makeTextElement } from "./defaults";
import type { Build, Clip, ClipKeyframe, DeckDocument, Element, TrackProperty } from "./document";
import { LIMITS } from "./primitives";

/** Deterministic UUIDs for fixtures and tests (valid v4 shape). */
export function fixtureId(n: number): string {
	const hex = n.toString(16).padStart(12, "0");
	return `00000000-0000-4000-8000-${hex}`;
}

/**
 * Clips at their longest spellings for size-limit tests: orders from 50 down, 200-quote
 * names, five-digit times ending at 30,000 ms, 17-digit values below 1e-5 and `ease-in-out`.
 * `rotation` comes first; keyframe ids count up from `firstId`.
 */
export function heavyClips(
	firstId: number,
	clips: number,
	tracksPerClip: number,
	keyframesPerTrack: number,
): Clip[] {
	const properties: TrackProperty[] = ["rotation", "x", "y", "opacity", "scale"];
	let next = firstId;
	return Array.from({ length: clips }, (_, c) => ({
		order: LIMITS.buildOrderMax - c,
		auto: false,
		name: '"'.repeat(LIMITS.nameChars),
		tracks: properties.slice(0, tracksPerClip).map((property) => ({
			property,
			keyframes: Array.from({ length: keyframesPerTrack }, (_, k) => ({
				id: fixtureId(next++),
				timeMs: LIMITS.clipTimeMs - (keyframesPerTrack - 1 - k) * 10,
				value:
					(property === "opacity" || property === "scale" ? 1 : -1) *
					0.0000012345678901234567,
				easing: "ease-in-out" as const,
			})),
		})),
	}));
}

/** Two-slide static fixture used by renderer/browser gates. */
export function twoSlideDeck(): DeckDocument {
	const deck = emptyDeck(fixtureId(1), "Fixture deck");
	const s1 = emptySlide(fixtureId(10), "Cover", "ready");
	const s2 = emptySlide(fixtureId(20), "Agenda", "ready");
	const title = makeTextElement(fixtureId(11), "slider", "h1", fixtureId(12));
	const sub = makeTextElement(
		fixtureId(13),
		"Self-hosted slides, built with Claude",
		"p",
		fixtureId(14),
	);
	const shape: Element = {
		id: fixtureId(15),
		type: "shape",
		name: "accent block",
		placement: {
			kind: "absolute",
			frame: { x: 1400, y: 160, width: 320, height: 320, rotation: 12 },
		},
		style: {
			...defaultStyle,
			fill: { kind: "solid", color: { token: "accent", fallback: "#2563eb" } },
			radius: { topLeft: 24, topRight: 24, bottomRight: 24, bottomLeft: 24 },
		},
		locked: false,
		visible: true,
		builds: [],
		clips: [],
		shape: "rounded",
	};
	s1.rootIds = [title.id, sub.id, shape.id];
	s1.elements = { [title.id]: title, [sub.id]: sub, [shape.id]: shape };
	s1.notes = "Welcome everyone. Introduce the project in one sentence.";

	const h2 = makeTextElement(fixtureId(21), "Agenda", "h2", fixtureId(22));
	const body = makeTextElement(fixtureId(23), "Why • What • How", "p", fixtureId(24));
	s2.rootIds = [h2.id, body.id];
	s2.elements = { [h2.id]: h2, [body.id]: body };
	s2.transition = { kind: "fade", durationMs: 300 };

	deck.slideOrder = [s1.id, s2.id];
	deck.slides = { [s1.id]: s1, [s2.id]: s2 };
	deck.thumbnailSlideId = s1.id;
	return deck;
}

/**
 * How closely a pose shown by compiled Web Animations must match `stepPoseAt`, per
 * property: the tolerance of the clip parity tests in the renderer and the browser.
 */
export const POSE_TOLERANCE: Record<TrackProperty, number> = {
	opacity: 0.01,
	x: 0.6,
	y: 0.6,
	scale: 0.01,
	rotation: 0.1,
};

/**
 * Clip playback fixture: one slide exercising every easing, implicit and explicit 0 ms
 * keyframes, rest poses carried across steps, builds overridden per property (D3), pop's
 * split curve, an instant build, a build-only step that moves an element its rest pose
 * scales, and basic builds whose opacity a clip holds or has lowered (they travel to and
 * from the resting opacity, not `style.opacity`). Shared by the renderer's compiler tests
 * and the app's playback, editor and server tests.
 */
export const CLIP_SLIDE = fixtureId(1);

let nextKey = 7000;
export const fixtureKeyframe = (
	timeMs: number,
	value: number,
	easing: ClipKeyframe["easing"] = "linear",
): ClipKeyframe => ({ id: fixtureId(nextKey++), timeMs, value, easing });

export const fixtureClip = (
	order: number,
	tracks: Partial<Record<TrackProperty, ClipKeyframe[]>>,
): Clip => ({
	order,
	auto: false,
	tracks: Object.entries(tracks).map(([property, keyframes]) => ({
		property: property as TrackProperty,
		keyframes: keyframes!,
	})),
});

export const fixtureBuild = (
	phase: Build["phase"],
	effect: Build["effect"],
	order: number,
	durationMs = 500,
	delayMs = 0,
): Build => ({ phase, effect, order, auto: false, durationMs, delayMs });

/** A pinned text element `fixtureId(n)` with the given motion. */
export function pinnedFixture(
	n: number,
	name: string,
	{
		builds = [],
		clips = [],
		rotation = 0,
		opacity = 1,
	}: {
		builds?: Build[];
		clips?: Clip[];
		rotation?: number;
		opacity?: number;
	} = {},
): Element {
	const el = makeTextElement(fixtureId(n), name, "p", fixtureId(n + 1000));
	return {
		...el,
		name,
		style: { ...el.style, opacity },
		placement: {
			kind: "absolute",
			frame: { x: 100 + n * 10, y: 100 + n * 5, width: 200, height: 100, rotation },
		},
		builds,
		clips,
	};
}

/** A deck whose one free-layout slide `CLIP_SLIDE` holds `elements`. */
export function clipDeckWith(elements: Element[]): DeckDocument {
	const doc = emptyDeck(fixtureId(99), "Clips");
	const slide = emptySlide(CLIP_SLIDE, "Clips", "ready");
	slide.layout = { kind: "free" };
	slide.elements = Object.fromEntries(elements.map((e) => [e.id, e]));
	slide.rootIds = elements.map((e) => e.id);
	doc.slides = { [CLIP_SLIDE]: slide };
	doc.slideOrder = [CLIP_SLIDE];
	return doc;
}

/** Three click steps; see the comments per element. */
export function clipDeck(): DeckDocument {
	const key = fixtureKeyframe;
	const clip = fixtureClip;
	const build = fixtureBuild;
	const pinned = pinnedFixture;
	return clipDeckWith([
		// Every track kind and easing; explicit-0 scale and opacity hold from slide entry; x and
		// y interleave; step 2 jumps rotation at 0 ms and continues x from its rest; step 3 is
		// a rise-out whose x the clip replaces while its rest pose is scaled.
		pinned(10, "a", {
			rotation: 15,
			builds: [build("out", "rise", 3, 600, 100)],
			clips: [
				clip(1, {
					opacity: [key(0, 0), key(300, 1, "ease-out")],
					x: [key(400, 120, "ease-in"), key(1000, 300, "ease-out")],
					y: [key(250, -40, "ease-in-out"), key(700, 60, "step"), key(900, 0)],
					scale: [key(0, 0.5), key(600, 1.2, "ease-in-out")],
					rotation: [key(1000, 45, "ease-out")],
				}),
				clip(2, {
					x: [key(500, -100, "ease-in-out")],
					rotation: [key(0, 90), key(800, 0, "ease-in")],
				}),
				clip(3, { x: [key(300, 50, "ease-in")] }),
			],
		}),
		// Pop-in (split curve) with a rotation clip.
		pinned(20, "b", {
			builds: [build("in", "pop", 1, 500, 200)],
			clips: [clip(1, { rotation: [key(700, 30, "ease-in")] })],
		}),
		// Rise-in whose y the clip replaces; the build's opacity survives.
		pinned(30, "c", {
			opacity: 0.8,
			builds: [build("in", "rise", 1, 600)],
			clips: [clip(1, { y: [key(400, -80, "ease-out")] })],
		}),
		// Left-in whose x the clip replaces (step easing first).
		pinned(40, "d", {
			builds: [build("in", "left", 2, 400, 100)],
			clips: [clip(2, { x: [key(200, 10, "step"), key(800, 50, "ease-in")] })],
		}),
		// Fade-in whose opacity the clip replaces.
		pinned(50, "e", {
			builds: [build("in", "fade", 1)],
			clips: [clip(1, { opacity: [key(0, 0.2), key(500, 0.9, "ease-in-out")] })],
		}),
		// A plain rise-in: a basic build.
		pinned(60, "f", { builds: [build("in", "rise", 2)] }),
		// Scaled by an explicit-0 hold, then a build-only rise: compiled so the rise adds 32 px.
		pinned(70, "g", {
			opacity: 0.6,
			builds: [build("in", "rise", 2, 500, 150)],
			clips: [clip(3, { scale: [key(0, 2), key(400, 1, "ease-out")] })],
		}),
		// An instant right-in beside an x clip: y holds, opacity jumps at the delay.
		pinned(80, "h", {
			builds: [build("in", "right", 1, 0, 250)],
			clips: [clip(1, { x: [key(500, 200, "ease-in")] })],
		}),
		// A fade-in before an explicit-0 opacity clip: it rests at 0.3 from
		// entry, so the fade ends at 0.3 and step 3 plays 0.3 → 1.
		pinned(90, "i", {
			builds: [build("in", "fade", 1)],
			clips: [clip(3, { opacity: [key(0, 0.3), key(500, 1, "ease-out")] })],
		}),
		// A clip lowers opacity to 0.4, then a fade-out leaves from there.
		pinned(100, "j", {
			builds: [build("out", "fade", 2, 500, 100)],
			clips: [clip(1, { opacity: [key(400, 0.4, "ease-in")] })],
		}),
	]);
}
