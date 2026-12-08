export type AutosaveStatus = "idle" | "dirty" | "saving" | "error" | "conflict";

type Snapshot<T> = { status: "idle" } | { status: Exclude<AutosaveStatus, "idle">; value: T };

/**
 * Idle delay before a draft saves. Each save is its own undo step (no cross-save history
 * group); blur and unmount flush early. See docs/HISTORY-PLAN.md §3.
 */
const AUTOSAVE_DELAY_MS = 300;

/** Debounces drafts and drains them serially without discarding edits made during a save. */
export class Autosave<T> {
	private snapshot: Snapshot<T> = { status: "idle" };
	private listeners = new Set<() => void>();
	private timer: ReturnType<typeof setTimeout> | null = null;
	private inFlight: Promise<boolean> | null = null;
	private revision = 0;

	constructor(private save: (value: T) => Promise<boolean | void> | boolean | void) {}

	setSave(save: Autosave<T>["save"]) {
		this.save = save;
	}

	getSnapshot = () => this.snapshot;
	getStatus = () => this.snapshot.status;
	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	private publish(snapshot: Snapshot<T>) {
		this.snapshot = snapshot;
		for (const listener of this.listeners) listener();
	}

	setValue = (value: T) => {
		this.revision++;
		this.publish({ status: "dirty", value });
		if (this.timer !== null) clearTimeout(this.timer);
		this.timer = setTimeout(() => void this.flush(), AUTOSAVE_DELAY_MS);
	};

	cancel = () => {
		if (this.timer !== null) clearTimeout(this.timer);
		this.timer = null;
		this.revision++;
		this.publish({ status: "idle" });
	};

	flush = (): Promise<boolean> => {
		if (this.timer !== null) clearTimeout(this.timer);
		this.timer = null;
		if (this.inFlight) return this.inFlight;
		if (this.snapshot.status === "idle") return Promise.resolve(true);
		this.inFlight = this.drain().finally(() => {
			this.inFlight = null;
		});
		return this.inFlight;
	};

	private async drain(): Promise<boolean> {
		for (;;) {
			const snapshot = this.getSnapshot();
			if (snapshot.status === "idle") return true;
			const revision = this.revision;
			this.publish({ status: "saving", value: snapshot.value });
			try {
				const saved = await this.save(snapshot.value);
				if (saved === false) throw new Error("Changes could not be saved");
				if (revision === this.revision) this.publish({ status: "idle" });
			} catch (error) {
				const current = this.getSnapshot();
				if (current.status === "idle") return true;
				if (this.timer !== null) clearTimeout(this.timer);
				this.timer = null;
				const conflict =
					typeof error === "object" &&
					error !== null &&
					"code" in error &&
					error.code === "CONFLICT";
				this.publish({ status: conflict ? "conflict" : "error", value: current.value });
				return false;
			}
		}
	}
}

export type AutosaveTask = Pick<Autosave<unknown>, "getStatus" | "subscribe" | "flush" | "cancel">;
