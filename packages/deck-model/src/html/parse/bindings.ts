import { type Build, type Clip, buildEffect } from "../../document";
import type { Fill } from "../../primitives";
import { parseClipList } from "../../validation";
import { HTML_DEFAULTS } from "../format";
import { CLIPS_ATTR_MAX_CHARS } from "../clip-limits";
import { type PElement, attr, hasAttr } from "./dom";
import { fail } from "./errors";
import type { ParserState } from "./state";

/** Theme-token bindings, build animations and keyframe clips carried in data-* attributes. */

export type Binding = { token: string; fallback: string };

/** Parses `data-bindings` JSON, accepting only the given property paths. */
export function parseBindingsRaw(
	node: PElement,
	path: string,
	allowedPaths: string[],
): Record<string, Binding> {
	const raw = attr(node, "data-bindings");
	if (!raw) return {};
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw fail("INVALID_VALUE", `${path}@data-bindings`, "data-bindings must be JSON");
	}
	const out: Record<string, Binding> = {};
	for (const [k, v] of Object.entries(parsed as Record<string, Partial<Binding>>)) {
		if (!allowedPaths.includes(k))
			throw fail(
				"UNSUPPORTED",
				`${path}@data-bindings`,
				`binding path ${k} is not supported`,
			);
		if (typeof v?.token !== "string" || typeof v?.fallback !== "string")
			throw fail(
				"INVALID_VALUE",
				`${path}@data-bindings`,
				`binding ${k} needs token and fallback`,
			);
		out[k] = { token: v.token, fallback: v.fallback };
	}
	return out;
}

/** A solid fill takes the bound token as its color; any other fill ignores the binding. */
export const bindFill = (fill: Fill, binding: Binding | undefined): Fill =>
	binding && fill.kind === "solid" ? { kind: "solid", color: binding } : fill;

/** `data-build-in`/`data-build-out`: `<effect> [order] [auto]` plus optional ms attributes. */
export function parseBuilds(node: PElement, path: string): Build[] {
	const builds: Build[] = [];
	for (const phase of ["in", "out"] as const) {
		const raw = attr(node, `data-build-${phase}`);
		if (!raw) continue;
		const parts = raw.trim().split(/\s+/);
		const effect = buildEffect.safeParse(parts[0] ?? "");
		if (!effect.success)
			throw fail(
				"INVALID_VALUE",
				`${path}@data-build-${phase}`,
				`unknown build effect ${parts[0] ?? ""}`,
				{
					expected: `${buildEffect.options.join("|")} [order] [auto]`,
				},
			);
		let order = 1;
		let auto = false;
		for (const p of parts.slice(1)) {
			if (p === "auto") auto = true;
			else if (/^\d+$/.test(p)) order = Number(p);
			else
				throw fail("INVALID_VALUE", `${path}@data-build-${phase}`, `unexpected token ${p}`);
		}
		const ms = attr(node, `data-build-${phase}-ms`);
		const delay = attr(node, `data-build-${phase}-delay-ms`);
		builds.push({
			phase,
			effect: effect.data,
			order,
			auto,
			durationMs: ms === undefined ? HTML_DEFAULTS.buildDurationMs : Number(ms),
			delayMs: delay === undefined ? 0 : Number(delay),
		});
	}
	return builds;
}

/** `data-clips` on a node that is not an element (the section, a paragraph or list item). */
export function rejectClips(node: PElement, path: string, what: string): void {
	if (hasAttr(node, "data-clips"))
		throw fail("UNSUPPORTED", `${path}@data-clips`, `${what} cannot carry clips`, {
			suggestion: "put data-clips on the element it animates, beside that element's data-id",
		});
}

/**
 * `data-clips`: the element's keyframe clips as a JSON array (docs/ANIMATION-PLAN.md D2).
 * A present attribute is authoritative (`""` clears). An absent one keeps the clips of the
 * existing element with the same `data-id`, recorded in `s.preservedClips`; `undefined`
 * leaves the field to the schema default, so absence is decided here, before parsing
 * materialises `[]`.
 */
export function parseClips(s: ParserState, node: PElement, path: string): Clip[] | undefined {
	if (!hasAttr(node, "data-clips")) {
		const id = attr(node, "data-id");
		const previous = id ? s.existing?.elements[id] : undefined;
		const clips = previous ? previous.clips : [];
		if (!clips.length) return undefined;
		s.preservedClips.push(id!);
		return clips;
	}
	const raw = attr(node, "data-clips")!.trim();
	if (!raw) return [];
	// Bounded before JSON.parse; canonical output for any valid clip list fits (serialize.ts).
	if (raw.length > CLIPS_ATTR_MAX_CHARS)
		throw fail(
			"LIMIT",
			`${path}@data-clips`,
			`data-clips exceeds ${CLIPS_ATTR_MAX_CHARS} characters`,
		);
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw fail(
			"INVALID_VALUE",
			`${path}@data-clips`,
			"data-clips must be a JSON array of clips",
		);
	}
	const result = parseClipList(parsed);
	if (result.ok) return result.clips;
	const [first, ...rest] = result.diagnostics;
	const at = first!.path ? `clip ${first!.path}: ` : "";
	const more = rest.length ? ` (+${rest.length} more)` : "";
	throw fail(first!.code, `${path}@data-clips`, `${at}${first!.message}${more}`);
}
