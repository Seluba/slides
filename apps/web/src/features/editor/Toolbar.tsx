import { Tooltip } from "~/components/ui/tooltip";
import { setSnappingEnabled, useSnappingEnabled } from "./core/useSnapping";
import {
	ArrowUpRight,
	Circle,
	Code,
	ListVideo,
	Diamond,
	Hand,
	ImagePlus,
	LayoutGrid,
	Magnet,
	MessageSquarePlus,
	Minus,
	MousePointer2,
	PanelRight,
	Redo2,
	Square,
	SquareRoundCorner,
	Sticker,
	StickyNote,
	Table,
	Type,
	Undo2,
	Video,
	ZoomIn,
	ZoomOut,
} from "lucide-react";
import { type RefObject, Suspense, lazy, useImperativeHandle, useRef, useState } from "react";
import { fitImageFrame, uploadImage } from "./core/assets";
import { insertElement } from "./core/commands";
import { newCodeElement, newIconElement, newImageElement, newTableElement } from "./core/elements";
import { MenuToolButton, ToolMenuItem } from "./ToolMenu";
import { Button } from "~/components/ui/button";
import { IMAGE_UPLOAD_ACCEPT } from "~/lib/upload-limits";
import { useEditor, useEditorStore, useReadOnly } from "./core/EditorContext";
import type { InsertTool } from "./core/store";
import { INSERT_IMAGE_KEY, TOOLS, type Tool } from "./core/tools";
import { cn } from "~/lib/utils";

const InsertVideoDialog = lazy(() =>
	import("./InsertVideo").then((m) => ({ default: m.InsertVideoDialog })),
);
const InsertCodeStepsDialog = lazy(() =>
	import("./InsertCodeSteps").then((m) => ({ default: m.InsertCodeStepsDialog })),
);

/** Labels and key hints come from the tool table, which the shortcut handler reads too. */
const tools: Array<{ tool: Tool; icon: React.ReactNode }> = [
	{ tool: "select", icon: <MousePointer2 /> },
	{ tool: "pan", icon: <Hand /> },
	{ tool: "text", icon: <Type /> },
];

const commentTool = { tool: "comment", icon: <MessageSquarePlus /> } as const;

/** Shapes share one toolbar menu; the button shows the last used. */
const shapes: Array<{ tool: InsertTool; label: string; key?: string; icon: React.ReactNode }> = (
	[
		{ tool: "rect", icon: <Square /> },
		{ tool: "rounded", icon: <SquareRoundCorner /> },
		{ tool: "ellipse", icon: <Circle /> },
		{ tool: "diamond", icon: <Diamond /> },
		{ tool: "line", icon: <Minus /> },
		{ tool: "connector", icon: <ArrowUpRight /> },
	] as const
).map((shape) => ({ ...shape, label: TOOLS[shape.tool].label, key: TOOLS[shape.tool].hint }));

type InsertAction = "image" | "video" | "table" | "icon" | "code" | "code-steps";

const inserts: Array<{ action: InsertAction; label: string; key?: string; icon: React.ReactNode }> =
	[
		{
			action: "image",
			label: "Image",
			key: INSERT_IMAGE_KEY.toUpperCase(),
			icon: <ImagePlus />,
		},
		{ action: "video", label: "Video", icon: <Video /> },
		{ action: "table", label: "Table", icon: <Table /> },
		{ action: "icon", label: "Icon", icon: <Sticker /> },
		{ action: "code", label: "Embed code", icon: <Code /> },
		{ action: "code-steps", label: "Code Steps", icon: <ListVideo /> },
	];

const withKey = (label: string, key?: string) => (key ? `${label} (${key})` : label);

/** Quiet icon-button chrome shared across the toolbar: muted at rest, surface-2 on hover. */
const TOOLBAR_ICON =
	"text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-40 [&_svg]:stroke-[1.6]";

function ToolbarDivider({ className }: { className?: string }) {
	return <div aria-hidden className={cn("mx-1.5 h-4 w-px shrink-0 bg-border", className)} />;
}

