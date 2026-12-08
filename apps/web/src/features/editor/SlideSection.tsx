import {
	type Fill,
	type Slide,
	type SlideMetadataChanges,
	THEME_PRESETS,
	resolveColor,
	transition,
	BOUNDS,
	HTML_DEFAULTS,
} from "@slides/deck-model";
import { useEditor, useEditorStore } from "./core/EditorContext";
import { setSlidesSkipped } from "./core/commands";
import { ColorField, Field, NumberField, Section } from "./fields";
import { TRANSITION_KINDS, type TransitionKind } from "./core/properties";
import { AutosaveInput } from "./core/useAutosave";

const TRANSITION_LABELS: Record<TransitionKind, string> = {
	none: "None",
	fade: "Fade",
	push: "Push",
	magic: "Magic move",
};

/** What the Properties tab shows with nothing selected: the slide's own fields and the deck theme. */
export function SlideSection({ slide }: { slide: Slide }) {
	const store = useEditorStore();
	const doc = useEditor((s) => s.doc);
	const set = (changes: SlideMetadataChanges, label: string, group?: string) =>
		store.commit(
			[{ type: "slide.set", slideId: slide.id, changes }],
			label,
			group ? { group } : undefined,
		);
	const bg =
		slide.background.kind === "solid"
			? resolveColor(doc.theme, slide.background.color)
			: "#ffffff";
	return (
		<>
			<Section title="Slide">
				<Field label="Title">
					<AutosaveInput
						aria-label="Slide title"
						value={slide.title}
						maxLength={300}
						onSave={(title) => set({ title }, "Rename slide")}
						className="h-7"
					/>
				</Field>
				<ColorField
					label="Background"
					value={bg}
					paintColor={
						slide.background.kind === "solid"
							? slide.background.color
							: { token: "background", fallback: "#ffffff" }
					}
					onCommit={(hex) =>
						set(
							{ background: { kind: "solid", color: { value: hex } } satisfies Fill },
							"Slide background",
							"slide-bg",
						)
					}
					onPickColor={(color, scrub) =>
						set(
							{ background: { kind: "solid", color } satisfies Fill },
							"Slide background",
							scrub ? "slide-bg" : undefined,
						)
					}
				/>
				<Field label="Transition">
					<select
						aria-label="Transition"
						value={slide.transition.kind}
						onChange={(e) => {
							const kind = transition.shape.kind.parse(e.target.value);
							return set(
								{
									transition: {
										kind,
										durationMs:
											kind === "none"
												? 0
												: slide.transition.durationMs ||
													HTML_DEFAULTS.transitionDurationMs,
									},
								},
								"Transition",
							);
						}}
						className="h-7 rounded-md border border-input bg-background px-2 text-xs"
					>
						{TRANSITION_KINDS.map((kind) => (
							<option key={kind} value={kind}>
								{TRANSITION_LABELS[kind]}
							</option>
						))}
					</select>
				</Field>
				{slide.transition.kind !== "none" ? (
					<Field label="Duration (s)">
						<NumberField
							label="Transition duration in seconds"
							value={slide.transition.durationMs / 1000}
							min={0}
							max={BOUNDS.transitionDurationMs / 1000}
							step={0.1}
							onCommit={(v, group) =>
								set(
									{
										transition: {
											...slide.transition,
											durationMs: Math.round(v * 1000),
										},
									},
									"Transition",
									group,
								)
							}
						/>
					</Field>
				) : null}
				<Field label="Skipped">
					<input
						type="checkbox"
						aria-label="Skip in presentation"
						checked={slide.skipped}
						onChange={(e) => setSlidesSkipped(store, [slide.id], e.target.checked)}
					/>
				</Field>
			</Section>
			<Section title="Theme">
				<Field label="Preset">
					<select
						aria-label="Deck theme"
						value={
							Object.entries(THEME_PRESETS).find(
								([, t]) => t.name === doc.theme.name,
							)?.[0] ?? "custom"
						}
						onChange={(e) => {
							const preset = THEME_PRESETS[e.target.value];
							if (preset)
								void store.commit(
									[{ type: "deck.set", changes: { theme: preset } }],
									`Theme ${preset.name}`,
								);
						}}
						className="h-7 rounded-md border border-input bg-background px-2 text-xs"
						data-testid="theme-select"
					>
						{Object.entries(THEME_PRESETS).map(([id, t]) => (
							<option key={id} value={id}>
								{t.name}
							</option>
						))}
						<option value="custom" disabled>
							{Object.values(THEME_PRESETS).some((t) => t.name === doc.theme.name)
								? "Custom"
								: doc.theme.name}
						</option>
					</select>
				</Field>
				<p className="text-xs text-faint">
					Token-bound colors follow the theme; explicit colors stay.
				</p>
			</Section>
		</>
	);
}
