/**
 * Validated configuration for the local PTY backend.
 *
 * Port of upstream's `packages/terminal/terminal-bash/src/config.ts`
 * minus the pwsh dialect and the
 * Schemastery decoration: this repo validates at the host settings boundary, so the
 * backend takes a plain partial config and resolves defaults here.
 *
 * The timing fields are the documented readiness contract, not tunables with free
 * range: `validatePtyConfig` rejects a bound that cannot contain one poll, because
 * such a value can never change an outcome.
 *
 * @module @durable-agents/host-terminal/config
 */

/** One supported interactive shell dialect. This release is bash only. */
export type ShellDialect = "bash";

/** The backend registry type a spawn selects; upstream's default for its shell backend. */
export const DEFAULT_BACKEND_TYPE = "shell";

/** Bash dialect default executable. */
export const DEFAULT_SHELL_PATH = "/bin/bash";

/** Bash dialect default arguments: interactive, profile-free. */
export const DEFAULT_SHELL_ARGS = ["--noprofile", "--norc", "-i"] as const;

/** The backend configuration before resolution. */
export interface PtyConfigInput {
  /** Backend registry type (default: `shell`). */
  readonly backendType?: string;
  /** Interactive shell executable (default: `/bin/bash`). */
  readonly shellPath?: string;
  /** Shell arguments (default: bash `--noprofile --norc -i`). */
  readonly shellArgs?: readonly string[];
  /** Terminal rows. */
  readonly rows?: number;
  /** Terminal columns. */
  readonly cols?: number;
  /** Maximum retained logical lines. */
  readonly scrollbackLines?: number;
  /** Maximum retained UTF-8 bytes. */
  readonly scrollbackMaxBytes?: number;
  /** Maximum bytes returned by one read or settled viewport. */
  readonly maxReadBytes?: number;
  /** Readiness polling interval. */
  readonly pollIntervalMs?: number;
  /** Delay before the Linux exact syscall probes. */
  readonly exactProbeAfterMs?: number;
  /** Silence duration that yields `inferred_idle`. */
  readonly idleSilenceMs?: number;
  /**
   * Extra wait beyond `idleSilenceMs`, once a prompt marker was seen, for the shell to
   * regain the foreground before `inferred_idle` settles; at least one poll.
   */
  readonly handoffGraceMs?: number;
  /**
   * Extra wait beyond `idleSilenceMs` and `handoffGraceMs`, once a prompt marker was
   * seen but its printable tail has not arrived, before `inferred_idle` settles. Zero
   * keeps the bound at `idleSilenceMs + handoffGraceMs`.
   */
  readonly promptTailGraceMs?: number;
  /** Absolute bound for one send and the complete startup sequence. */
  readonly timeoutMs?: number;
  /** Grace before teardown escalates to `SIGKILL`. */
  readonly disposeGraceMs?: number;
}

/** The configuration after defaults are resolved. */
export interface PtyConfig {
  readonly backendType: string;
  readonly shellDialect: ShellDialect;
  readonly shellPath: string;
  readonly shellArgs: readonly string[];
  readonly rows: number;
  readonly cols: number;
  readonly scrollbackLines: number;
  readonly scrollbackMaxBytes: number;
  readonly maxReadBytes: number;
  readonly pollIntervalMs: number;
  readonly exactProbeAfterMs: number;
  readonly idleSilenceMs: number;
  readonly handoffGraceMs: number;
  readonly promptTailGraceMs: number;
  readonly timeoutMs: number;
  readonly disposeGraceMs: number;
}

/** Every default is upstream's, so the readiness contract starts from the reference. */
export const DEFAULT_PTY_CONFIG: PtyConfig = {
  backendType: DEFAULT_BACKEND_TYPE,
  shellDialect: "bash",
  shellPath: DEFAULT_SHELL_PATH,
  shellArgs: DEFAULT_SHELL_ARGS,
  rows: 40,
  cols: 160,
  scrollbackLines: 10_000,
  scrollbackMaxBytes: 4 * 1024 * 1024,
  maxReadBytes: 256 * 1024,
  pollIntervalMs: 50,
  exactProbeAfterMs: 150,
  idleSilenceMs: 3_000,
  handoffGraceMs: 500,
  promptTailGraceMs: 0,
  timeoutMs: 30_000,
  disposeGraceMs: 3_000,
};

