import { HOST_RELOAD_EXIT_CODE } from "../reload.js";

/**
 * The child argv the entry spawns: the ordinary source start, with Node's optional env
 * file. Kept here, beside the loop, so the whole supervisor contract is testable.
 */
export const SELFDEV_HOST_ARGV: readonly string[] = [
  "--env-file-if-exists=.env",
  "--import",
  "vite-plus/register",
  "src/main.ts",
];

/**
 * The selfdev supervisor's loop, kept apart from the process it starts so the restart
 * decision is testable without spawning a real host.
 *
 * The supervisor is external to the host on purpose: the host that reloads cannot
 * respawn itself, and a child that owns the data-directory lock must be gone before the
 * successor opens the same store. One child at a time, one decision per exit.
 */

/** The default grace a stop-requested host gets before the supervisor kills it outright. */
const STOP_GRACE_MS = 5_000;

/** How a host process ended. */
export interface HostProcessExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  /** The spawn itself failed, so no host ever ran. */
  readonly spawnFailed?: boolean;
}

/** The one handle the loop needs from a spawned host. */
export interface HostChild {
  /** Ask the host to stop. A graceful stop is the normal close path. */
  kill(signal: NodeJS.Signals): boolean;
  /** Settles once the process is gone. */
  readonly exited: Promise<HostProcessExit>;
}

/** What the supervisor does after one host exit. */
export type SupervisorAction = "respawn" | "exit";

/**
 * A reload exit asks for a successor; an operator stop is a stop; a failed spawn and any
 * other exit are the host's own end, and the supervisor goes with them rather than
 * looping a crash.
 */
export function supervisorAction(exit: HostProcessExit, stopping: boolean): SupervisorAction {
  if (exit.spawnFailed === true || stopping) return "exit";
  return exit.code === HOST_RELOAD_EXIT_CODE ? "respawn" : "exit";
}

export interface SupervisorOptions {
  /** Start one host instance. Called fresh for every start and restart. */
  readonly spawnHost: () => HostChild;
  /** Aborted by the operator's SIGINT/SIGTERM; the loop then stops the child and ends. */
  readonly signal: AbortSignal;
  /** Supervisor progress lines (stderr in the entry). */
  readonly report: (line: string) => void;
  /** Grace before a stop-requested host is killed outright. Defaults to five seconds. */
  readonly stopGraceMs?: number;
}

/**
 * Run hosts until an operator stop or a non-reload exit. Returns the process exit code
 * the entry sets: `0` for a stop, the child's own code otherwise, `1` for an unknown
 * child end.
 */
export async function runSupervisor(options: SupervisorOptions): Promise<number> {
  let reloads = 0;
  for (;;) {
    if (options.signal.aborted) return 0;
    const child = options.spawnHost();
    const graceMs = options.stopGraceMs ?? STOP_GRACE_MS;
    let escalation: NodeJS.Timeout | undefined;
    const stop = (): void => {
      child.kill("SIGTERM");
      // A host that ignores SIGTERM must not park the supervisor forever: after the
      // grace, kill it outright. The loop still waits for the child's exit either way.
      escalation = setTimeout(() => {
        options.report(`host did not stop within ${String(graceMs)} ms; killing it`);
        child.kill("SIGKILL");
      }, graceMs);
      escalation.unref();
    };
    options.signal.addEventListener("abort", stop, { once: true });
    // An abort that landed between the loop's check and the listener registration still
    // stops this child: the listener is not called for an already-aborted signal.
    if (options.signal.aborted) stop();
    const exit = await child.exited;
    options.signal.removeEventListener("abort", stop);
    if (escalation !== undefined) clearTimeout(escalation);
    if (exit.spawnFailed === true) {
      options.report("host did not start; the supervisor stops");
      return 1;
    }
    if (supervisorAction(exit, options.signal.aborted) === "exit") {
      if (options.signal.aborted) return 0;
      options.report(`host exited (${describeExit(exit)}); the supervisor stops`);
      return exit.code ?? 1;
    }
    reloads += 1;
    options.report(`host requested a reload; respawning (reload ${String(reloads)})`);
  }
}

/** The exit facts in one phrase, for the supervisor's log line. */
export function describeExit(exit: HostProcessExit): string {
  if (exit.signal !== null) return `signal ${exit.signal}`;
  return `code ${exit.code === null ? "unknown" : String(exit.code)}`;
}
