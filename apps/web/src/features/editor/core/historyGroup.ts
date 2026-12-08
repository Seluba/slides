import type { DeckOp } from "@slides/deck-model";

/**
 * Client undo granularity (docs/HISTORY-PLAN.md §3): every commit is its own undo step unless
 * the caller names a gesture `group` and the next commit of that gesture arrives within the
 * TTL. Only continuous input (colour drags, numeric scrubbing, held arrow keys) passes a group.
 */
const DEFAULT_GROUP_TTL_MS = 400;
/** Hard cap so no caller can turn a gesture group into a session-long undo step. */
const MAX_GROUP_TTL_MS = 1_500;

export type OpenGroup = { id: string; key: string; expiresAt: number };

export const groupTtl = (ms = DEFAULT_GROUP_TTL_MS) => Math.min(MAX_GROUP_TTL_MS, Math.max(0, ms));

/** Gesture name, label and touched targets: a group never spans different labels or targets. */
export function groupKey(group: string, label: string, ops: DeckOp[]): string {
	const targets = new Set(
		ops.map(
			(op) =>
				`${op.type}:${"slideId" in op ? op.slideId : ""}:${"elementId" in op ? op.elementId : ""}`,
		),
	);
	return JSON.stringify([group, label, [...targets].sort()]);
}

/** Whether a commit with `key` continues the open gesture group at time `now`. */
export const joinsGroup = (open: OpenGroup | null, key: string | null, now: number) =>
	!!key && !!open && open.key === key && open.expiresAt > now;
