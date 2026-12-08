import { type ElementOf, SLIDE_ICONS, type TypedElementChanges } from "@slides/deck-model";
import { renderIcon } from "@slides/slide-renderer";
import { useState } from "react";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";
import { Field, NumberField, Section } from "./fields";

/** Icon picker and stroke weight for `icon` elements (uses the curated `SLIDE_ICONS` list). */
export function IconSection({
	element: el,
	set,
}: {
	element: ElementOf<"icon">;
	set: (
		changes: Extract<TypedElementChanges, { type: "icon" }>,
		label: string,
		group?: string,
	) => Promise<boolean>;
}) {
	const [query, setQuery] = useState("");
	const needle = query.trim().toLowerCase();
	const icons = needle ? SLIDE_ICONS.filter((name) => name.includes(needle)) : SLIDE_ICONS;

	return (
		<Section title="Icon">
			<Field label="Stroke">
				<NumberField
					label="Icon stroke width"
					value={el.strokeWidth}
					min={0.5}
					max={4}
					step={0.25}
					onCommit={(v, g) => set({ type: "icon", strokeWidth: v }, "Icon stroke", g)}
				/>
			</Field>
			<Input
				aria-label="Search icons"
				placeholder="Search icons…"
				value={query}
				onChange={(e) => setQuery(e.target.value)}
				className="h-7 text-xs"
			/>
			<div
				className="grid max-h-40 grid-cols-6 gap-1 overflow-y-auto pr-0.5"
				aria-label="Icons"
				data-testid="icon-picker"
			>
				{icons.map((name) => {
					const active = el.iconName === name;
					return (
						<button
							key={name}
							type="button"
							aria-pressed={active}
							aria-label={name}
							title={name}
							onClick={() => set({ type: "icon", iconName: name }, "Change icon")}
							className={cn(
								"flex size-8 items-center justify-center rounded-md border text-foreground-2 transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-4",
								active
									? "border-brand bg-accent text-foreground"
									: "border-transparent",
							)}
						>
							{renderIcon(name, 1.75)}
						</button>
					);
				})}
			</div>
		</Section>
	);
}
