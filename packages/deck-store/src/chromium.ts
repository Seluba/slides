import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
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

export interface BrowserPage {
	setContent(html: string, opts?: { waitUntil?: "load" }): Promise<void>;
	evaluate<T>(fn: () => T | Promise<T>): Promise<T>;
	evaluate<T, A>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T>;
	emulateMedia(opts: { reducedMotion?: "reduce" | "no-preference" }): Promise<void>;
	screenshot(opts: {
		type: "png";
		clip?: { x: number; y: number; width: number; height: number };
	}): Promise<Uint8Array>;
	pdf(opts: {
		width?: string;
		height?: string;
		printBackground?: boolean;
		preferCSSPageSize?: boolean;
		margin?: { top?: number; right?: number; bottom?: number; left?: number };
	}): Promise<Uint8Array>;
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

export function slidesChromiumCacheDir(): string {
	if (process.platform === "darwin") {
		return join(homedir(), "Library", "Caches", "slides", "chromium");
	}
	return join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "slides", "chromium");
}

function searchCacheDirs(cacheDirs: string[]): string | undefined {
	const relCandidates = [
		["chrome-headless-shell-linux64", "chrome-headless-shell"],
		["chrome-headless-shell-linux-arm64", "chrome-headless-shell"],
		["chrome-headless-shell-mac-arm64", "chrome-headless-shell"],
		["chrome-headless-shell-mac-x64", "chrome-headless-shell"],
		["chrome-linux64", "chrome"],
		["chrome-linux-arm64", "chrome"],
		["chrome-linux", "chrome"],
		[
			"chrome-mac-arm64",
			"Google Chrome for Testing.app",
			"Contents",
			"MacOS",
			"Google Chrome for Testing",
		],
		[
			"chrome-mac-x64",
			"Google Chrome for Testing.app",
			"Contents",
			"MacOS",
			"Google Chrome for Testing",
		],
		["chrome-headless-shell"],
	];
	for (const base of cacheDirs) {
		if (!existsSync(base)) continue;
		for (const rel of relCandidates) {
			const direct = join(base, ...rel);
			if (existsSync(direct)) return direct;
		}
		let entries: string[];
		try {
			entries = readdirSync(base)
				.filter(
					(e) =>
						e.startsWith("chromium_headless_shell-") ||
						e.startsWith("chromium-") ||
						/^\d+\./.test(e),
				)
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

function discoverSystemChromium(): string | undefined {
	if (process.platform === "darwin") {
		const macPaths = [
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Chromium.app/Contents/MacOS/Chromium",
			"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
			"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
			join(homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
			join(homedir(), "Applications/Chromium.app/Contents/MacOS/Chromium"),
		];
		for (const p of macPaths) {
			if (existsSync(p)) return p;
		}
		return undefined;
	}

	const names = [
		"chromium",
		"chromium-browser",
		"google-chrome",
		"google-chrome-stable",
		"brave-browser",
		"microsoft-edge",
	];
	const dirs = [
		...(process.env.PATH ? process.env.PATH.split(":") : []),
		"/usr/bin",
		"/usr/local/bin",
		"/snap/bin",
		"/opt/google/chrome",
	];
	const seen = new Set<string>();
	for (const dir of dirs) {
		if (!dir || seen.has(dir)) continue;
		seen.add(dir);
		for (const name of names) {
			const full = join(dir, name);
			if (existsSync(full)) return full;
		}
	}
	return undefined;
}

export function discoverChromiumExecutable(explicit?: string): string | undefined {
	const envCandidates = [
		explicit,
		process.env.SLIDES_CHROMIUM_PATH,
		process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
		process.env.CHROME_PATH,
	].filter((p): p is string => Boolean(p));
	for (const p of envCandidates) {
		if (existsSync(p)) return p;
	}

	const cached = searchCacheDirs(
		[
			slidesChromiumCacheDir(),
			process.env.PLAYWRIGHT_BROWSERS_PATH,
			join(homedir(), ".cache", "ms-playwright"),
			join(homedir(), "Library", "Caches", "ms-playwright"),
		].filter((d): d is string => Boolean(d)),
	);
	if (cached) return cached;

	return discoverSystemChromium();
}

function inContainer(): boolean {
	return (
		existsSync("/.dockerenv") ||
		Boolean(process.env.REMOTE_CONTAINERS) ||
		Boolean(process.env.CODESPACES) ||
		process.env.SLIDES_CHROMIUM_NO_SANDBOX === "1"
	);
}

function pxToInches(val: string | undefined, fallbackPx: number): number {
	if (!val) return fallbackPx / 96;
	const n = Number.parseFloat(val);
	if (!Number.isFinite(n) || n <= 0) return fallbackPx / 96;
	if (val.endsWith("in")) return n;
	if (val.endsWith("mm")) return n / 25.4;
	if (val.endsWith("cm")) return n / 2.54;
	return n / 96;
}

interface CdpMessage {
	id?: number;
	method?: string;
	params?: Record<string, unknown>;
	sessionId?: string;
	result?: Record<string, unknown>;
	error?: { code: number; message: string; data?: unknown };
}

class CdpConnection {
	private nextId = 1;
	private readonly pending = new Map<
		number,
		{
			resolve: (result: Record<string, unknown>) => void;
			reject: (err: Error) => void;
			timer?: ReturnType<typeof setTimeout>;
		}
	>();
	private readonly listeners = new Set<(msg: CdpMessage) => void>();
	private closed = false;

	constructor(private readonly ws: WebSocket) {
		ws.addEventListener("message", (event) => {
			try {
				const raw = typeof event.data === "string" ? event.data : String(event.data);
				const msg = JSON.parse(raw) as CdpMessage;
				if (msg.id !== undefined) {
					const entry = this.pending.get(msg.id);
					if (entry) {
						this.pending.delete(msg.id);
						if (entry.timer) clearTimeout(entry.timer);
						if (msg.error) {
							entry.reject(new Error(`CDP error (${msg.error.code}): ${msg.error.message}`));
						} else {
							entry.resolve(msg.result ?? {});
						}
					}
				} else if (msg.method) {
					for (const fn of this.listeners) fn(msg);
				}
			} catch {
				// ignore malformed frame
			}
		});
		ws.addEventListener("close", () => this.failAll("CDP WebSocket closed"));
		ws.addEventListener("error", () => this.failAll("CDP WebSocket error"));
	}

	private failAll(reason: string): void {
		if (this.closed) return;
		this.closed = true;
		for (const [, entry] of this.pending) {
			if (entry.timer) clearTimeout(entry.timer);
			entry.reject(new Error(reason));
		}
		this.pending.clear();
		this.listeners.clear();
	}

	get isConnected(): boolean {
		return !this.closed && this.ws.readyState === WebSocket.OPEN;
	}

	onEvent(fn: (msg: CdpMessage) => void): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	send(
		method: string,
		params: Record<string, unknown> = {},
		opts: { sessionId?: string; timeoutMs?: number } = {},
	): Promise<Record<string, unknown>> {
		if (!this.isConnected) return Promise.reject(new Error("CDP connection is closed"));
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const timer =
				opts.timeoutMs && opts.timeoutMs > 0
					? setTimeout(() => {
							this.pending.delete(id);
							reject(new Error(`CDP command ${method} timed out after ${opts.timeoutMs}ms`));
						}, opts.timeoutMs)
					: undefined;
			this.pending.set(id, { resolve, reject, timer });
			const payload: Record<string, unknown> = { id, method, params };
			if (opts.sessionId) payload.sessionId = opts.sessionId;
			this.ws.send(JSON.stringify(payload));
		});
	}

	close(): void {
		this.failAll("CDP connection closed");
		try {
			this.ws.close();
		} catch {
			// ignore
		}
	}
}

class CdpBrowser {
	private versionStr = "unknown";

	constructor(
		readonly child: ChildProcess,
		readonly cdp: CdpConnection,
		private readonly userDataDir: string,
	) {}

	get isConnected(): boolean {
		return this.cdp.isConnected && this.child.exitCode === null && !this.child.killed;
	}

	version(): string {
		return this.versionStr;
	}

	async init(): Promise<void> {
		const info = await this.cdp.send("Browser.getVersion", {}, { timeoutMs: 10_000 });
		if (typeof info.product === "string") this.versionStr = info.product;
	}

	async close(): Promise<void> {
		try {
			if (this.cdp.isConnected) {
				await this.cdp.send("Browser.close", {}, { timeoutMs: 3_000 }).catch(() => undefined);
			}
		} finally {
			this.cdp.close();
			if (this.child.exitCode === null) {
				this.child.kill("SIGKILL");
			}
			try {
				rmSync(this.userDataDir, { recursive: true, force: true });
			} catch {
				// ignore
			}
		}
	}
}

async function connectWebSocket(url: string, timeoutMs: number): Promise<WebSocket> {
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(url);
		const timer = setTimeout(() => {
			try {
				ws.close();
			} catch {
				// ignore
			}
			reject(new Error(`Timed out connecting to Chromium DevTools at ${url}`));
		}, timeoutMs);
		ws.addEventListener("open", () => {
			clearTimeout(timer);
			resolve(ws);
		});
		ws.addEventListener("error", () => {
			clearTimeout(timer);
			reject(new Error(`Failed to connect to Chromium DevTools at ${url}`));
		});
	});
}

