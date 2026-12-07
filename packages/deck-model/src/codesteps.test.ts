import { describe, expect, it } from "vitest";
import { codeFrames, codeSnapshotFrame, codeStepCount, diffLines } from "./code";
import {
	CodeStepsError,
	codeLanguageForFile,
	codeStepsImport,
	mapLineSpan,
	parseCodeStepsManifest,
	readCodeSteps,
} from "./codesteps";
import { LIMITS } from "./primitives";

const MANIFEST = `# Code Steps presentation.
codesteps: 1
title: "Tokenizer \\"v2\\""
target: "src/main/kotlin/Tokenizer.kt"
steps:
  - file: "01-skeleton.kt"
    title: 'It''s a skeleton'
  - file: 02-numbers.kt # plain
`;

/** Applies hunks top to bottom, as playback does. */
function apply(a: string[], b: string[]) {
	const out = a.slice();
	for (const h of diffLines(a, b))
		out.splice(h.newStart, h.oldEnd - h.oldStart, ...b.slice(h.newStart, h.newEnd));
	return out;
}

describe("Code Steps manifest", () => {
	it("reads quoted, single-quoted and plain values", () => {
		expect(parseCodeStepsManifest(MANIFEST)).toEqual({
			title: 'Tokenizer "v2"',
			target: "src/main/kotlin/Tokenizer.kt",
			steps: [
				{ file: "01-skeleton.kt", title: "It's a skeleton" },
				{ file: "02-numbers.kt", title: "02-numbers.kt" },
			],
		});
	});

	it("rejects newer versions, escaping paths and a missing target", () => {
		for (const text of [
			'codesteps: 2\ntarget: "a.kt"',
			'target: "../a.kt"',
			"title: x",
			'target: "a.kt"\nsteps:\n  - file: "../b.kt"',
			'target: "a.kt"\nsteps:\n  - title: "no file"',
		])
			expect(() => parseCodeStepsManifest(text), text).toThrow(CodeStepsError);
	});

	it("maps file names to languages", () => {
		expect(
			["a/B.kt", "x.ts", "Dockerfile", "q.py", "notes.xyz"].map(codeLanguageForFile),
		).toEqual(["kotlin", "typescript", "dockerfile", "python", "text"]);
	});
});

describe("line diff", () => {
	it("groups contiguous changed lines into hunks", () => {
		expect(diffLines(["a", "b", "c", "d"], ["a", "B", "c", "d", "e"])).toEqual([
			{ oldStart: 1, oldEnd: 2, newStart: 1, newEnd: 2 },
			{ oldStart: 4, oldEnd: 4, newStart: 4, newEnd: 5 },
		]);
		expect(diffLines(["a"], ["a"])).toEqual([]);
	});

	it("reconstructs random edits", () => {
		let seed = 7;
		const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
		for (let round = 0; round < 200; round++) {
			const a = Array.from({ length: random(30) }, () => `l${random(6)}`);
			const b = a.flatMap((line) =>
				random(4) === 0 ? [] : random(4) === 0 ? [line, `n${random(6)}`] : [line],
			);
			expect(apply(a, b)).toEqual(b);
		}
	});
});

describe("code frames", () => {
	const el = {
		code: "a\nb\nc",
		highlights: ["", "2"],
		steps: [
			{ title: "Change", code: "a\nB\nc\nd" },
			{ title: "Same", code: "a\nB\nc\nd" },
			{ title: "Drop", code: "B\nc\nd" },
		],
	};

	it("plays highlights, then one frame per hunk, keeping line keys while unchanged", () => {
		const frames = codeFrames(el);
		expect(frames.map((f) => f.code)).toEqual([
			"a\nb\nc",
			"a\nb\nc",
			"a\nB\nc",
			"a\nB\nc\nd",
			"B\nc\nd",
		]);
		expect(codeStepCount(el)).toBe(4);
		expect(frames[2]!.change).toEqual({
			step: 0,
			hunk: 1,
			hunks: 2,
			start: 1,
			removed: 1,
			inserted: 1,
		});
		expect(frames[2]!.keys[0]).toBe(frames[0]!.keys[0]);
		expect(frames[2]!.keys[1]).not.toBe(frames[0]!.keys[1]);
		// Both hunks of a step stay tinted; the next step starts clean.
		expect(frames[3]!.changed.size).toBe(2);
		expect(frames[4]!.changed.size).toBe(0);
		expect([0, 1, 2, 3].map((n) => codeSnapshotFrame(el, n))).toEqual([1, 3, 3, 4]);
	});

	it("counts only highlight steps without code steps", () => {
		expect(codeStepCount({ code: "a", highlights: ["", "1", "1"], steps: [] })).toBe(2);
		expect(codeFrames({ code: "a", highlights: [], steps: [] })).toHaveLength(1);
	});
});

describe("Code Steps import", () => {
	const manifest = parseCodeStepsManifest(MANIFEST);
	const files: Record<string, string> = {
		"01-skeleton.kt": "import x\n\nfun a() {\n  one()\n}\n\nfun b() {}\n",
		"02-numbers.kt":
			"import x\nimport y\n\nfun a() {\n  one()\n  two()\n}\n\nfun b() { changed() }\n",
	};
	const snapshots = readCodeSteps(manifest, (f) => files[f]);

	it("imports whole files without the trailing line break", () => {
		expect(codeStepsImport(manifest, snapshots)).toEqual({
			name: 'Tokenizer "v2"',
			language: "kotlin",
			code: files["01-skeleton.kt"]!.slice(0, -1),
			steps: [{ title: "02-numbers.kt", code: files["02-numbers.kt"]!.slice(0, -1) }],
		});
	});

	it("follows a line range through the changes and drops unchanged steps", () => {
		const cropped = codeStepsImport(manifest, snapshots, { from: 3, to: 5 });
		expect(cropped.code).toBe("fun a() {\n  one()\n}");
		expect(cropped.steps.map((s) => s.code)).toEqual(["fun a() {\n  one()\n  two()\n}"]);
		expect(codeStepsImport(manifest, snapshots, { from: 1, to: 1 }).steps).toEqual([]);
		expect(
			mapLineSpan({ start: 2, end: 4 }, [{ oldStart: 1, oldEnd: 3, newStart: 1, newEnd: 5 }]),
		).toEqual({ start: 1, end: 6 });
		// A region whose lines were all deleted takes up the code added back at its place.
		const gone = mapLineSpan({ start: 2, end: 4 }, [
			{ oldStart: 2, oldEnd: 4, newStart: 2, newEnd: 2 },
		]);
		expect(gone).toEqual({ start: 2, end: 2 });
		expect(
			mapLineSpan(gone, [
				{ oldStart: 0, oldEnd: 0, newStart: 0, newEnd: 1 },
				{ oldStart: 2, oldEnd: 2, newStart: 3, newEnd: 6 },
			]),
		).toEqual({ start: 3, end: 6 });
	});

	it("reports ranges, missing files and oversized steps", () => {
		expect(() => codeStepsImport(manifest, snapshots, { from: 4, to: 99 })).toThrow(
			/outside the first step/,
		);
		expect(() => readCodeSteps(manifest, () => undefined)).toThrow(/missing/);
		const long = [{ title: "Big", lines: Array.from({ length: 3000 }, () => "0123456789") }];
		expect(() => codeStepsImport(manifest, long)).toThrow(/smaller line range/);
		expect(codeStepsImport(manifest, long, { from: 1, to: 10 }).code.length).toBeLessThan(
			LIMITS.codeChars,
		);
	});
});
