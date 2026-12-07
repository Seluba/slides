import type { CSSProperties } from "react";
import { type Pose, type SlideMotion, hiddenAfter, restingAfter } from "@slides/deck-model";

/**
 * Keyframe poses as CSS (docs/ANIMATION-PLAN.md D4). One formatter for every surface that
 * shows a pose: the presenter's resting style and Web Animation keyframes, the editor's
 * scrub, and static step frames.
 *
 * A pose is written to the individual transform properties, never to `transform`, which
 * keeps the element's frame rotation (`placementToCss`). CSS applies them outside it, in the
 * order translate, rotate, scale, transform (CSS Transforms 2, about the shared
 * `transform-origin`): the x/y offset moves the element along the slide's axes whatever its
 * rotation, `rotate` adds to the frame rotation (rotations about one origin commute) and the
 * uniform `scale` multiplies the size (it commutes with rotation). That is exactly the
 * pose's meaning: offsets add, rotation adds, scale multiplies, nothing is applied twice.
 * Opacity is absolute: it replaces the authored `style.opacity`, never multiplies it.
 */

/** Short, exact-enough numbers for CSS (1e-4 px / deg / factor is far below a device pixel). */
const num = (n: number) => String(Math.round(n * 1e4) / 1e4);

export const translateCss = (x: number, y: number) => `${num(x)}px ${num(y)}px`;
export const scaleCss = (factor: number) => num(factor);
export const rotateCss = (deg: number) => `${num(deg)}deg`;

/**
 * Inline style for a pose; properties the pose lacks are left to the base style (a missing
 * x or y of a translated pose is 0). Merge it over the element's base CSS, e.g. through
 * the renderer's `elementStyle` hook.
 */
export function poseToCss(pose: Pose): CSSProperties {
	const css: CSSProperties = {};
	if (pose.opacity !== undefined) css.opacity = pose.opacity;
	if (pose.x !== undefined || pose.y !== undefined)
		css.translate = translateCss(pose.x ?? 0, pose.y ?? 0);
	if (pose.scale !== undefined) css.scale = scaleCss(pose.scale);
	if (pose.rotation !== undefined) css.rotate = rotateCss(pose.rotation);
	return css;
}

const HIDDEN: CSSProperties = { opacity: 0 };

/**
 * Inline styles for a step boundary, `completed` steps into the slide (0 = slide entry):
 * every element's rest pose (`restingAfter`) as CSS, with elements a build hides then given
 * `hidden` over it. Static step frames draw this (`renderStaticSlideMarkup` with `afterStep`),
 * and the presenter rests on it between steps: running animations play over it and finish on
 * it. Elements with neither a pose nor a hiding build have no entry.
 */
export function boundaryStyles(
	motion: SlideMotion,
	completed: number,
	hidden: CSSProperties = HIDDEN,
): Map<string, CSSProperties> {
	const styles = new Map<string, CSSProperties>();
	for (const [id, pose] of restingAfter(motion, completed)) styles.set(id, poseToCss(pose));
	for (const id of hiddenAfter(motion, completed))
		styles.set(id, { ...styles.get(id), ...hidden });
	return styles;
}