async function spawnChromiumBrowser(
	executablePath: string,
	sandbox: boolean,
): Promise<CdpBrowser> {
	const userDataDir = mkdtempSync(join(tmpdir(), "slides-chrome-"));
	const isHeadlessShell = basename(executablePath).includes("headless-shell");
	const args = [
		isHeadlessShell ? "--headless" : "--headless=new",
		"--remote-debugging-port=0",
		`--user-data-dir=${userDataDir}`,
		"--disable-gpu",
		"--disable-extensions",
		"--disable-background-networking",
		"--disable-sync",
		"--disable-default-apps",
		"--disable-translate",
		"--metrics-recording-only",
		"--mute-audio",
		"--no-first-run",
		"--hide-scrollbars",
		"--font-render-hinting=none",
		"--disable-dev-shm-usage",
		"--disable-crash-reporter",
		"--disable-breakpad",
	];
	if (!sandbox) {
		args.push("--no-sandbox", "--disable-setuid-sandbox");
	}
	args.push("about:blank");

	const child = spawn(executablePath, args, {
		stdio: ["ignore", "pipe", "pipe"],
		env: {
			...process.env,
			XDG_CONFIG_HOME: userDataDir,
			XDG_CACHE_HOME: userDataDir,
		},
	});

	const wsUrl = await new Promise<string>((resolve, reject) => {
		let stderrBuf = "";
		let settled = false;
		const finish = (fn: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			fn();
		};
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			finish(() =>
				reject(
					new Error(
						`Chromium did not report a DevTools URL within 15s.${stderrBuf ? ` stderr: ${stderrBuf.trim().slice(-400)}` : ""}`,
					),
				),
			);
		}, 15_000);

		const onData = (chunk: Buffer) => {
			stderrBuf += chunk.toString("utf8");
			const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderrBuf);
			if (match) {
				finish(() => resolve(match[1]!));
			}
		};
		child.stderr?.on("data", onData);
		child.on("error", (err) => finish(() => reject(err)));
		child.on("exit", (code, sig) =>
			finish(() =>
				reject(
					new Error(
						`Chromium exited prematurely (code=${code}, signal=${sig}).${stderrBuf ? ` stderr: ${stderrBuf.trim().slice(-400)}` : ""}`,
					),
				),
			),
		);
	}).catch((err) => {
		try {
			rmSync(userDataDir, { recursive: true, force: true });
		} catch {
			// ignore
		}
		throw err;
	});

	try {
		const ws = await connectWebSocket(wsUrl, 10_000);
		const browser = new CdpBrowser(child, new CdpConnection(ws), userDataDir);
		await browser.init();
		return browser;
	} catch (err) {
		if (child.exitCode === null) child.kill("SIGKILL");
		try {
			rmSync(userDataDir, { recursive: true, force: true });
		} catch {
			// ignore
		}
		throw err;
	}
}

