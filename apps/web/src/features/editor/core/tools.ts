import type { InsertTool } from "./store";

export type Tool = InsertTool | "select" | "pan" | "comment";

interface ToolSpec {
	label: string;
	/** Keys that pick the tool. `shift+r` binds only the shifted key; a plain key also answers with Shift held unless another tool claims that. */
	keys: readonly string[];
	/** The key the toolbar shows; every tool advertises its first binding. */
	hint?: string;
	/** What the button's accessible name shows in brackets, where that is not `hint`. */
	labelHint?: string;
}

/** Every tool with its key binding (read by the shortcut handler) and what the toolbar shows for it. */
export const TOOLS: Record<Tool, ToolSpec> = {
	select: { label: "Select", keys: ["v"], hint: "V" },
	// Display differs from the binding today: the button is named "Pan (Space+drag)", its tooltip shows H.
	pan: { label: "Pan", keys: ["h"], hint: "H", labelHint: "Space+drag" },
	text: { label: "Text", keys: ["t"], hint: "T" },
	rect: { label: "Rectangle", keys: ["r"], hint: "R" },
	rounded: { label: "Rounded rectangle", keys: ["shift+r"], hint: "⇧R" },
	ellipse: { label: "Ellipse", keys: ["o"], hint: "O" },
	diamond: { label: "Diamond", keys: ["d"], hint: "D" },
	line: { label: "Line", keys: ["l"], hint: "L" },
	// ⇧L is an alias kept for muscle memory; the row has room for one key.
	connector: { label: "Arrow", keys: ["a", "shift+l"], hint: "A" },
	comment: { label: "Comment", keys: ["c"], hint: "C" },
};

/** Opens the image picker; the Insert menu shows it in upper case. */
export const INSERT_IMAGE_KEY = "i";

const TOOL_BY_KEY = new Map(
	(Object.keys(TOOLS) as Tool[]).flatMap((tool) =>
		TOOLS[tool].keys.map((key) => [key, tool] as const),
	),
);

/** The tool a key press picks, ignoring Ctrl/⌘/Alt (the caller rules those out). */
export function toolForKey(key: string, shift: boolean): Tool | undefined {
	const k = key.toLowerCase();
	return (shift ? TOOL_BY_KEY.get(`shift+${k}`) : undefined) ?? TOOL_BY_KEY.get(k);
}

export const isInsertTool = (tool: Tool): tool is InsertTool =>
	tool !== "select" && tool !== "pan" && tool !== "comment";
