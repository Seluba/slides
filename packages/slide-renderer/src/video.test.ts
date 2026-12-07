import {
	type DeckDocument,
	type Element,
	type VideoSource,
	defaultStyle,
	fixtureId,
	twoSlideDeck,
} from "@slides/deck-model";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { renderStaticSlideDocument } from "./html";
import { SlideView, type SlideViewProps } from "./Slide";

const SLIDE = fixtureId(10);
const UPLOAD = fixtureId(500);
const YOUTUBE = fixtureId(501);
const GROUP = fixtureId(502);
const ASSET = fixtureId(900);
const frame = { x: 0, y: 0, width: 640, height: 360, rotation: 0 };

function videoEl(id: string, source: VideoSource, alt: string): Element {
	return {
		id,
		type: "video",
		name: "",
		placement: { kind: "absolute", frame },
		style: defaultStyle,
		locked: false,
		visible: true,
		builds: [],
		clips: [],
		source,
		fit: "cover",
		alt,
	};
}

/** Upload video at the root; YouTube video nested in a group. */
function deck(): DeckDocument {
	const doc = twoSlideDeck();
	const s = doc.slides[SLIDE]!;
	s.elements[UPLOAD] = videoEl(UPLOAD, { kind: "upload", assetId: ASSET }, "Upload clip");
	s.elements[YOUTUBE] = videoEl(YOUTUBE, { kind: "youtube", videoId: "dQw4w9WgXcQ" }, "Talk");
	s.elements[GROUP] = {
		id: GROUP,
		type: "group",
		name: "",
		placement: { kind: "absolute", frame },
		style: defaultStyle,
		locked: false,
		visible: true,
		builds: [],
		clips: [],
		layout: { kind: "free" },
		childIds: [YOUTUBE],
	};
	s.rootIds.push(UPLOAD, GROUP);
	return doc;
}

const render = (props: Partial<SlideViewProps> = {}, doc = deck()) =>
	renderToStaticMarkup(
		createElement(SlideView, {
			doc,
			slideId: SLIDE,
			assetUrl: (id) => `/assets/${id}`,
			...props,
		}),
	);

describe("video rendering", () => {
	it("draws network-free placeholders by default", () => {
		const html = render();
		expect(html).not.toMatch(/<video|<iframe|youtube/);
		expect(html).toContain('aria-label="Upload clip"');
		expect(html).toContain('aria-label="Talk"');
		expect(html.match(/data-media="placeholder"/g)).toHaveLength(2);
	});

	it("mounts manual-control players when playback is on", () => {
		const html = render({ mediaPlayback: true });
		const video = /<video [^>]*>/.exec(html)?.[0] ?? "";
		expect(video).toContain(`src="/assets/${ASSET}"`);
		expect(video).toContain(' controls=""');
		expect(video).toMatch(/ playsinline=""/i);
		expect(video).toContain('preload="metadata"');
		expect(video).not.toMatch(/autoplay|muted|loop/i);
		expect(video).toContain("object-fit:cover");
		const iframe = /<iframe [^>]*>/.exec(html)?.[0] ?? "";
		expect(iframe).toContain('src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"');
		expect(iframe).toMatch(/ referrerpolicy="strict-origin-when-cross-origin"/i);
		expect(iframe).toMatch(/ allowfullscreen=""/i);
		expect(iframe).toContain('title="Talk"');
		expect(iframe).not.toMatch(/autoplay=|mute|controls=0/);
	});

	it("unmounts players for elements that are not visible, including via a hidden parent", () => {
		const hiddenUpload = render({
			mediaPlayback: true,
			mediaVisible: (el) => el.id !== UPLOAD,
		});
		expect(hiddenUpload).not.toContain("<video");
		expect(hiddenUpload).toContain("<iframe");

		const hiddenGroup = render({ mediaPlayback: true, mediaVisible: (el) => el.id !== GROUP });
		expect(hiddenGroup).toContain("<video");
		expect(hiddenGroup).not.toContain("<iframe");

		const doc = deck();
		doc.slides[SLIDE]!.elements[UPLOAD]!.visible = false;
		const invisible = render({ mediaPlayback: true }, doc);
		expect(invisible).not.toContain("<video");
	});

	it("falls back to the placeholder when an upload has no URL", () => {
		const html = render({ mediaPlayback: true, assetUrl: () => null });
		expect(html).not.toContain("<video");
	});

	it("keeps static HTML free of players and network", () => {
		const html = renderStaticSlideDocument({
			doc: deck(),
			slideId: SLIDE,
			assetUrl: () => "data:video/mp4;base64,AAAA",
		});
		expect(html).not.toMatch(/<video|<iframe|<script|youtube/i);
		expect(html).not.toMatch(/https?:\/\//);
		expect(html).toContain(
			`content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;"`,
		);
		expect(html).toContain('aria-label="Upload clip"');
	});
});
