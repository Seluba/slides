import { useSyncExternalStore } from "react";

/** Narrow phones/tablets or short mobile landscape viewports where sidebars must overlay. */
export const COMPACT_VIEWPORT = "(max-width: 1023px), (max-height: 520px)";
/** Short mobile landscape height where vertical chrome needs to stay trim. */
export const SHORT_VIEWPORT = "(max-height: 520px)";
/** Portrait phones where side-by-side layouts should stack vertically. */
export const PORTRAIT_MOBILE = "(max-width: 767px) and (orientation: portrait)";

/** SSR-safe media query hook; returns `false` on the server so desktop SSR markup matches. */
export function useMediaQuery(query: string): boolean {
	return useSyncExternalStore(
		(onChange) => {
			if (typeof window === "undefined" || typeof window.matchMedia !== "function")
				return () => {};
			const list = window.matchMedia(query);
			list.addEventListener("change", onChange);
			return () => list.removeEventListener("change", onChange);
		},
		() =>
			typeof window !== "undefined" && typeof window.matchMedia === "function"
				? window.matchMedia(query).matches
				: false,
		() => false,
	);
}
