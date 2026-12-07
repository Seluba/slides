export type StoreErrorCode = "NOT_FOUND" | "VALIDATION" | "CONFLICT" | "LIMIT" | "UNAVAILABLE";

export class StoreError extends Error {
	constructor(
		public readonly code: StoreErrorCode,
		message: string,
		public readonly details?: Record<string, unknown>,
	) {
		super(message);
		this.name = "StoreError";
	}
}
