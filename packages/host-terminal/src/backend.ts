/**
 * The local PTY backend: one sandboxed interactive bash per session, started from the
 * host's confinement policy, with upstream's controlled prompt and startup readiness.
 *
 * Port of upstream's `packages/terminal/terminal-bash/src/index.ts`.
 * Named local adaptations:
 *
 * - The backend is a plain object factory, not a Cordis plugin: the composition root
 *   constructs it, registers its type and owns its disposer.
 * - Confinement reuses the host's sandbox seam directly (decision D2=A): the spawn
 *   resolves `resolveSandboxPolicy` once from the live deployment default and the
 *   session cwd, and a confined mode must produce enforcing argv from the provider —
 *   this backend never runs a shell unconfined as a fallback. The host's safe shell
 *   environment allowlist is supplied by the composition, so this package does not
 *   own a second environment policy.
 * - Spawn-time only: the confinement mode is the process boundary for the terminal's
 *   life. There is no per-command escalation inside a terminal (upstream behavior); the
 *   terminal is a second exec path that bypasses the file tools' fences, and the
 *   owning Agent Note records that deviation.
 * - bash only, no pwsh dialect, no Windows.
 *
 * @module @durable-agents/host-terminal/backend
 */

import { isAbsolute } from "node:path";
import type { SandboxMode } from "@durable-agents/contracts";
import { resolveSandboxPolicy, type SandboxProvider } from "@durable-agents/host-sandbox";
import {
  resolvePtyConfig,
  validatePtyConfig,
  type PtyConfig,
  type PtyConfigInput,
} from "./config.js";
import { LocalPtyProcess, type PtyAllocation } from "./process.js";
import { createProcessInspector, type ProcessInspector } from "./process-inspector.js";
import { CONTROLLED_PROMPT, PROMPT_MARKER_PREFIX } from "./sanitize.js";
import { LocalPtySession } from "./session.js";
import {
  TerminalBackendCleanupError,
  type TerminalBackend,
  type TerminalBackendSession,
  type TerminalBackendSpawnSpec,
} from "./types.js";

/** The platforms this backend supports. A terminal on another platform fails at use. */
export const LOCAL_PTY_PLATFORMS = ["linux", "darwin"] as const;

/** One supported local terminal platform. */
export type LocalPtyPlatform = (typeof LOCAL_PTY_PLATFORMS)[number];

/**
 * Whether this host can allocate a local PTY.
 * @param platform - the target platform; defaults to the running one.
 * @returns True on Linux and macOS.
 */
export function supportsLocalPty(
  platform: NodeJS.Platform = process.platform,
): platform is LocalPtyPlatform {
  return (LOCAL_PTY_PLATFORMS as readonly string[]).includes(platform);
}

/** The host's shell-confinement inputs for the backend. */
export interface LocalPtySandboxOptions {
  /** The host's one sandbox provider; a confined mode must get enforcing argv from it. */
  readonly provider: SandboxProvider;
  /** The live deployment default mode (`settings.sandbox.defaultMode`), read at spawn. */
  readonly defaultMode: () => SandboxMode;
  /** The live standing extra writable roots, read at spawn. */
  readonly additionalWritableRoots: () => readonly string[];
}

/** Local backend construction options. */
export interface LocalPtyBackendOptions {
  /** The host's sandbox seam. */
  readonly sandbox: LocalPtySandboxOptions;
  /**
   * The host's safe shell environment allowlist. The backend layers its terminal
   * overrides after it, so no ambient credential reaches the shell through this path.
   */
  readonly environment: (extra: Readonly<Record<string, string>>) => Record<string, string>;
  /**
   * Partial configuration; defaults are upstream's readiness contract. A function is a live
   * settings reader: it is resolved and validated again at every spawn, so a Settings save
   * reaches the next session (the scrollback buffer and the send bound are per session).
   */
  readonly config?: PtyConfigInput | (() => PtyConfigInput);
  /** The target platform; defaults to the running one. */
  readonly platform?: NodeJS.Platform;
  /** Test seam: the PTY allocation (default node-pty). */
  readonly allocation?: PtyAllocation;
  /** Test seam: the process inspector (default derived from the platform). */
  readonly inspector?: ProcessInspector;
}

/** The terminal-specific environment layered after the host's allowlist. */
function terminalEnvironment(): Readonly<Record<string, string>> {
  // The upstream child environment, minus its identity variables: the marker and prompt
  // keep the readiness contract, and the pager overrides keep an interactive child from
  // swallowing retained output.
  return {
    TERM: "dumb",
    PAGER: "cat",
    GIT_PAGER: "cat",
    PS1: CONTROLLED_PROMPT,
    // Re-asserting PS1 after the marker keeps prompt readiness working when a command
    // overwrote the shell variable: bash runs PROMPT_COMMAND before rendering each
    // prompt, so an override never survives to the next prompt.
    PROMPT_COMMAND: `printf "\\033]${PROMPT_MARKER_PREFIX}%s\\007" "$?"; PS1='${CONTROLLED_PROMPT}'`,
    BASH_SILENCE_DEPRECATION_WARNING: "1",
  };
}

