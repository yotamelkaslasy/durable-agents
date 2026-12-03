import { homedir } from "node:os";
import type { Dirent } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BrowseEntry, BrowseResult } from "@durable-agents/contracts";
import { canonicalBestEffort, INSIDE_DATA_DIR, isInsideRoot } from "./jail.js";

/** The reference's own cap for one directory's subdirectories. */
const BROWSE_LIMIT = 100;

/** A browse target that is not an existing directory. The page renders this message verbatim. */
export class BrowsePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrowsePathError";
  }
}

/**
 * One directory's own subdirectories, absolute paths, dot-names skipped. The page
 * never reads the filesystem: an omitted path asks the host for its home directory
 * and the resolved path comes back echoed, so the page invents no start.
 *
 * The picker may browse the machine; the jail constrains tool execution, not the
 * picker. This host is one local user on loopback, so the reference's
 * local-development gate would protect nothing. `denyInside` is the one exception:
 * the host data directory is not offered as a workspace and is not listed under a
 * parent that contains it.
 */
export async function browseDirectories(
  path?: string,
  options?: { readonly denyInside?: string },
): Promise<BrowseResult> {
  const requested = resolve(path ?? homedir());
  let real: string;
  try {
    real = await realpath(requested);
  } catch {
    throw new BrowsePathError("Browse path does not exist");
  }
  let isDirectory = false;
  try {
    isDirectory = (await stat(real)).isDirectory();
  } catch {
    throw new BrowsePathError("Browse path does not exist");
  }
  if (!isDirectory) throw new BrowsePathError("Browse path is not a directory");
  const denied =
    options?.denyInside === undefined ? undefined : canonicalBestEffort(options.denyInside);
  if (denied !== undefined && isInsideRoot(denied, real)) {
    throw new BrowsePathError(INSIDE_DATA_DIR);
  }

  let entries: Dirent[];
  try {
    entries = await readdir(real, { withFileTypes: true });
  } catch {
    // The directory resolved and stat'd but cannot be listed (permissions, a
    // vanished mount): the page gets the host's sentence, never an internal error.
    throw new BrowsePathError("Browse path cannot be read");
  }
  const names: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    // A non-dot data directory inside a browsed parent is not offered either.
    if (denied !== undefined && (await insideDenied(join(real, entry.name), denied))) continue;
    names.push(entry.name);
  }
  names.sort((left, right) => left.localeCompare(right));
  const listed: BrowseEntry[] = names
    .slice(0, BROWSE_LIMIT)
    .map((name) => ({ name, path: join(real, name) }));
  return { path: real, entries: listed, truncated: names.length > BROWSE_LIMIT };
}

/** True when a directory entry's canonical target is inside the denied root. */
async function insideDenied(absolute: string, denied: string): Promise<boolean> {
  try {
    return isInsideRoot(denied, await realpath(absolute));
  } catch {
    return false;
  }
}
