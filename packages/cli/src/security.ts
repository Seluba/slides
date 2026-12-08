const DEFAULT_LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]", "::1"] as const;
const DEFAULT_FORWARDED_PATTERNS = [
	"*.app.github.dev",
	"*.preview.app.github.dev",
	"*.githubpreview.dev",
	"*.gitpod.io",
] as const;

function parseAllowedHostPatterns(raw?: string): string[] {
	const patterns = new Set<string>([...DEFAULT_LOOPBACK_HOSTS, ...DEFAULT_FORWARDED_PATTERNS]);
	if (raw) {
		for (const item of raw.split(",")) {
			const trimmed = item.trim().toLowerCase();
			if (trimmed) patterns.add(trimmed);
		}
	}
	return [...patterns];
}

function extractHostname(hostHeader: string): string | null {
	const trimmed = hostHeader.trim();
	if (!trimmed || /\s/.test(trimmed)) return null;
	try {
		const url = new URL(`http://${trimmed}`);
		if (url.username || url.password || url.pathname !== "/") return null;
		return url.hostname.toLowerCase();
	} catch {
		return null;
	}
}

function matchesPattern(hostname: string, pattern: string): boolean {
	if (pattern === "*") return true;
	const cleanHost = hostname.replace(/^\[|\]$/g, "");
	const cleanPattern = pattern.replace(/^\[|\]$/g, "");
	if (cleanPattern.startsWith("*.")) {
		const suffix = cleanPattern.slice(1);
		return cleanHost.length > suffix.length && cleanHost.endsWith(suffix);
	}
	return cleanHost === cleanPattern;
}

export function localSecurityRejection(request: Request): Response | null {
	const patterns = parseAllowedHostPatterns(process.env.SLIDES_ALLOWED_HOSTS);
	const hostHeader =
		request.headers.get("host") ??
		(() => {
			try {
				return new URL(request.url).host;
			} catch {
				return null;
			}
		})();

	if (!hostHeader) {
		return new Response("Forbidden host", { status: 403 });
	}
	const hostname = extractHostname(hostHeader);
	if (!hostname || !patterns.some((p) => matchesPattern(hostname, p))) {
		return new Response("Forbidden host", { status: 403 });
	}

	const origin = request.headers.get("origin");
	if (origin !== null) {
		const trimmed = origin.trim();
		if (!trimmed || trimmed === "null") {
			return new Response("Forbidden origin", { status: 403 });
		}
		try {
			const url = new URL(trimmed);
			if (
				(url.protocol !== "http:" && url.protocol !== "https:") ||
				!patterns.some((p) => matchesPattern(url.hostname.toLowerCase(), p))
			) {
				return new Response("Forbidden origin", { status: 403 });
			}
		} catch {
			return new Response("Forbidden origin", { status: 403 });
		}
	}

	return null;
}
