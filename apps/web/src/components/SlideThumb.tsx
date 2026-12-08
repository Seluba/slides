import { SLIDE_HEIGHT, SLIDE_WIDTH } from "@slides/deck-model";
import type { ComponentProps } from "react";

/**
 * The box a slide thumbnail renders in: the renderer's full-size slide space, scaled down from
 * its top-left corner and inert to the pointer. The parent clips it to the scaled size; the
 * children are the `SlideView` (and whatever wraps it).
 */
export function SlideThumb({
	scale,
	...props
}: { scale: number } & Omit<ComponentProps<"div">, "style">) {
	return (
		<div
			{...props}
			style={{
				transform: `scale(${scale})`,
				transformOrigin: "0 0",
				width: SLIDE_WIDTH,
				height: SLIDE_HEIGHT,
				pointerEvents: "none",
			}}
		/>
	);
}
