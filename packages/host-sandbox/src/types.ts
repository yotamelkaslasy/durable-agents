/**
 * The shell-confinement vocabulary: the mode, enforcement and policy types, the per-call
 * wrapped-argv result, the provider seam and its fail-closed error.
 *
 * Port of the upstream sandbox service definition
 * (`packages/sandbox/sandbox/src/index.ts`).
 * The vocabulary is kept; upstream's Cordis
 * `Context`/`Service` plumbing is not — this repo has no service registry, so this one
 * local package owns the seam and its local runner. The modes themselves are
 * `@durable-agents/contracts`' closed `SandboxMode` union, shared with the settings
 * document.
 *
 * @module @durable-agents/host-sandbox/types
 */

import type { SandboxMode } from "@durable-agents/contracts";

/**
 * A confining (non-`danger-full-access`) mode — the modes a {@link SandboxPolicy} can
 * carry. `danger-full-access` widens the shell only (deviation 5); the type keeps it out
 * of every provider call, so no runner ever receives a bypass policy.
 */
export type ConfinedSandboxMode = Exclude<SandboxMode, "danger-full-access">;

/**
 * Enforcement completeness for this host. `partial` means the selected runner cannot
 * govern every promised file effect; callers requiring an absolute boundary must not treat
 * it as `full`. Both local runners expose the whole promised surface by construction, and
 * the operator's `runner-command` override asserts the same.
 */
export type SandboxEnforcement = "full" | "partial";

/**
 * The complete file-effect policy resolved for one capability call. The root is carried
 * even under modes that do not consume it, so callers can resolve policy once before
 * choosing the enforcement path.
 */
export interface SandboxExecutionPolicy {
  /** The file-effect mode this execution runs under. */
  readonly mode: SandboxMode;
  /** The absolute root directory `workspace-write` may write under. */
  readonly workspaceRoot: string;
  /**
   * Standing extra directories `workspace-write` may also write under
   * (`settings.sandbox.additionalWritableRoots`). The settings boundary validated and
   * canonicalized each entry; a consumer that constructs a policy directly (a probe, a
   * test) passes `[]`. Every enforcement dialect derives its grants from these roots
   * beside the workspace root, and `read-only` still grants nothing.
   */
  readonly additionalWritableRoots: readonly string[];
}

/**
 * The policy a provider can actually confine: the {@link SandboxExecutionPolicy} with
 * `danger-full-access` removed from the union. The consumer never calls
 * {@link SandboxProvider.confine} under full access — it runs the delegate unwrapped.
 */
export interface SandboxPolicy extends SandboxExecutionPolicy {
  /** The confining mode this execution runs under. */
  readonly mode: ConfinedSandboxMode;
}

/**
 * Evidence that identifies a sandbox runner failing before it executes the wrapped
 * command. A consumer first applies {@link RunnerFailureRule.allowedExitCodes} when
 * present, removes `informationalLines` by case-insensitive exact line equality, then
 * matches `fatalSignatures` case-insensitively within each remaining stderr line. Exit
 * status alone never proves runner failure.
 */
export interface RunnerFailureRule {
  /** Nonzero process exit codes on which this rule may match; omitted permits any nonzero exit. */
  readonly allowedExitCodes?: readonly number[];
  /** Non-empty substrings identifying a fatal runner diagnostic on one stderr line. */
  readonly fatalSignatures: readonly string[];
  /** Benign stderr lines excluded by exact full-line equality before fatal matching. */
  readonly informationalLines?: readonly string[];
}

/**
 * A {@link SandboxProvider.confine} result: the argv to spawn in place of the caller's
 * own, plus the facts the consumer classifies a settled run with.
 */
export interface ConfinedArgv {
  /** The wrapped argv (runner, profile, separator, then the caller's argv). */
  readonly argv: string[];
  /** How completely the selected runner enforces the policy's file effects. */
  readonly enforcement: SandboxEnforcement;
  /**
   * The selected runner's denial dialect: the case-insensitive stderr substrings a file
   * effect denied by THIS runner produces. A consumer matches against exactly these rather
   * than a cross-runner union — the union claims denials a given runner never produces.
   */
  readonly denialSignatures: readonly string[];
  /**
   * Structured runner-failure evidence rules for the selected runner. A consumer checks a
   * matching fatal stderr line (after informational exclusions) and any rule-specific
   * exit-code gate before denial signatures: runner failure means the command never ran,
   * while a denial means confinement worked and blocked it.
   */
  readonly runnerFailureRules: readonly RunnerFailureRule[];
}

/** Error code for a requested confined mode when no runner is usable; carried to the tool boundary. */
export const SANDBOX_UNAVAILABLE = "SANDBOX_UNAVAILABLE";

/**
 * Thrown when {@link SandboxProvider.confine} cannot enforce the requested mode. A
 * provider never returns the caller's unconfined argv instead.
 */
export class SandboxUnavailableError extends Error {
  /** Stable code callers route on instead of parsing the message. */
  readonly code: typeof SANDBOX_UNAVAILABLE = SANDBOX_UNAVAILABLE;

  constructor(mode: ConfinedSandboxMode, detail?: string) {
    super(
      `sandbox mode "${mode}" is requested but no sandbox runner is usable on this host; ` +
        "refusing to run the command unconfined. Install bubblewrap (Linux) or ensure " +
        "sandbox-exec is usable (macOS) — otherwise switch the sandbox mode to " +
        "danger-full-access." +
        (detail === undefined ? "" : ` Runner failure: ${detail}`),
    );
    this.name = "SandboxUnavailableError";
  }
}

/** Which runner confined a call, as reported by a provider probe. */
export type SandboxRunnerName = "bwrap" | "seatbelt" | "runner-command";

/** The cached chain verdict: a usable runner with its enforcement, or why none is usable. */
export type SandboxProbe =
  | {
      readonly usable: true;
      readonly runner: SandboxRunnerName;
      readonly enforcement: SandboxEnforcement;
    }
  | { readonly usable: false; readonly reason: string };

/**
 * The process-confinement seam: wrap exact subprocess argv under a host-path file policy.
 * {@link SandboxProvider.confine} must return enforcing argv or fail closed; silent
 * unconfined passthrough is forbidden.
 */
export interface SandboxProvider {
  /** Wrap argv for one confined policy; throws SandboxUnavailableError, never returns unconfined argv. */
  confine(
    argv: readonly string[],
    policy: SandboxPolicy,
    signal?: AbortSignal,
  ): Promise<ConfinedArgv>;

  /** The cached chain verdict (functional probe) for diagnostics and tests. */
  probe(): SandboxProbe;
}