/**
 * Bounded headless Chromium pool using direct Chrome DevTools Protocol (CDP) over WebSocket.
 * No Playwright runtime driver required; works in Node and compiled single binaries.
 */
export class ChromiumRenderer {
	private browser: CdpBrowser | undefined;
	private launching: Promise<CdpBrowser> | undefined;
	private readonly slots: Semaphore;
	private readonly timeoutMs: number;
	private readonly executablePath?: string;

	constructor(options: RendererOptions = {}) {
		this.slots = new Semaphore(options.concurrency ?? 2);
		this.timeoutMs = options.timeoutMs ?? 30_000;
		this.executablePath = options.executablePath;
	}

	async ready(): Promise<{ version: string }> {
		const browser = await this.launch();
		return { version: browser.version() };
	}

	private async launch(): Promise<CdpBrowser> {
		if (this.browser?.isConnected) return this.browser;

		this.launching ??= (async () => {
			const executablePath = discoverChromiumExecutable(this.executablePath);
			if (!executablePath) {
				throw new StoreError(
					"UNAVAILABLE",
					"No Chromium/Chrome executable found. Install Google Chrome/Chromium, run `slides setup`, or set SLIDES_CHROMIUM_PATH.",
				);
			}
			const preferNoSandbox = process.env.SLIDES_CHROMIUM_NO_SANDBOX === "1";
			try {
				const b = await spawnChromiumBrowser(executablePath, !preferNoSandbox);
				this.browser = b;
				return b;
			} catch (e) {
				const message = e instanceof Error ? e.message : String(e);
				if (
					!preferNoSandbox &&
					(inContainer() ||
						/sandbox|namespace|SUID|setuid|clone\(|EPERM|zygote/i.test(message))
				) {
					try {
						const b = await spawnChromiumBrowser(executablePath, false);
						this.browser = b;
						return b;
					} catch (retryErr) {
						const retryMsg =
							retryErr instanceof Error ? retryErr.message : String(retryErr);
						throw new StoreError(
							"UNAVAILABLE",
							`Chromium failed to launch (${executablePath}): ${retryMsg}`,
						);
					}
				}
				throw new StoreError(
					"UNAVAILABLE",
					`Chromium failed to launch (${executablePath}): ${message}`,
				);
			} finally {
				this.launching = undefined;
			}
		})();
		return this.launching;
	}

	async withPage<T>(
		opts: { deviceScaleFactor?: number; timeoutMs?: number },
		fn: (page: BrowserPage, blockedUrls: readonly string[]) => Promise<T>,
	): Promise<T> {
		await this.slots.acquire();
		const timeoutMs = opts.timeoutMs ?? this.timeoutMs;
		let browser: CdpBrowser | undefined;
		let browserContextId: string | undefined;
		let targetId: string | undefined;
		let unsub: (() => void) | undefined;
		try {
			browser = await this.launch();
			const cdp = browser.cdp;
			const ctx = await cdp.send("Target.createBrowserContext", {}, { timeoutMs });
			browserContextId = ctx.browserContextId as string;
			const target = await cdp.send(
				"Target.createTarget",
				{ url: "about:blank", browserContextId },
				{ timeoutMs },
			);
			targetId = target.targetId as string;
			const attached = await cdp.send(
				"Target.attachToTarget",
				{ targetId, flatten: true },
				{ timeoutMs },
			);
			const sessionId = attached.sessionId as string;

			const send = (method: string, params: Record<string, unknown> = {}) =>
				cdp.send(method, params, { sessionId, timeoutMs });

			const blocked: string[] = [];
			let loadResolvers: Array<() => void> = [];
			unsub = cdp.onEvent((msg) => {
				if (msg.sessionId !== sessionId) return;
				if (msg.method === "Page.loadEventFired") {
					const pending = loadResolvers;
					loadResolvers = [];
					for (const r of pending) r();
				} else if (msg.method === "Fetch.requestPaused") {
					const requestId = msg.params?.requestId as string | undefined;
					const request = msg.params?.request as { url?: string } | undefined;
					const url = request?.url ?? "";
					if (!requestId) return;
					if (
						url.startsWith("data:") ||
						url.startsWith("about:") ||
						url.startsWith("blob:")
					) {
						void send("Fetch.continueRequest", { requestId }).catch(() => undefined);
					} else {
						blocked.push(url);
						void send("Fetch.failRequest", {
							requestId,
							errorReason: "BlockedByClient",
						}).catch(() => undefined);
					}
				}
			});

			await send("Page.enable");
			await send("Runtime.enable");
			await send("Network.enable");
			await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
			await send("Emulation.setDeviceMetricsOverride", {
				width: SLIDE_WIDTH,
				height: SLIDE_HEIGHT,
				deviceScaleFactor: opts.deviceScaleFactor ?? 1,
				mobile: false,
			});
			await send("Emulation.setEmulatedMedia", {
				features: [{ name: "prefers-reduced-motion", value: "reduce" }],
			});

			const page: BrowserPage = {
				async setContent(html: string) {
					const tree = await send("Page.getFrameTree");
					const frameTree = tree.frameTree as { frame: { id: string } };
					const frameId = frameTree.frame.id;
					const loaded = new Promise<void>((resolve, reject) => {
						const timer = setTimeout(
							() => reject(new Error(`Page load timed out after ${timeoutMs}ms`)),
							timeoutMs,
						);
						loadResolvers.push(() => {
							clearTimeout(timer);
							resolve();
						});
					});
					await send("Page.setDocumentContent", { frameId, html });
					await loaded;
				},
				async evaluate<R, A = undefined>(
					fnArg: ((arg: A) => R | Promise<R>) | (() => R | Promise<R>),
					arg?: A,
				): Promise<R> {
					const serializedArg = arg === undefined ? "undefined" : JSON.stringify(arg);
					const expression = `(${fnArg.toString()})(${serializedArg})`;
					const res = await send("Runtime.evaluate", {
						expression,
						awaitPromise: true,
						returnByValue: true,
					});
					const ex = res.exceptionDetails as
						| { text?: string; exception?: { description?: string } }
						| undefined;
					if (ex) {
						throw new Error(ex.exception?.description || ex.text || "Page evaluation error");
					}
					const resultObj = res.result as { value?: R } | undefined;
					return resultObj?.value as R;
				},
				async emulateMedia(mediaOpts) {
					await send("Emulation.setEmulatedMedia", {
						features: mediaOpts.reducedMotion
							? [{ name: "prefers-reduced-motion", value: mediaOpts.reducedMotion }]
							: [],
					});
				},
				async screenshot(shotOpts) {
					const res = await send("Page.captureScreenshot", {
						format: shotOpts.type,
						...(shotOpts.clip
							? {
									clip: {
										x: shotOpts.clip.x,
										y: shotOpts.clip.y,
										width: shotOpts.clip.width,
										height: shotOpts.clip.height,
										scale: 1,
									},
								}
							: {}),
					});
					return new Uint8Array(Buffer.from(res.data as string, "base64"));
				},
				async pdf(pdfOpts) {
					const res = await send("Page.printToPDF", {
						paperWidth: pxToInches(pdfOpts.width, SLIDE_WIDTH),
						paperHeight: pxToInches(pdfOpts.height, SLIDE_HEIGHT),
						printBackground: pdfOpts.printBackground ?? true,
						preferCSSPageSize: pdfOpts.preferCSSPageSize ?? true,
						marginTop: pdfOpts.margin?.top ?? 0,
						marginBottom: pdfOpts.margin?.bottom ?? 0,
						marginLeft: pdfOpts.margin?.left ?? 0,
						marginRight: pdfOpts.margin?.right ?? 0,
					});
					return new Uint8Array(Buffer.from(res.data as string, "base64"));
				},
			};

			return await fn(page, blocked);
		} finally {
			unsub?.();
			if (browser?.isConnected) {
				if (targetId) {
					await browser.cdp
						.send("Target.closeTarget", { targetId }, { timeoutMs: 3_000 })
						.catch(() => undefined);
				}
				if (browserContextId) {
					await browser.cdp
						.send("Target.disposeBrowserContext", { browserContextId }, { timeoutMs: 3_000 })
						.catch(() => undefined);
				}
			}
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

export async function settleStaticPage(page: BrowserPage): Promise<void> {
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
