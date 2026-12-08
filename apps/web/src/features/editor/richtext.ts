import { type InlineMarks, type Paragraph, type RichText, isAllowedLink } from "@slides/deck-model";

/**
 * Mapping between the typed RichText contract and TipTap/ProseMirror JSON.
 * Supported: h1/h2/h3/p, bullet/ordered lists (single level), hard breaks, marks
 * bold/italic/underline/strike/link. Everything else is dropped on normalization.
 */
type PMMark = { type: string; attrs?: Record<string, unknown> };
type PMNode = {
	type: string;
	attrs?: Record<string, unknown>;
	content?: PMNode[];
	text?: string;
	marks?: PMMark[];
};

const uuid = () => crypto.randomUUID();

function runsToPM(runs: Paragraph["runs"]): PMNode[] {
	const out: PMNode[] = [];
	for (const run of runs) {
		const marks: PMMark[] = [];
		if (run.marks.bold) marks.push({ type: "bold" });
		if (run.marks.italic) marks.push({ type: "italic" });
		if (run.marks.underline) marks.push({ type: "underline" });
		if (run.marks.strike) marks.push({ type: "strike" });
		if (run.marks.link) marks.push({ type: "link", attrs: { href: run.marks.link } });
		if (run.marks.color || run.marks.font || run.marks.size !== undefined) {
			marks.push({
				type: "runStyle",
				attrs: {
					...(run.marks.color ? { color: run.marks.color } : {}),
					...(run.marks.font ? { font: run.marks.font } : {}),
					...(run.marks.size !== undefined ? { size: run.marks.size } : {}),
				},
			});
		}
		const parts = run.text.split("\n");
		parts.forEach((part, i) => {
			if (i > 0) out.push({ type: "hardBreak" });
			if (part)
				out.push({ type: "text", text: part, marks: marks.length ? marks : undefined });
		});
	}
	return out;
}

export function richTextToPM(text: RichText): PMNode {
	const content: PMNode[] = [];
	let i = 0;
	while (i < text.paragraphs.length) {
		const p = text.paragraphs[i]!;
		if (p.list) {
			const items: PMNode[] = [];
			let j = i;
			while (j < text.paragraphs.length && text.paragraphs[j]!.list === p.list) {
				items.push({
					type: "listItem",
					content: [{ type: "paragraph", content: runsToPM(text.paragraphs[j]!.runs) }],
				});
				j++;
			}
			content.push({
				type: p.list === "bullet" ? "bulletList" : "orderedList",
				content: items,
			});
			i = j;
		} else {
			const node: PMNode =
				p.tag === "p"
					? { type: "paragraph", content: runsToPM(p.runs) }
					: {
							type: "heading",
							attrs: { level: Number(p.tag[1]) },
							content: runsToPM(p.runs),
						};
			content.push(node);
			i++;
		}
	}
	return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

function pmInlineToRuns(nodes: PMNode[] | undefined): Paragraph["runs"] {
	const runs: Paragraph["runs"] = [];
	for (const n of nodes ?? []) {
		if (n.type === "hardBreak") {
			const last = runs.at(-1);
			if (last) last.text += "\n";
			else runs.push({ text: "\n", marks: {} });
			continue;
		}
		if (n.type !== "text" || !n.text) continue;
		const marks: InlineMarks = {};
		for (const m of n.marks ?? []) {
			if (m.type === "bold") marks.bold = true;
			else if (m.type === "italic") marks.italic = true;
			else if (m.type === "underline") marks.underline = true;
			else if (m.type === "strike") marks.strike = true;
			else if (
				m.type === "link" &&
				typeof m.attrs?.href === "string" &&
				isAllowedLink(m.attrs.href)
			)
				marks.link = m.attrs.href;
			else if (m.type === "runStyle" && m.attrs) {
				if (m.attrs.color) marks.color = m.attrs.color as InlineMarks["color"];
				if (m.attrs.font) marks.font = m.attrs.font as InlineMarks["font"];
				if (typeof m.attrs.size === "number") marks.size = m.attrs.size;
			}
		}
		const last = runs.at(-1);
		if (last && JSON.stringify(last.marks) === JSON.stringify(marks)) last.text += n.text;
		else runs.push({ text: n.text, marks });
	}
	return runs;
}

/** Normalizes a ProseMirror doc to RichText, reusing paragraph IDs by position when possible. */
export function pmToRichText(doc: PMNode, previous?: RichText): RichText {
	const paragraphs: Paragraph[] = [];
	const reuse = (index: number) => previous?.paragraphs[index]?.id ?? uuid();
	for (const node of doc.content ?? []) {
		if (node.type === "paragraph")
			paragraphs.push({
				id: reuse(paragraphs.length),
				tag: "p",
				runs: pmInlineToRuns(node.content),
			});
		else if (node.type === "heading") {
			const level = Math.min(3, Math.max(1, Number(node.attrs?.level ?? 1)));
			paragraphs.push({
				id: reuse(paragraphs.length),
				tag: `h${level}` as "h1" | "h2" | "h3",
				runs: pmInlineToRuns(node.content),
			});
		} else if (node.type === "bulletList" || node.type === "orderedList") {
			for (const item of node.content ?? []) {
				const para = item.content?.find((c) => c.type === "paragraph");
				paragraphs.push({
					id: reuse(paragraphs.length),
					tag: "p",
					list: node.type === "bulletList" ? "bullet" : "ordered",
					runs: pmInlineToRuns(para?.content),
				});
			}
		}
	}
	if (paragraphs.length === 0) paragraphs.push({ id: reuse(0), tag: "p", runs: [] });
	return { paragraphs };
}
