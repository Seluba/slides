import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { StoreError } from "./errors";

const STALE_LOCK_MS = 30_000;
const MAX_WAIT_MS = 5_000;

interface LockContents {
	pid: number;
	host: string;
	at: string;
}

/**
 * Atomic file write (BASE_LAYER §3): writes to a sibling temporary file and renames into place.
 */
export async function atomicWriteFile(
	filePath: string,
	data: string | Uint8Array,
	encoding?: BufferEncoding,
): Promise<void> {
	await mkdir(dirname(filePath), { recursive: true });
	const tmp = `${filePath}.tmp.${process.pid}.${randomBytes(6).toString("hex")}`;
	try {
		if (typeof data === "string") {
			await writeFile(tmp, data, encoding ?? "utf8");
		} else {
			await writeFile(tmp, data);
		}
		await rename(tmp, filePath);
	} catch (err) {
		await rm(tmp, { force: true }).catch(() => undefined);
		throw err;
	}
}

async function isStaleLock(lockPath: string): Promise<boolean> {
	try {
		const raw = await readFile(lockPath, "utf8");
		const parsed = JSON.parse(raw) as Partial<LockContents>;
		if (parsed.at) {
			const age = Date.now() - Date.parse(parsed.at);
			if (Number.isFinite(age) && age > STALE_LOCK_MS) return true;
		}
	} catch {
		// Fall back to mtime
	}
	try {
		const st = await stat(lockPath);
		return Date.now() - st.mtimeMs > STALE_LOCK_MS;
	} catch {
		return false;
	}
}

/**
 * Exclusive-create lock on `decks/<slug>/.lock` (BASE_LAYER §3, N4).
 * Lock contains `{pid, host, at}`; locks older than 30 s are considered stale and broken.
 */
export async function withDeckLock<T>(deckDir: string, fn: () => Promise<T>): Promise<T> {
	await mkdir(deckDir, { recursive: true });
	const lockPath = join(deckDir, ".lock");
	const deadline = Date.now() + MAX_WAIT_MS;
	let delay = 15;
	let acquired = false;

	while (!acquired) {
		try {
			const fh = await open(lockPath, "wx");
			try {
				const payload: LockContents = {
					pid: process.pid,
					host: hostname(),
					at: new Date().toISOString(),
				};
				await fh.writeFile(`${JSON.stringify(payload)}\n`, "utf8");
			} finally {
				await fh.close();
			}
			acquired = true;
		} catch (err) {
			const code = (err as NodeJS.ErrnoException | undefined)?.code;
			if (code !== "EEXIST") throw err;
			if (await isStaleLock(lockPath)) {
				await rm(lockPath, { force: true }).catch(() => undefined);
				continue;
			}
			if (Date.now() >= deadline) {
				throw new StoreError("BUSY", `Deck is locked by another writer (${lockPath})`);
			}
			await new Promise((r) => setTimeout(r, delay));
			delay = Math.min(delay * 2, 150);
		}
	}

	try {
		return await fn();
	} finally {
		await rm(lockPath, { force: true }).catch(() => undefined);
	}
}
