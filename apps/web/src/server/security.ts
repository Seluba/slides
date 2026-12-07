/**
 * Local-mode security posture (BASE_LAYER §11.5, §16.11):
 * - Binds to loopback (127.0.0.1) by default.
 * - Enforces a configurable Host allowlist (covering loopback + devcontainer/Codespaces forwarding)
 *   AND Origin checks on EVERY route (HTML, server fns, SSE, assets, exports, /mcp).
 * - No `node:` imports so `src/start.ts` remains safe in the client module graph.
 */

export const DEFAULT_LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]", "::1"] as const;

export const DEFAULT_FORWARDED_PATTERNS = [
	"*.app.github.dev",
	"*.preview.app.github.dev",
	"*.githubpreview.dev",
	"*.gitpod.io",
] as const;

export function parseAllowedHostPatterns(raw?: string): string[] {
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
		// Reject userinfo or path injection in Host header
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
		const suffix = cleanPattern.slice(1); // ".app.github.dev"
		return cleanHost.length > suffix.length && cleanHost.endsWith(suffix);
	}
	return cleanHost === cleanPattern;
}

export function isHostAllowed(hostHeader: string | null, patterns: readonly string[]): boolean {
	if (!hostHeader) return false;
	const hostname = extractHostname(hostHeader);
	if (!hostname) return false;
	return patterns.some((p) => matchesPattern(hostname, p));
}

export function isOriginAllowed(
	originHeader: string | null,
	patterns: readonly string[],
): boolean {
	// Requests without Origin (same-origin GETs, curl, stdio/local HTTP MCP clients) are allowed.
	if (originHeader === null) return true;
	const trimmed = originHeader.trim();
	if (!trimmed || trimmed === "null") return false;
	try {
		const url = new URL(trimmed);
		if (url.protocol !== "http:" && url.protocol !== "https:") return false;
		return patterns.some((p) => matchesPattern(url.hostname.toLowerCase(), p));
	} catch {
		return false;
	}
}

export function localSecurityRejection(
	request: Request,
	env?: Record<string, string | undefined>,
): Response | null {
	const sourceEnv =
		env ?? (typeof process !== "undefined" ? process.env : undefined);
	const patterns = parseAllowedHostPatterns(sourceEnv?.SLIDES_ALLOWED_HOSTS);

	// Use Host header when present; fall back to request URL host for synthetic internal requests.
	const hostHeader =
		request.headers.get("host") ??
		(() => {
			try {
				return new URL(request.url).host;
			} catch {
				return null;
			}
		})();

	if (!isHostAllowed(hostHeader, patterns)) {
		return new Response("Forbidden host", {
			status: 403,
			headers: { "content-type": "text/plain; charset=utf-8" },
		});
	}

	const origin = request.headers.get("origin");
	if (!isOriginAllowed(origin, patterns)) {
		return new Response("Forbidden origin", {
			status: 403,
			headers: { "content-type": "text/plain; charset=utf-8" },
		});
	}

	return null;
}
