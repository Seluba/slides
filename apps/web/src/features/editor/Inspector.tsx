import {
	type DeckOp,
	type Element,
	type Slide,
	type TypedElementChanges,
	availableFonts,
	border as borderSchema,
	connectorElement,
	fontStack,
	resolveColor,
	resolveFontId,
	sketch as sketchSchema,
	slideMotion,
	shapeKind,
	BOUNDS,
} from "@slides/deck-model";
import { X } from "lucide-react";
import { Suspense, lazy } from "react";
import { Segmented } from "~/components/ui/segmented";
import { useEditor, useEditorStore, useReadOnly } from "./core/EditorContext";
import { DEFAULT_BORDER, DEFAULT_FILL, elementLabel, frameChanges } from "./core/elements";
import { summaryLines } from "./motionSummary";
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
	opacityOps,
	radiusOps,
	setOps,
	sketchOps,
	typographyOps,
} from "./core/properties";
import { SlideSection } from "./SlideSection";
import { Layers } from "./Layers";
import { AlignSection, MultiSection } from "./InspectorMultiSection";
import { usePanelResizer } from "~/components/PanelResizer";
import { activeSlide, editableElements, selectedElements } from "./core/store";
import { AutosaveInput } from "./core/useAutosave";
import { ColorField, Field, NumberField, Section } from "./fields";
import { Button } from "~/components/ui/button";
import { useCommentsBridge } from "./comments";

const AnimatePanel = lazy(() =>
	import("./AnimatePanel").then((m) => ({ default: m.AnimatePanel })),
);
const CodeSection = lazy(() => import("./CodeSection").then((m) => ({ default: m.CodeSection })));
const IconSection = lazy(() => import("./IconSection").then((m) => ({ default: m.IconSection })));
const ImageSection = lazy(() =>
	import("./ImageSection").then((m) => ({ default: m.ImageSection })),
);
const TableSection = lazy(() =>
	import("./TableSection").then((m) => ({ default: m.TableSection })),
);
const VideoSection = lazy(() =>
	import("./VideoSection").then((m) => ({ default: m.VideoSection })),
);

const INSPECTOR_WIDTH = 280;

/** The text alignments, initialled to fit the field. */
const TEXT_ALIGN_OPTIONS = TEXT_ALIGNS.map((value) => ({
	value,
	label: { left: "L", center: "C", right: "R", justify: "J" }[value],
})) satisfies ReadonlyArray<{ value: TextAlign; label: string }>;
/** Deck history opens from the toolbar's clock button instead of a fourth tab. */
const TABS = [
	{ value: "properties", label: "Properties" },
	{ value: "animate", label: "Animate" },
	{ value: "comments", label: "Comments" },
] as const;

/** Each tab's landmark label, and whether its panel scrolls as a whole. */
const PANELS = {
	properties: { label: "Properties", overflow: "overflow-y-auto" },
	animate: { label: "Animate", overflow: "overflow-y-auto" },
	comments: { label: "Comments", overflow: "overflow-hidden" },
} as const;

/** Every weight the schema accepts. */
const FONT_WEIGHTS = Array.from(
	{ length: (BOUNDS.fontWeight.max - BOUNDS.fontWeight.min) / BOUNDS.fontWeight.step + 1 },
	(_, i) => BOUNDS.fontWeight.min + i * BOUNDS.fontWeight.step,
);

