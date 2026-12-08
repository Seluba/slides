#!/usr/bin/env bun
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const WEB_DIR = join(ROOT, "apps/web");
const OUT_BINARY_DIR = join(WEB_DIR, ".output-binary");
const PUBLIC_DIR = join(OUT_BINARY_DIR, "public");
const SERVER_ENTRY = join(OUT_BINARY_DIR, "server/index.mjs");
const GENERATED_DIR = join(ROOT, "packages/cli/.generated");
const DIST_DIR = join(ROOT, "dist");
const ADDON_CACHE_DIR = join(ROOT, ".cache/native-addons");

type TargetId = "darwin-arm64" | "linux-x64" | "linux-arm64";

interface TargetSpec {
	id: TargetId;
	bunTarget: string;
	canvasPkg: string;
	canvasNodeFile: string;
	binaryName: string;
}

const TARGETS: Record<TargetId, TargetSpec> = {
	"darwin-arm64": {
		id: "darwin-arm64",
		bunTarget: "bun-darwin-arm64",
		canvasPkg: "@napi-rs/canvas-darwin-arm64",
		canvasNodeFile: "skia.darwin-arm64.node",
		binaryName: "slides-darwin-arm64",
	},
	"linux-x64": {
		id: "linux-x64",
		bunTarget: "bun-linux-x64",
		canvasPkg: "@napi-rs/canvas-linux-x64-gnu",
		canvasNodeFile: "skia.linux-x64-gnu.node",
		binaryName: "slides-linux-x64",
	},
	"linux-arm64": {
		id: "linux-arm64",
		bunTarget: "bun-linux-arm64",
		canvasPkg: "@napi-rs/canvas-linux-arm64-gnu",
		canvasNodeFile: "skia.linux-arm64-gnu.node",
		binaryName: "slides-linux-arm64",
	},
};

const ALL_CANVAS_PLATFORM_PKGS = [
	"@napi-rs/canvas-darwin-arm64",
	"@napi-rs/canvas-darwin-x64",
	"@napi-rs/canvas-linux-x64-gnu",
	"@napi-rs/canvas-linux-x64-musl",
	"@napi-rs/canvas-linux-arm64-gnu",
	"@napi-rs/canvas-linux-arm64-musl",
	"@napi-rs/canvas-win32-x64-msvc",
	"@napi-rs/canvas-win32-arm64-msvc",
	"@napi-rs/canvas-android-arm64",
	"@napi-rs/canvas-android-arm-eabi",
];

const MIME_BY_EXT: Record<string, string> = {
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".html": "text/html; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".woff2": "font/woff2",
	".woff": "font/woff",
	".ttf": "font/ttf",
	".otf": "font/otf",
	".txt": "text/plain; charset=utf-8",
	".map": "application/json; charset=utf-8",
};

function currentHostTarget(): TargetId {
	if (process.platform === "darwin" && process.arch === "arm64") return "darwin-arm64";
	if (process.platform === "linux" && process.arch === "x64") return "linux-x64";
	if (process.platform === "linux" && process.arch === "arm64") return "linux-arm64";
	throw new Error(
		`Unsupported host platform ${process.platform}/${process.arch}. Supported targets: darwin-arm64, linux-x64, linux-arm64.`,
	);
}

function walkFiles(dir: string): string[] {
	if (!existsSync(dir)) return [];
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		const st = statSync(full);
		if (st.isDirectory()) out.push(...walkFiles(full));
		else if (st.isFile()) out.push(full);
	}
	return out.sort();
}

function readCanvasVersion(): string {
	const pkg = JSON.parse(
		readFileSync(join(ROOT, "packages/deck-store/package.json"), "utf8"),
	) as { dependencies?: Record<string, string> };
	const ver = pkg.dependencies?.["@napi-rs/canvas"];
	if (!ver) throw new Error("Could not find @napi-rs/canvas version in packages/deck-store/package.json");
	return ver.replace(/^[\^~]/, "");
}

function readRootVersion(): string {
	const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version?: string };
	return pkg.version ?? "0.1.0";
}

