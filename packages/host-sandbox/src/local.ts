/**
 * The local sandbox provider: this host's implementation of the {@link SandboxProvider}
 * seam. It selects the platform runner chain, functionally probes candidates once, and
 * reports each wrap's enforcement and stderr classification facts. Missing or unusable
 * confinement fails closed rather than returning the original argv.
 *
 * Port of upstream's `packages/sandbox/sandbox-local/src/index.ts`.
 * The runner vocabulary, the bwrap and Seatbelt
 * wrappings, the denial dialects and the runner-failure rules are upstream's. Named deviations:
 *
 * - One local package, not upstream's Cordis provider (deviation 1): a factory returns the seam
 *   object; there is no service registration and no config catalog.
 * - Linux is bwrap only (deviation 2): no Landlock rung (it needs a native launcher
 *   dependency), no Windows ACL runner. A platform with no chain fails closed.
 * - The Linux sole candidate is still functionally probed once and cached (deviation 3):
 *   Upstream selects a sole candidate unprobed; here a host without usable bubblewrap gets the
 *   clear `SANDBOX_UNAVAILABLE` at the first command instead of a per-command runner
 *   failure.
 * - The operator's `runnerCommand` override is upstream shape and asserts `full` enforcement
 *   without a probe (deviation 10: a seam, not a dependency).
 * - The functional probe drops the launching process's loader-injection variables
 *   (deviation 13): hygiene for the probe's own verdict. A task tracer that re-injects
 *   itself at `exec` cannot be scrubbed this way, so the workspace root keeps its scripts
 *   untraced (`run.cache` in `vite.config.ts`) and the app never inherits one.
 *
 * The probe hooks and the platform/chain overrides exist so tests run without bwrap.
 *
 * @module @durable-agents/host-sandbox/local
 */

import { spawnSync } from "node:child_process";
import { bwrapProfileArgs, seatbeltProfileArgs } from "./profiles.js";
import { canonicalPath } from "./roots.js";
import {
  SandboxUnavailableError,
  type ConfinedArgv,
  type RunnerFailureRule,
  type SandboxEnforcement,
  type SandboxPolicy,
  type SandboxProbe,
  type SandboxProvider,
  type SandboxRunnerName,
} from "./types.js";

/** Default bound for one functional probe; zero would mean unbounded to Node. */
const DEFAULT_PROBE_TIMEOUT_MS = 5_000;

/**
 * The most stderr one probe retains. A probe is a functional check, not a command
 * transcript: the first line names the failure, and a runner that floods stderr must
 * not make the provider hold the flood. `spawnSync` fails the probe with ENOBUFS when
 * the bound is hit, which still reports a diagnostic.
 */
const PROBE_STDERR_MAX_BYTES = 64 * 1024;

/** The first diagnostic a failed functional probe offers, or undefined when it printed nothing. */
function probeDiagnostic(
  stderr: string | Buffer | null | undefined,
  error: Error | undefined,
  signal: NodeJS.Signals | null,
  status: number | null,
): string | undefined {
  const text = typeof stderr === "string" ? stderr : stderr?.toString("utf8");
  const firstLine = text
    ?.split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (firstLine !== undefined) return firstLine;
  if (error !== undefined) return error.message;
  if (signal !== null) return `runner terminated by signal ${signal}`;
  if (status !== null) return `runner exited with status ${String(status)}`;
  return undefined;
}

/** Test and operator hooks for the local provider (see the named deviations in the module doc). */
export interface LocalSandboxOptions {
  /** Replaces `process.platform` for chain selection (exercise any platform's chain from any host). */
  readonly platform?: NodeJS.Platform;
  /** Replaces the platform's chain wholesale; the walk mechanics are the same. */
  readonly chain?: readonly SandboxRunnerName[];
  /** Replaces the functional probes so no runner binary is needed. */
  readonly probes?: {
    /** Replaces the `bwrap` functional probe. */
    readonly bwrap?: () => boolean;
    /** Replaces the `sandbox-exec` functional probe (receives the executable the wrap would use). */
    readonly seatbelt?: (exec: string) => boolean;
  };
  /** The `bwrap` program plus any leading arguments; default `["bwrap"]`. */
  readonly bwrapCommand?: readonly string[];
  /** The `sandbox-exec` executable to probe and wrap with; default `"sandbox-exec"`. */
  readonly seatbeltExec?: string;
  /** Positive bound for each functional probe; default 5000. */
  readonly probeTimeoutMs?: number;
  /** Operator runner override: bwrap-shaped profile arguments are appended. Asserts `full`. */
  readonly runnerCommand?: readonly string[];
  /** The configured runner's own failure dialect; required and non-empty with `runnerCommand`. */
  readonly runnerFailureSignatures?: readonly string[];
}

