import { lstat, rm } from "node:fs/promises";
import { join } from "node:path";
import { acquireDataDirLock, DATA_DIR_LOCK_FILE_NAME } from "./data-dir-lock.js";

/**
 * The operator reset primitive: remove named top-level entries from a data directory
 * while holding the same single-writer claim a host takes at open.
 *
 * This lives beside the lock because the package owns the directory: no module outside
 * host-storage may claim it or write to it directly. The claim is what makes a reset
 * safe — a live backend already holds it, so the reset refuses with that backend's
 * busy message instead of deleting journals underneath a running host. A dry run
 * belongs to the caller (it only reads the directory).
 */

/** The named entry is not a top-level data-directory name; the reset deletes nothing. */
export class DataDirectoryResetError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DataDirectoryResetError";
  }
}

export interface RemoveDataDirectoryEntriesOptions {
  /** The data directory, already resolved by the caller. */
  readonly directory: string;
  /** Top-level entry names to remove; each a single path segment. */
  readonly entries: readonly string[];
}

export interface DataDirectoryResetReport {
  /** The entry names actually removed; an already-clean directory reports none. */
  readonly removed: readonly string[];
}

/**
 * Remove the named entries, refusing while a backend holds the directory. A name that
 * does not exist is skipped, so a second reset is a no-op. The lock file itself is
 * never removable: deleting it would release this process's own claim.
 */
export async function removeDataDirectoryEntries(
  options: RemoveDataDirectoryEntriesOptions,
): Promise<DataDirectoryResetReport> {
  const names = [...new Set(options.entries)];
  for (const name of names) assertEntryName(name);
  if ((await existingEntries(options.directory, names)).length === 0) return { removed: [] };
  const lock = await acquireDataDirLock(options.directory);
  try {
    // Re-plan under the claim: an entry created between the first look and the claim is
    // still removed, and a live backend was refused by the claim itself.
    const entries = await existingEntries(options.directory, names);
    for (const entry of entries) {
      try {
        await rm(entry.path, { recursive: entry.isDirectory, force: true });
      } catch (error) {
        throw new DataDirectoryResetError(`cannot delete "${entry.path}": ${messageOf(error)}`, {
          cause: error,
        });
      }
    }
    return { removed: entries.map((entry) => entry.name) };
  } finally {
    await lock.release(lock.reclaimedDeadOwner ? "preserve-unclean" : "clean");
  }
}

interface ExistingEntry {
  readonly name: string;
  readonly path: string;
  readonly isDirectory: boolean;
}

async function existingEntries(
  directory: string,
  names: readonly string[],
): Promise<readonly ExistingEntry[]> {
  const entries: ExistingEntry[] = [];
  for (const name of names) {
    const path = join(directory, name);
    const info = await lstat(path).catch((error: unknown) => {
      if (isErrno(error, "ENOENT")) return undefined;
      throw new DataDirectoryResetError(`cannot inspect "${path}": ${messageOf(error)}`, {
        cause: error,
      });
    });
    if (info === undefined) continue;
    entries.push({ name, path, isDirectory: info.isDirectory() });
  }
  return entries;
}

/** The caller names entries; anything that could escape the directory is refused. */
function assertEntryName(name: string): void {
  if (
    name.length === 0 ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    name === DATA_DIR_LOCK_FILE_NAME
  ) {
    throw new DataDirectoryResetError(
      `refusing to remove "${name}": expected a top-level data-directory entry name`,
    );
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === code
  );
}