async function resolveCanvasAddonPath(target: TargetSpec): Promise<string> {
	const deckStoreRequire = createRequire(join(ROOT, "packages/deck-store/package.json"));
	// 1. Check local node_modules (always present for current host OS/arch)
	try {
		const localPath = deckStoreRequire.resolve(`${target.canvasPkg}/${target.canvasNodeFile}`);
		if (existsSync(localPath)) return localPath;
	} catch {
		// Not installed locally (cross-compiling); fetch exact tarball from npm
	}

	const version = readCanvasVersion();
	const shortName = target.canvasPkg.split("/")[1]!;
	const targetCacheDir = join(ADDON_CACHE_DIR, `${shortName}-${version}`);
	const cachedNode = join(targetCacheDir, "package", target.canvasNodeFile);
	if (existsSync(cachedNode)) return cachedNode;

	mkdirSync(targetCacheDir, { recursive: true });
	const tarballUrl = `https://registry.npmjs.org/${target.canvasPkg}/-/${shortName}-${version}.tgz`;
	console.log(`Downloading native addon ${target.canvasPkg}@${version} from npm...`);
	const res = await fetch(tarballUrl);
	if (!res.ok) {
		throw new Error(`Failed to download ${tarballUrl}: HTTP ${res.status}`);
	}
	const tgzPath = join(targetCacheDir, `${shortName}-${version}.tgz`);
	writeFileSync(tgzPath, new Uint8Array(await res.arrayBuffer()));
	const untar = spawnSync("tar", ["-xzf", tgzPath, "-C", targetCacheDir], { stdio: "inherit" });
	if (untar.status !== 0 || !existsSync(cachedNode)) {
		throw new Error(`Failed to extract ${target.canvasNodeFile} from ${tgzPath}`);
	}
	return cachedNode;
}

function buildWebForBinary(): void {
	console.log("Building @slides/web (Nitro standard preset for binary embedding)...");
	const res = spawnSync("pnpm", ["--filter", "@slides/web", "build"], {
		cwd: ROOT,
		env: { ...process.env, SLIDES_BUILD_TARGET: "binary", NODE_ENV: "production" },
		stdio: "inherit",
	});
	if (res.status !== 0) {
		throw new Error("@slides/web binary build failed");
	}
	if (!existsSync(SERVER_ENTRY) || !existsSync(PUBLIC_DIR)) {
		throw new Error(`Expected Nitro output at ${OUT_BINARY_DIR}`);
	}
}

