/**
 * The writable-root derivation every enforcement dialect that expresses a mode as a
 * canonical allow-list shares: `workspace-write` means "the workspace root plus the platform
 * temp areas", and this module is that meaning's one home. The Seatbelt profile derives its
 * allow-list here, so a shell grant and any future in-process fence cannot drift apart. The
 * bwrap dialect keeps its own grant spelling (an ephemeral `/tmp` mount) — the honest
 * per-runner difference, with parity pinned by test.
 *
 * Port of upstream's `packages/sandbox/sandbox/src/roots.ts`.
 *
 * @module @durable-agents/host-sandbox/roots
 */

import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import type { SandboxExecutionPolicy } from "./types.js";

/**
 * Resolve a granted root to the path the enforcement layer actually compares: canonical
 * (symlinks resolved), because Seatbelt filters match resolved paths — `/tmp` IS
 * `/private/tmp` on darwin, and an as-spelled grant would match nothing.
 * @param path - the root as configured or platform-reported.
 * @returns the canonical path, or the spelling as-is when resolution fails (a missing root
 *   matches nothing until it exists — the conservative outcome; inventing a fallback would
 *   grant a path the caller never named).
 */
export function canonicalPath(path: string): string {
  try {
    // Node's JavaScript realpath implementation lexically collapses `..` before resolving a
    // preceding symlink on some platforms. The native implementation follows the
    // filesystem's component-by-component lookup, matching chdir/spawn and the enforcement
    // layers this identity feeds.
    return realpathSync.native(path);
  } catch {
    // realpathSync.native failed: the path (or a prefix) is missing or unreadable.
    return path;
  }
}

/**
 * The roots one confined execution may WRITE under — the mode's meaning as a canonical,
 * deduplicated allow-list. `read-only` allows nothing; `workspace-write` allows the
 * policy's workspace root, its standing extra roots, the host `/tmp`, and the per-user
 * platform temp dir (`os.tmpdir()` — the real temp area for mkstemp-family tools; omitting
 * it would deny what the mode promises). A full-access policy is never confined and
 * grants nothing here.
 * @param policy - the file-effect policy to derive the allow-list from.
 * @returns the canonical writable roots; empty under every mode but `workspace-write`.
 */
export function writableRoots(policy: SandboxExecutionPolicy): string[] {
  if (policy.mode !== "workspace-write") return [];
  return [
    ...new Set(
      [policy.workspaceRoot, ...policy.additionalWritableRoots, "/tmp", tmpdir()].map(
        canonicalPath,
      ),
    ),
  ];
}
