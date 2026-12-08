import { z } from "zod";
import {
	codeElement,
	diagramElement,
	connectorElement,
	containerElement,
	deckDocumentShape,
	element,
	elementCommon,
	iconElement,
	imageElement,
	shapeElement,
	slide,
	svgElement,
	tableCell,
	tableElement,
	textElement,
	videoElement,
} from "./document";
import { placement, uuid } from "./primitives";

/**
 * Domain operations (§3.5). Changes are explicit, complete nested values; no
 * recursive merge. IDs, type and children are never patched through `*.set`.
 */
export const slideMetadataChanges = z
	.strictObject({
		...slide.pick({ title: true, notes: true }).partial().shape,
		// Without the document's default, so an unrelated change never writes `sources: []`.
		sources: slide.shape.sources.unwrap().optional(),
		...slide
			.pick({
				status: true,
				skipped: true,
				background: true,
				backgroundImage: true,
				layout: true,
				padding: true,
				transition: true,
			})
			.partial().shape,
	})
	.refine((v) => Object.keys(v).length > 0, "no changes");
export type SlideMetadataChanges = z.infer<typeof slideMetadataChanges>;

/**
 * `shape`'s fields as optional changes. A field the document defaults is taken without the
 * default: with it, every unrelated `element.set` would write that default (`clips: []`)
 * over the stored value. Clearing writes the empty value explicitly. A field the document
 * may omit (`motionKey`, `sketch`) also takes `null`, which removes it, so undo can clear a
 * field that was absent.
 */
function optionalChanges<S extends z.ZodRawShape>(shape: S) {
	return Object.fromEntries(
		Object.entries(shape).map(([key, field]) => [
			key,
			z.optional(
				field instanceof z.ZodDefault
					? field.unwrap()
					: field instanceof z.ZodOptional
						? z.nullable(field.unwrap())
						: field,
			),
		]),
	) as {
		[K in keyof S]: z.ZodOptional<
			S[K] extends z.ZodDefault<infer T>
				? T
				: S[K] extends z.ZodOptional<infer T>
					? z.ZodNullable<T>
					: S[K]
		>;
	};
}

const commonChanges = {
	...optionalChanges(
		elementCommon.pick({
			name: true,
			placement: true,
			style: true,
			locked: true,
			visible: true,
			builds: true,
		}).shape,
	),
	...optionalChanges(elementCommon.pick({ motionKey: true, clips: true }).shape),
};

export const elementChanges = z.discriminatedUnion("type", [
	z.strictObject({
		type: z.literal("text"),
		...commonChanges,
		...optionalChanges(
			textElement.pick({ text: true, typography: true, padding: true, fit: true }).shape,
		),
	}),
	z.strictObject({
		type: z.literal("container"),
		...commonChanges,
		...optionalChanges(containerElement.pick({ layout: true, padding: true }).shape),
	}),
	z.strictObject({ type: z.literal("group"), ...commonChanges }),
	z.strictObject({
		type: z.literal("shape"),
		...commonChanges,
		...optionalChanges(shapeElement.pick({ shape: true }).shape),
	}),
	z.strictObject({
		type: z.literal("connector"),
		...commonChanges,
		...optionalChanges(
			connectorElement.pick({
				x1: true,
				y1: true,
				x2: true,
				y2: true,
				route: true,
				headStart: true,
				headEnd: true,
				sketch: true,
			}).shape,
		),
	}),
	z.strictObject({
		type: z.literal("icon"),
		...commonChanges,
		...optionalChanges(iconElement.pick({ iconName: true, strokeWidth: true }).shape),
	}),
	z.strictObject({
		type: z.literal("image"),
		...commonChanges,
		...optionalChanges(
			imageElement.pick({ assetId: true, fit: true, focalPoint: true, alt: true }).shape,
		),
	}),
	z.strictObject({
		type: z.literal("svg"),
		...commonChanges,
		...optionalChanges(svgElement.pick({ alt: true }).shape),
	}),
	z.strictObject({
		type: z.literal("video"),
		...commonChanges,
		...optionalChanges(videoElement.pick({ source: true, fit: true, alt: true }).shape),
	}),
	z.strictObject({
		type: z.literal("table"),
		...commonChanges,
		...optionalChanges(tableElement.pick({ columnWidths: true, rows: true }).shape),
	}),
	z.strictObject({
		type: z.literal("code"),
		...commonChanges,
		...optionalChanges(
			codeElement.pick({
				code: true,
				language: true,
				theme: true,
				fontSize: true,
				lineHeight: true,
				padding: true,
				lineNumbers: true,
				whitespace: true,
				highlights: true,
				steps: true,
			}).shape,
		),
	}),
	z.strictObject({
		type: z.literal("diagram"),
		...commonChanges,
		...optionalChanges(diagramElement.pick({ source: true, padding: true }).shape),
	}),
]);
export type TypedElementChanges = z.infer<typeof elementChanges>;

export const cellChanges = tableCell.omit({ id: true }).partial().strict();

export const deckOp = z.discriminatedUnion("type", [
	z.strictObject({
		type: z.literal("deck.set"),
		changes: z
			.strictObject(
				deckDocumentShape
					.pick({
						title: true,
						theme: true,
						faces: true,
						sections: true,
						thumbnailSlideId: true,
					})
					.partial().shape,
			)
			.refine((v) => Object.keys(v).length > 0, "no changes"),
	}),
	z.strictObject({ type: z.literal("slide.insert"), slide, beforeId: uuid.nullable() }),
	z.strictObject({ type: z.literal("slide.remove"), slideId: uuid }),
	z.strictObject({ type: z.literal("slides.order"), ids: z.array(uuid) }),
	z.strictObject({ type: z.literal("slide.set"), slideId: uuid, changes: slideMetadataChanges }),
	z.strictObject({
		type: z.literal("element.insert"),
		slideId: uuid,
		parentId: uuid.nullable(),
		beforeId: uuid.nullable(),
		element,
	}),
	z.strictObject({
		type: z.literal("element.set"),
		slideId: uuid,
		elementId: uuid,
		changes: elementChanges,
	}),
	z.strictObject({
		type: z.literal("table.cell.set"),
		slideId: uuid,
		elementId: uuid,
		cellId: uuid,
		changes: cellChanges,
	}),
	z.strictObject({ type: z.literal("element.remove"), slideId: uuid, elementId: uuid }),
	z.strictObject({
		type: z.literal("elements.order"),
		slideId: uuid,
		parentId: uuid.nullable(),
		ids: z.array(uuid),
	}),
	z.strictObject({
		type: z.literal("element.reparent"),
		slideId: uuid,
		elementId: uuid,
		parentId: uuid.nullable(),
		beforeId: uuid.nullable(),
		placement,
	}),
]);
export type DeckOp = z.infer<typeof deckOp>;

export const deckCommand = z.strictObject({
	commandId: uuid,
	deckId: uuid,
	expectedVersion: z.number().int().positive(),
	historyGroupId: uuid,
	label: z.string().min(1).max(120),
	ops: z.array(deckOp).min(1).max(2_000),
});
export type DeckCommand = z.infer<typeof deckCommand>;

export interface CommitResult {
	version: number;
	revisionId: string;
	commandId: string;
	appliedOps: DeckOp[];
	changedSlideIds: string[];
	eventSeq: number;
}
