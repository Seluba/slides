import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { closeSharedRenderer, getSharedRenderer } from "./chromium";
import { exportAllPngs, exportPdf, exportSlidePng, exportStandaloneHtml } from "./export";
import { DeckStore, slugify } from "./store";

async function main() {
	const args = process.argv.slice(2);
	const deckArg = args.find((a) => !a.startsWith("-"));
	const formatIdx = args.indexOf("--format");
	const format = (formatIdx >= 0 ? args[formatIdx + 1] : "pdf") as
		| "pdf"
		| "png"
		| "png-all"
		| "html";
	const outIdx = args.indexOf("--out");
	const slideIdx = args.indexOf("--slide");
	const includeSkipped = args.includes("--include-skipped");

	if (!deckArg || args.includes("--help") || args.includes("-h")) {
		console.log(
			`Usage: pnpm export <deck-slug-or-id> [--format pdf|png|png-all|html] [--slide <1-based-index>] [--out <dir>] [--include-skipped]`,
		);
		process.exit(deckArg ? 0 : 1);
	}

	const root = resolve(process.env.SLIDES_ROOT ?? process.cwd());
	const store = new DeckStore(root);
	const loaded = await store.loadDeck(deckArg);
	const outDir = resolve(
		outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1]! : store.exportsDir(loaded.slug),
	);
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
			const n = slideIdx >= 0 ? Number(args[slideIdx + 1]) : 1;
			const slideId = loaded.doc.slideOrder[n - 1];
			if (!slideId)
				throw new Error(
					`Slide ${n} not found (deck has ${loaded.doc.slideOrder.length} slides)`,
				);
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

main().catch((err) => {
	console.error(err instanceof Error ? err.message : String(err));
	process.exit(1);
});
