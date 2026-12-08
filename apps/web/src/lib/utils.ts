import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}

/** Clamps to the 0..1 range used for fractions of a slide or element. */
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
