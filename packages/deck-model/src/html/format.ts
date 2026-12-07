import type { CodeLanguage, CodeTheme } from "../code";

/** The slider-html version, written to and required on the section's `data-slider-format`. */
export const HTML_FORMAT = "1";

/**
 * Values slider-html leaves implicit: the parser supplies them for an absent attribute or
 * declaration, and the serializer omits the build duration when it equals the default.
 */
export const HTML_DEFAULTS = {
	buildDurationMs: 300,
	transitionDurationMs: 300,
	iconStrokeWidth: 2,
	codeLanguage: "text" satisfies CodeLanguage,
	codeTheme: "github-dark" satisfies CodeTheme,
	codeFontSize: 28,
	codeLineHeight: 1.5,
	cellPadding: 16,
} as const;