/** Property inspector (§5.3): typed fields; each change is one command. */
export function Inspector({ overlay = false }: { overlay?: boolean }) {
	const { width, handle } = usePanelResizer({
		edge: "left",
		storageKey: "slider.inspectorWidth",
		fallbackWidth: INSPECTOR_WIDTH,
		min: 220,
		max: 480,
		label: "Resize inspector",
	});
	const doc = useEditor((s) => s.doc);
	const activeSlideId = useEditor((s) => s.activeSlideId);
	const selection = useEditor((s) => s.selection);
	const tab = useEditor((s) => s.rightTab);
	const open = useEditor((s) => s.inspectorOpen);
	const store = useEditorStore();
	const readOnly = useReadOnly();
	const slide = activeSlide({ doc, activeSlideId });
	const comments = useCommentsBridge();
	if (!open || (!slide && tab !== "comments")) return null;
	const tabs = (
		<div className="flex shrink-0 items-center border-b border-border">
			<div role="tablist" className="flex min-w-0 flex-1">
				{TABS.map(({ value, label }) => (
					<button
						key={value}
						type="button"
						role="tab"
						aria-selected={tab === value}
						onClick={() => store.setRightTab(value)}
						className={`flex-1 border-b-2 px-1 py-2 text-xs font-medium whitespace-nowrap ${tab === value ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
						data-testid={`tab-${value}`}
					>
						{label}
					</button>
				))}
			</div>
			{overlay ? (
				<Button
					size="icon-sm"
					variant="ghost"
					aria-label="Close inspector"
					onClick={() => store.setInspectorOpen(false)}
					className="mr-1 shrink-0 text-muted-foreground hover:text-foreground"
					data-testid="close-inspector"
				>
					<X />
				</Button>
			) : null}
		</div>
	);
	const selected = selectedElements({ doc, activeSlideId, selection });
	const panel = PANELS[tab];
	return (
		<aside
			aria-label={panel.label}
			className={
				overlay
					? `absolute inset-y-0 right-0 z-40 flex w-full max-w-[min(360px,100%)] flex-col ${panel.overflow} border-l border-border bg-surface-2 text-[13px] shadow-lg`
					: `relative flex shrink-0 flex-col ${panel.overflow} border-l border-border bg-surface-2 text-[13px]`
			}
			style={overlay ? undefined : { width }}
			data-testid="inspector"
		>
			{overlay ? null : handle}
			{tabs}
			{tab === "comments" ? (
				<div className="flex min-h-0 flex-1 flex-col">{comments?.panel()}</div>
			) : !slide ? null : tab === "properties" ? (
				<>
					{/* Historical previews disable every property field. */}
					<fieldset disabled={readOnly} className="contents">
						{selected.length === 0 ? (
							<SlideSection key={slide.id} slide={slide} />
						) : selected.length === 1 ? (
							<ElementSection
								key={selected[0]!.id}
								slide={slide}
								element={selected[0]!}
							/>
						) : (
							<MultiSection
								key={selection.join(":")}
								slide={slide}
								elements={selected}
							/>
						)}
						{selected.length > 0 ? (
							<AlignSection slide={slide} elements={selected} />
						) : null}
					</fieldset>
					<Section title="Layers">
						<Layers slide={slide} />
					</Section>
				</>
			) : (
				<fieldset disabled={readOnly} className="contents">
					<Suspense fallback={null}>
						<AnimatePanel slide={slide} />
					</Suspense>
				</fieldset>
			)}
		</aside>
	);
}

function ElementSection({ slide, element: el }: { slide: Slide; element: Element }) {
	const store = useEditorStore();
	const doc = useEditor((s) => s.doc);
	const commit = (ops: DeckOp[], label: string, group?: string) =>
		store.commit(ops, label, group ? { group } : undefined);
	// A locked element is not restyled: its edits write nothing until it is unlocked.
	const only = editableElements([el]);
	// One command per edit; the returned promise lets a caller chain (e.g. upload, then set).
	const set = (changes: TypedElementChanges, label: string, group?: string) =>
		commit(
			setOps(slide.id, only, () => changes),
			label,
			group,
		);
	// Locking and hiding stay available on a locked element, as in the layers panel. The code
	// block's own section is left as it was and still edits a locked block.
	const setEvenLocked = (changes: TypedElementChanges, label: string, group?: string) =>
		commit(
			setOps(slide.id, [el], () => changes),
			label,
			group,
		);
	const frame = el.placement.kind === "absolute" ? el.placement.frame : null;
	const setFrame = (patch: Partial<NonNullable<typeof frame>>, group?: string) => {
		if (!frame) return;
		const next = { ...frame, ...patch };
		return set(frameChanges(el, next), "Transform", group);
	};
	const fill = el.style.fill;
	const fillHex = fill.kind === "solid" ? resolveColor(doc.theme, fill.color) : null;
	// Derive the kind independently of the user name and text/alt content.
	const kind =
		el.type === "shape" && el.shape === "rect"
			? "Rectangle"
			: el.type === "shape" && el.shape === "rounded"
				? "Rounded rectangle"
				: el.type === "shape" || el.type === "connector"
					? elementLabel({ ...el, name: "" })
					: el.type === "svg"
						? "Graphic"
						: el.type[0]!.toUpperCase() + el.type.slice(1);
	return (
		<>
			<Section title={kind}>
				<fieldset disabled={el.locked} className="contents">
					<Field label="Name">
						<AutosaveInput
							aria-label="Element name"
							value={el.name}
							placeholder={elementLabel({ ...el, name: "" })}
							maxLength={200}
							onSave={(name) => set({ type: el.type, name }, "Rename element")}
							className="h-7"
						/>
					</Field>
				</fieldset>
				<div className="flex gap-3">
					<label className="flex items-center gap-1.5 text-xs">
						<input
							type="checkbox"
							checked={el.locked}
							onChange={(e) =>
								setEvenLocked(
									{ type: el.type, locked: e.target.checked },
									e.target.checked ? "Lock" : "Unlock",
								)
							}
						/>{" "}
						Locked
					</label>
					<label className="flex items-center gap-1.5 text-xs">
						<input
							type="checkbox"
							checked={el.visible}
							onChange={(e) =>
								setEvenLocked(
									{ type: el.type, visible: e.target.checked },
									e.target.checked ? "Show" : "Hide",
								)
							}
						/>{" "}
						Visible
					</label>
				</div>
				{el.locked ? (
					<p className="text-xs text-muted-foreground" data-testid="locked-note">
						Locked. Unlock it to change its properties.
					</p>
				) : null}
			</Section>
			<fieldset disabled={el.locked} className="contents">
				{frame ? (
					<Section title="Position & size">
						<div className="grid grid-cols-2 gap-2 [&_label]:grid-cols-[48px_1fr]">
							<Field label="X">
								<NumberField
									label="X"
									value={frame.x}
									onCommit={(v, g) => setFrame({ x: v }, g)}
								/>
							</Field>
							<Field label="Y">
								<NumberField
									label="Y"
									value={frame.y}
									onCommit={(v, g) => setFrame({ y: v }, g)}
								/>
							</Field>
							<Field label="Width">
								<NumberField
									label="Width"
									value={frame.width}
									min={1}
									onCommit={(v, g) =>
										setFrame(
											el.type === "group"
												? {
														width: v,
														height: (frame.height * v) / frame.width,
													}
												: { width: v },
											g,
										)
									}
								/>
							</Field>
							<Field label="Height">
								<NumberField
									label="Height"
									value={frame.height}
									min={1}
									onCommit={(v, g) =>
										setFrame(
											el.type === "group"
												? {
														height: v,
														width: (frame.width * v) / frame.height,
													}
												: { height: v },
											g,
										)
									}
								/>
							</Field>
							<Field label="Rotation">
								<NumberField
									label="Rotation"
									value={frame.rotation}
									min={-360}
									max={360}
									onCommit={(v, g) => setFrame({ rotation: v }, g)}
								/>
							</Field>
						</div>
						{el.type === "group" ? (
							<p className="text-xs text-faint">Groups scale proportionally</p>
						) : null}
					</Section>
				) : (
					<Section title="Layout">
						<p className="text-xs text-muted-foreground">
							Flow element. Drag it to pin at its current position.
						</p>
					</Section>
				)}
				<Section title="Appearance">
					<Field label="Opacity">
						<NumberField
							label="Opacity"
							value={Math.round(el.style.opacity * 100)}
							min={0}
							max={100}
							onCommit={(v, g) =>
								commit(opacityOps(slide.id, only, v / 100), "Opacity", g)
							}
						/>
					</Field>
					{el.type !== "text" &&
					el.type !== "code" &&
					el.type !== "image" &&
					el.type !== "svg" &&
					el.type !== "connector" ? (
						<>
							<Field label="Fill">
								<select
									aria-label="Fill kind"
									value={el.style.fill.kind === "none" ? "none" : "solid"}
									onChange={(e) =>
										commit(
											fillOps(
												slide.id,
												only,
												e.target.value === "none"
													? { kind: "none" }
													: fill.kind === "solid"
														? fill
														: DEFAULT_FILL,
											),
											"Fill",
										)
									}
									className="h-7 rounded-md border border-input bg-background px-2 text-xs"
								>
									<option value="none">None</option>
									<option value="solid">Solid</option>
								</select>
							</Field>
							{fillHex && fill.kind === "solid" ? (
								<ColorField
									label={PROPERTY.fillColor.label}
									value={fillHex}
									paintColor={fill.color}
									onCommit={(hex) =>
										commit(
											fillOps(slide.id, only, {
												kind: "solid",
												color: { value: hex },
											}),
											PROPERTY.fillColor.label,
											PROPERTY.fillColor.group,
										)
									}
									onPickColor={(color, scrub) =>
										commit(
											fillOps(slide.id, only, { kind: "solid", color }),
											PROPERTY.fillColor.label,
											scrub ? PROPERTY.fillColor.group : undefined,
										)
									}
								/>
							) : null}
						</>
					) : null}
					<Field label="Stroke">
						<div className="flex items-center gap-2">
							<NumberField
								label={PROPERTY.strokeWidth.label}
								value={el.style.border?.width ?? 0}
								min={0}
								max={BOUNDS.borderWidth}
								onCommit={(v, g) =>
									commit(
										borderOps(slide.id, only, v === 0 ? null : { width: v }),
										PROPERTY.strokeWidth.label,
										g,
									)
								}
							/>
							<input
								type="color"
								aria-label={PROPERTY.strokeColor.label}
								value={resolveColor(
									doc.theme,
									(el.style.border ?? DEFAULT_BORDER).color,
								).slice(0, 7)}
								onChange={(e) =>
									commit(
										borderOps(slide.id, only, {
											color: { value: e.target.value },
										}),
										PROPERTY.strokeColor.label,
										PROPERTY.strokeColor.group,
									)
								}
								className="size-7 shrink-0 rounded border border-border p-0"
							/>
						</div>
					</Field>
					<Field label="Style">
						<select
							aria-label={PROPERTY.strokeStyle.label}
							value={(el.style.border ?? DEFAULT_BORDER).style}
							onChange={(e) =>
								commit(
									borderOps(slide.id, only, {
										style: borderSchema.shape.style.parse(e.target.value),
									}),
									PROPERTY.strokeStyle.label,
								)
							}
							className="h-7 rounded-md border border-input bg-background px-2 text-xs"
						>
							{BORDER_STYLES.map((style) => (
								<option key={style} value={style}>
									{BORDER_STYLE_LABELS[style]}
								</option>
							))}
						</select>
					</Field>
					<Field label="Radius">
						<NumberField
							label="Corner radius"
							value={el.style.radius.topLeft}
							min={0}
							max={BOUNDS.radius}
							onCommit={(v, g) => commit(radiusOps(slide.id, only, v), "Radius", g)}
						/>
					</Field>
				</Section>
				{el.type === "text" ? (
					<Section title="Text style">
						<Field label="Font">
							<select
								aria-label={PROPERTY.font.label}
								value={resolveFontId(doc, el.typography.font)}
								onChange={(e) =>
									commit(
										typographyOps(slide.id, only, {
											font: { fontId: e.target.value },
										}),
										PROPERTY.font.label,
									)
								}
								className="h-7 min-w-0 rounded-md border border-input bg-background px-2 text-xs"
								style={{
									fontFamily: fontStack(
										doc,
										resolveFontId(doc, el.typography.font),
									),
								}}
							>
								{availableFonts(doc).map((f) => (
									<option
										key={f.fontId}
										value={f.fontId}
										style={{ fontFamily: fontStack(doc, f.fontId) }}
									>
										{f.family}
									</option>
								))}
							</select>
						</Field>
						<Field label="Size">
							<NumberField
								label="Font size"
								value={el.typography.size}
								min={BOUNDS.fontSize.min}
								max={BOUNDS.fontSize.max}
								onCommit={(v, g) =>
									commit(
										typographyOps(slide.id, only, { size: v }),
										"Font size",
										g,
									)
								}
							/>
						</Field>
						<Field label="Weight">
							<select
								aria-label="Font weight"
								value={el.typography.weight}
								onChange={(e) =>
									commit(
										typographyOps(slide.id, only, {
											weight: Number(e.target.value),
										}),
										"Font weight",
									)
								}
								className="h-7 rounded-md border border-input bg-background px-2 text-xs"
							>
								{FONT_WEIGHTS.map((w) => (
									<option key={w} value={w}>
										{w}
									</option>
								))}
							</select>
						</Field>
						<Field label="Align">
							<Segmented
								aria-label={PROPERTY.textAlign.label}
								value={el.typography.align}
								onChange={(v) =>
									commit(
										typographyOps(slide.id, only, { align: v }),
										PROPERTY.textAlign.label,
									)
								}
								options={TEXT_ALIGN_OPTIONS}
							/>
						</Field>
						<ColorField
							label={PROPERTY.textColor.label}
							value={resolveColor(doc.theme, el.typography.color)}
							paintColor={el.typography.color}
							onCommit={(hex) =>
								commit(
									typographyOps(slide.id, only, { color: { value: hex } }),
									PROPERTY.textColor.label,
									PROPERTY.textColor.group,
								)
							}
							onPickColor={(color, scrub) =>
								commit(
									typographyOps(slide.id, only, { color }),
									PROPERTY.textColor.label,
									scrub ? PROPERTY.textColor.group : undefined,
								)
							}
						/>
						<Field label="Line height">
							<NumberField
								label="Line height"
								value={el.typography.lineHeight}
								min={BOUNDS.lineHeight.min}
								max={BOUNDS.lineHeight.max}
								step={0.1}
								onCommit={(v, g) =>
									commit(
										typographyOps(slide.id, only, { lineHeight: v }),
										"Line height",
										g,
									)
								}
							/>
						</Field>
					</Section>
				) : null}
				{el.type === "shape" ? (
					<Section title="Shape">
						<Field label="Kind">
							<select
								aria-label="Shape kind"
								value={el.shape}
								onChange={(e) =>
									set(
										{ type: el.type, shape: shapeKind.parse(e.target.value) },
										"Shape",
									)
								}
								className="h-7 rounded-md border border-input bg-background px-2 text-xs"
							>
								{shapeKind.options.map((k) => (
									<option key={k} value={k}>
										{k}
									</option>
								))}
							</select>
						</Field>
					</Section>
				) : null}
				{el.type === "connector" ? (
					<Section title="Connector">
						<Field label="Route">
							<select
								aria-label="Route"
								value={el.route}
								onChange={(e) =>
									set(
										{
											type: el.type,
											route: connectorElement.shape.route.parse(
												e.target.value,
											),
										},
										"Route",
									)
								}
								className="h-7 rounded-md border border-input bg-background px-2 text-xs"
							>
								{connectorElement.shape.route.options.map((k) => (
									<option key={k} value={k}>
										{k}
									</option>
								))}
							</select>
						</Field>
						<Field label={PROPERTY.sketch.label}>
							<select
								aria-label={PROPERTY.sketch.label}
								value={el.sketch ?? "architect"}
								onChange={(e) =>
									commit(
										sketchOps(
											slide.id,
											only,
											sketchSchema.parse(e.target.value),
										),
										PROPERTY.sketch.label,
									)
								}
								className="h-7 rounded-md border border-input bg-background px-2 text-xs"
							>
								{SKETCHES.map((value) => (
									<option key={value} value={value}>
										{SKETCH_LABELS[value]}
									</option>
								))}
							</select>
						</Field>
						{HEAD_FIELDS.map(({ key, label }) => (
							<Field key={key} label={label}>
								<select
									aria-label={label}
									value={el[key]}
									onChange={(e) =>
										commit(
											headOps(slide.id, only, {
												[key]: connectorElement.shape[key].parse(
													e.target.value,
												),
											}),
											PROPERTY.heads.label,
										)
									}
									className="h-7 rounded-md border border-input bg-background px-2 text-xs"
								>
									{CONNECTOR_HEADS.map((k) => (
										<option key={k} value={k}>
											{HEAD_LABELS[k]}
										</option>
									))}
								</select>
							</Field>
						))}
					</Section>
				) : null}
				<Suspense fallback={null}>
					{el.type === "icon" ? <IconSection element={el} set={set} /> : null}
					{el.type === "table" ? <TableSection element={el} set={set} /> : null}
					{el.type === "image" ? <ImageSection element={el} set={set} /> : null}
				</Suspense>
			</fieldset>
			<Suspense fallback={null}>
				{el.type === "video" ? <VideoSection slide={slide} element={el} set={set} /> : null}
				{el.type === "code" ? <CodeSection element={el} set={setEvenLocked} /> : null}
			</Suspense>
			{frame ? <AnimationSummary slide={slide} element={el} /> : null}
		</>
	);
}

/** Where the object animates, with a way into the Animate tab that edits it. */
function AnimationSummary({ slide, element: el }: { slide: Slide; element: Element }) {
	const store = useEditorStore();
	const lines = summaryLines(slideMotion(slide).steps, el.id);
	return (
		<Section title="Animation">
			{lines.length ? (
				<ul className="flex flex-col gap-1 text-xs" data-testid="animation-summary">
					{lines.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			) : (
				<p className="text-xs text-muted-foreground">On screen for the whole slide.</p>
			)}
			<Button
				size="sm"
				variant="secondary"
				onClick={() => store.setRightTab("animate")}
				data-testid="open-animate"
			>
				Edit animation
			</Button>
		</Section>
	);
}