/**
 * Resolve one configuration: an explicit non-empty value wins, an absent or empty one
 * takes the default.
 * @param input - the caller's partial configuration.
 * @returns the fully resolved configuration, not yet validated.
 */
export function resolvePtyConfig(input: PtyConfigInput = {}): PtyConfig {
  const shellPath =
    input.shellPath !== undefined && input.shellPath.length > 0
      ? input.shellPath
      : DEFAULT_PTY_CONFIG.shellPath;
  const shellArgs =
    input.shellArgs !== undefined && input.shellArgs.length > 0
      ? input.shellArgs
      : DEFAULT_PTY_CONFIG.shellArgs;
  return {
    backendType:
      input.backendType !== undefined && input.backendType.length > 0
        ? input.backendType
        : DEFAULT_PTY_CONFIG.backendType,
    shellDialect: "bash",
    shellPath,
    shellArgs,
    rows: input.rows ?? DEFAULT_PTY_CONFIG.rows,
    cols: input.cols ?? DEFAULT_PTY_CONFIG.cols,
    scrollbackLines: input.scrollbackLines ?? DEFAULT_PTY_CONFIG.scrollbackLines,
    scrollbackMaxBytes: input.scrollbackMaxBytes ?? DEFAULT_PTY_CONFIG.scrollbackMaxBytes,
    maxReadBytes: input.maxReadBytes ?? DEFAULT_PTY_CONFIG.maxReadBytes,
    pollIntervalMs: input.pollIntervalMs ?? DEFAULT_PTY_CONFIG.pollIntervalMs,
    exactProbeAfterMs: input.exactProbeAfterMs ?? DEFAULT_PTY_CONFIG.exactProbeAfterMs,
    idleSilenceMs: input.idleSilenceMs ?? DEFAULT_PTY_CONFIG.idleSilenceMs,
    handoffGraceMs: input.handoffGraceMs ?? DEFAULT_PTY_CONFIG.handoffGraceMs,
    promptTailGraceMs: input.promptTailGraceMs ?? DEFAULT_PTY_CONFIG.promptTailGraceMs,
    timeoutMs: input.timeoutMs ?? DEFAULT_PTY_CONFIG.timeoutMs,
    disposeGraceMs: input.disposeGraceMs ?? DEFAULT_PTY_CONFIG.disposeGraceMs,
  };
}

/**
 * Assert every numeric field is a positive safe integer — except
 * `promptTailGraceMs`, whose zero is the documented "no extension" value — and that
 * the bounds compose.
 * @param config - a resolved configuration.
 * @throws naming the field at fault.
 */
export function validatePtyConfig(config: PtyConfig): void {
  for (const [name, value] of Object.entries(config)) {
    if (typeof value !== "number") continue;
    if (name === "promptTailGraceMs") continue;
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`terminal: ${name} must be a positive safe integer (got ${String(value)})`);
    }
  }
  if (!Number.isSafeInteger(config.promptTailGraceMs) || config.promptTailGraceMs < 0) {
    throw new Error(
      `terminal: promptTailGraceMs must be a non-negative safe integer (got ${String(config.promptTailGraceMs)})`,
    );
  }
  if (config.maxReadBytes > config.scrollbackMaxBytes) {
    throw new Error("terminal: maxReadBytes must not exceed scrollbackMaxBytes");
  }
  if (config.handoffGraceMs < config.pollIntervalMs) {
    throw new Error(
      "terminal: handoffGraceMs must be at least pollIntervalMs so one readiness poll runs inside the grace window",
    );
  }
  if (config.promptTailGraceMs !== 0 && config.promptTailGraceMs < config.pollIntervalMs) {
    throw new Error(
      "terminal: promptTailGraceMs must be zero or at least pollIntervalMs so a nonzero tolerance contains one readiness poll",
    );
  }
}
