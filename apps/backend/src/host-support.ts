import { homedir } from "node:os";
import { errorCodeOf, hostLog } from "./host-log.js";
import { join } from "node:path";
import type { UserGlobalRoot } from "@durable-agents/host-session";
import type { OpenHostOptions } from "./host-contract.js";

/**
 * The one harness report that is not an operator signal: the plan-mode gate returns a
 * normal (non-error) held result for `bash` and `job_kill`, but both installed
 * registrations declare a `structuredOutputSchema` and pi-durable reports a missing
 * `structuredOutput` as a contained failure. A held call never ran, and the plan-mode
 * Agent Note decides the hold is deliberately not an error, so this diagnostic would
 * otherwise print once per held call. Match the harness's exact sentence for exactly
 * these two held tools rather than any suffix: a missing value from another tool is a
 * real defect and must still reach the operator.
 */
const HELD_TOOL_REPORT = /^Tool (bash|job_kill) returned no structuredOutput$/;

/** The operator signal for a failure the harness contained, and for the one that ends it. */
export function reportHarnessFailure(error: unknown): void {
  if (error instanceof Error && HELD_TOOL_REPORT.test(error.message)) return;
  // The operator log is the durable half of this report; console keeps the live tail.
  hostLog()?.error("harness report", errorCodeOf(error), error);
  console.error("[durable-agents] harness report", error);
}

/**
 * The user-global instruction roots in model-precedence order (PLAN U2): the app-data
 * `AGENTS.md` first, then the shared agents home `AGENTS.md`. `skillRoots.userAgentsHome`
 * is the same shared agents home the skills discovery reads, so a test that overrides one
 * overrides both and never sees the machine's own files. Display labels abbreviate the
 * account home; the instruction source never shows the internal directory.
 */
export function instructionRootsFor(
  options: Pick<OpenHostOptions, "dataDir" | "instructionRoots" | "skillRoots">,
): readonly UserGlobalRoot[] {
  const dataAgentsDir = options.instructionRoots?.dataAgentsDir ?? options.dataDir;
  const userAgentsHome =
    options.instructionRoots?.userAgentsHome ??
    options.skillRoots?.userAgentsHome ??
    join(homedir(), ".agents");
  return [
    { directory: dataAgentsDir, displayPath: displayHomePath(dataAgentsDir) },
    { directory: userAgentsHome, displayPath: displayHomePath(userAgentsHome) },
  ];
}

/** `~/...` when a directory lives under the account home, else the absolute path. */
function displayHomePath(path: string): string {
  const home = homedir();
  if (path === home) return "~";
  const prefix = home.endsWith("/") ? home : `${home}/`;
  return path.startsWith(prefix) ? `~/${path.slice(prefix.length)}` : path;
}
