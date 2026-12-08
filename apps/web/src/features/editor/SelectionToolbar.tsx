import {
	type Border,
	BOUNDS,
	type DeckOp,
	type Element,
	type ElementOf,
	type InlineMarks,
	type PaintColor,
	type Sketch,
	type Slide,
	type Typography,
	availableFonts,
	fontFamilyOf,
	fontStack,
	resolveColor,
	resolveFontId,
} from "@slides/deck-model";
import type { Editor as TipTapEditor } from "@tiptap/react";
import {
	AlignCenter,
	AlignJustify,
	AlignLeft,
	AlignRight,
	ArrowDownToLine,
	ArrowUpToLine,
	Bold,
	ChevronDown,
	Copy,
	Italic,
	List,
	MessageSquarePlus,
	Minus,
	MoreVertical,
	PenLine,
	Plus,
	SlidersHorizontal,
	Sparkles,
	Trash2,
	Type,
	Underline,
} from "lucide-react";
import {
	type ComponentProps,
	type ReactNode,
	useCallback,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { Kbd } from "~/components/ui/kbd";
import { Tooltip } from "~/components/ui/tooltip";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { cn } from "~/lib/utils";
import { ColorPopover } from "./ColorPicker";
import { LinkPopover } from "./LinkPopover";
import { HeadIcon, SketchIcon, StrokeStyleIcon, StrokeWidthIcon } from "./StrokeIcons";
import { useEditor, useEditorStore, useReadOnly } from "./core/EditorContext";
import { type Command, type CommandContext, type CommandId, COMMANDS } from "./core/commands";
import { DEFAULT_BORDER, DEFAULT_FILL } from "./core/elements";
import {
	BORDER_STYLES,
	BORDER_STYLE_LABELS,
	CONNECTOR_HEADS,
	HEAD_FIELDS,
	HEAD_LABELS,
	PROPERTY,
	SKETCHES,
	SKETCH_LABELS,
	TEXT_ALIGNS,
	type TextAlign,
	borderOps,
	fillOps,
	headOps,
	setOps,
	sketchOps,
	typographyOps,
} from "./core/properties";
import { editableElements } from "./core/store";

type MarkKey = "bold" | "italic" | "underline";
type Rect = { left: number; top: number; width: number; height: number };

const GAP = 10;
const EDGE = 8;
/** The toolbar's subset of the stroke widths the inspector accepts (0–16). */
const STROKE_WIDTHS = [1, 2, 4, 6, 8] as const;

const ROLES = [
	{ key: "h1", label: "Title" },
	{ key: "h2", label: "Heading" },
	{ key: "h3", label: "Subheading" },
	{ key: "body", label: "Body" },
	{ key: "caption", label: "Caption" },
] as const;

const ALIGNS: Record<TextAlign, { label: string; icon: typeof AlignLeft }> = {
	left: { label: "Align left", icon: AlignLeft },
	center: { label: "Align center", icon: AlignCenter },
	right: { label: "Align right", icon: AlignRight },
	justify: { label: "Justify", icon: AlignJustify },
};

/**
 * Floating contextual toolbar (Claude-style): sits above the selection, flips below when
 * there is no room. Text formatting applies to the whole element(s) when selected, and to
 * the text selection through TipTap while editing in place.
 */
export function SelectionToolbar({
	slide,
	elements,
	anchor,
	containerWidth,
	containerHeight = 0,
	tiptap,
	onComment,
	onAskClaude,
}: {
	slide: Slide;
	elements: Element[];
	anchor: Rect;
	containerWidth: number;
	containerHeight?: number;
	tiptap: TipTapEditor | null;
	/** Opens the comment composer on the selection (Claude Slides' Comment · Delete · Properties). */
	onComment?: () => void;
	/** Opens and focuses the Claude chat composer with this selection attached. */
	onAskClaude?: () => void;
}) {
	const store = useEditorStore();
	const doc = useEditor((s) => s.doc);
	const readOnly = useReadOnly();
	const ref = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ width: 0, height: 40 });
	// Re-measures after every render (its contents change with the selection); setSize only
	// fires when the size actually changed, so it settles after one pass.
	// oxlint-disable-next-line react-hooks/exhaustive-deps
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		if (el.offsetWidth !== size.width || el.offsetHeight !== size.height)
			setSize({ width: el.offsetWidth, height: el.offsetHeight });
	});

	const editing = tiptap && !tiptap.isDestroyed ? tiptap : null;
	const live = useTipTapMarks(editing);

	const texts = elements.filter((e): e is ElementOf<"text"> => e.type === "text");
	const allText = texts.length > 0 && texts.length === elements.length;
	const editable = editableElements(elements);
	const disabled = readOnly || editable.length === 0;
	const ctx: CommandContext = { store, slide, selected: elements, editable, readOnly };
	const more = (id: CommandId, icon: ReactNode) => {
		const command: Command = COMMANDS[id];
		return (
			<DropdownMenuItem
				destructive={id === "delete"}
				disabled={!command.enabled(ctx)}
				onSelect={() => command.run(ctx)}
			>
				{icon}
				{` ${command.label}`}
				{command.shortcut ? <Kbd className="ml-auto">{command.shortcut}</Kbd> : null}
			</DropdownMenuItem>
		);
	};

	const commit = (ops: DeckOp[], label: string, group?: string) => {
		if (ops.length) void store.commit(ops, label, group ? { group } : undefined);
	};
	const setTypography = (patch: Partial<Typography>, label: string, group?: string) =>
		commit(typographyOps(slide.id, editable, patch), label, group);
	const mapRuns = (fn: (m: InlineMarks) => InlineMarks, label: string) =>
		commit(
			setOps(slide.id, editable, (el) =>
				el.type === "text"
					? {
							type: el.type,
							text: {
								paragraphs: el.text.paragraphs.map((p) => ({
									...p,
									runs: p.runs.map((r) => ({ ...r, marks: fn(r.marks) })),
								})),
							},
						}
					: null,
			),
			label,
		);

	const runs = texts
		.flatMap((t) => t.text.paragraphs.flatMap((p) => p.runs))
		.filter((r) => r.text);
	const wholeMark = (m: MarkKey | "link") => runs.length > 0 && runs.every((r) => !!r.marks[m]);
	const markActive = (m: MarkKey | "link") => (live ? live[m] : wholeMark(m));
	const toggleMark = (m: MarkKey) => {
		if (editing) {
			const chain = editing.chain().focus();
			if (m === "bold") chain.toggleBold().run();
			else if (m === "italic") chain.toggleItalic().run();
			else chain.toggleUnderline().run();
			return;
		}
		const on = !wholeMark(m);
		mapRuns((marks) => withMark(marks, m, on), on ? `${capitalize(m)}` : `Remove ${m}`);
	};
	const currentLink = editing
		? (editing.getAttributes("link").href as string | undefined)
		: runs.find((r) => r.marks.link)?.marks.link;
	const applyLink = (href: string) => {
		if (editing) {
			const chain = editing.chain().focus().extendMarkRange("link");
			if (href) chain.setLink({ href }).run();
			else chain.unsetLink().run();
			return;
		}
		mapRuns(
			(marks) => {
				const { link: _drop, ...rest } = marks;
				return href ? { ...rest, link: href } : rest;
			},
			href ? "Link" : "Remove link",
		);
	};
	const listActive = live
		? live.list
		: texts.length > 0 &&
			texts.every((t) => t.text.paragraphs.every((p) => p.list === "bullet"));
	const toggleList = () => {
		if (editing) {
			editing.chain().focus().toggleBulletList().run();
			return;
		}
		const on = !listActive;
		commit(
			setOps(slide.id, editable, (el) =>
				el.type === "text"
					? {
							type: el.type,
							text: {
								paragraphs: el.text.paragraphs.map((p) => {
									const { list: _drop, ...rest } = p;
									return on
										? { ...rest, tag: "p" as const, list: "bullet" as const }
										: rest;
								}),
							},
						}
					: null,
			),
			on ? "Bulleted list" : "Remove list",
		);
	};

	const first = texts[0];
	const roles = doc.theme.roles;
	const currentRole = first
		? ROLES.find(({ key }) => {
				const r = roles[key];
				return (
					r.size === first.typography.size &&
					r.weight === first.typography.weight &&
					JSON.stringify(r.font) === JSON.stringify(first.typography.font)
				);
			})
		: undefined;
	const fontId = first ? resolveFontId(doc, first.typography.font) : undefined;
	const align = first?.typography.align ?? "left";
	const AlignIcon = ALIGNS[align].icon;
	const fontSize = first?.typography.size ?? 32;
	const stepFontSize = (delta: number) => {
		const next = Math.min(BOUNDS.fontSize.max, Math.max(BOUNDS.fontSize.min, fontSize + delta));
		if (next !== fontSize) setTypography({ size: next }, "Font size", "font-size");
	};

	const fillable =
		!allText &&
		elements.length > 0 &&
		elements.every((e) => e.type === "shape" || e.type === "container" || e.type === "icon");
	const firstFill = elements.find((e) => e.style.fill.kind === "solid")?.style.fill;
	const fillColor: PaintColor =
		firstFill?.kind === "solid"
			? firstFill.color
			: DEFAULT_FILL.kind === "solid"
				? DEFAULT_FILL.color
				: { token: "accent", fallback: "#2563eb" };

	// Stroke controls for lines, arrows and shapes: colour, weight, dash, and arrowheads.
	const strokeable =
		elements.length > 0 && elements.every((e) => e.type === "shape" || e.type === "connector");
	const connectors = elements.filter((e): e is ElementOf<"connector"> => e.type === "connector");
	const allConnectors = connectors.length > 0 && connectors.length === elements.length;
	const firstBorder = elements.find((e) => e.style.border)?.style.border ?? null;
	const setBorder = (patch: Partial<Border>, label: string, group?: string) =>
		commit(borderOps(slide.id, editable, patch), label, group);
	const setSketch = (sketch: Sketch) =>
		commit(sketchOps(slide.id, editable, sketch), PROPERTY.sketch.label);
	const setHeads = (patch: Parameters<typeof headOps>[2]) =>
		commit(headOps(slide.id, editable, patch), PROPERTY.heads.label);

	const above = anchor.top - GAP - size.height;
	const preferredTop = above >= EDGE ? above : anchor.top + anchor.height + GAP;
	const top =
		containerHeight > 0
			? Math.max(
					EDGE,
					Math.min(preferredTop, Math.max(EDGE, containerHeight - size.height - EDGE)),
				)
			: preferredTop;
	const left = Math.max(EDGE, Math.min(anchor.left, containerWidth - size.width - EDGE));

	return (
		<div
			ref={ref}
			role="toolbar"
			aria-label="Selection"
			tabIndex={-1}
			data-testid="selection-toolbar"
			className="absolute z-20 flex max-w-[calc(100%-16px)] scrollbar-none items-center gap-0.5 overflow-x-auto rounded-lg border border-border bg-popover p-1 text-foreground shadow-lg [&::-webkit-scrollbar]:hidden"
			style={{ left, top }}
			onPointerDown={(e) => e.stopPropagation()}
			onDoubleClick={(e) => e.stopPropagation()}
			// Keep the in-place text editor focused (and its selection intact) while clicking buttons.
			onMouseDown={(e) => {
				if (editing && !(e.target as HTMLElement).closest("input")) e.preventDefault();
			}}
		>
			{allText ? (
				<>
					<DropdownMenu modal={false}>
						<DropdownMenuTrigger asChild disabled={disabled}>
							<button
								type="button"
								aria-label="Text style"
								className="group flex h-7 items-center gap-1.5 rounded-md border border-border px-2 text-[13px] hover:bg-surface-2 disabled:opacity-40"
							>
								<Type className="size-3.5 text-muted-foreground group-hover:text-foreground group-data-[state=open]:text-foreground" />
								<span className="min-w-14 text-left">
									{currentRole?.label ?? "Custom"}
								</span>
								<ChevronDown className="size-3.5 text-muted-foreground group-hover:text-foreground group-data-[state=open]:text-foreground" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent
							align="start"
							onCloseAutoFocus={(e) => e.preventDefault()}
						>
							{ROLES.map(({ key, label }) => (
								<DropdownMenuItem
									key={key}
									onSelect={() => {
										const r = roles[key];
										setTypography(
											{
												font: r.font,
												size: r.size,
												weight: r.weight,
												lineHeight: r.lineHeight,
												letterSpacing: r.letterSpacing,
											},
											`Text style: ${label}`,
										);
									}}
								>
									<span
										className={cn(
											"flex-1",
											currentRole?.key === key && "font-semibold",
										)}
										style={{
											fontSize: Math.min(
												18,
												Math.max(12, roles[key].size / 4),
											),
										}}
									>
										{label}
									</span>
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>
					<DropdownMenu modal={false}>
						<DropdownMenuTrigger asChild disabled={disabled}>
							<button
								type="button"
								aria-label={PROPERTY.font.label}
								className="group flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] hover:bg-surface-2 disabled:opacity-40"
							>
								<span
									className="max-w-28 truncate"
									style={
										fontId ? { fontFamily: fontStack(doc, fontId) } : undefined
									}
								>
									{fontId ? fontFamilyOf(doc, fontId) : "Font"}
								</span>
								<ChevronDown className="size-3.5 text-muted-foreground group-hover:text-foreground group-data-[state=open]:text-foreground" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent
							align="start"
							onCloseAutoFocus={(e) => e.preventDefault()}
						>
							{availableFonts(doc).map((f) => (
								<DropdownMenuItem
									key={f.fontId}
									onSelect={() =>
										setTypography(
											{ font: { fontId: f.fontId } },
											PROPERTY.font.label,
										)
									}
									className={cn(fontId === f.fontId && "font-semibold")}
									style={{ fontFamily: fontStack(doc, f.fontId) }}
								>
									{f.family}
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>
					<div className="flex items-center">
						<Btn
							label="Decrease font size"
							disabled={disabled || fontSize <= BOUNDS.fontSize.min}
							onClick={() => stepFontSize(-2)}
						>
							<Minus />
						</Btn>
						<span
							className="min-w-7 text-center font-mono text-xs text-foreground-2 tabular-nums"
							aria-label="Font size"
						>
							{Math.round(fontSize)}
						</span>
						<Btn
							label="Increase font size"
							disabled={disabled || fontSize >= BOUNDS.fontSize.max}
							onClick={() => stepFontSize(2)}
						>
							<Plus />
						</Btn>
					</div>
					<ColorSwatchButton
						label={PROPERTY.textColor.label}
						value={first!.typography.color}
						disabled={disabled}
						onPick={(color, scrub) =>
							setTypography(
								{ color },
								PROPERTY.textColor.label,
								scrub ? PROPERTY.textColor.group : undefined,
							)
						}
					/>
					<Sep />
					<Btn
						label="Bold"
						active={markActive("bold")}
						disabled={disabled}
						onClick={() => toggleMark("bold")}
					>
						<Bold />
					</Btn>
					<Btn
						label="Italic"
						active={markActive("italic")}
						disabled={disabled}
						onClick={() => toggleMark("italic")}
					>
						<Italic />
					</Btn>
					<Btn
						label="Underline"
						active={markActive("underline")}
						disabled={disabled}
						onClick={() => toggleMark("underline")}
					>
						<Underline />
					</Btn>
					<LinkPopover
						current={currentLink}
						active={markActive("link")}
						disabled={disabled}
						buttonClassName={btnClass(markActive("link"))}
						onApply={applyLink}
					/>
					<Sep />
					<Btn
						label="Bulleted list"
						active={listActive}
						disabled={disabled}
						onClick={toggleList}
					>
						<List />
					</Btn>
					<DropdownMenu modal={false}>
						<DropdownMenuTrigger asChild disabled={disabled}>
							<ToolbarIconButton
								label={PROPERTY.textAlign.label}
								className={btnClass(false)}
							>
								<AlignIcon />
							</ToolbarIconButton>
						</DropdownMenuTrigger>
						<DropdownMenuContent
							align="center"
							className="min-w-0"
							onCloseAutoFocus={(e) => e.preventDefault()}
						>
							{TEXT_ALIGNS.map((value) => {
								const { label, icon: Icon } = ALIGNS[value];
								return (
									<DropdownMenuItem
										key={value}
										aria-label={label}
										onSelect={() =>
											setTypography(
												{ align: value },
												PROPERTY.textAlign.label,
											)
										}
										className={cn(align === value && "bg-accent")}
									>
										<Icon /> {label}
									</DropdownMenuItem>
								);
							})}
						</DropdownMenuContent>
					</DropdownMenu>
					<Sep />
				</>
			) : null}
			{fillable ? (
				<ColorSwatchButton
					label={PROPERTY.fillColor.label}
					value={fillColor}
					disabled={disabled}
					onPick={(color, scrub) =>
						commit(
							fillOps(slide.id, editable, { kind: "solid", color }),
							PROPERTY.fillColor.label,
							scrub ? PROPERTY.fillColor.group : undefined,
						)
					}
				/>
			) : null}
			{strokeable ? (
				<>
					<ColorSwatchButton
						label={PROPERTY.strokeColor.label}
						value={firstBorder?.color ?? DEFAULT_BORDER.color}
						disabled={disabled}
						onPick={(color, scrub) =>
							setBorder(
								{ color },
								PROPERTY.strokeColor.label,
								scrub ? PROPERTY.strokeColor.group : undefined,
							)
						}
					/>
					<DropdownMenu modal={false}>
						<DropdownMenuTrigger asChild disabled={disabled}>
							<ToolbarIconButton
								label={PROPERTY.strokeWidth.label}
								className={btnClass(false)}
							>
								<StrokeWidthIcon width={firstBorder?.width ?? 0} />
							</ToolbarIconButton>
						</DropdownMenuTrigger>
						<DropdownMenuContent
							align="center"
							className="min-w-0"
							onCloseAutoFocus={(e) => e.preventDefault()}
						>
							{STROKE_WIDTHS.map((w) => (
								<DropdownMenuItem
									key={w}
									aria-label={`Stroke ${w}px`}
									onSelect={() =>
										setBorder({ width: w }, PROPERTY.strokeWidth.label)
									}
									className={cn(firstBorder?.width === w && "bg-accent")}
								>
									<StrokeWidthIcon width={w} />
									<span className="font-mono text-xs">{w}px</span>
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>
					<DropdownMenu modal={false}>
						<DropdownMenuTrigger asChild disabled={disabled}>
							<ToolbarIconButton
								label={PROPERTY.strokeStyle.label}
								className={btnClass(false)}
							>
								<StrokeStyleIcon style={firstBorder?.style ?? "solid"} />
							</ToolbarIconButton>
						</DropdownMenuTrigger>
						<DropdownMenuContent
							align="center"
							className="min-w-0"
							onCloseAutoFocus={(e) => e.preventDefault()}
						>
							{BORDER_STYLES.map((value) => {
								const label = BORDER_STYLE_LABELS[value];
								return (
									<DropdownMenuItem
										key={value}
										aria-label={label}
										onSelect={() =>
											setBorder({ style: value }, PROPERTY.strokeStyle.label)
										}
										className={cn(firstBorder?.style === value && "bg-accent")}
									>
										<StrokeStyleIcon style={value} /> {label}
									</DropdownMenuItem>
								);
							})}
						</DropdownMenuContent>
					</DropdownMenu>
					{allConnectors ? (
						<>
							<DropdownMenu modal={false}>
								<DropdownMenuTrigger asChild disabled={disabled}>
									<ToolbarIconButton
										label={PROPERTY.sketch.label}
										className={btnClass(
											(connectors[0]!.sketch ?? "architect") !== "architect",
										)}
									>
										<PenLine />
									</ToolbarIconButton>
								</DropdownMenuTrigger>
								<DropdownMenuContent
									align="center"
									className="min-w-0"
									onCloseAutoFocus={(e) => e.preventDefault()}
								>
									{SKETCHES.map((value) => (
										<DropdownMenuItem
											key={value}
											aria-label={`${PROPERTY.sketch.label}: ${SKETCH_LABELS[value]}`}
											onSelect={() => setSketch(value)}
											className={cn(
												(connectors[0]!.sketch ?? "architect") === value &&
													"bg-accent",
											)}
										>
											<SketchIcon sketch={value} /> {SKETCH_LABELS[value]}
										</DropdownMenuItem>
									))}
								</DropdownMenuContent>
							</DropdownMenu>
							<Sep />
							{HEAD_FIELDS.map(({ key, label }) => {
								const current = connectors[0]![key];
								const start = key === "headStart";
								return (
									<DropdownMenu key={key} modal={false}>
										<DropdownMenuTrigger asChild disabled={disabled}>
											<ToolbarIconButton
												label={label}
												className={btnClass(false)}
											>
												<HeadIcon head={current} start={start} />
											</ToolbarIconButton>
										</DropdownMenuTrigger>
										<DropdownMenuContent
											align="center"
											className="min-w-0"
											onCloseAutoFocus={(e) => e.preventDefault()}
										>
											{CONNECTOR_HEADS.map((value) => (
												<DropdownMenuItem
													key={value}
													aria-label={`${label}: ${HEAD_LABELS[value]}`}
													onSelect={() => setHeads({ [key]: value })}
													className={cn(current === value && "bg-accent")}
												>
													<HeadIcon head={value} start={start} />{" "}
													{HEAD_LABELS[value]}
												</DropdownMenuItem>
											))}
										</DropdownMenuContent>
									</DropdownMenu>
								);
							})}
						</>
					) : null}
					<Sep />
				</>
			) : null}
			{onAskClaude ? (
				<Btn label="Comment for your agent (⌘J)" onClick={onAskClaude}>
					<Sparkles />
				</Btn>
			) : null}
			{onComment ? (
				<Btn label="Comment on selection" onClick={onComment}>
					<MessageSquarePlus />
				</Btn>
			) : null}
			<Btn
				label={COMMANDS.properties.label}
				disabled={!COMMANDS.properties.enabled(ctx)}
				onClick={() => COMMANDS.properties.run(ctx)}
			>
				<SlidersHorizontal />
			</Btn>
			<Btn
				label={COMMANDS.delete.label}
				disabled={!COMMANDS.delete.enabled(ctx)}
				onClick={() => COMMANDS.delete.run(ctx)}
			>
				<Trash2 />
			</Btn>
			<DropdownMenu modal={false}>
				<DropdownMenuTrigger asChild>
					<ToolbarIconButton label="More actions" className={btnClass(false)}>
						<MoreVertical />
					</ToolbarIconButton>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
					{more("duplicate", <Copy />)}
					{more("bringToFront", <ArrowUpToLine />)}
					{more("sendToBack", <ArrowDownToLine />)}
					<DropdownMenuSeparator />
					{more("delete", <Trash2 />)}
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}

function ColorSwatchButton({
	label,
	value,
	disabled,
	onPick,
}: {
	label: string;
	value: PaintColor;
	disabled?: boolean;
	onPick: (color: PaintColor, scrub?: boolean) => void;
}) {
	const colors = useEditor((s) => s.doc.theme.colors);
	const hex = resolveColor({ colors }, value);
	return (
		<ColorPopover label={label} value={value} disabled={disabled} onPick={onPick}>
			<ToolbarIconButton label={label} className={btnClass(false)}>
				<span
					className="size-4 rounded-sm border border-border"
					style={{ background: hex }}
				/>
			</ToolbarIconButton>
		</ColorPopover>
	);
}

function withMark(marks: InlineMarks, m: MarkKey, on: boolean): InlineMarks {
	const { [m]: _drop, ...rest } = marks;
	return on ? { ...rest, [m]: true } : rest;
}

const capitalize = (s: string) => s[0]!.toUpperCase() + s.slice(1);

const btnClass = (active: boolean) =>
	cn(
		"flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-40 data-[state=open]:bg-surface-3 data-[state=open]:text-foreground [&_svg]:size-3.5",
		active && "bg-surface-3 text-foreground",
	);

function ToolbarIconButton({ label, ...props }: ComponentProps<"button"> & { label: string }) {
	return (
		<Tooltip label={label}>
			<button type="button" aria-label={label} {...props} />
		</Tooltip>
	);
}

function Btn({
	label,
	active = false,
	disabled,
	onClick,
	children,
}: {
	label: string;
	active?: boolean;
	disabled?: boolean;
	onClick: () => void;
	children: ReactNode;
}) {
	return (
		<ToolbarIconButton
			label={label}
			aria-pressed={active}
			disabled={disabled}
			className={btnClass(active)}
			onClick={onClick}
		>
			{children}
		</ToolbarIconButton>
	);
}

function Sep() {
	return <div className="mx-1 h-4 w-px bg-border" />;
}

interface TipTapMarks {
	bold: boolean;
	italic: boolean;
	underline: boolean;
	link: boolean;
	list: boolean;
}

function readTipTapMarks(editor: TipTapEditor): TipTapMarks {
	return {
		bold: editor.isActive("bold"),
		italic: editor.isActive("italic"),
		underline: editor.isActive("underline"),
		link: editor.isActive("link"),
		list: editor.isActive("bulletList"),
	};
}

function sameTipTapMarks(a: TipTapMarks | null, b: TipTapMarks | null): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	return (
		a.bold === b.bold &&
		a.italic === b.italic &&
		a.underline === b.underline &&
		a.link === b.link &&
		a.list === b.list
	);
}

/**
 * Subscribes to TipTap's selection and transaction events directly so SelectionToolbar does
 * not import `@tiptap/react` into the initial editor chunk before text editing starts.
 */
function useTipTapMarks(editor: TipTapEditor | null): TipTapMarks | null {
	const cacheRef = useRef<TipTapMarks | null>(null);
	const subscribe = useCallback(
		(onChange: () => void) => {
			if (!editor) return () => {};
			editor.on("selectionUpdate", onChange);
			editor.on("transaction", onChange);
			return () => {
				editor.off("selectionUpdate", onChange);
				editor.off("transaction", onChange);
			};
		},
		[editor],
	);
	const getSnapshot = useCallback(() => {
		if (!editor || editor.isDestroyed) return null;
		const next = readTipTapMarks(editor);
		if (sameTipTapMarks(cacheRef.current, next)) return cacheRef.current;
		cacheRef.current = next;
		return next;
	}, [editor]);
	return useSyncExternalStore(subscribe, getSnapshot, () => null);
}
