import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Browser, type BrowserContext, type Page, chromium } from "playwright";
import { SLIDE_HEIGHT, SLIDE_WIDTH } from "@slides/deck-model";
import { StoreError } from "./errors";
import {
	type AnimationCapture,
	assertNotAborted,
	captureStoryboard,
	screenshotSlide,
} from "./storyboard";

class Semaphore {
	private active = 0;
	private queue: Array<() => void> = [];
	constructor(private readonly max: number) {}
	async acquire(): Promise<void> {
		if (this.active < this.max) {
			this.active++;
			return;
		}
		await new Promise<void>((resolve) => this.queue.push(resolve));
		this.active++;
	}
	release(): void {
		this.active--;
		const next = this.queue.shift();
		if (next) next();
	}
}

export interface RendererOptions {
	concurrency?: number;
	timeoutMs?: number;
	executablePath?: string;
}

export interface CaptureResult {
	png: Uint8Array;
	width: number;
	height: number;
	overflow: Array<{
		id: string;
		scrollWidth: number;
		clientWidth: number;
		scrollHeight: number;
		clientHeight: number;
	}>;
}

function discoverCachedChromium(): string | undefined {
	const cacheDirs = [
		process.env.PLAYWRIGHT_BROWSERS_PATH,
		join(homedir(), ".cache", "ms-playwright"),
		join(homedir(), "Library", "Caches", "ms-playwright"),
	].filter((d): d is string => Boolean(d && existsSync(d)));
	const relCandidates = [
		["chrome-headless-shell-linux64", "chrome-headless-shell"],
		["chrome-headless-shell-linux-arm64", "chrome-headless-shell"],
		["chrome-headless-shell-mac-arm64", "chrome-headless-shell"],
		["chrome-headless-shell-mac-x64", "chrome-headless-shell"],
		["chrome-linux64", "chrome"],
		["chrome-linux", "chrome"],
		["chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"],
		["chrome-mac-x64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"],
	];
	for (const base of cacheDirs) {
		let entries: string[];
		try {
			entries = readdirSync(base)
				.filter((e) => e.startsWith("chromium_headless_shell-") || e.startsWith("chromium-"))
				.sort()
				.reverse();
		} catch {
			continue;
		}
		for (const entry of entries) {
			for (const rel of relCandidates) {
				const full = join(base, entry, ...rel);
				if (existsSync(full)) return full;
			}
		}
	}
	return undefined;
}

function inContainer(): boolean {
	return (
		existsSync("/.dockerenv") ||
		Boolean(process.env.REMOTE_CONTAINERS) ||
		Boolean(process.env.CODESPACES) ||
		process.env.SLIDES_CHROMIUM_NO_SANDBOX === "1"
	);
}

/**
 * Bounded headless Chromium pool for slide captures, animation storyboards, and PDF/PNG exports.
 * Tries sandboxed Chromium first; falls back cleanly inside devcontainers/Docker when
 * unprivileged user namespaces are unavailable.
 */
export class ChromiumRenderer {
	private browser: Browser | undefined;
	private launching: Promise<Browser> | undefined;
	private readonly slots: Semaphore;
	private readonly timeoutMs: number;
	private readonly executablePath?: string;

	constructor(options: RendererOptions = {}) {
		this.slots = new Semaphore(options.concurrency ?? 2);
		this.timeoutMs = options.timeoutMs ?? 30_000;
		this.executablePath = options.executablePath ?? process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
	}

	async ready(): Promise<{ version: string }> {
		const browser = await this.launch();
		return { version: browser.version() };
	}

