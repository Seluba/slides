import { z } from "zod";
import { LIMITS } from "./primitives";

/**
 * Code blocks: the languages and color themes a `code` element may name, and the
 * line-range grammar its highlight steps use. Ids match Shiki's bundled grammar and
 * theme ids; the renderer owns the actual grammars.
 */
export const CODE_LANGUAGES = [
	"text",
	"typescript",
	"tsx",
	"javascript",
	"jsx",
	"python",
	"rust",
	"go",
	"java",
	"kotlin",
	"swift",
	"c",
	"cpp",
	"csharp",
	"ruby",
	"php",
	"html",
	"css",
	"json",
	"yaml",
	"toml",
	"sql",
	"graphql",
	"shellscript",
	"dockerfile",
	"markdown",
	"diff",
] as const;
export const codeLanguage = z.enum(CODE_LANGUAGES);
export type CodeLanguage = z.infer<typeof codeLanguage>;

export const CODE_LANGUAGE_LABELS: Record<CodeLanguage, string> = {
	text: "Plain text",
	typescript: "TypeScript",
	tsx: "TSX",
	javascript: "JavaScript",
	jsx: "JSX",
	python: "Python",
	rust: "Rust",
	go: "Go",
	java: "Java",
	kotlin: "Kotlin",
	swift: "Swift",
	c: "C",
	cpp: "C++",
	csharp: "C#",
	ruby: "Ruby",
	php: "PHP",
	html: "HTML",
	css: "CSS",
	json: "JSON",
	yaml: "YAML",
	toml: "TOML",
	sql: "SQL",
	graphql: "GraphQL",
	shellscript: "Shell",
	dockerfile: "Dockerfile",
	markdown: "Markdown",
	diff: "Diff",
};

export const CODE_THEMES = [
	"github-dark",
	"github-light",
	"one-dark-pro",
	"one-light",
	"dracula",
	"nord",
	"tokyo-night",
	"night-owl",
	"monokai",
	"catppuccin-mocha",
	"catppuccin-latte",
	"vitesse-dark",
	"vitesse-light",
	"solarized-light",
	"rose-pine-dawn",
] as const;
export const codeTheme = z.enum(CODE_THEMES);
export type CodeTheme = z.infer<typeof codeTheme>;

export const CODE_THEME_LABELS: Record<CodeTheme, string> = {
	"github-dark": "GitHub Dark",
	"github-light": "GitHub Light",
	"one-dark-pro": "One Dark Pro",
	"one-light": "One Light",
	dracula: "Dracula",
	nord: "Nord",
	"tokyo-night": "Tokyo Night",
	"night-owl": "Night Owl",
	monokai: "Monokai",
	"catppuccin-mocha": "Catppuccin Mocha",
	"catppuccin-latte": "Catppuccin Latte",
	"vitesse-dark": "Vitesse Dark",
	"vitesse-light": "Vitesse Light",
	"solarized-light": "Solarized Light",
	"rose-pine-dawn": "Rosé Pine Dawn",
};

/**
 * 1-based line ranges such as `3`, `2-4` or `1,5-7`; the empty string selects no lines
 * (nothing is emphasized). Ranges may overlap and appear in any order.
 */
const LINE_RANGES = /^(?:\d{1,5}(?:-\d{1,5})?(?:,\d{1,5}(?:-\d{1,5})?)*)?$/;
export const lineRanges = z
	.string()
	.max(200)
	.regex(LINE_RANGES, 'line ranges look like "3", "2-4" or "1,5-7"')
	.refine((spec) => spec.split(",").every((part) => rangeOrdered(part)), "ranges run low-high");

function rangeOrdered(part: string): boolean {
	if (!part) return true;
	const [a, b] = part.split("-").map(Number);
	return a! >= 1 && (b === undefined || b >= a!);
}

/** The line numbers a range spec selects. Lines past `lineCount` (when given) are dropped. */
export function parseLineRanges(spec: string, lineCount = Infinity): Set<number> {
	const lines = new Set<number>();
	if (!spec) return lines;
	for (const part of spec.split(",")) {
		const [a, b = a] = part.split("-").map(Number);
		for (let n = a!; n <= Math.min(b!, lineCount); n++) lines.add(n);
	}
	return lines;
}