/** The per-platform runner chain: selection is BY PLATFORM first, probes second. */
const PLATFORM_CHAINS: Readonly<Record<string, readonly SandboxRunnerName[]>> = {
  linux: ["bwrap"],
  darwin: ["seatbelt"],
};

/** A runner a platform chain can select; `runner-command` is the operator override path. */
type PlatformRunner = Exclude<SandboxRunnerName, "runner-command">;

/** The cached chain verdict: a usable platform runner, or why none is usable. */
type PlatformProbe =
  | {
      readonly usable: true;
      readonly runner: PlatformRunner;
      readonly enforcement: SandboxEnforcement;
    }
  | { readonly usable: false; readonly reason: string };

/** One functional probe's verdict plus the runner's own first diagnostic line when it failed. */
type ProbeOutcome =
  | { readonly usable: true }
  | { readonly usable: false; readonly detail?: string };

/** The operator override's verdict: asserted full, never probed. */
const RUNNER_COMMAND_PROBE: SandboxProbe = {
  usable: true,
  runner: "runner-command",
  enforcement: "full",
};

/** The denial dialect each runner's kernel speaks, carried on every wrap. */
const DENIAL_SIGNATURES = {
  bwrap: ["read-only file system"],
  seatbelt: ["operation not permitted"],
  "runner-command": ["read-only file system", "permission denied"],
} as const satisfies Record<SandboxRunnerName, readonly string[]>;

/**
 * Runner-owned fatal diagnostics. Bubblewrap's current fatal paths exit 1 but its public
 * contract does not reserve that status; sandbox-exec publishes no launcher-failure status,
 * so both remain signature-only and the consumer requires the matching stderr line.
 */
const RUNNER_FAILURE_RULES = {
  bwrap: [{ fatalSignatures: ["bwrap: "] }],
  seatbelt: [{ fatalSignatures: ["sandbox-exec: "] }],
} as const satisfies Record<PlatformRunner, readonly RunnerFailureRule[]>;

/** The policy a functional probe applies: read-only, so no root is writable. */
const PROBE_POLICY: SandboxPolicy = {
  mode: "read-only",
  workspaceRoot: "/",
  additionalWritableRoots: [],
};

/**
 * Loader-injection variables a launching process adds to every child. The probe spawns the
 * runner from an environment without them, so a launcher's preload cannot decide the probe's
 * verdict by itself. This is hygiene, not the whole boundary: a filesystem tracer that
 * supervises a task tree re-injects itself at `exec` into every descendant, which no spawn
 * environment can prevent. The workspace root therefore keeps scripts untraced (deviation 13,
 * `run.cache` in `vite.config.ts`), so the app's `start`/`dev` never inherit the Vite Task
 * tracer that would abort a traced command inside the read-only probe profile.
 */
const LOADER_INJECTION_ENV = ["LD_PRELOAD", "DYLD_INSERT_LIBRARIES"] as const;

/**
 * The host environment a functional probe spawns the runner with: no loader injection.
 *
 * Exported for its regression test. The test cannot prove the contract by spawning: a
 * caching task runner (Vite+'s `vpr`, which `pnpm verify` uses) re-injects its tracer at
 * `exec` into every child, so a spawned stub observes a preload the probe never passed. The
 * function is the whole contract, and the spawn paths are covered by the other probe tests.
 */
export function probeEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of LOADER_INJECTION_ENV) delete env[name];
  return env;
}

/**
 * A probe bound must be a positive finite number: Node treats `spawnSync({ timeout: 0 })` as
 * NO timeout, so an unvalidated 0 would silently mean "unbounded" — the opposite of what the
 * field promises.
 */
function assertPositiveFinite(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`host-sandbox: ${name} must be a positive finite number`);
  }
}

/** Exhaustiveness guard over a closed union (this package has no utility dependency). */
function assertNever(value: never, label: string): never {
  throw new Error(`unexpected ${label}: ${String(value)}`);
}

/** Whether a chain entry names a platform runner (`runner-command` is not a chain rung). */
function isPlatformRunner(runner: SandboxRunnerName): runner is PlatformRunner {
  return runner === "bwrap" || runner === "seatbelt";
}

/**
 * The local process-sandbox provider. The chain verdict is cached for the provider's
 * lifetime; the one-time probes spawn nothing after the first wrap needs them.
 */
class LocalSandboxProvider implements SandboxProvider {
  private readonly platform: NodeJS.Platform;
  private readonly chain: readonly SandboxRunnerName[] | undefined;
  private readonly probes: LocalSandboxOptions["probes"];
  private readonly bwrapCommand: readonly string[];
  private readonly seatbeltExec: string;
  private readonly probeTimeoutMs: number;
  private readonly runnerCommand: readonly string[] | undefined;
  private readonly runnerFailureSignatures: readonly string[];
  /** Cached chain verdict; undefined until the first probe or confined wrap needs it. */
  private cachedVerdict: PlatformProbe | undefined;

