import { lstat, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  DATA_DIR_LOCK_FILE_NAME,
  removeDataDirectoryEntries,
  SESSIONS_DIR_NAME,
  type DataDirectoryResetReport,
} from "@durable-agents/host-storage";
import { errorMessage } from "@durable-agents/shared";
import { SETTINGS_FILE_NAME } from "./host-settings.js";
import { ARTIFACT_DIR_NAME } from "./open/settings.js";
import { TELEMETRY_DATABASE_NAME } from "./telemetry/database.js";

/**
 * The dev hard reset: delete the durable session store, the tool artifact store and the
 * backend telemetry database under one data directory.
 *
 * This module decides what belongs to the reset and guards the path; the deletion itself
 * is host-storage's `removeDataDirectoryEntries`, the only writer of the data directory
 * outside the host. That primitive claims the same single-writer lock the backend takes at
 * open, so a reset can never race a live host: it refuses with the host's own busy message
 * instead. Every entry name comes from the module that writes it, so a new data-directory
 * entry is never removed by accident. Everything else in the directory (settings.json,
 * skills/, an operator's own files) is left alone.
 */

/** A reset the operator asked for cannot run; the message names the path at fault. */
export class ResetDataError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ResetDataError";
  }
}

/** One data-directory entry a reset removes. */
interface ResetEntry {
  readonly name: string;
  readonly path: string;
  readonly kind: "directory" | "file";
}

/** What a reset would remove from one data directory, computed without deleting anything. */
export interface ResetPlan {
  readonly directory: string;
  readonly entries: readonly ResetEntry[];
}

/** What a reset removed. An already-clean directory reports no entries. */
export interface ResetReport {
  readonly directory: string;
  readonly removed: readonly string[];
}

/** Resolve a data directory to its real path and refuse anything a reset must not touch. */
export async function resolveResetDirectory(input: string): Promise<string> {
  const requested = resolve(input);
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(requested);
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      throw new ResetDataError(`no data directory at "${requested}"`);
    }
    throw new ResetDataError(`cannot read "${requested}": ${errorMessage(error)}`, {
      cause: error,
    });
  }
  if (!info.isDirectory()) throw new ResetDataError(`"${requested}" is not a directory`);
  const directory = await realpath(requested);
  const home = await realpath(homedir()).catch(() => homedir());
  if (directory === resolve("/") || directory === home) {
    throw new ResetDataError(
      `refusing to reset "${directory}": it is the filesystem root or the home directory; pass --data-dir <path>`,
    );
  }
  // Any host-written marker proves the directory belongs to this app. settings.json is the
  // normal one, but an open that failed during recovery leaves telemetry.sqlite or a stale
  // lock instead — and that store is exactly what an operator needs to reset.
  const markers = [SETTINGS_FILE_NAME, TELEMETRY_DATABASE_NAME, DATA_DIR_LOCK_FILE_NAME];
  for (const marker of markers) {
    if (await pathExists(join(directory, marker))) return directory;
  }
  throw new ResetDataError(
    `"${directory}" is not a durable-agents data directory (no ${markers.join(", ")}); refusing to delete anything`,
  );
}

/** Everything a reset would remove from an already resolved data directory. */
export async function planReset(directory: string): Promise<ResetPlan> {
  const entries: ResetEntry[] = [];
  for (const name of resetEntries()) {
    const path = join(directory, name);
    const info = await lstat(path).catch((error: unknown) => {
      if (isErrno(error, "ENOENT")) return undefined;
      throw new ResetDataError(`cannot inspect "${path}": ${errorMessage(error)}`, {
        cause: error,
      });
    });
    if (info === undefined) continue;
    entries.push({ name, path, kind: info.isDirectory() ? "directory" : "file" });
  }
  return { directory, entries };
}

/** Plan and perform the reset through host-storage's locked data-directory writer. */
export async function resetDataDirectory(input: string): Promise<ResetReport> {
  const directory = await resolveResetDirectory(input);
  if ((await planReset(directory)).entries.length === 0) return { directory, removed: [] };
  const report: DataDirectoryResetReport = await removeDataDirectoryEntries({
    directory,
    entries: resetEntries(),
  });
  return { directory, removed: report.removed };
}

/** The data-directory entries this reset owns; each name comes from the module that writes it. */
function resetEntries(): readonly string[] {
  return [
    SESSIONS_DIR_NAME,
    ARTIFACT_DIR_NAME,
    TELEMETRY_DATABASE_NAME,
    `${TELEMETRY_DATABASE_NAME}-wal`,
    `${TELEMETRY_DATABASE_NAME}-shm`,
  ];
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isErrno(error, "ENOENT")) return false;
    throw new ResetDataError(`cannot inspect "${path}": ${errorMessage(error)}`, {
      cause: error,
    });
  }
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === code
  );
}