/**
 * Normalizes free-form input ("1, 3 - 5 ,7") to the canonical grammar ("1,3-5,7"), or
 * returns null when it cannot be read as line ranges.
 */
export function normalizeLineRanges(input: string): string | null {
	const spec = input.replace(/\s+/g, "").replace(/,+$/, "");
	return lineRanges.safeParse(spec).success ? spec : null;
}

/** Line breaks as `\n` (CRLF and lone CR included), the form code is stored in. */
export const normalizeNewlines = (text: string) => text.replace(/\r\n?/g, "\n");

/** How many build steps a code element's highlights add when presenting. */
export function codeHighlightStepCount(highlights: readonly string[]): number {
	return Math.max(0, highlights.length - 1);
}

/** How long emphasis takes to move between highlight steps (a presentation step's length). */
export const CODE_TRANSITION_MS = 450;

// ---------- code steps ----------

/**
 * A later version of a code element's code (the Code Steps model: every step is a complete
 * snapshot). Presenting plays the change from one snapshot to the next hunk by hunk.
 */
export const codeStep = z.strictObject({
	title: z.string().max(LIMITS.nameChars),
	code: z.string().max(LIMITS.codeChars),
});
export type CodeStep = z.infer<typeof codeStep>;
export const codeStepList = z.array(codeStep).max(LIMITS.codeSteps);

/** How long one hunk takes: old lines fade out, the gap resizes, new lines fade in. */
export const CODE_FADE_MS = 300;
export const CODE_MOVE_MS = 250;
export const CODE_CHANGE_MS = CODE_FADE_MS + CODE_MOVE_MS + CODE_FADE_MS;

/** Replaces old lines `[oldStart, oldEnd)` with new lines `[newStart, newEnd)` (0-based). */
export interface LineHunk {
	oldStart: number;
	oldEnd: number;
	newStart: number;
	newEnd: number;
}

/** Edit distance above which a diff is not searched and the differing middle is one hunk. */
const DIFF_MAX_DISTANCE = 1_000;

/**
 * Line diff (Myers): each block of contiguous changed lines is one hunk, top to bottom.
 * Applying the hunks to `a` gives `b` exactly.
 */
export function diffLines(a: readonly string[], b: readonly string[]): LineHunk[] {
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	let endA = a.length;
	let endB = b.length;
	while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
		endA--;
		endB--;
	}
	const n = endA - start;
	const m = endB - start;
	if (n === 0 && m === 0) return [];
	const whole = [{ oldStart: start, oldEnd: endA, newStart: start, newEnd: endB }];
	if (n === 0 || m === 0) return whole;

	const max = Math.min(n + m, DIFF_MAX_DISTANCE);
	const offset = max + 1;
	const v = new Int32Array(2 * max + 3);
	const trace: Int32Array[] = [];
	let found = -1;
	search: for (let d = 0; d <= max; d++) {
		// Round d reads diagonals -d-1..d+1 only; keep that window (index k + d + 1).
		trace.push(v.slice(offset - d - 1, offset + d + 2));
		for (let k = -d; k <= d; k += 2) {
			let x =
				k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)
					? v[offset + k + 1]!
					: v[offset + k - 1]! + 1;
			let y = x - k;
			while (x < n && y < m && a[start + x] === b[start + y]) {
				x++;
				y++;
			}
			v[offset + k] = x;
			if (x >= n && y >= m) {
				found = d;
				break search;
			}
		}
	}
	if (found < 0) return whole;

	// Walk back from the end, collecting single-line edits last to first.
	const edits: LineHunk[] = [];
	let x = n;
	let y = m;
	for (let d = found; d > 0; d--) {
		const prev = trace[d]!;
		const k = x - y;
		const at = d + 1;
		const prevK =
			k === -d || (k !== d && prev[at + k - 1]! < prev[at + k + 1]!) ? k + 1 : k - 1;
		const prevX = prev[at + prevK]!;
		const prevY = prevX - prevK;
		const inserted = prevK === k + 1;
		edits.push({
			oldStart: start + prevX,
			oldEnd: start + prevX + (inserted ? 0 : 1),
			newStart: start + prevY,
			newEnd: start + prevY + (inserted ? 1 : 0),
		});
		x = prevX;
		y = prevY;
	}
	const hunks: LineHunk[] = [];
	for (const edit of edits.reverse()) {
		const last = hunks.at(-1);
		if (last && last.oldEnd === edit.oldStart && last.newEnd === edit.newStart) {
			last.oldEnd = edit.oldEnd;
			last.newEnd = edit.newEnd;
		} else hunks.push(edit);
	}
	return hunks;
}

