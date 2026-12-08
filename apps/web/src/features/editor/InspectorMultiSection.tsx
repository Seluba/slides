import {
	BOUNDS,
	type DeckOp,
	type Element,
	type Slide,
	availableFonts,
	resolveColor,
	resolveFontId,
} from "@slides/deck-model";
import {
	AlignCenterHorizontal,
	AlignCenterVertical,
	AlignEndHorizontal,
	AlignEndVertical,
	AlignHorizontalSpaceAround,
	AlignStartHorizontal,
	AlignStartVertical,
	AlignVerticalSpaceAround,
} from "lucide-react";
import { Segmented } from "~/components/ui/segmented";
import { useEditor, useEditorStore } from "./core/EditorContext";
import { align, distribute } from "./core/commands";
import { DEFAULT_BORDER, DEFAULT_FILL } from "./core/elements";
import {
	PROPERTY,
	TEXT_ALIGNS,
	type TextAlign,
	borderOps,
	fillOps,
	opacityOps,
	typographyOps,
} from "./core/properties";
import { editableElements } from "./core/store";
import { ColorField, Field, NumberField, Section } from "./fields";

const TEXT_ALIGN_OPTIONS = TEXT_ALIGNS.map((value) => ({
	value,
	label: { left: "L", center: "C", right: "R", justify: "J" }[value],
})) satisfies ReadonlyArray<{ value: TextAlign; label: string }>;