	private async launch(): Promise<Browser> {
		if (this.browser?.isConnected()) return this.browser;
		const tryLaunch = async (sandbox: boolean, executablePath = this.executablePath) =>
			chromium.launch({
				chromiumSandbox: sandbox,
				headless: true,
				executablePath,
			});

		this.launching ??= (async () => {
			try {
				const preferNoSandbox = process.env.SLIDES_CHROMIUM_NO_SANDBOX === "1";
				let b: Browser;
				try {
					b = await tryLaunch(!preferNoSandbox);
				} catch (firstErr) {
					const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
					if (!this.executablePath && /Executable doesn't exist/i.test(firstMsg)) {
						const fallbackPath = discoverCachedChromium();
						if (!fallbackPath) throw firstErr;
						b = await tryLaunch(!preferNoSandbox, fallbackPath);
					} else {
						throw firstErr;
					}
				}
				this.browser = b;
				return b;
			} catch (e) {
				const message = e instanceof Error ? e.message : String(e);
				if (
					inContainer() &&
					/sandbox|namespace|SUID|setuid|clone\(|EPERM|zygote/i.test(message)
				) {
					const fallbackPath = this.executablePath ?? discoverCachedChromium();
					const b = await tryLaunch(false, fallbackPath);
					this.browser = b;
					return b;
				}
				throw new StoreError(
					"UNAVAILABLE",
					`Chromium failed to launch: ${message}. Run \`pnpm playwright:install\` if Chromium is not installed.`,
				);
			} finally {
				this.launching = undefined;
			}
		})();
		return this.launching;
	}

	async withPage<T>(
		opts: { deviceScaleFactor?: number; timeoutMs?: number },
		fn: (page: Page, blockedUrls: readonly string[]) => Promise<T>,
	): Promise<T> {
		await this.slots.acquire();
		let context: BrowserContext | undefined;
		try {
			const browser = await this.launch();
			context = await browser.newContext({
				viewport: { width: SLIDE_WIDTH, height: SLIDE_HEIGHT },
				deviceScaleFactor: opts.deviceScaleFactor ?? 1,
				javaScriptEnabled: true,
				offline: true,
				reducedMotion: "reduce",
			});
			const blocked: string[] = [];
			await context.route("**/*", (route) => {
				blocked.push(route.request().url());
				return route.abort("blockedbyclient");
			});
			const page = await context.newPage();
			page.setDefaultTimeout(opts.timeoutMs ?? this.timeoutMs);
			return await fn(page, blocked);
		} finally {
			await context?.close().catch(() => undefined);
			this.slots.release();
		}
	}

	async capture(
		html: string,
		opts: {
			deviceScaleFactor?: number;
			animation?: AnimationCapture;
			signal?: AbortSignal;
		} = {},
	): Promise<CaptureResult> {
		assertNotAborted(opts.signal);
		return this.withPage(opts, async (page, blocked) => {
			assertNotAborted(opts.signal);
			await page.setContent(html, { waitUntil: "load" });
			await settleStaticPage(page);
			if (blocked.length)
				throw new StoreError("VALIDATION", "Slide requested external resources", {
					urls: blocked.slice(0, 5),
				});
			const broken = await page.evaluate(() =>
				Array.from(document.images)
					.filter((i) => i.complete && i.naturalWidth === 0)
					.map((i) => i.alt || "image"),
			);
			if (broken.length)
				throw new StoreError("VALIDATION", "Slide contains unresolved images", {
					images: broken,
				});
			const overflow = await page.evaluate(() =>
				Array.from(document.querySelectorAll<HTMLElement>("[data-id]"))
					.filter(
						(el) =>
							el.scrollWidth > el.clientWidth + 1 ||
							el.scrollHeight > el.clientHeight + 1,
					)
					.map((el) => ({
						id: el.dataset.id!,
						scrollWidth: el.scrollWidth,
						clientWidth: el.clientWidth,
						scrollHeight: el.scrollHeight,
						clientHeight: el.clientHeight,
					})),
			);
			if (opts.animation)
				return {
					...(await captureStoryboard(page, opts.animation, opts.signal)),
					overflow,
				};
			assertNotAborted(opts.signal);
			const png = await screenshotSlide(page);
			return { png, width: SLIDE_WIDTH, height: SLIDE_HEIGHT, overflow };
		});
	}

	async close(): Promise<void> {
		const b = this.browser;
		this.browser = undefined;
		await b?.close().catch(() => undefined);
	}
}

export async function settleStaticPage(page: Page): Promise<void> {
	await page.evaluate(async () => {
		await document.fonts.ready;
		await Promise.all(
			Array.from(document.images).map((img) =>
				img.complete ? Promise.resolve() : img.decode().catch(() => undefined),
			),
		);
		document.documentElement.dataset.sliderReady = "1";
	});
}

let sharedRenderer: ChromiumRenderer | undefined;

export function getSharedRenderer(): ChromiumRenderer {
	sharedRenderer ??= new ChromiumRenderer();
	return sharedRenderer;
}

export async function closeSharedRenderer(): Promise<void> {
	if (sharedRenderer) {
		await sharedRenderer.close();
		sharedRenderer = undefined;
	}
}
