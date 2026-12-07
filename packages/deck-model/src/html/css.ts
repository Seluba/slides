import type { Color, Fill, PaintColor } from "../primitives";

/**
 * Small deterministic CSS value helpers for the slider-html/1 interchange (§3.6).
 * No calc(), vars, em/rem/vw, percentages outside gradient stops and table widths.
 */
export interface Declaration {
	property: string;
	value: string;
}

export function parseDeclarations(style: string): Declaration[] {
	const out: Declaration[] = [];
	let depth = 0;
	let current = "";
	const flush = () => {
		const idx = current.indexOf(":");
		if (idx > 0)
			out.push({
				property: current.slice(0, idx).trim().toLowerCase(),
				value: current.slice(idx + 1).trim(),
			});
		else if (current.trim()) out.push({ property: current.trim().toLowerCase(), value: "" });
		current = "";
	};
	for (const ch of style) {
		if (ch === "(") depth++;
		else if (ch === ")") depth = Math.max(0, depth - 1);
		if (ch === ";" && depth === 0) flush();
		else current += ch;
	}
	flush();
	return out;
}

export function serializeDeclarations(decls: Array<[string, string | undefined | null]>): string {
	return decls
		.filter((d): d is [string, string] => typeof d[1] === "string" && d[1] !== "")
		.map(([p, v]) => `${p}:${v}`)
		.join(";");
}

const NAMED: Record<string, string> = {
	black: "#000000",
	white: "#ffffff",
	red: "#ff0000",
	blue: "#0000ff",
	green: "#008000",
	transparent: "#00000000",
	gray: "#808080",
	grey: "#808080",
	yellow: "#ffff00",
	orange: "#ffa500",
};

/** Canonical lowercase #rrggbb / #rrggbbaa; accepts #rgb, #rgba, rgb(), rgba(), a few names. */
export function parseColor(raw: string): Color | null {
	const v = raw.trim().toLowerCase();
	if (NAMED[v]) return NAMED[v]!;
	let m = /^#([0-9a-f]{3,4})$/.exec(v);
	if (m) {
		const s = m[1]!;
		const expanded = s
			.split("")
			.map((c) => c + c)
			.join("");
		return `#${expanded}`;
	}
	m = /^#([0-9a-f]{6}|[0-9a-f]{8})$/.exec(v);
	if (m) return v;
	m =
		/^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*([0-9.]+%?))?\s*\)$/.exec(
			v,
		);
	if (m) {
		const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
		if ([r, g, b].some((n) => n > 255)) return null;
		let a = 1;
		if (m[4] !== undefined)
			a = m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
		if (!(a >= 0 && a <= 1)) return null;
		const hex = (n: number) => Math.round(n).toString(16).padStart(2, "0");
		return `#${hex(r)}${hex(g)}${hex(b)}${a < 1 ? hex(a * 255) : ""}`;
	}
	return null;
}

export function colorToCss(c: PaintColor): string {
	return "value" in c ? c.value : c.fallback;
}

/** Parses "<number>px" (or unitless 0) into a number; rejects other units. */
export function parsePx(raw: string): number | null {
	const v = raw.trim();
	if (v === "0") return 0;
	const m = /^(-?\d+(?:\.\d+)?)px$/.exec(v);
	if (!m) return null;
	const n = Number(m[1]);
	return Number.isFinite(n) ? n : null;
}

export function px(n: number): string {
	return `${Number.isInteger(n) ? n : Math.round(n * 100) / 100}px`;
}

export function parseBoxShorthand(raw: string): [number, number, number, number] | null {
	const parts = raw.trim().split(/\s+/).map(parsePx);
	if (parts.some((p) => p === null) || parts.length === 0 || parts.length > 4) return null;
	const p = parts as number[];
	if (p.length === 1) return [p[0]!, p[0]!, p[0]!, p[0]!];
	if (p.length === 2) return [p[0]!, p[1]!, p[0]!, p[1]!];
	if (p.length === 3) return [p[0]!, p[1]!, p[2]!, p[1]!];
	return [p[0]!, p[1]!, p[2]!, p[3]!];
}

export function fillToCss(fill: Fill, resolve: (c: PaintColor) => string): string | undefined {
	switch (fill.kind) {
		case "none":
			return undefined;
		case "solid":
			return resolve(fill.color);
		case "linear":
			return `linear-gradient(${fill.angle}deg,${fill.stops.map((s) => `${resolve(s.color)} ${s.position * 100}%`).join(",")})`;
		case "radial":
			return `radial-gradient(circle ${fill.radius * 100}% at ${fill.cx * 100}% ${fill.cy * 100}%,${fill.stops.map((s) => `${resolve(s.color)} ${s.position * 100}%`).join(",")})`;
	}
}

function splitTopLevel(s: string, sep = ","): string[] {
	const out: string[] = [];
	let depth = 0;
	let cur = "";
	for (const ch of s) {
		if (ch === "(") depth++;
		if (ch === ")") depth--;
		if (ch === sep && depth === 0) {
			out.push(cur.trim());
			cur = "";
		} else cur += ch;
	}
	if (cur.trim()) out.push(cur.trim());
	return out;
}

function parseStops(parts: string[]): Fill extends { stops: infer S } ? S : never {
	const stops = parts.map((p, i) => {
		const m = /^(.+?)(?:\s+([0-9.]+)%)?$/.exec(p.trim());
		const color = m ? parseColor(m[1]!) : null;
		if (!color) throw new Error(`invalid gradient stop "${p}"`);
		const position =
			m?.[2] !== undefined
				? Number(m[2]) / 100
				: parts.length === 1
					? 0
					: i / (parts.length - 1);
		return { position, color: { value: color } };
	});
	return stops as never;
}

export function parseFill(raw: string): Fill | null {
	const v = raw.trim();
	if (v === "none" || v === "transparent") return { kind: "none" };
	let m = /^linear-gradient\((.*)\)$/s.exec(v);
	if (m) {
		const parts = splitTopLevel(m[1]!);
		let angle = 180;
		if (/^-?\d+(\.\d+)?deg$/.test(parts[0] ?? ""))
			angle = Number(parts.shift()!.replace("deg", ""));
		else if (parts[0]?.startsWith("to ")) {
			const dir = parts.shift()!;
			angle = { "to top": 0, "to right": 90, "to bottom": 180, "to left": 270 }[dir] ?? 180;
		}
		return { kind: "linear", angle, stops: parseStops(parts) };
	}
	m = /^radial-gradient\((.*)\)$/s.exec(v);
	if (m) {
		const parts = splitTopLevel(m[1]!);
		let cx = 0.5;
		let cy = 0.5;
		let radius = 0.5;
		const first = parts[0] ?? "";
		const shape = /^circle(?:\s+([0-9.]+)%)?(?:\s+at\s+([0-9.]+)%\s+([0-9.]+)%)?$/.exec(first);
		if (shape) {
			parts.shift();
			if (shape[1]) radius = Number(shape[1]) / 100;
			if (shape[2]) cx = Number(shape[2]) / 100;
			if (shape[3]) cy = Number(shape[3]) / 100;
		}
		return { kind: "radial", cx, cy, radius, stops: parseStops(parts) };
	}
	const color = parseColor(v);
	return color ? { kind: "solid", color: { value: color } } : null;
}