  constructor(options: LocalSandboxOptions) {
    this.platform = options.platform ?? process.platform;
    this.chain = options.chain;
    this.probes = options.probes;

    const probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    assertPositiveFinite("probeTimeoutMs", probeTimeoutMs);
    this.probeTimeoutMs = probeTimeoutMs;

    const bwrapCommand = options.bwrapCommand ?? ["bwrap"];
    if (bwrapCommand.length === 0 || bwrapCommand.some((entry) => entry.length === 0)) {
      throw new Error("host-sandbox: bwrapCommand must be a non-empty program plus arguments");
    }
    this.bwrapCommand = [...bwrapCommand];

    const seatbeltExec = options.seatbeltExec ?? "sandbox-exec";
    if (seatbeltExec.length === 0) {
      throw new Error("host-sandbox: seatbeltExec must be a non-empty program");
    }
    this.seatbeltExec = seatbeltExec;

    const runnerCommand = options.runnerCommand ?? [];
    const runnerFailureSignatures = options.runnerFailureSignatures ?? [];
    if (runnerCommand.length === 0 && runnerFailureSignatures.length > 0) {
      throw new Error("host-sandbox: runnerFailureSignatures requires runnerCommand");
    }
    if (runnerCommand.length > 0 && runnerFailureSignatures.length === 0) {
      throw new Error(
        "host-sandbox: runnerCommand requires at least one runnerFailureSignatures entry",
      );
    }
    if (runnerCommand.some((entry) => entry.length === 0)) {
      throw new Error("host-sandbox: runnerCommand entries must be non-empty strings");
    }
    if (
      runnerFailureSignatures.some(
        (signature) => signature.trim().length === 0 || /[\r\n]/u.test(signature),
      )
    ) {
      throw new Error(
        "host-sandbox: runnerFailureSignatures entries must be non-empty single-line strings",
      );
    }
    // An empty runnerCommand means "not configured": use the platform chain.
    this.runnerCommand = runnerCommand.length > 0 ? [...runnerCommand] : undefined;
    this.runnerFailureSignatures = [...runnerFailureSignatures];
  }

  /**
   * Wrap `argv` in the selected runner's invocation for `policy` — the configured
   * `runnerCommand` when present (the operator's assertion, no probe), else the platform
   * chain's runner speaking its own profile dialect.
   * @param argv - the exact argv the caller is about to spawn.
   * @param policy - the file-effect policy this execution runs under.
   * @param signal - cancellation before policy resolution or the runner walk.
   * @returns the wrapped argv plus the selected runner's enforcement completeness, denial
   *   signatures and structured runner-failure rules; throws the fail-closed
   *   `SANDBOX_UNAVAILABLE` error when the platform has no usable runner.
   */
  async confine(
    argv: readonly string[],
    policy: SandboxPolicy,
    signal?: AbortSignal,
  ): Promise<ConfinedArgv> {
    signal?.throwIfAborted();
    // Providers resolve filesystem identity on this host: canonicalize the root once, so the
    // bwrap bind and the Seatbelt subpath name the directory the kernel compares.
    const confinedPolicy: SandboxPolicy = {
      mode: policy.mode,
      workspaceRoot: canonicalPath(policy.workspaceRoot),
      additionalWritableRoots: policy.additionalWritableRoots.map(canonicalPath),
    };
    if (this.runnerCommand !== undefined) {
      return {
        argv: [...this.runnerCommand, ...bwrapProfileArgs(confinedPolicy), "--", ...argv],
        enforcement: "full",
        denialSignatures: DENIAL_SIGNATURES["runner-command"],
        runnerFailureRules: [{ fatalSignatures: this.runnerFailureSignatures }],
      };
    }
    const verdict = this.platformVerdict();
    if (!verdict.usable) throw new SandboxUnavailableError(policy.mode, verdict.reason);
    return {
      argv: [...this.runnerArgv(verdict.runner, confinedPolicy), "--", ...argv],
      enforcement: verdict.enforcement,
      denialSignatures: DENIAL_SIGNATURES[verdict.runner],
      runnerFailureRules: RUNNER_FAILURE_RULES[verdict.runner],
    };
  }

  /** The cached chain verdict (functional probe) for diagnostics and tests. */
  probe(): SandboxProbe {
    return this.runnerCommand === undefined ? this.platformVerdict() : RUNNER_COMMAND_PROBE;
  }

  /** The selected rung's runner invocation (program + profile arguments) for one policy. */
  private runnerArgv(runner: PlatformRunner, policy: SandboxPolicy): string[] {
    switch (runner) {
      case "bwrap":
        return [...this.bwrapCommand, ...bwrapProfileArgs(policy)];
      case "seatbelt":
        return [this.seatbeltExec, ...seatbeltProfileArgs(policy)];
      default:
        return assertNever(runner, "runner");
    }
  }