function generateEntryFile(opts: {
	target: TargetSpec;
	skiaAddonPath: string;
	version: string;
}): string {
	mkdirSync(GENERATED_DIR, { recursive: true });
	const deckStoreRequire = createRequire(join(ROOT, "packages/deck-store/package.json"));

	const bundledFontPaths: Record<string, string> = {
		inter: deckStoreRequire.resolve(
			"@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
		),
		geist: deckStoreRequire.resolve(
			"@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
		),
		"geist-mono": deckStoreRequire.resolve(
			"@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2",
		),
		"ibm-plex-sans": deckStoreRequire.resolve(
			"@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-normal.woff2",
		),
		"ibm-plex-mono-400": deckStoreRequire.resolve(
			"@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2",
		),
		"ibm-plex-mono-500": deckStoreRequire.resolve(
			"@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2",
		),
		"paper-mono-regular": join(ROOT, "packages/deck-store/fonts/PaperMono-Regular.ttf"),
		"paper-mono-medium": join(ROOT, "packages/deck-store/fonts/PaperMono-Medium.ttf"),
		"paper-mono-semibold": join(ROOT, "packages/deck-store/fonts/PaperMono-SemiBold.ttf"),
	};

	const publicFiles = walkFiles(PUBLIC_DIR);
	const imports: string[] = [];
	const staticMapLines: string[] = [];

	imports.push(
		`import skiaAddonAsset from ${JSON.stringify(opts.skiaAddonPath)} with { type: "file" };`,
	);
	imports.push(
		`import guideCoreText from ${JSON.stringify(join(ROOT, "packages/deck-store/guide-core.md"))} with { type: "text" };`,
	);
	imports.push(
		`import skillMarkdownText from ${JSON.stringify(join(ROOT, ".agents/skills/slides/SKILL.md"))} with { type: "text" };`,
	);

	const fontMapLines: string[] = [];
	let fontIdx = 0;
	for (const [key, absPath] of Object.entries(bundledFontPaths)) {
		const varName = `fontAsset_${fontIdx++}`;
		imports.push(`import ${varName} from ${JSON.stringify(absPath)} with { type: "file" };`);
		fontMapLines.push(`\t${JSON.stringify(key)}: () => new Uint8Array(readFileSync(${varName})),`);
	}

	let assetIdx = 0;
	for (const fullPath of publicFiles) {
		const rel = relative(PUBLIC_DIR, fullPath).split("\\").join("/");
		const urlPath = `/${rel}`;
		const ext = extname(fullPath).toLowerCase();
		const mime = MIME_BY_EXT[ext] ?? "application/octet-stream";
		const hash = createHash("sha256").update(readFileSync(fullPath)).digest("hex").slice(0, 16);
		const etag = `"${hash}"`;
		const immutable = urlPath.startsWith("/assets/");
		const varName = `pubAsset_${assetIdx++}`;
		imports.push(`import ${varName} from ${JSON.stringify(fullPath)} with { type: "file" };`);
		staticMapLines.push(
			`\t${JSON.stringify(urlPath)}: { path: ${varName}, mime: ${JSON.stringify(mime)}, etag: ${JSON.stringify(etag)}, immutable: ${immutable} },`,
		);
	}

	const skiaHash = createHash("sha256")
		.update(readFileSync(opts.skiaAddonPath))
		.digest("hex")
		.slice(0, 16);

	const entrySource = `// Auto-generated by scripts/build-binary.ts for ${opts.target.id}
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
${imports.join("\n")}

function ensureNativeCanvasAddon(): void {
	if (process.env.NAPI_RS_NATIVE_LIBRARY_PATH) return;
	const cacheBase =
		process.platform === "darwin"
			? join(homedir(), "Library", "Caches", "slides", "native")
			: join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "slides", "native");
	const dir = join(cacheBase, ${JSON.stringify(`${opts.target.id}-${skiaHash}`)});
	const dest = join(dir, ${JSON.stringify(opts.target.canvasNodeFile)});
	if (!existsSync(dest)) {
		mkdirSync(dir, { recursive: true });
		const tmp = \`\${dest}.\${process.pid}.tmp\`;
		writeFileSync(tmp, readFileSync(skiaAddonAsset));
		renameSync(tmp, dest);
	}
	process.env.NAPI_RS_NATIVE_LIBRARY_PATH = dest;
}

ensureNativeCanvasAddon();

const g = globalThis as Record<symbol, unknown>;
g[Symbol.for("slides.embedded.guideCore.v1")] = guideCoreText;
g[Symbol.for("slides.embedded.bundledFonts.v1")] = {
${fontMapLines.join("\n")}
};

const staticAssets = {
${staticMapLines.join("\n")}
};

const { runCli } = await import("../src/cli.ts");

await runCli(process.argv.slice(2), {
	version: ${JSON.stringify(opts.version)},
	skillMarkdown: skillMarkdownText,
	staticAssets,
	loadWebFetch: async () => {
		const mod = await import(${JSON.stringify(SERVER_ENTRY)});
		return mod.default.fetch;
	},
});
`;

	const entryPath = join(GENERATED_DIR, `binary-entry-${opts.target.id}.ts`);
	writeFileSync(entryPath, entrySource, "utf8");
	return entryPath;
}

