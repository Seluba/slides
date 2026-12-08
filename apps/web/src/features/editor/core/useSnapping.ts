import { useSyncExternalStore } from "react";
import { readSnappingPreference, writeSnappingPreference } from "./snapping";

const listeners = new Set<() => void>();
let enabled: boolean | null = null;

const get = () => (enabled ??= readSnappingPreference());
const subscribe = (l: () => void) => {
	listeners.add(l);
	return () => listeners.delete(l);
};

export function setSnappingEnabled(on: boolean) {
	enabled = on;
	writeSnappingPreference(on);
	for (const l of listeners) l();
}

/** Whether objects snap to smart guides while moved or resized (remembered per browser). */
export function useSnappingEnabled(): boolean {
	return useSyncExternalStore(subscribe, get, () => true);
}