/** Shared property controls when two or more elements are selected. */
export function MultiSection({ slide, elements }: { slide: Slide; elements: Element[] }) {
	const store = useEditorStore();
	const doc = useEditor((s) => s.doc);
	const editable = editableElements(elements);
	const commit = (ops: DeckOp[], label: string, group?: string) =>
		store.commit(ops, label, group ? { group } : undefined);
	const opacities = new Set(elements.map((e) => e.style.opacity));
	const opacity =
		opacities.size === 1 ? Math.round([...opacities][0]! * 100) : ("mixed" as const);
	const allText = elements.every((e) => e.type === "text");
	const fillable = elements.every(
		(e) => e.type === "shape" || e.type === "container" || e.type === "icon",
	);
	const strokeable = elements.every((e) => e.type === "shape" || e.type === "connector");
	const firstText = allText ? elements[0]! : null;
	const firstFill = elements.find((e) => e.style.fill.kind === "solid")?.style.fill;
	const fillColor =
		firstFill?.kind === "solid"
			? firstFill.color
			: DEFAULT_FILL.kind === "solid"
				? DEFAULT_FILL.color
				: { token: "accent" as const, fallback: "#2563eb" };
	const firstBorder = elements.find((e) => e.style.border)?.style.border ?? null;
	const fontSizes = allText ? new Set(elements.map((e) => e.typography.size)) : null;
	const fontSize = fontSizes && fontSizes.size === 1 ? [...fontSizes][0]! : ("mixed" as const);

	return (
		<Section title={`${elements.length} elements`}>
			<fieldset disabled={editable.length === 0} className="contents">
				<Field label="Opacity">
					<NumberField
						label="Opacity"
						value={opacity}
						min={0}
						max={100}
						onCommit={(v, g) =>
							commit(opacityOps(slide.id, editable, v / 100), "Opacity", g)
						}
					/>
				</Field>
				{fillable ? (
					<ColorField
						label={PROPERTY.fillColor.label}
						value={resolveColor(doc.theme, fillColor)}
						paintColor={fillColor}
						onCommit={(hex) =>
							commit(
								fillOps(slide.id, editable, {
									kind: "solid",
									color: { value: hex },
								}),
								PROPERTY.fillColor.label,
								PROPERTY.fillColor.group,
							)
						}
						onPickColor={(color, scrub) =>
							commit(
								fillOps(slide.id, editable, { kind: "solid", color }),
								PROPERTY.fillColor.label,
								scrub ? PROPERTY.fillColor.group : undefined,
							)
						}
					/>
				) : null}
				{strokeable ? (
					<Field label="Stroke">
						<div className="flex items-center gap-2">
							<NumberField
								label={PROPERTY.strokeWidth.label}
								value={firstBorder?.width ?? 0}
								min={0}
								max={BOUNDS.borderWidth}
								onCommit={(v, g) =>
									commit(
										borderOps(
											slide.id,
											editable,
											v === 0 ? null : { width: v },
										),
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
									(firstBorder ?? DEFAULT_BORDER).color,
								).slice(0, 7)}
								onChange={(e) =>
									commit(
										borderOps(slide.id, editable, {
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
				) : null}
				{firstText ? (
					<>
						<Field label="Font">
							<select
								aria-label={PROPERTY.font.label}
								value={resolveFontId(doc, firstText.typography.font)}
								onChange={(e) =>
									commit(
										typographyOps(slide.id, editable, {
											font: { fontId: e.target.value },
										}),
										PROPERTY.font.label,
									)
								}
								className="h-7 min-w-0 rounded-md border border-input bg-background px-2 text-xs"
							>
								{availableFonts(doc).map((f) => (
									<option key={f.fontId} value={f.fontId}>
										{f.family}
									</option>
								))}
							</select>
						</Field>
						<Field label="Size">
							<NumberField
								label="Font size"
								value={fontSize}
								min={BOUNDS.fontSize.min}
								max={BOUNDS.fontSize.max}
								onCommit={(v, g) =>
									commit(
										typographyOps(slide.id, editable, { size: v }),
										"Font size",
										g,
									)
								}
							/>
						</Field>
						<Field label="Align">
							<Segmented
								aria-label={PROPERTY.textAlign.label}
								value={firstText.typography.align}
								onChange={(v) =>
									commit(
										typographyOps(slide.id, editable, { align: v }),
										PROPERTY.textAlign.label,
									)
								}
								options={TEXT_ALIGN_OPTIONS}
							/>
						</Field>
						<ColorField
							label={PROPERTY.textColor.label}
							value={resolveColor(doc.theme, firstText.typography.color)}
							paintColor={firstText.typography.color}
							onCommit={(hex) =>
								commit(
									typographyOps(slide.id, editable, { color: { value: hex } }),
									PROPERTY.textColor.label,
									PROPERTY.textColor.group,
								)
							}
							onPickColor={(color, scrub) =>
								commit(
									typographyOps(slide.id, editable, { color }),
									PROPERTY.textColor.label,
									scrub ? PROPERTY.textColor.group : undefined,
								)
							}
						/>
					</>
				) : null}
			</fieldset>
			<p className="text-xs text-faint">
				{editable.length === elements.length
					? "Mixed fields apply to every selected element."
					: editable.length
						? "Mixed fields apply to every selected element that is not locked."
						: "All locked. Unlock them to change their properties."}
			</p>
		</Section>
	);
}

/** Alignment and distribution buttons for single or multi-element selections. */
export function AlignSection({ slide, elements }: { slide: Slide; elements: Element[] }) {
	const store = useEditorStore();
	// Locked elements stay where they are; with none unlocked there is nothing to align.
	const editable = editableElements(elements);
	const btn =
		"rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30";
	const many = elements.length > 1;
	return (
		<Section title={many ? "Align selection" : "Align to slide"}>
			<fieldset disabled={editable.length === 0} className="flex flex-wrap gap-0.5">
				<button
					type="button"
					className={btn}
					aria-label="Align left"
					onClick={() => align(store, slide.id, elements, "left")}
				>
					<AlignStartVertical className="size-4" />
				</button>
				<button
					type="button"
					className={btn}
					aria-label="Align horizontal center"
					onClick={() => align(store, slide.id, elements, "centerX")}
				>
					<AlignCenterVertical className="size-4" />
				</button>
				<button
					type="button"
					className={btn}
					aria-label="Align right"
					onClick={() => align(store, slide.id, elements, "right")}
				>
					<AlignEndVertical className="size-4" />
				</button>
				<button
					type="button"
					className={btn}
					aria-label="Align top"
					onClick={() => align(store, slide.id, elements, "top")}
				>
					<AlignStartHorizontal className="size-4" />
				</button>
				<button
					type="button"
					className={btn}
					aria-label="Align vertical middle"
					onClick={() => align(store, slide.id, elements, "centerY")}
				>
					<AlignCenterHorizontal className="size-4" />
				</button>
				<button
					type="button"
					className={btn}
					aria-label="Align bottom"
					onClick={() => align(store, slide.id, elements, "bottom")}
				>
					<AlignEndHorizontal className="size-4" />
				</button>
				<button
					type="button"
					className={btn}
					aria-label="Distribute horizontally"
					disabled={editable.length < 3}
					onClick={() => distribute(store, slide.id, elements, "x")}
				>
					<AlignHorizontalSpaceAround className="size-4" />
				</button>
				<button
					type="button"
					className={btn}
					aria-label="Distribute vertically"
					disabled={editable.length < 3}
					onClick={() => distribute(store, slide.id, elements, "y")}
				>
					<AlignVerticalSpaceAround className="size-4" />
				</button>
			</fieldset>
		</Section>
	);
}