async function compileTarget(target: TargetSpec, version: string): Promise<string> {
	const skiaAddonPath = await resolveCanvasAddonPath(target);
	const entryPath = generateEntryFile({ target, skiaAddonPath, version });
	mkdirSync(DIST_DIR, { recursive: true });
	const outPath = join(DIST_DIR, target.binaryName);

	console.log(`Compiling ${target.binaryName} (${target.bunTarget})...`);
	const result = await Bun.build({
		entrypoints: [entryPath],
		minify: true,
		external: ALL_CANVAS_PLATFORM_PKGS,
		compile: {
			target: target.bunTarget as "bun-darwin-arm64" | "bun-linux-x64" | "bun-linux-arm64",
			outfile: outPath,
			autoloadDotenv: false,
			autoloadBunfig: false,
			autoloadTsconfig: false,
			autoloadPackageJson: false,
		},
		plugins: [
			{
				name: "css-tree-csso-static-json",
				setup(build) {
					build.onLoad(
						{ filter: /css-tree(?:@[^\\/]+)?[\\/]lib[\\/](data-patch|data|version)\.js$/ },
						(args) => {
							let contents = readFileSync(args.path, "utf8");
							if (args.path.endsWith("data-patch.js")) {
								contents = `import patch from "../data/patch.json" with { type: "json" };\nexport default patch;\n`;
							} else if (args.path.endsWith("version.js")) {
								contents = `import pkg from "../package.json" with { type: "json" };\nexport const { version } = pkg;\n`;
							} else if (args.path.endsWith("data.js")) {
								contents = contents
									.replace(
										/import\s*\{\s*createRequire\s*\}\s*from\s*['"]module['"];?\s*/,
										"",
									)
									.replace(
										/const require = createRequire\(import\.meta\.url\);?\s*/,
										"",
									)
									.replace(
										/const mdnAtrules = require\(['"]mdn-data\/css\/at-rules\.json['"]\);/,
										`import mdnAtrules from "mdn-data/css/at-rules.json" with { type: "json" };`,
									)
									.replace(
										/const mdnProperties = require\(['"]mdn-data\/css\/properties\.json['"]\);/,
										`import mdnProperties from "mdn-data/css/properties.json" with { type: "json" };`,
									)
									.replace(
										/const mdnSyntaxes = require\(['"]mdn-data\/css\/syntaxes\.json['"]\);/,
										`import mdnSyntaxes from "mdn-data/css/syntaxes.json" with { type: "json" };`,
									);
							}
							return { contents, loader: "js" };
						},
					);
					build.onLoad({ filter: /csso(?:@[^\\/]+)?[\\/]lib[\\/]version\.js$/ }, () => ({
						contents: `export const version = "5.0.5";\n`,
						loader: "js",
					}));
					build.onLoad({ filter: /_libs[\\/]csso\.mjs$/ }, (args) => ({
						contents: readFileSync(args.path, "utf8").replace(
							/createRequire\(import\.meta\.url\)\(["']\.\.\/package\.json["']\)/g,
							`({ version: "5.0.5" })`,
						),
						loader: "js",
					}));
				},
			},
		],
	});

	if (!result.success) {
		for (const log of result.logs) console.error(log);
		throw new Error(`Bun.build --compile failed for ${target.id}`);
	}

	const sizeMb = (statSync(outPath).size / (1024 * 1024)).toFixed(1);
	console.log(`Built ${outPath} (${sizeMb} MB)`);
	return outPath;
}

async function main() {
	const argv = process.argv.slice(2);
	const targetIdx = argv.indexOf("--target");
	const skipWeb = argv.includes("--skip-web");
	const rawTarget = targetIdx >= 0 ? argv[targetIdx + 1] : undefined;

	let selectedTargets: TargetSpec[];
	if (!rawTarget || rawTarget === "current") {
		selectedTargets = [TARGETS[currentHostTarget()]];
	} else if (rawTarget === "all") {
		selectedTargets = [TARGETS["darwin-arm64"], TARGETS["linux-x64"], TARGETS["linux-arm64"]];
	} else if (rawTarget in TARGETS) {
		selectedTargets = [TARGETS[rawTarget as TargetId]];
	} else {
		throw new Error(
			`Unknown --target "${rawTarget}". Expected darwin-arm64, linux-x64, linux-arm64, current, or all.`,
		);
	}

	if (!skipWeb) {
		buildWebForBinary();
	} else if (!existsSync(SERVER_ENTRY)) {
		throw new Error(`--skip-web passed but ${SERVER_ENTRY} does not exist`);
	}

	const version = readRootVersion();
	const hostTarget = currentHostTarget();

	for (const target of selectedTargets) {
		const built = await compileTarget(target, version);
		if (target.id === hostTarget) {
			const alias = join(DIST_DIR, "slides");
			writeFileSync(alias, readFileSync(built));
			spawnSync("chmod", ["+x", alias]);
			console.log(`Updated host binary: ${alias}`);
		}
	}
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : String(err));
	process.exit(1);
});
