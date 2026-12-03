import { randomUUID } from "node:crypto";
import { open, readFile, realpath, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { syncDirectoryEntry } from "./session-journal.js";

/** Exclusive process-owned data-directory marker. */
export const DATA_DIR_LOCK_FILE_NAME = ".backend.lock";

export class DataDirBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataDirBusyError";
  }
}

export interface DataDirLock {
  readonly canonicalRoot: string;
  readonly reclaimedDeadOwner: boolean;
  /** A failed or inherited-uncertain owner must leave its claim for the next startup. */
  release(outcome: "clean" | "preserve-unclean"): Promise<void>;
}

type LockOwner =
  | { readonly kind: "alive"; readonly pid: number }
  | { readonly kind: "stale"; readonly body: string }
  | { readonly kind: "gone" }
  | { readonly kind: "unreadable" };

/** Claim a canonical data directory before opening any storage or scheduler. */
export async function acquireDataDirLock(directory: string): Promise<DataDirLock> {
  const canonicalRoot = await realpath(directory);
  const path = join(canonicalRoot, DATA_DIR_LOCK_FILE_NAME);
  let reclaimedDeadOwner = false;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const body = `${process.pid}\n${Date.now()}\n${randomUUID()}\n`;
    try {
      await createLockFile(path, body);
      let release: Promise<void> | undefined;
      return {
        canonicalRoot,
        reclaimedDeadOwner,
        release(outcome) {
          // A repeated or concurrent release settles the first one: the marker is removed once.
          return (release ??= releaseLock(path, body, outcome));
        },
      };
    } catch (error) {
      if (!isErrno(error, "EEXIST")) throw error;
      const owner = await readLockOwner(path);
      if (owner.kind === "alive") throw new DataDirBusyError(openMessage(directory, owner.pid));
      if (owner.kind === "unreadable")
        throw new DataDirBusyError(unreadableMessage(directory, path));
      if (owner.kind === "gone") continue;
      // A disappearing/replaced marker is a race, not evidence of a reclaimed owner.
      const current = await readFile(path, "utf8").catch((readError: unknown) => {
        if (isErrno(readError, "ENOENT")) return undefined;
        throw readError;
      });
      if (current !== owner.body) continue;
      await unlink(path).catch((unlinkError: unknown) => {
        if (!isErrno(unlinkError, "ENOENT")) throw unlinkError;
      });
      reclaimedDeadOwner = true;
    }
  }
  throw new DataDirBusyError(openMessage(directory));
}

/** The first release owns the outcome; a concurrent second release shares its settlement. */
async function releaseLock(
  path: string,
  body: string,
  outcome: "clean" | "preserve-unclean",
): Promise<void> {
  if (outcome === "preserve-unclean") return;
  const current = await readFile(path, "utf8").catch((error: unknown) => {
    if (isErrno(error, "ENOENT")) return undefined;
    throw error;
  });
  if (current !== body) return;
  const removed = await unlink(path).then(
    () => true,
    (error: unknown) => {
      if (isErrno(error, "ENOENT")) return false;
      throw error;
    },
  );
  if (removed) await syncDirectoryEntry(dirname(path));
}

async function createLockFile(path: string, body: string): Promise<void> {
  const handle = await open(path, "wx", 0o600);
  try {
    await handle.writeFile(body, "utf8");
    await handle.sync();
  } catch (error) {
    await handle.close().catch(() => {});
    await unlink(path).catch(() => {});
    throw error;
  }
  await handle.close();
  await syncDirectoryEntry(dirname(path));
}

async function readLockOwner(path: string): Promise<LockOwner> {
  let body: string;
  try {
    body = await readFile(path, "utf8");
  } catch (error) {
    return isErrno(error, "ENOENT") ? { kind: "gone" } : { kind: "unreadable" };
  }
  const lines = body.split("\n");
  if (
    (lines.length !== 3 && lines.length !== 4) ||
    lines.at(-1) !== "" ||
    !/^[1-9][0-9]*$/.test(lines[0] ?? "") ||
    !/^(0|[1-9][0-9]*)$/.test(lines[1] ?? "") ||
    (lines.length === 4 &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        lines[2] ?? "",
      ))
  )
    return { kind: "unreadable" };
  const pid = Number(lines[0]);
  const createdAt = Number(lines[1]);
  if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(createdAt)) return { kind: "unreadable" };
  return isProcessAlive(pid) ? { kind: "alive", pid } : { kind: "stale", body };
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return isErrno(error, "EPERM");
  }
}

function openMessage(directory: string, pid?: number): string {
  return pid === undefined
    ? `The data directory ${directory} is already open by another backend; close it and retry.`
    : `The data directory ${directory} is already open by backend pid ${pid}; close that backend and retry.`;
}

function unreadableMessage(directory: string, path: string): string {
  return `The data directory ${directory} is locked by ${path}, whose content is unreadable; if no backend is running, delete ${path} and retry.`;
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}
