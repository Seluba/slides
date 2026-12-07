import {
	type CodeLanguage,
	type CodeStep,
	type LineHunk,
	codeLanguage,
	diffLines,
	normalizeNewlines,
} from "./code";
import { LIMITS } from "./primitives";

/**
 * The Code Steps presentation format (the IntelliJ plugin's `.codesteps/<name>/` folder):
 * a `presentation.yaml` manifest listing step files, each a complete snapshot of one
 * target file. This module reads a manifest and turns its snapshots into the code and
 * `steps` of a code element.
 */
export const CODE_STEPS_MANIFEST = "presentation.yaml";
const CODE_STEPS_FORMAT_VERSION = 1;

export interface CodeStepsManifest {
	title: string;
	/** Path of the presented file, relative to the project root, with `/`. */
	target: string;
	steps: Array<{ file: string; title: string }>;
}

/** A presentation that cannot be read or does not fit a code element; the message is for the user. */
export class CodeStepsError extends Error {}

/**
 * Parses `presentation.yaml` exactly as the plugin's `ManifestFormat` does: a line-based
 * YAML subset with one `key: value` per line. Values are double-quoted (JSON-style
 * escapes), single-quoted or plain. An unknown `key: value` line is ignored; structure the
 * subset does not have (a nested list, a block scalar, an unterminated quote) is rejected,
 * as is a format version newer than `CODE_STEPS_FORMAT_VERSION`.
 */
