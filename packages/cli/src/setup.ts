import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	ChromiumRenderer,
	discoverChromiumExecutable,
	slidesChromiumCacheDir,
} from "@slides/deck-store";

const CFT_API_URL =
	"https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json";

function cftPlatform(): "mac-arm64" | "linux64" | null {
	if (process.platform === "darwin" && process.arch === "arm64") return "mac-arm64";
	if (process.platform === "linux" && process.arch === "x64") return "linux64";
	return null;
}

export async function runSetup(opts: { force?: boolean } = {}): Promise<void> {
	const existing = discoverChromiumExecutable();
	if (existing && !opts.force) {
		console.log(`Found Chromium at: ${existing}`);
		const renderer = new ChromiumRenderer({ executablePath: existing });
		try {
			const { version } = await renderer.ready();
			console.log(`Verified Chromium launch (${version}). Ready for slide_render & PDF/PNG export.`);
		} finally {
			await renderer.close();
		}
		return;
	}

	const platform = cftPlatform();
	if (!platform) {
		console.error(
			`Automatic Chrome for Testing download is not available for ${process.platform}/${process.arch}.`,
		);
		if (process.platform === "linux" && process.arch === "arm64") {
			console.error(
				"Install system Chromium instead (e.g. `sudo apt install -y chromium` or `sudo dnf install -y chromium`), or set SLIDES_CHROMIUM_PATH.",
			);
		} else {
			console.error("Install Google Chrome or Chromium, or set SLIDES_CHROMIUM_PATH.");
		}
		process.exit(1);
	}

	console.log(`Fetching latest Chrome for Testing metadata (${platform})...`);
	const res = await fetch(CFT_API_URL);
	if (!res.ok) {
		throw new Error(`Failed to fetch Chrome for Testing metadata: HTTP ${res.status}`);
	}
	const json = (await res.json()) as {
		channels?: {
			Stable?: {
				version?: string;
				downloads?: {
					"chrome-headless-shell"?: Array<{ platform: string; url: string }>;
				};
			};
		};
	};
	const stable = json.channels?.Stable;
	const version = stable?.version;
	const download = stable?.downloads?.["chrome-headless-shell"]?.find(
		(d) => d.platform === platform,
	);
	if (!version || !download?.url) {
		throw new Error(`Could not locate chrome-headless-shell download for ${platform}`);
	}

	const cacheDir = slidesChromiumCacheDir();
	const versionDir = join(cacheDir, version);
	mkdirSync(versionDir, { recursive: true });
	const zipPath = join(versionDir, "chrome-headless-shell.zip");

	console.log(`Downloading chrome-headless-shell ${version} from ${download.url}...`);
	const zipRes = await fetch(download.url);
	if (!zipRes.ok) {
		throw new Error(`Download failed: HTTP ${zipRes.status}`);
	}
	const buf = new Uint8Array(await zipRes.arrayBuffer());
	writeFileSync(zipPath, buf);

	console.log(`Extracting to ${versionDir}...`);
	const unzip = spawnSync("unzip", ["-oq", zipPath, "-d", versionDir], { stdio: "inherit" });
	rmSync(zipPath, { force: true });
	if (unzip.status !== 0) {
		throw new Error("Failed to extract archive (ensure `unzip` is installed).");
	}

	const binName = `chrome-headless-shell-${platform}`;
	const binPath = join(versionDir, binName, "chrome-headless-shell");
	if (existsSync(binPath)) {
		chmodSync(binPath, 0o755);
	}

	const detected = discoverChromiumExecutable(binPath);
	if (!detected) {
		throw new Error(`Extracted chrome-headless-shell not found at ${binPath}`);
	}
	const renderer = new ChromiumRenderer({ executablePath: detected });
	try {
		const info = await renderer.ready();
		console.log(`Installed and verified ${info.version} at ${detected}`);
	} finally {
		await renderer.close();
	}
}