  /** The provider-lifetime platform verdict: one cached chain walk. */
  private platformVerdict(): PlatformProbe {
    this.cachedVerdict ??= this.chainVerdict();
    return this.cachedVerdict;
  }

  /**
   * Walk this platform's chain: each candidate is functionally probed in preference order,
   * the first usable one selected, none usable → `unavailable`. A platform with no chain
   * fails closed without spawning anything. Unlike upstream, a sole candidate is probed too
   * (deviation 3).
   */
  private chainVerdict(): PlatformProbe {
    const configured = this.chain ?? PLATFORM_CHAINS[this.platform] ?? [];
    const chain = configured.filter(isPlatformRunner);
    if (chain.length === 0) {
      return {
        usable: false,
        reason: `no sandbox runner chain is configured for platform "${this.platform}"`,
      };
    }
    const failures: string[] = [];
    for (const runner of chain) {
      const outcome = this.probeRunner(runner);
      if (outcome.usable) return { usable: true, runner, enforcement: "full" };
      // The runner's own first stderr line follows the verdict: "bwrap probe failed" alone
      // cannot distinguish a missing binary, a missing user namespace, or a traced command.
      failures.push(
        outcome.detail === undefined
          ? `${runner} probe failed`
          : `${runner} probe failed: ${outcome.detail}`,
      );
    }
    return {
      usable: false,
      reason: `no usable sandbox runner on platform "${this.platform}" (${failures.join("; ")})`,
    };
  }

  /** One rung's functional probe (each at most once, via the cached chain walk). */
  private probeRunner(runner: PlatformRunner): ProbeOutcome {
    switch (runner) {
      case "bwrap": {
        const probe = this.probes?.bwrap;
        return probe === undefined
          ? this.defaultProbeBwrap()
          : probe()
            ? { usable: true }
            : { usable: false };
      }
      case "seatbelt": {
        const probe = this.probes?.seatbelt;
        return probe === undefined
          ? this.defaultProbeSeatbelt()
          : probe(this.seatbeltExec)
            ? { usable: true }
            : { usable: false };
      }
      default:
        return assertNever(runner, "runner");
    }
  }

  /**
   * Probe whether bubblewrap can create the read-only profile around `true`; the provider
   * caches the bounded result. Stderr is captured only for a failure's first line.
   */
  private defaultProbeBwrap(): ProbeOutcome {
    const [program, ...prefix] = this.bwrapCommand;
    if (program === undefined) return { usable: false };
    const probe = spawnSync(program, [...prefix, ...bwrapProfileArgs(PROBE_POLICY), "--", "true"], {
      timeout: this.probeTimeoutMs,
      stdio: ["ignore", "ignore", "pipe"],
      encoding: "utf8",
      maxBuffer: PROBE_STDERR_MAX_BYTES,
      env: probeEnvironment(),
    });
    if (probe.status === 0) return { usable: true };
    const detail = probeDiagnostic(
      probe.stderr,
      probe.error ?? undefined,
      probe.signal,
      probe.status,
    );
    return { usable: false, ...(detail === undefined ? {} : { detail }) };
  }

  /**
   * Functional Seatbelt probe: apply the real `read-only` profile through
   * `sandbox-exec -p` and run `true` under it — exit 0 means the kernel accepted and
   * enforced the profile. A failure keeps the runner's first stderr line.
   */
  private defaultProbeSeatbelt(): ProbeOutcome {
    const probe = spawnSync(
      this.seatbeltExec,
      [...seatbeltProfileArgs(PROBE_POLICY), "--", "true"],
      {
        timeout: this.probeTimeoutMs,
        stdio: ["ignore", "ignore", "pipe"],
        encoding: "utf8",
        maxBuffer: PROBE_STDERR_MAX_BYTES,
        env: probeEnvironment(),
      },
    );
    if (probe.status === 0) return { usable: true };
    const detail = probeDiagnostic(
      probe.stderr,
      probe.error ?? undefined,
      probe.signal,
      probe.status,
    );
    return { usable: false, ...(detail === undefined ? {} : { detail }) };
  }
}

/**
 * Build the local provider. The construction-time validation fails loud on a malformed
 * runner configuration (the `SANDBOX_UNAVAILABLE` fail-closed path is runtime, not
 * configuration).
 * @param options - optional platform/chain/probe overrides for tests and the operator runner.
 * @returns the provider the host composes and the jail wraps `exec` through.
 */
export function createLocalSandboxProvider(options: LocalSandboxOptions = {}): SandboxProvider {
  return new LocalSandboxProvider(options);
}
