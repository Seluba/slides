import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BUNDLED_FONTS } from "@slides/deck-model";
import {
	ChromiumRenderer,
	CommentService,
	DeckEventBus,
	DeckService,
	DeckStore,
	DeckWatcher,
	closeSharedRenderer,
	discoverChromiumExecutable,
	exportAllPngs,
	exportPdf,
	exportSlidePng,
	exportStandaloneHtml,
	getSharedRenderer,
	slugify,
} from "@slides/deck-store";
import { createSlidesMcpServer } from "@slides/mcp-server";
import { localSecurityRejection } from "./security";
import { runSetup } from "./setup";

export interface EmbeddedAsset {
	path: string;
	mime: string;
	etag: string;
	immutable?: boolean;
}

export interface BinaryBindings {
	version: string;
	skillMarkdown?: string;
	staticAssets?: Record<string, EmbeddedAsset>;
	loadWebFetch?: () => Promise<(request: Request) => Promise<Response> | Response>;
}

interface ParsedArgs {
	command: string;
	positionals: string[];
	flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
	const flags: Record<string, string | boolean> = {};
	const positionals: string[] = [];
	const knownCommands = new Set(["serve", "mcp", "export", "init", "setup", "doctor", "help"]);

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]!;
		if (arg === "--") {
			positionals.push(...argv.slice(i + 1));
			break;
		}
		if (arg.startsWith("--")) {
			const eq = arg.indexOf("=");
			if (eq >= 0) {
				flags[arg.slice(2, eq)] = arg.slice(eq + 1);
			} else {
				const key = arg.slice(2);
				const next = argv[i + 1];
				const booleanFlags = new Set([
					"help",
					"version",
					"open",
					"include-skipped",
					"force",
					"no-skill",
					"no-mcp",
					"starter",
				]);
				if (!booleanFlags.has(key) && next && !next.startsWith("-")) {
					flags[key] = next;
					i++;
				} else {
					flags[key] = true;
				}
			}
		} else if (arg === "-h") {
			flags.help = true;
		} else if (arg === "-v") {
			flags.version = true;
		} else if (arg === "-r" && argv[i + 1]) {
			flags.root = argv[++i]!;
		} else if (arg === "-p" && argv[i + 1]) {
			flags.port = argv[++i]!;
		} else {
			positionals.push(arg);
		}
	}

	let command = "serve";
	if (positionals.length > 0 && knownCommands.has(positionals[0]!)) {
		command = positionals.shift()!;
	}
	return { command, positionals, flags };
}

function stringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
	const v = flags[key];
	return typeof v === "string" ? v : undefined;
}

function boolFlag(flags: Record<string, string | boolean>, key: string): boolean {
	return flags[key] === true || flags[key] === "true" || flags[key] === "1";
}

function resolveRoot(flags: Record<string, string | boolean>): string {
	const explicit = stringFlag(flags, "root") ?? process.env.SLIDES_ROOT;
	return resolve(explicit ?? process.cwd());
}

