import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { renderChartPng } from "./charts";
import {
	customFontFaceCss,
	discoverCustomFonts,
	embeddedFontFaceCss,
	parseFontFilename,
} from "./fonts";
import { DeckStore } from "./store";

const SAMPLE_TTF = resolve(new URL("../fonts/PaperMono-Regular.ttf", import.meta.url).pathname);

describe("Custom Fonts", () => {
	const temps: string[] = [];
	const makeTemp = () => {
		const dir = mkdtempSync(join(tmpdir(), "slides-fonts-"));
		temps.push(dir);
		return dir;
	};

	afterEach(() => {
		for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
	});

	it("parses family, weight, and style from font filenames", () => {
		expect(parseFontFilename("SpaceGrotesk-Bold.woff2")).toEqual({
			fontId: "space-grotesk",
			family: "Space Grotesk",
			weight: "700",
			style: "normal",
		});
		expect(parseFontFilename("Fraunces-SemiBoldItalic.ttf")).toEqual({
			fontId: "fraunces",
			family: "Fraunces",
			weight: "600",
			style: "italic",
		});
		expect(parseFontFilename("BrandSans[wght].woff2")).toEqual({
			fontId: "brand-sans",
			family: "Brand Sans",
			weight: "100 900",
			style: "normal",
		});
		expect(parseFontFilename("MyDisplay.otf")).toEqual({
			fontId: "my-display",
			family: "My Display",
			weight: "400",
			style: "normal",
		});
	});

	it("discovers workspace and deck fonts, honors fonts.json, embeds CSS, and renders charts", async () => {
		const root = makeTemp();
		const store = new DeckStore(root);
		const created = await store.createDeck({ title: "Custom Font Deck", slug: "brand" });

		mkdirSync(join(root, "fonts"), { recursive: true });
		copyFileSync(SAMPLE_TTF, join(root, "fonts", "AcmeSans-Bold.ttf"));

		mkdirSync(join(created.dir, "fonts"), { recursive: true });
		copyFileSync(SAMPLE_TTF, join(created.dir, "fonts", "deck-special.ttf"));
		writeFileSync(
			join(created.dir, "fonts", "fonts.json"),
			JSON.stringify([
				{
					fontId: "deck-hero",
					family: "Deck Hero Display",
					file: "deck-special.ttf",
					weight: "800",
					style: "normal",
				},
			]),
		);

		const discovered = discoverCustomFonts(root, created.dir);
		expect(discovered.map((f) => f.fontId).sort()).toEqual(["acme-sans", "deck-hero"]);

		const loaded = await store.loadDeck("brand");
		expect(loaded.doc.faces.some((f) => f.fontId === "acme-sans" && f.family === "Acme Sans")).toBe(
			true,
		);
		expect(
			loaded.doc.faces.some((f) => f.fontId === "deck-hero" && f.family === "Deck Hero Display"),
		).toBe(true);

		const css = customFontFaceCss(discovered, (f) => `/api/fonts/${f.scope}/${f.filename}`);
		expect(css).toContain('font-family:"Acme Sans"');
		expect(css).toContain('font-family:"Deck Hero Display"');
		expect(css).toContain("font-weight:800");

		const embedded = await embeddedFontFaceCss(discovered);
		expect(embedded).toContain('font-family:"Acme Sans"');
		expect(embedded).toContain("data:font/ttf;base64,");

		const chart = await renderChartPng(
			{
				type: "bar",
				fontId: "deck-hero",
				labels: ["A", "B"],
				series: [{ name: "Score", values: [12, 34] }],
			},
			loaded.doc,
			{ customFonts: discovered },
		);
		expect(chart.png.byteLength).toBeGreaterThan(500);

		// Test importFont into workspace fonts/
		const imported = await store.importFont({
			path: SAMPLE_TTF,
			name: "ImportedMono-Regular.ttf",
			family: "Imported Mono",
		});
		expect(imported.fontId).toBe("imported-mono");
		expect(imported.family).toBe("Imported Mono");
		expect(imported.scope).toBe("workspace");
	});
});
