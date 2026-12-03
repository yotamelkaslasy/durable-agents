/**
 * The sandbox policy resolver: the one place a per-call mode and the `workspace-write`
 * root are chosen.
 *
 * Port of upstream's sandbox-policy `resolve()` (`packages/sandbox/sandbox-policy/src/index.ts`)
 * minus the per-session projection and
 * the node/service plumbing: this host has no per-session sandbox switch (deviation 4), so
 * the deployment default and an approved per-call escalation are the only inputs. The root
 * keeps its execution-world spelling; the provider canonicalizes it at confinement time.
 *
 * @module @durable-agents/host-sandbox/policy
 */

import { isAbsolute } from "node:path";
import type { SandboxMode } from "@durable-agents/contracts";
import type { SandboxExecutionPolicy } from "./types.js";

/**
 * Resolve the complete policy for one capability call. An approved escalation outranks the
 * deployment default; the session cwd is the `workspace-write` root, and the standing
 * extra roots ride beside it.
 * @param input - the approved mode, the deployment default, the absolute workspace root
 *   and the settings-validated extra writable roots.
 * @returns the resolved mode and the absolute roots.
 * @throws when the workspace root or an extra root is not absolute.
 */
export function resolveSandboxPolicy(input: {
  /** A granted per-call escalation, the strongest input. */
  readonly approvedMode?: SandboxMode;
  /** `settings.sandbox.defaultMode`, the standing mode. */
  readonly defaultMode: SandboxMode;
  /** The session cwd, the `workspace-write` boundary. */
  readonly workspaceRoot: string;
  /** `settings.sandbox.additionalWritableRoots`; `[]` when the setting is unset. */
  readonly additionalWritableRoots: readonly string[];
}): SandboxExecutionPolicy {
  const { approvedMode, defaultMode, workspaceRoot, additionalWritableRoots } = input;
  if (!isAbsolute(workspaceRoot)) {
    throw new Error(
      `sandbox policy: workspace root must be an absolute path (got ${JSON.stringify(workspaceRoot)})`,
    );
  }
  for (const root of additionalWritableRoots) {
    if (!isAbsolute(root)) {
      throw new Error(
        `sandbox policy: additional writable root must be an absolute path (got ${JSON.stringify(root)})`,
      );
    }
  }
  return {
    mode: approvedMode ?? defaultMode,
    workspaceRoot,
    additionalWritableRoots,
  };
}
