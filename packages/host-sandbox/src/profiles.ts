/**
 * The platform-profile builders for the local sandbox runner: the bwrap mount profile and
 * the Seatbelt SBPL profile, each expressing one file-effect policy.
 *
 * Port of upstream's `packages/sandbox/sandbox-local/src/profiles.ts`
 * minus the Landlock launcher grant builder
 * (deviation 2: Linux is bwrap only — Landlock would need a native launcher dependency).
 *
 * @module @durable-agents/host-sandbox/profiles
 */

import { writableRoots } from "./roots.js";
import type { SandboxPolicy } from "./types.js";

/**
 * Build the bwrap profile arguments for one file-effect policy.
 * @param policy - file-effect policy to express as bwrap mounts.
 * @returns profile arguments before the trailing separator and command argv.
 */
export function bwrapProfileArgs(policy: SandboxPolicy): string[] {
  const args = [
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--unshare-pid",
    "--proc",
    "/proc",
    "--die-with-parent",
  ];
  if (policy.mode === "workspace-write") {
    args.push("--tmpfs", "/tmp");
    args.push("--bind", policy.workspaceRoot, policy.workspaceRoot);
    // The standing extra roots are the same grant in this dialect: a writable bind at
    // the canonical path. The provider has already canonicalized them.
    for (const root of policy.additionalWritableRoots) {
      args.push("--bind", root, root);
    }
  }
  return args;
}

/** Quote one path as an SBPL string literal. */
function sbplString(path: string): string {
  return `"${path.replaceAll("\\", String.raw`\\`).replaceAll('"', String.raw`\"`)}"`;
}

/**
 * Build the sandbox-exec arguments and SBPL profile for one policy. The writable roots come
 * from the shared {@link writableRoots} helper (canonical, deduplicated) so the Seatbelt
 * grant has one home.
 * @param policy - file-effect policy to express as an SBPL profile.
 * @returns sandbox-exec arguments before the trailing separator and command argv.
 */
export function seatbeltProfileArgs(policy: SandboxPolicy): string[] {
  const forms = [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    `(allow file-write* (literal ${sbplString("/dev/null")}))`,
  ];
  const roots = writableRoots(policy);
  if (roots.length > 0) {
    forms.push(
      `(allow file-write* ${roots.map((root) => `(subpath ${sbplString(root)})`).join(" ")})`,
    );
  }
  return ["-p", forms.join(" ")];
}