function printHelp(version: string): void {
	console.log(`slides ${version} — Portable local HTML presentation viewer, presenter, MCP server & exporter

Usage:
  slides [serve] [options]       Start local viewer, presenter, and HTTP /mcp server (default)
  slides mcp [options]           Start stdio MCP server for coding agents
  slides export <deck> [options] Export a deck to pdf, png, png-all, or html
  slides init [options]          Scaffold decks/, fonts/, .mcp.json, and agent skill in a project
  slides setup [--force]         Verify or download headless Chromium for visual render & PDF/PNG export
  slides doctor [options]        Check workspace, custom fonts, Chromium, and canvas status

Common options:
  -r, --root <dir>               Workspace directory containing decks/ and fonts/ (default: cwd)
  -p, --port <port>              HTTP server port for serve (default: 4321)
      --host <host>              HTTP server host for serve (default: 127.0.0.1)
      --open                     Open the viewer in your default browser on serve
      --format <fmt>             Export format: pdf | png | png-all | html (default: pdf)
      --slide <n>                1-based slide index for --format png (default: 1)
      --out <dir>                Output directory for export (default: decks/<slug>/exports)
      --include-skipped          Include skipped slides during export
      --mcp <stdio|http>         MCP transport for \`slides init\` .mcp.json (default: stdio)
      --starter                  Create a starter deck during \`slides init\` if none exist
      --no-skill                 Skip writing .agents/skills/slides/SKILL.md during \`slides init\`
      --no-mcp                   Skip writing .mcp.json during \`slides init\`
  -v, --version                  Print version
  -h, --help                     Show this help

Custom fonts:
  Drop .woff2, .woff, .ttf, or .otf files into ./fonts/ (workspace-wide) or
  ./decks/<slug>/fonts/ (deck-scoped). Optional fonts.json overrides family/weight/style.`);
}

function openBrowser(url: string): void {
	const cmd = process.platform === "darwin" ? "open" : "xdg-open";
	const child = spawn(cmd, [url], { stdio: "ignore", detached: true });
	child.unref();
}

async function runServe(
	flags: Record<string, string | boolean>,
	bindings: BinaryBindings,
): Promise<void> {
	const root = resolveRoot(flags);
	process.env.SLIDES_ROOT = root;
	const host = stringFlag(flags, "host") ?? process.env.HOST ?? "127.0.0.1";
	const port = Number(stringFlag(flags, "port") ?? process.env.PORT ?? 4321);
	if (!Number.isInteger(port) || port <= 0 || port > 65535) {
		throw new Error(`Invalid port: ${port}`);
	}

	if (!bindings.loadWebFetch) {
		throw new Error(
			"Web server bundle is not attached to this CLI entrypoint. Run the compiled `slides` binary or `pnpm dev` in the slides repository.",
		);
	}

	await mkdir(join(root, "decks"), { recursive: true });

	const webFetch = await bindings.loadWebFetch();
	const staticAssets = bindings.staticAssets ?? {};

	const handleRequest = async (request: Request): Promise<Response> => {
		const rejected = localSecurityRejection(request);
		if (rejected) return rejected;

		if (request.method === "GET" || request.method === "HEAD") {
			const pathname = decodeURIComponent(new URL(request.url).pathname);
			const asset = staticAssets[pathname];
			if (asset) {
				if (request.headers.get("if-none-match") === asset.etag) {
					return new Response(null, {
						status: 304,
						headers: { etag: asset.etag },
					});
				}
				const headers: Record<string, string> = {
					"content-type": asset.mime,
					etag: asset.etag,
					"cache-control": asset.immutable
						? "public, max-age=31536000, immutable"
						: "public, max-age=3600",
				};
				if (request.method === "HEAD") {
					return new Response(null, { status: 200, headers });
				}
				const bunGlobal = (globalThis as { Bun?: { file(path: string): Blob } }).Bun;
				if (bunGlobal) {
					return new Response(bunGlobal.file(asset.path), { status: 200, headers });
				}
				return new Response(readFileSync(asset.path), { status: 200, headers });
			}
		}

		return await webFetch(request);
	};

	const bunGlobal = (
		globalThis as {
			Bun?: {
				serve(opts: {
					hostname: string;
					port: number;
					idleTimeout: number;
					fetch: (req: Request) => Promise<Response>;
				}): { port: number; hostname: string; stop(closeActive?: boolean): void };
			};
		}
	).Bun;

	if (!bunGlobal) {
		throw new Error("Compiled slides server requires Bun runtime.");
	}

	const server = bunGlobal.serve({
		hostname: host,
		port,
		idleTimeout: 0,
		fetch: handleRequest,
	});

	const url = `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${server.port}`;
	console.log(`slides ${bindings.version}`);
	console.log(`  Viewer:    ${url}`);
	console.log(`  HTTP MCP:  ${url}/mcp`);
	console.log(`  Workspace: ${root}`);

	const store = new DeckStore(root);
	const customFonts = store.listCustomFonts();
	if (customFonts.length > 0) {
		const families = [...new Set(customFonts.map((f) => f.family))];
		console.log(`  Fonts:     ${families.join(", ")} (+ ${BUNDLED_FONTS.length} bundled)`);
	}

	if (boolFlag(flags, "open")) {
		openBrowser(url);
	}

	const shutdown = async () => {
		server.stop(true);
		await closeSharedRenderer().catch(() => undefined);
		process.exit(0);
	};
	process.once("SIGINT", () => void shutdown());
	process.once("SIGTERM", () => void shutdown());

	await new Promise<never>(() => {});
}

