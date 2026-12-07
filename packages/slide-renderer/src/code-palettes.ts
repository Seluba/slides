import type { CodeTheme } from "@slides/deck-model";

export interface CodePalette {
	background: string;
	foreground: string;
	lineNumber: string;
	whitespace: string;
	/** Background of emphasized lines. */
	highlight: string;
	/** Bar on the left edge of emphasized lines. */
	accent: string;
	/** Background of the lines a code step has changed. */
	changed: string;
	dark: boolean;
}

/**
 * Precomputed editor colors for every supported Shiki theme so code blocks and the inspector
 * render immediately without bundling all Shiki theme JSON files into the browser.
 */
export const CODE_PALETTES: Record<CodeTheme, CodePalette> = {
	"catppuccin-latte": {
		background: "#eff1f5",
		foreground: "#4c4f69",
		lineNumber: "#8c8fa1",
		whitespace: "#7c7f9366",
		highlight: "rgba(0, 0, 0, 0.055)",
		accent: "#dc8a78",
		changed: "rgba(255, 196, 0, 0.2)",
		dark: false,
	},
	"catppuccin-mocha": {
		background: "#1e1e2e",
		foreground: "#cdd6f4",
		lineNumber: "#7f849c",
		whitespace: "#9399b266",
		highlight: "rgba(255, 255, 255, 0.07)",
		accent: "#f5e0dc",
		changed: "rgba(255, 214, 102, 0.13)",
		dark: true,
	},
	dracula: {
		background: "#282A36",
		foreground: "#F8F8F2",
		lineNumber: "#6272A4",
		whitespace: "#FFFFFF1A",
		highlight: "rgba(255, 255, 255, 0.07)",
		accent: "#6272A4",
		changed: "rgba(255, 214, 102, 0.13)",
		dark: true,
	},
	"github-dark": {
		background: "#24292e",
		foreground: "#e1e4e8",
		lineNumber: "#444d56",
		whitespace: "#444d56",
		highlight: "rgba(255, 255, 255, 0.07)",
		accent: "#c8e1ff",
		changed: "rgba(255, 214, 102, 0.13)",
		dark: true,
	},
	"github-light": {
		background: "#fff",
		foreground: "#24292e",
		lineNumber: "#1b1f234d",
		whitespace: "#d1d5da",
		highlight: "rgba(0, 0, 0, 0.055)",
		accent: "#044289",
		changed: "rgba(255, 196, 0, 0.2)",
		dark: false,
	},
	monokai: {
		background: "#272822",
		foreground: "#F8F8F2",
		lineNumber: "#90908a",
		whitespace: "#464741",
		highlight: "rgba(255, 255, 255, 0.07)",
		accent: "#f8f8f0",
		changed: "rgba(255, 214, 102, 0.13)",
		dark: true,
	},
	"night-owl": {
		background: "#011627",
		foreground: "#d6deeb",
		lineNumber: "#4b6479",
		whitespace: "#d6deeb4d",
		highlight: "rgba(255, 255, 255, 0.07)",
		accent: "#80a4c2",
		changed: "rgba(255, 214, 102, 0.13)",
		dark: true,
	},
	nord: {
		background: "#2e3440ff",
		foreground: "#d8dee9ff",
		lineNumber: "#4c566a",
		whitespace: "#4c566ab3",
		highlight: "rgba(255, 255, 255, 0.07)",
		accent: "#d8dee9",
		changed: "rgba(255, 214, 102, 0.13)",
		dark: true,
	},
	"one-dark-pro": {
		background: "#282c34",
		foreground: "#abb2bf",
		lineNumber: "#495162",
		whitespace: "#ffffff1d",
		highlight: "rgba(255, 255, 255, 0.07)",
		accent: "#528bff",
		changed: "rgba(255, 214, 102, 0.13)",
		dark: true,
	},
	"one-light": {
		background: "#FAFAFA",
		foreground: "#383A42",
		lineNumber: "#9D9D9F",
		whitespace: "#383A4233",
		highlight: "rgba(0, 0, 0, 0.055)",
		accent: "#526FFF",
		changed: "rgba(255, 196, 0, 0.2)",
		dark: false,
	},
	"rose-pine-dawn": {
		background: "#faf4ed",
		foreground: "#575279",
		lineNumber: "#797593",
		whitespace: "#9893a580",
		highlight: "rgba(0, 0, 0, 0.055)",
		accent: "#9893a5",
		changed: "rgba(255, 196, 0, 0.2)",
		dark: false,
	},
	"solarized-light": {
		background: "#FDF6E3",
		foreground: "#657B83",
		lineNumber: "#657B8373",
		whitespace: "#586E7580",
		highlight: "rgba(0, 0, 0, 0.055)",
		accent: "#657B83",
		changed: "rgba(255, 196, 0, 0.2)",
		dark: false,
	},
	"tokyo-night": {
		background: "#1a1b26",
		foreground: "#a9b1d6",
		lineNumber: "#363b54",
		whitespace: "#363b54",
		highlight: "rgba(255, 255, 255, 0.07)",
		accent: "#c0caf5",
		changed: "rgba(255, 214, 102, 0.13)",
		dark: true,
	},
	"vitesse-dark": {
		background: "#121212",
		foreground: "#dbd7caee",
		lineNumber: "#dedcd550",
		whitespace: "#ffffff15",
		highlight: "rgba(255, 255, 255, 0.07)",
		accent: "#00000000",
		changed: "rgba(255, 214, 102, 0.13)",
		dark: true,
	},
	"vitesse-light": {
		background: "#ffffff",
		foreground: "#393a34",
		lineNumber: "#393a3450",
		whitespace: "#00000015",
		highlight: "rgba(0, 0, 0, 0.055)",
		accent: "#00000000",
		changed: "rgba(255, 196, 0, 0.2)",
		dark: false,
	},
};

export function codePalette(theme: CodeTheme): CodePalette {
	return CODE_PALETTES[theme];
}