/**
 * Icon-only pane toggle: pressed = `surface-3` fill, idle = muted ghost; label in a tooltip.
 * `dot` adds a small amber attention dot (notes changed since the slides, NOTES-EDITOR-PLAN §3.1).
 */
/** Smart guides on/off; Alt while dragging bypasses them for one gesture. */
function SnapToggle() {
	const on = useSnappingEnabled();
	return (
		<PaneToggle
			active={on}
			icon={<Magnet />}
			label={on ? "Snap to guides: on (hold Alt to drag freely)" : "Snap to guides: off"}
			onClick={() => setSnappingEnabled(!on)}
			testId="toggle-snapping"
		/>
	);
}

function PaneToggle({
	active,
	icon,
	label,
	onClick,
	testId,
	dot,
}: {
	active: boolean;
	icon: React.ReactNode;
	label: string;
	onClick: () => void;
	testId?: string;
	dot?: boolean;
}) {
	return (
		<Tooltip label={label}>
			<Button
				size="icon-sm"
				variant="ghost"
				aria-label={label}
				aria-pressed={active}
				onClick={onClick}
				data-testid={testId}
				data-dot={dot ? "1" : undefined}
				className={cn(
					"relative [&_svg]:stroke-[1.6]",
					active
						? "bg-surface-3 text-foreground hover:bg-surface-3"
						: "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
				)}
			>
				{icon}
				{dot ? (
					<span
						aria-hidden
						className={cn(
							"absolute top-1 right-1 size-1.5 rounded-full bg-warning ring-2",
							active ? "ring-surface-3" : "ring-background",
						)}
						data-testid={testId ? `${testId}-dot` : undefined}
					/>
				) : null}
			</Button>
		</Tooltip>
	);
}