export function parseCodeStepsManifest(text: string): CodeStepsManifest {
	let title = "";
	let target: string | undefined;
	let inSteps = false;
	const steps: CodeStepsManifest["steps"] = [];
	let step: { file?: string; title?: string; line: number } | undefined;
	const flush = () => {
		if (!step || (step.file === undefined && step.title === undefined)) return;
		const { file, line } = step;
		if (file === undefined) throw new CodeStepsError(`line ${line}: step has no 'file'`);
		if (!file.trim() || file === "." || file === ".." || /[/\\]/.test(file))
			throw new CodeStepsError(
				`line ${line}: step file must be a plain file name, got '${file}'`,
			);
		steps.push({ file, title: step.title ?? file });
		step = undefined;
	};

	text.split(/\r?\n/).forEach((raw, index) => {
		const n = index + 1;
		const line = raw.trimEnd();
		let entry = line.trimStart();
		if (!entry || entry.startsWith("#")) return;
		const indented = entry.length !== line.length;
		const isItem = entry === "-" || entry.startsWith("- ");
		if (isItem) {
			if (!inSteps) throw new CodeStepsError(`line ${n}: list item outside of 'steps'`);
			flush();
			step = { line: n };
			entry = entry.slice(1).trimStart();
			if (!entry) return;
		}
		const colon = entry.indexOf(":");
		if (colon <= 0) throw new CodeStepsError(`line ${n}: expected 'key: value'`);
		const key = entry.slice(0, colon).trim();
		const value = unquote(entry.slice(colon + 1).trim(), n);
		if (!indented && !isItem) {
			flush();
			step = undefined;
			inSteps = false;
			if (key === "codesteps") {
				const version = /^\d+$/.test(value) ? Number(value) : NaN;
				if (!(version >= 1 && version <= CODE_STEPS_FORMAT_VERSION))
					throw new CodeStepsError(
						`line ${n}: unsupported format version '${value}'; this reads up to version ${CODE_STEPS_FORMAT_VERSION}`,
					);
			} else if (key === "title") title = value;
			else if (key === "target") target = value;
			else if (key === "steps") {
				if (value && value !== "[]")
					throw new CodeStepsError(`line ${n}: 'steps' must be followed by a list`);
				inSteps = true;
			}
		} else if (inSteps && step) {
			if (key === "file") step.file = value;
			else if (key === "title") step.title = value;
		}
	});
	flush();

	const path = target?.trim() ? target.replaceAll("\\", "/").replace(/^\//, "") : undefined;
	if (!path) throw new CodeStepsError("missing 'target'");
	if (path.split("/").includes(".."))
		throw new CodeStepsError(`'target' must be inside the project, got '${path}'`);
	return { title, target: path, steps };
}

function unquote(value: string, line: number): string {
	if (value.startsWith('"')) {
		const end = closingQuote(value, '"', line);
		try {
			return JSON.parse(value.slice(0, end + 1)) as string;
		} catch {
			throw new CodeStepsError(`line ${line}: invalid escape in string`);
		}
	}
	if (value.startsWith("'")) {
		const end = closingQuote(value, "'", line);
		return value.slice(1, end).replaceAll("''", "'");
	}
	const comment = value.indexOf(" #");
	return (comment >= 0 ? value.slice(0, comment) : value).trim();
}

/** Index of the quote that closes the string opened at 0; only a comment may follow it. */
function closingQuote(value: string, quote: '"' | "'", line: number): number {
	for (let i = 1; i < value.length; i++) {
		if (quote === '"' && value[i] === "\\") i++;
		else if (value[i] === quote) {
			if (quote === "'" && value[i + 1] === "'") {
				i++;
				continue;
			}
			const rest = value.slice(i + 1).trim();
			if (rest && !rest.startsWith("#"))
				throw new CodeStepsError(`line ${line}: unexpected text after closing quote`);
			return i;
		}
	}
	throw new CodeStepsError(`line ${line}: unterminated string`);
}

const EXTENSION_LANGUAGES: Record<string, CodeLanguage> = {
	ts: "typescript",
	mts: "typescript",
	cts: "typescript",
	js: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	py: "python",
	rs: "rust",
	kt: "kotlin",
	kts: "kotlin",
	h: "c",
	cc: "cpp",
	hpp: "cpp",
	cs: "csharp",
	rb: "ruby",
	htm: "html",
	yml: "yaml",
	sh: "shellscript",
	bash: "shellscript",
	zsh: "shellscript",
	md: "markdown",
	patch: "diff",
};

/** The code language a file name suggests (`text` when unknown). */
export function codeLanguageForFile(name: string): CodeLanguage {
	const base = name.split("/").at(-1)!.toLowerCase();
	if (base === "dockerfile") return "dockerfile";
	const extension = base.includes(".") ? base.split(".").at(-1)! : "";
	const known = codeLanguage.safeParse(EXTENSION_LANGUAGES[extension] ?? extension);
	return known.success ? known.data : "text";
}

/** A range of lines, 0-based and half-open. */
export interface LineSpan {
	start: number;
	end: number;
}

/**
 * Where `span` of the old text lies in the new text. Hunks before it shift it, hunks inside
 * it resize it, and a hunk across one of its edges extends it to that hunk's new lines. An
 * insertion exactly at an edge stays outside. A span whose lines were all deleted is empty
 * and takes up the next change at its position, so re-added code comes back.
 */
export function mapLineSpan(span: LineSpan, hunks: readonly LineHunk[]): LineSpan {
	if (span.start === span.end) {
		let at = span.start;
		for (const h of hunks) {
			if (h.oldStart > span.start) break;
			if (h.oldEnd >= span.start) return { start: h.newStart, end: h.newEnd };
			at += h.newEnd - h.newStart - (h.oldEnd - h.oldStart);
		}
		return { start: at, end: at };
	}
	let start = span.start;
	let end = span.end;
	let startAt: number | undefined;
	let endAt: number | undefined;
	for (const h of hunks) {
		if (h.oldStart >= span.end) break;
		const delta = h.newEnd - h.newStart - (h.oldEnd - h.oldStart);
		if (h.oldEnd <= span.start) {
			start += delta;
			end += delta;
			continue;
		}
		if (h.oldStart < span.start) startAt = h.newStart;
		if (h.oldEnd > span.end) endAt = h.newEnd;
		else end += delta;
	}
	return { start: startAt ?? start, end: endAt ?? end };
}

export interface CodeStepsImport {
	/** The presentation's title, for the element's name. */
	name: string;
	language: CodeLanguage;
	/** The first snapshot. */
	code: string;
	/** The later snapshots that differ from their predecessor. */
	steps: CodeStep[];
}

const lineBreaks = (text: string) => normalizeNewlines(text).replace(/\n$/, "");

/** The snapshots of a presentation as line lists, in manifest order. */
export function readCodeSteps(
	manifest: CodeStepsManifest,
	read: (file: string) => string | undefined,
): Array<{ title: string; lines: string[] }> {
	if (!manifest.steps.length) throw new CodeStepsError("The presentation has no steps yet.");
	return manifest.steps.map(({ file, title }) => {
		const text = read(file);
		if (text === undefined) throw new CodeStepsError(`Step file '${file}' is missing.`);
		return { title, lines: lineBreaks(text).split("\n") };
	});
}

/**
 * Builds a code element's code and steps from snapshots. `lines` (1-based, inclusive,
 * counted in the first snapshot) keeps only that region of the file; the region follows
 * the code through every step, growing and shrinking with the changes made inside it.
 * Steps that change nothing in the kept code are left out. Fails when a kept snapshot is
 * longer than a code element holds or more steps remain than it can step through.
 */
export function codeStepsImport(
	manifest: CodeStepsManifest,
	snapshots: ReadonlyArray<{ title: string; lines: string[] }>,
	lines?: { from: number; to: number },
): CodeStepsImport {
	const first = snapshots[0]!;
	const total = first.lines.length;
	if (lines && !(lines.from >= 1 && lines.to >= lines.from && lines.to <= total))
		throw new CodeStepsError(
			`Lines ${lines.from}-${lines.to} are outside the first step, which has ${total} lines.`,
		);
	let span: LineSpan = lines
		? { start: lines.from - 1, end: lines.to }
		: { start: 0, end: total };
	const kept: CodeStep[] = [];
	snapshots.forEach((snapshot, i) => {
		if (i > 0) {
			const previous = snapshots[i - 1]!.lines;
			span = lines
				? mapLineSpan(span, diffLines(previous, snapshot.lines))
				: { start: 0, end: snapshot.lines.length };
		}
		const code = snapshot.lines.slice(span.start, span.end).join("\n");
		if (code.length > LIMITS.codeChars)
			throw new CodeStepsError(
				`Step ${i + 1} ("${snapshot.title}") has ${code.length.toLocaleString("en-US")} characters${lines ? " in the chosen lines" : ""}; a code block holds ${LIMITS.codeChars.toLocaleString("en-US")}. Choose a smaller line range.`,
			);
		if (i === 0 || code !== kept.at(-1)!.code)
			kept.push({ title: snapshot.title.slice(0, LIMITS.nameChars), code });
	});
	if (kept.length - 1 > LIMITS.codeSteps)
		throw new CodeStepsError(
			`The presentation has ${kept.length} steps; a code block steps through at most ${LIMITS.codeSteps + 1}.`,
		);
	return {
		name: (manifest.title || manifest.target.split("/").at(-1)!).slice(0, LIMITS.nameChars),
		language: codeLanguageForFile(manifest.target),
		code: kept[0]!.code,
		steps: kept.slice(1),
	};
}