async function runMcp(flags: Record<string, string | boolean>): Promise<void> {
	const root = resolveRoot(flags);
	process.env.SLIDES_ROOT = root;
	const store = new DeckStore(root);
	const events = new DeckEventBus();
	const watcher = new DeckWatcher(store, events);
	const service = new DeckService(store, events, watcher);
	const comments = new CommentService(store, events);
	await watcher.prime().catch(() => {});
	watcher.start();

	const { server, dispose } = createSlidesMcpServer({
		workspaceRoot: root,
		store,
		events,
		watcher,
		service,
		comments,
	});
	const transport = new StdioServerTransport();

	let shuttingDown = false;
	const shutdown = async (opts: { drainStdout?: boolean } = {}) => {
		if (shuttingDown) return;
		shuttingDown = true;
		dispose();
		watcher.stop();
		if (opts.drainStdout) {
			await new Promise<void>((r) => setImmediate(r));
			if (process.stdout.writableNeedDrain) {
				await new Promise<void>((r) => process.stdout.once("drain", r));
			}
		}
		await closeSharedRenderer().catch(() => undefined);
		await server.close().catch(() => undefined);
		process.exit(0);
	};

	process.once("SIGINT", () => void shutdown());
	process.once("SIGTERM", () => void shutdown());

	await server.connect(transport);

	const prevOnClose = transport.onclose;
	transport.onclose = () => {
		prevOnClose?.();
		void shutdown({ drainStdout: true });
	};
	process.stdin.once("end", () => void shutdown({ drainStdout: true }));
	process.stdin.once("close", () => void shutdown({ drainStdout: true }));
	if (process.stdin.readableEnded || process.stdin.destroyed) {
		void shutdown({ drainStdout: true });
	}
}