export function Toolbar({
	panes,
	onTogglePane,
	view,
	onToggleView,
	insertImageRef,
}: {
	panes: { notes: boolean; inspector: boolean };
	onTogglePane: (pane: "notes" | "inspector") => void;
	view: "edit" | "grid";
	/** Toggles the slide grid against the edit view. */
	onToggleView: (view: "grid") => void;
	/** Receives "open the image picker", which the I shortcut calls. */
	insertImageRef: RefObject<(() => void) | null>;
}) {
	const store = useEditorStore();
	const mode = useEditor((s) => s.mode);
	const history = useEditor((s) => s.history);
	const zoom = useEditor((s) => s.viewport.zoom);
	const notice = useEditor((s) => s.notice);
	const readOnly = useReadOnly();
	const activeSlideId = useEditor((s) => s.activeSlideId);
	const fileInput = useRef<HTMLInputElement>(null);
	const [videoOpen, setVideoOpen] = useState(false);
	const [codeStepsOpen, setCodeStepsOpen] = useState(false);
	const [lastShape, setLastShape] = useState(shapes[0]!);
	const [lastInsert, setLastInsert] = useState(inserts[0]!);
	const onPickImage = async (file: File | undefined) => {
		if (!file || !activeSlideId) return;
		try {
			const asset = await uploadImage(file);
			const element = newImageElement(
				fitImageFrame(asset.width, asset.height),
				asset.id,
				file.name.replace(/\.[a-z0-9]+$/i, ""),
			);
			await insertElement(store, activeSlideId, element, "Insert image");
		} catch (e) {
			store.setError((e as Error).message);
		}
	};
	const insertCode = async () => {
		if (!activeSlideId) return;
		const element = newCodeElement({ x: 360, y: 300, width: 1200, height: 480, rotation: 0 });
		await insertElement(store, activeSlideId, element, "Insert code");
	};
	const insertTable = async () => {
		if (!activeSlideId) return;
		const element = newTableElement({ x: 260, y: 260, width: 1400, height: 420, rotation: 0 });
		await insertElement(store, activeSlideId, element, "Insert table");
	};
	const insertIcon = async () => {
		if (!activeSlideId) return;
		const element = newIconElement({ x: 900, y: 480, width: 120, height: 120, rotation: 0 });
		await insertElement(store, activeSlideId, element, "Insert icon");
	};
	const current =
		mode.kind === "insert"
			? mode.tool
			: mode.kind === "pan" || mode.kind === "comment"
				? mode.kind
				: "select";
	// Shortcuts and menu picks both update the shape the button shows.
	const currentShape = shapes.find((s) => s.tool === current);
	if (currentShape && currentShape !== lastShape) setLastShape(currentShape);
	const canInsert = !readOnly && !!activeSlideId;
	const runInsert = (item: (typeof inserts)[number]) => {
		setLastInsert(item);
		if (item.action === "image") fileInput.current?.click();
		else if (item.action === "video") setVideoOpen(true);
		else if (item.action === "table") void insertTable();
		else if (item.action === "icon") void insertIcon();
		else if (item.action === "code-steps") setCodeStepsOpen(true);
		else void insertCode();
	};
	useImperativeHandle(insertImageRef, () => () => runInsert(inserts[0]!));
	const toolButton = (t: (typeof tools)[number] | typeof commentTool) => {
		const { label, hint, labelHint } = TOOLS[t.tool];
		const active = current === t.tool;
		return (
			<Tooltip key={t.tool} label={label} shortcut={hint}>
				<Button
					size="icon-sm"
					variant={active ? "primary" : "ghost"}
					aria-label={`${label} (${labelHint ?? hint})`}
					aria-pressed={active}
					className={active ? "[&_svg]:stroke-[1.6]" : TOOLBAR_ICON}
					// Select and pan only look, so they stay available on a read-only version.
					disabled={readOnly && t.tool !== "select" && t.tool !== "pan"}
					onClick={() =>
						store.setMode(
							t.tool === "select" || t.tool === "pan" || t.tool === "comment"
								? { kind: t.tool }
								: { kind: "insert", tool: t.tool },
						)
					}
				>
					{t.icon}
				</Button>
			</Tooltip>
		);
	};

	return (
		<header
			className="@container/toolbar flex h-11 min-w-0 shrink-0 items-center border-b border-border bg-background px-2 sm:px-2.5"
			data-testid="editor-toolbar"
		>
			<div className="flex min-w-0 flex-1 scrollbar-none items-center overflow-x-auto [&::-webkit-scrollbar]:hidden">
				<div
					className="flex shrink-0 items-center gap-0.5"
					role="toolbar"
					aria-label="Tools"
				>
					{tools.map(toolButton)}
					<MenuToolButton
						label="Shapes"
						toolLabel={withKey(lastShape.label, lastShape.key)}
						shortcut={lastShape.key}
						icon={lastShape.icon}
						selected={!!currentShape}
						disabled={readOnly}
						onUse={() => store.setMode({ kind: "insert", tool: lastShape.tool })}
						testId="shapes-menu"
					>
						{shapes.map((shape) => (
							<ToolMenuItem
								key={shape.tool}
								icon={shape.icon}
								label={shape.label}
								shortcut={shape.key}
								current={shape.tool === (currentShape ?? lastShape).tool}
								onSelect={() => store.setMode({ kind: "insert", tool: shape.tool })}
							/>
						))}
					</MenuToolButton>
					<MenuToolButton
						label="Insert"
						toolLabel={withKey(
							`Insert ${lastInsert.label.toLowerCase()}`,
							lastInsert.key,
						)}
						shortcut={lastInsert.key}
						icon={lastInsert.icon}
						disabled={!canInsert}
						onUse={() => runInsert(lastInsert)}
						testId="insert-menu"
					>
						{inserts.map((item) => (
							<ToolMenuItem
								key={item.action}
								icon={item.icon}
								label={item.label}
								shortcut={item.key}
								current={item.action === lastInsert.action}
								onSelect={() => runInsert(item)}
								testId={`insert-${item.action}`}
							/>
						))}
					</MenuToolButton>
					{toolButton(commentTool)}
					<input
						ref={fileInput}
						type="file"
						accept={IMAGE_UPLOAD_ACCEPT}
						className="hidden"
						data-testid="image-input"
						onChange={(e) => {
							const input = e.target;
							void onPickImage(input.files?.[0]).then(() => {
								input.value = "";
							});
						}}
					/>
					{videoOpen ? (
						<Suspense fallback={null}>
							<InsertVideoDialog open={videoOpen} onOpenChange={setVideoOpen} />
						</Suspense>
					) : null}
					{codeStepsOpen ? (
						<Suspense fallback={null}>
							<InsertCodeStepsDialog
								open={codeStepsOpen}
								onOpenChange={setCodeStepsOpen}
							/>
						</Suspense>
					) : null}
				</div>
				<ToolbarDivider />
				<div className="flex shrink-0 items-center gap-0.5">
					<Tooltip
						label={history.undo ? `Undo ${history.undo.label}` : "Nothing to undo yet"}
						shortcut="⌘Z"
					>
						<Button
							size="icon-sm"
							variant="ghost"
							aria-label={history.undo ? `Undo ${history.undo.label}` : "Undo"}
							className={TOOLBAR_ICON}
							disabled={!history.undo || readOnly}
							onClick={() => void store.undo()}
						>
							<Undo2 />
						</Button>
					</Tooltip>
					<Tooltip
						label={history.redo ? `Redo ${history.redo.label}` : "Nothing to redo"}
						shortcut="⇧⌘Z"
					>
						<Button
							size="icon-sm"
							variant="ghost"
							aria-label={history.redo ? `Redo ${history.redo.label}` : "Redo"}
							className={TOOLBAR_ICON}
							disabled={!history.redo || readOnly}
							onClick={() => void store.redo()}
						>
							<Redo2 />
						</Button>
					</Tooltip>
				</div>
				{notice ? (
					<output
						className="mx-2 min-w-0 truncate rounded-md bg-surface-2 px-2 py-0.5 text-xs text-muted-foreground"
						title={notice}
						data-testid="status-notice"
					>
						{notice}
					</output>
				) : null}
				<div className="ml-auto flex shrink-0 items-center pl-2">
					{/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a fieldset would bring form semantics and UA styling */}
					<div className="flex items-center gap-0.5" role="group" aria-label="Zoom">
						<Tooltip label="Zoom out">
							<Button
								size="icon-sm"
								variant="ghost"
								aria-label="Zoom out"
								className={TOOLBAR_ICON}
								onClick={() => store.zoomBy(-1)}
							>
								<ZoomOut />
							</Button>
						</Tooltip>
						<Tooltip label="Fit to window">
							<button
								type="button"
								className="inline-flex h-7 min-w-11 items-center justify-center rounded-md px-1.5 font-mono text-xs text-muted-foreground tabular-nums transition-colors outline-none hover:bg-surface-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
								aria-label="Fit to window"
								onClick={() => store.setViewport({ fit: true })}
							>
								{Math.round(zoom * 100)}%
							</button>
						</Tooltip>
						<Tooltip label="Zoom in">
							<Button
								size="icon-sm"
								variant="ghost"
								aria-label="Zoom in"
								className={TOOLBAR_ICON}
								onClick={() => store.zoomBy(1)}
							>
								<ZoomIn />
							</Button>
						</Tooltip>
					</div>
					<ToolbarDivider />
					<SnapToggle />
					<ToolbarDivider />
					{/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a fieldset would bring form semantics and UA styling */}
					<div className="flex items-center gap-0.5" role="group" aria-label="Panels">
						<PaneToggle
							active={view === "grid"}
							icon={<LayoutGrid />}
							label="Slide grid"
							onClick={() => onToggleView("grid")}
							testId="toggle-grid"
						/>
						<div aria-hidden className="mx-0.5 h-3.5 w-px bg-border/60" />
						<PaneToggle
							active={panes.notes}
							icon={<StickyNote />}
							label="Speaker notes"
							onClick={() => onTogglePane("notes")}
							testId="toggle-notes"
						/>
						<PaneToggle
							active={panes.inspector}
							icon={<PanelRight />}
							label="Properties"
							onClick={() => onTogglePane("inspector")}
							testId="toggle-inspector"
						/>
					</div>
				</div>
			</div>
		</header>
	);
}
