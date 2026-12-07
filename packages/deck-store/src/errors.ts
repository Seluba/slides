export type StoreErrorCode =
	| "VALIDATION"
	| "NOT_FOUND"
	| "CONFLICT"
	| "FORBIDDEN"
	| "BUSY"
	| "LIMIT"
	| "UNAVAILABLE"
	| "CANCELLED"
	| "RUN_CLOSED";

export interface ErrorItem {
	message: string;
	path?: string;
	code?: string;
	slideId?: string;
	elementId?: string;
}

export class StoreError extends Error {
	public readonly currentRev?: string;
	public readonly changedSlideIds?: string[];
	public readonly errors: ErrorItem[];

	constructor(
		public readonly code: StoreErrorCode,
		message: string,
		public readonly details?: Record<string, unknown>,
		extra?: {
			currentRev?: string;
			changedSlideIds?: string[];
			errors?: ErrorItem[];
		},
	) {
		super(message);
		this.name = "StoreError";
		this.currentRev = extra?.currentRev;
		this.changedSlideIds = extra?.changedSlideIds;
		this.errors = extra?.errors ?? [{ message }];
	}
}

export interface ToolErrorEnvelope {
	ok: false;
	code: StoreErrorCode;
	errors: ErrorItem[];
	details?: Record<string, unknown>;
	currentRev?: string;
	changedSlideIds?: string[];
}

export function toErrorEnvelope(err: unknown): ToolErrorEnvelope {
	if (err instanceof StoreError) {
		return {
			ok: false,
			code: err.code,
			errors: err.errors,
			...(err.details ? { details: err.details } : {}),
			...(err.currentRev !== undefined ? { currentRev: err.currentRev } : {}),
			...(err.changedSlideIds !== undefined ? { changedSlideIds: err.changedSlideIds } : {}),
		};
	}
	const message = err instanceof Error ? err.message : String(err);
	// BASE_LAYER §6: internal errors report as UNAVAILABLE.
	return {
		ok: false,
		code: "UNAVAILABLE",
		errors: [{ message }],
	};
}
