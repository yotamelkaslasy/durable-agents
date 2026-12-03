import { readdir, realpath, stat } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import type {
  WorkspaceEntryKind,
  WorkspaceEntryView,
  WorkspaceTreeView,
} from "@durable-agents/contracts";
import { canonicalBestEffort, INSIDE_DATA_DIR, isInsideRoot, OUTSIDE_WORKSPACE } from "./jail.js";
import { WorkspacePathError } from "./workspace.js";

/** The reference's own caps for the flat listing. */
const WORKSPACE_TREE_MAX_ENTRIES = 400;
const WORKSPACE_TREE_MAX_DEPTH = 32;

/** The reference's skip rule: four directory names, every dot-name but two. */
const SKIPPED_NAMES = new Set(["node_modules", "dist", ".git", ".output"]);
const KEPT_DOT_NAMES = new Set([".env.example", ".agents"]);

function isSkippedName(name: string): boolean {
  if (name.startsWith(".") && !KEPT_DOT_NAMES.has(name)) return true;
  return SKIPPED_NAMES.has(name);
}

/** Root-relative, `/`-separated. No page render may contain an absolute path. */
function displayPath(root: string, absolute: string): string {
  return relative(root, absolute).split(sep).join("/");
}

/**
 * The canonical start directory, or undefined when it does not exist or is not a
 * directory. A start that resolves or canonicalizes outside the root, or inside
 * the denied data directory, is refused rather than silently read as empty.
 */
async function startDir(
  root: string,
  requested: string | undefined,
  denied: string | undefined,
): Promise<string | undefined> {
  if (requested === undefined || requested.trim().length === 0) {
    // A workspace that is itself the data directory is never listed; the binding
    // refuses it, and the tree refuses it too rather than trusting that.
    if (denied !== undefined && isInsideRoot(denied, canonicalBestEffort(root))) {
      throw new WorkspacePathError(INSIDE_DATA_DIR);
    }
    return root;
  }
  const candidate = isAbsolute(requested) ? requested : join(root, requested);
  if (!isInsideRoot(root, candidate)) throw new WorkspacePathError(OUTSIDE_WORKSPACE);
  let real: string;
  try {
    real = await realpath(candidate);
  } catch {
    return undefined;
  }
  if (!isInsideRoot(root, real)) throw new WorkspacePathError(OUTSIDE_WORKSPACE);
  if (denied !== undefined && isInsideRoot(denied, real)) {
    throw new WorkspacePathError(INSIDE_DATA_DIR);
  }
  try {
    const info = await stat(real);
    return info.isDirectory() ? real : undefined;
  } catch {
    return undefined;
  }
}

async function kindOf(
  entry: Dirent,
  absolute: string,
  root: string,
): Promise<WorkspaceEntryKind | undefined> {
  if (entry.isSymbolicLink()) {
    // A symlink out of the root is not listed, so nothing invites a reader past the jail.
    try {
      return isInsideRoot(root, await realpath(absolute)) ? "symlink" : undefined;
    } catch {
      return undefined;
    }
  }
  if (entry.isDirectory()) return "dir";
  if (entry.isFile()) return "file";
  return undefined;
}

/** True when an entry's canonical target is inside the denied root. */
async function insideDenied(absolute: string, denied: string): Promise<boolean> {
  try {
    return isInsideRoot(denied, await realpath(absolute));
  } catch {
    return false;
  }
}

/** True when a directory the depth cap refused to walk actually holds listable entries. */
async function hasListableChild(dir: string): Promise<boolean> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.some((entry) => !isSkippedName(entry.name));
  } catch {
    return false;
  }
}

/**
 * A flat, root-relative listing under the bound root. A start that is missing or
 * not a directory is an empty listing; a start outside the root, or one whose
 * symlinks resolve outside it, is refused. An entry whose canonical target is
 * inside `denyInside` (the host data directory) is not listed, so a workspace that
 * contains it does not advertise the store. A cap that stops the walk sets
 * `truncated`, and `omitted` is what was counted but not listed.
 */
export async function listWorkspaceTree(
  root: string,
  requested?: string,
  options?: { readonly denyInside?: string },
): Promise<WorkspaceTreeView> {
  const denied =
    options?.denyInside === undefined ? undefined : canonicalBestEffort(options.denyInside);
  const start = await startDir(root, requested, denied);
  if (start === undefined) return { entries: [], total: 0, truncated: false };

  const rows: WorkspaceEntryView[] = [];
  let total = 0;
  let truncated = false;
  const pending: Array<{ dir: string; depth: number }> = [{ dir: start, depth: 0 }];

  while (pending.length > 0) {
    const current = pending.shift();
    if (current === undefined) break;
    let entries: Dirent[];
    try {
      entries = await readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (isSkippedName(entry.name)) continue;
      const absolute = join(current.dir, entry.name);
      // A data directory under an ordinary name is not listed either.
      if (denied !== undefined && (await insideDenied(absolute, denied))) continue;
      const kind = await kindOf(entry, absolute, root);
      if (kind === undefined) continue;
      total += 1;
      if (rows.length < WORKSPACE_TREE_MAX_ENTRIES) {
        rows.push({ path: displayPath(root, absolute), name: entry.name, kind });
      } else {
        truncated = true;
      }
      if (kind !== "dir") continue;
      if (current.depth < WORKSPACE_TREE_MAX_DEPTH) {
        if (rows.length < WORKSPACE_TREE_MAX_ENTRIES) {
          pending.push({ dir: absolute, depth: current.depth + 1 });
        } else {
          truncated = true;
        }
      } else if (await hasListableChild(absolute)) {
        truncated = true;
      }
    }
  }

  rows.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return {
    entries: rows,
    total,
    truncated,
    ...(truncated && total > rows.length ? { omitted: total - rows.length } : {}),
  };
}
