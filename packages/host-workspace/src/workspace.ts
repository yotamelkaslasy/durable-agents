import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { canonicalBestEffort, INSIDE_DATA_DIR, isInsideRoot } from "./jail.js";

/** A requested directory that is not an existing directory. The page renders this message verbatim. */
export class WorkspacePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspacePathError";
  }
}

/** A read that needs a bound directory on a session that has none. */
export class WorkspaceUnboundError extends Error {
  constructor() {
    super("Session is not bound to a workspace");
    this.name = "WorkspaceUnboundError";
  }
}

/**
 * Validates a requested directory in the reference's own order and words:
 * absolute, exists, is a directory, then canonical. A page string is never
 * trusted as already checked. `denyInside` is the host data directory: it is
 * never a workspace, however the reader spells it, so binding it is refused with
 * the same sentence the jail uses for a tool's paths.
 */
export async function resolveWorkspacePath(
  requested: string,
  options?: { readonly denyInside?: string },
): Promise<string> {
  const path = requested.trim();
  if (!isAbsolute(path)) throw new WorkspacePathError("Workspace path must be absolute");
  let exists = true;
  try {
    const info = await stat(path);
    exists = info.isDirectory();
  } catch {
    throw new WorkspacePathError("Workspace path does not exist");
  }
  if (!exists) throw new WorkspacePathError("Workspace path must be a directory");
  let resolved: string;
  try {
    resolved = await realpath(path);
  } catch {
    throw new WorkspacePathError("Workspace path does not exist");
  }
  if (
    options?.denyInside !== undefined &&
    isInsideRoot(canonicalBestEffort(options.denyInside), resolved)
  ) {
    throw new WorkspacePathError(INSIDE_DATA_DIR);
  }
  return resolved;
}