/** One hunk of a code step, as a frame shows it. */
export interface CodeFrameChange {
	/** Index into the element's `steps` of the snapshot this hunk leads to. */
	step: number;
	/** 1-based position of the hunk among the `hunks` of that step. */
	hunk: number;
	hunks: number;
	/** Line index of the hunk: the previous frame has `removed` lines there, this one `inserted`. */
	start: number;
	removed: number;
	inserted: number;
}

/**
 * What a code element shows at one point of its presentation. Frame 0 is the slide; each
 * later frame is one presentation step: first the highlight steps on the element's own
 * code, then every hunk of every code step.
 */
export interface CodeFrame {
	code: string;
	/** One id per line that a line keeps across frames while it is unchanged. */
	keys: number[];
	/** Emphasized line ranges (other lines dim); `""` in change frames. */
	highlight: string;
	/** Keys of the lines the current code step has changed so far; they keep a tint. */
	changed: ReadonlySet<number>;
	change?: CodeFrameChange;
}

type CodeFrameSource = { code: string; highlights: readonly string[]; steps: readonly CodeStep[] };

const NO_LINES: ReadonlySet<number> = new Set();
const frameCache = new WeakMap<
	readonly CodeStep[],
	{ code: string; highlights: readonly string[]; frames: CodeFrame[] }
>();

/** Every frame of a code element, in presentation order (never empty). */
export function codeFrames(el: CodeFrameSource): CodeFrame[] {
	const { steps } = el;
	const hit = steps.length ? frameCache.get(steps) : undefined;
	if (hit && hit.code === el.code && hit.highlights === el.highlights) return hit.frames;

	let lines = el.code.split("\n");
	let keys = lines.map((_, i) => i);
	let nextKey = keys.length;
	const frames: CodeFrame[] = (el.highlights.length ? el.highlights : [""]).map((highlight) => ({
		code: el.code,
		keys,
		highlight,
		changed: NO_LINES,
	}));
	steps.forEach((step, index) => {
		const next = step.code.split("\n");
		const hunks = diffLines(lines, next);
		const cur = lines.slice();
		const changed = new Set<number>();
		hunks.forEach((h, i) => {
			const removed = h.oldEnd - h.oldStart;
			const inserted = h.newEnd - h.newStart;
			const fresh = Array.from({ length: inserted }, () => nextKey++);
			// Earlier hunks are applied, so this hunk's old lines sit at its new position.
			cur.splice(h.newStart, removed, ...next.slice(h.newStart, h.newEnd));
			keys = keys.toSpliced(h.newStart, removed, ...fresh);
			for (const key of fresh) changed.add(key);
			frames.push({
				code: cur.join("\n"),
				keys,
				highlight: "",
				changed: new Set(changed),
				change: {
					step: index,
					hunk: i + 1,
					hunks: hunks.length,
					start: h.newStart,
					removed,
					inserted,
				},
			});
		});
		lines = next;
	});
	if (steps.length) frameCache.set(steps, { code: el.code, highlights: el.highlights, frames });
	return frames;
}

/** How many presentation steps a code element adds: highlight moves, then code step hunks. */
export function codeStepCount(el: CodeFrameSource): number {
	if (!el.steps.length) return codeHighlightStepCount(el.highlights);
	return codeFrames(el).length - 1;
}

/**
 * The frame that shows snapshot `snapshot` complete (0 = the element's own code with its
 * last highlight, n = `steps[n - 1]`); a step that changes nothing shares its predecessor's.
 */
export function codeSnapshotFrame(el: CodeFrameSource, snapshot: number): number {
	const frames = codeFrames(el);
	let index = Math.max(0, el.highlights.length - 1);
	frames.forEach((frame, i) => {
		if (frame.change && frame.change.step < snapshot) index = i;
	});
	return index;
}