async function runExport(
	positionals: string[],
	flags: Record<string, string | boolean>,
): Promise<void> {
	const deckArg = positionals[0];
	if (!deckArg) {
		console.error(
			"Usage: slides export <deck-slug-or-id> [--format pdf|png|png-all|html] [--slide <n>] [--out <dir>] [--include-skipped]",
		);
		process.exit(1);
	}
	const format = (stringFlag(flags, "format") ?? "pdf") as "pdf" | "png" | "png-all" | "html";
	const includeSkipped = boolFlag(flags, "include-skipped");
	const root = resolveRoot(flags);
	const store = new DeckStore(root);
	const loaded = await store.loadDeck(deckArg);
	const outFlag = stringFlag(flags, "out");
	const outDir = resolve(outFlag ? resolve(process.cwd(), outFlag) : store.exportsDir(loaded.slug));
	await mkdir(outDir, { recursive: true });
	const assetUrl = await store.embeddedAssetUrls(loaded.slug, Object.values(loaded.doc.slides));
	const customFonts = store.listCustomFonts(loaded.slug);

	try {
		if (format === "html") {
			const { html, slideCount } = await exportStandaloneHtml(loaded.doc, {
				assetUrl,
				customFonts,
				includeSkipped,
			});
			const outPath = join(outDir, `${loaded.slug}.html`);
			await writeFile(outPath, html, "utf8");
			console.log(`Exported ${slideCount} slides to ${outPath}`);
		} else if (format === "pdf") {
			const renderer = getSharedRenderer();
			const { pdf, pages } = await exportPdf(renderer, loaded.doc, {
				assetUrl,
				customFonts,
				includeSkipped,
			});
			const outPath = join(outDir, `${loaded.slug}.pdf`);
			await writeFile(outPath, pdf);
			console.log(`Exported ${pages} pages to ${outPath}`);
		} else if (format === "png") {
			const n = Number(stringFlag(flags, "slide") ?? "1");
			const slideId = loaded.doc.slideOrder[n - 1];
			if (!slideId) {
				throw new Error(
					`Slide ${n} not found (deck has ${loaded.doc.slideOrder.length} slides)`,
				);
			}
			const renderer = getSharedRenderer();
			const { png } = await exportSlidePng(renderer, loaded.doc, slideId, {
				assetUrl,
				customFonts,
			});
			const outPath = join(
				outDir,
				`${String(n).padStart(2, "0")}-${slugify(loaded.doc.slides[slideId]!.title || "slide")}.png`,
			);
			await writeFile(outPath, png);
			console.log(`Exported slide ${n} to ${outPath}`);
		} else if (format === "png-all") {
			const renderer = getSharedRenderer();
			const pngs = await exportAllPngs(renderer, loaded.doc, {
				assetUrl,
				customFonts,
				includeSkipped,
			});
			for (const item of pngs) {
				const outPath = join(
					outDir,
					`${String(item.index + 1).padStart(2, "0")}-${slugify(item.title || "slide")}.png`,
				);
				await writeFile(outPath, item.png);
			}
			console.log(`Exported ${pngs.length} PNGs to ${outDir}`);
		} else {
			throw new Error(`Unknown format "${format}". Expected pdf, png, png-all, or html.`);
		}
	} finally {
		await closeSharedRenderer();
	}
}

function loadSkillMarkdown(bindings: BinaryBindings): string | undefined {
	if (bindings.skillMarkdown) return bindings.skillMarkdown;
	const candidates = [
		join(dirname(dirname(dirname(new URL(import.meta.url).pathname))), ".agents/skills/slides/SKILL.md"),
		join(process.cwd(), ".agents/skills/slides/SKILL.md"),
	];
	for (const p of candidates) {
		if (existsSync(p)) return readFileSync(p, "utf8");
	}
	return undefined;
}

async function runInit(
	flags: Record<string, string | boolean>,
	bindings: BinaryBindings,
): Promise<void> {
	const root = resolveRoot(flags);
	const mcpMode = stringFlag(flags, "mcp") ?? "stdio";
	const decksDir = join(root, "decks");
	const fontsDir = join(root, "fonts");

	await mkdir(decksDir, { recursive: true });
	await mkdir(fontsDir, { recursive: true });
	console.log(`Ready: ${decksDir}`);
	console.log(`Ready: ${fontsDir} (drop .woff2/.ttf/.otf files here for custom fonts)`);

	if (!boolFlag(flags, "no-mcp")) {
		const mcpPath = join(root, ".mcp.json");
		if (existsSync(mcpPath)) {
			console.log(`Kept existing ${mcpPath}`);
		} else {
			const cfg =
				mcpMode === "http"
					? {
							mcpServers: {
								slides: { type: "http", url: "http://127.0.0.1:4321/mcp" },
							},
						}
					: {
							mcpServers: {
								slides: { command: "slides", args: ["mcp"] },
							},
						};
			await writeFile(mcpPath, `${JSON.stringify(cfg, null, 2)}\n`, "utf8");
			console.log(`Created ${mcpPath} (${mcpMode})`);
		}
	}

	if (!boolFlag(flags, "no-skill")) {
		const skill = loadSkillMarkdown(bindings);
		if (skill) {
			const skillPath = join(root, ".agents", "skills", "slides", "SKILL.md");
			if (existsSync(skillPath)) {
				console.log(`Kept existing ${skillPath}`);
			} else {
				await mkdir(dirname(skillPath), { recursive: true });
				await writeFile(skillPath, skill, "utf8");
				console.log(`Created ${skillPath}`);
			}
		}
	}

	if (boolFlag(flags, "starter")) {
		const store = new DeckStore(root);
		const existing = await store.listDecks();
		if (existing.length === 0) {
			const created = await store.createDeck({ title: "Welcome", slug: "welcome", preset: "paper" });
			console.log(`Created starter deck at ${created.dir}`);
		}
	}

	console.log("\nNext steps:");
	console.log("  slides                 # start local viewer + presenter + /mcp");
	console.log("  slides setup           # verify or install headless Chromium for PDF/PNG");
}

