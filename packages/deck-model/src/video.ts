import { YOUTUBE_VIDEO_ID } from "./document";

const YOUTUBE_HOSTS = new Set([
	"youtube.com",
	"www.youtube.com",
	"m.youtube.com",
	"music.youtube.com",
]);
const YOUTUBE_PATH = /^\/(?:shorts|embed|live)\/([^/]+)\/?$/;

/**
 * Extracts the video id from a pasted YouTube link, or returns null. Accepts only https
 * links without credentials or a non-default port on youtube.com (bare, www, m, music) as
 * `/watch?v=ID`, `/shorts/ID`, `/embed/ID` or `/live/ID`, and `youtu.be/ID`.
 */
export function parseYouTubeUrl(input: string): string | null {
	let url: URL;
	try {
		url = new URL(input.trim());
	} catch {
		return null;
	}
	if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
	const host = url.hostname.toLowerCase();
	let id: string | null | undefined;
	if (host === "youtu.be") id = /^\/([^/]+)\/?$/.exec(url.pathname)?.[1];
	else if (YOUTUBE_HOSTS.has(host))
		id =
			url.pathname === "/watch" || url.pathname === "/watch/"
				? url.searchParams.get("v")
				: YOUTUBE_PATH.exec(url.pathname)?.[1];
	return id && YOUTUBE_VIDEO_ID.test(id) ? id : null;
}