/**
 * Reject a failed startup only after its unpublished resources reach quiescence.
 * @param error - the original failure or cancellation.
 * @param cleanup - the close to run before rethrowing.
 * @returns Never; rethrows the original failure or a cleanup aggregate.
 */
async function rejectAfterStartupCleanup(
  error: unknown,
  cleanup: () => Promise<void>,
): Promise<never> {
  try {
    await cleanup();
  } catch (cleanupError: unknown) {
    throw new TerminalBackendCleanupError(error, cleanupError);
  }
  throw error;
}

/** The local interactive-shell PTY backend. */
export class LocalPtyBackend implements TerminalBackend {
  /** The backend registry type. */
  readonly type: string;

  private readonly configInput: PtyConfigInput | (() => PtyConfigInput);
  private readonly platform: NodeJS.Platform;

  constructor(private readonly options: LocalPtyBackendOptions) {
    this.platform = options.platform ?? process.platform;
    if (!supportsLocalPty(this.platform)) {
      throw new Error(
        `the local PTY backend does not support platform "${this.platform}"; persistent terminals are Linux/macOS only`,
      );
    }
    this.configInput = options.config ?? {};
    // The constructor still resolves and validates once: an invalid initial
    // configuration fails at open, and the backend type a registry selects is known
    // before the first spawn. The spawn below resolves the live reader again.
    this.type = this.resolveConfig().backendType;
  }

  /**
   * Resolve the current configuration. A fixed input is the same value on every spawn; a
   * live reader is asked again, so a validated Settings save reaches this spawn.
   * @returns The resolved and validated configuration.
   * @throws naming the field at fault when the live value is invalid.
   */
  private resolveConfig(): PtyConfig {
    const input = typeof this.configInput === "function" ? this.configInput() : this.configInput;
    const config = resolvePtyConfig(input);
    validatePtyConfig(config);
    return config;
  }

  async spawn(spec: TerminalBackendSpawnSpec): Promise<TerminalBackendSession> {
    spec.signal?.throwIfAborted();
    // Per spawn, never construction: the scrollback buffer and the send bound are
    // created with the session, so a Settings save must reach the next one.
    const config = this.resolveConfig();
    const cwd = spec.cwd;
    if (cwd === undefined || !isAbsolute(cwd)) {
      throw new Error(
        `terminal spawn requires an absolute cwd for session "${spec.sessionId}" (got ${JSON.stringify(cwd)})`,
      );
    }
    const policy = resolveSandboxPolicy({
      defaultMode: this.options.sandbox.defaultMode(),
      workspaceRoot: cwd,
      additionalWritableRoots: this.options.sandbox.additionalWritableRoots(),
    });
    const argv = [config.shellPath, ...config.shellArgs];
    let spawnArgv: readonly string[] = argv;
    if (policy.mode !== "danger-full-access") {
      // Re-state the discriminant in the policy argument: an object spread does not
      // preserve the narrowed union.
      const confined = await this.options.sandbox.provider.confine(
        argv,
        {
          mode: policy.mode,
          workspaceRoot: policy.workspaceRoot,
          additionalWritableRoots: policy.additionalWritableRoots,
        },
        spec.signal,
      );
      spawnArgv = confined.argv;
    }
    spec.signal?.throwIfAborted();
    if (spawnArgv[0] === undefined) {
      throw new Error("terminal: the sandbox provider returned empty argv");
    }
    const env = this.options.environment(terminalEnvironment());
    const inspector = this.options.inspector ?? createProcessInspector(this.platform);
    const processHandle = new LocalPtyProcess(
      {
        argv: spawnArgv,
        cwd,
        env,
        cols: config.cols,
        rows: config.rows,
        terminalType: "dumb",
        graceMs: config.disposeGraceMs,
        platform: this.platform,
        inspector,
      },
      this.options.allocation,
    );
    let session: LocalPtySession;
    try {
      session = new LocalPtySession(processHandle, config);
    } catch (error: unknown) {
      return rejectAfterStartupCleanup(error, () => processHandle.terminate());
    }
    try {
      await session.initialize(spec.signal);
      return session;
    } catch (error: unknown) {
      return rejectAfterStartupCleanup(error, () => session.close("PTY startup failed"));
    }
  }
}

/**
 * Create the local PTY backend.
 * @param options - sandbox seam, environment allowlist and optional overrides.
 * @returns The backend, ready to register on a terminal service.
 * @throws on an unsupported platform or an invalid configuration.
 */
export function createLocalPtyBackend(options: LocalPtyBackendOptions): LocalPtyBackend {
  return new LocalPtyBackend(options);
}