async function runDoctor(
	flags: Record<string, string | boolean>,
	bindings: BinaryBindings,
): Promise<void> {
	const root = resolveRoot(flags);
	const store = new DeckStore(root);
	const decks = await store.listDecks();
	const wsFonts = store.listCustomFonts();

	console.log(`slides ${bindings.version} (${process.platform}/${process.arch})`);
	console.log(`Workspace:    ${root}`);
	console.log(`Decks:        ${decks.length}${decks.length ? ` (${decks.map((d) => d.slug).join(", ")})` : ""}`);
	console.log(
		`Fonts:        ${BUNDLED_FONTS.length} bundled${wsFonts.length ? `, ${wsFonts.length} custom in fonts/` : ""}`,
	);
	for (const deck of decks) {
		const deckOnly = store.listCustomFonts(deck.slug).filter((f) => f.scope === "deck");
		if (deckOnly.length) {
			console.log(
				`  └─ ${deck.slug}: ${deckOnly.map((f) => `${f.family} (${f.weight} ${f.style})`).join(", ")}`,
			);
		}
	}

	// Check @napi-rs/canvas
	try {
		const { createCanvas } = await import("@napi-rs/canvas");
		const c = createCanvas(4, 4);
		console.log(`Canvas:       OK (${c.width}x${c.height})`);
	} catch (err) {
		console.log(`Canvas:       ERROR (${err instanceof Error ? err.message : String(err)})`);
	}

	// Check Chromium
	const chrome = discoverChromiumExecutable();
	if (!chrome) {
		console.log("Chromium:     NOT FOUND (run `slides setup` or install Chrome/Chromium)");
	} else {
		const renderer = new ChromiumRenderer({ executablePath: chrome });
		try {
			const { version } = await renderer.ready();
			console.log(`Chromium:     OK (${version}) at ${chrome}`);
		} catch (err) {
			console.log(
				`Chromium:     FAILED (${chrome}): ${err instanceof Error ? err.message : String(err)}`,
			);
		} finally {
			await renderer.close();
		}
	}
}

export async function runCli(
	argv: string[],
	bindings: BinaryBindings = { version: "0.1.0" },
): Promise<void> {
	const { command, positionals, flags } = parseArgs(argv);

	if (boolFlag(flags, "version")) {
		console.log(`slides ${bindings.version}`);
		return;
	}
	if (boolFlag(flags, "help") || command === "help") {
		printHelp(bindings.version);
		return;
	}

	switch (command) {
		case "serve":
			await runServe(flags, bindings);
			return;
		case "mcp":
			await runMcp(flags);
			return;
		case "export":
			await runExport(positionals, flags);
			return;
		case "init":
			await runInit(flags, bindings);
			return;
		case "setup":
			await runSetup({ force: boolFlag(flags, "force") });
			return;
		case "doctor":
			await runDoctor(flags, bindings);
			return;
		default:
			console.error(`Unknown command: ${command}`);
			printHelp(bindings.version);
			process.exit(1);
	}
}
