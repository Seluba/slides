import type { Diagnostic } from "../../validation";
import type { Declaration } from "../css";

/**
 * A grammar violation. Raised anywhere in the parser without knowing the slide; the
 * entry point attaches the slide id when it converts the error into a diagnostic.
 */
export class ParseError extends Error {
	constructor(public readonly detail: Omit<Diagnostic, "slideId">) {
		super(detail.message);
	}

	toDiagnostic(slideId: string): Diagnostic {
		const { code, severity, path, message, ...extra } = this.detail;
		return { code, severity, slideId, path, message, ...extra };
	}
}

export function fail(
	code: string,
	path: string,
	message: string,
	extra: Partial<Diagnostic> = {},
): ParseError {
	return new ParseError({ code, severity: "error", path, message, ...extra });
}

const PROPERTY_HINTS: Record<string, string> = {
	"z-index": "array order is the only paint order; reorder elements instead",
	margin: "use padding on the parent or pinned coordinates",
	class: "use inline styles",
};

export function unsupportedProperty(d: Declaration, path: string): ParseError {
	return fail(
		"UNSUPPORTED",
		`${path}:${d.property}`,
		`CSS property ${d.property} is not supported`,
		{
			property: d.property,
			received: d.value.slice(0, 80),
			suggestion: PROPERTY_HINTS[d.property],
		},
	);
}
