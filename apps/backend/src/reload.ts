import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { errorMessage } from "@durable-agents/shared";
import type { HostReloadPort, HostReloadValidation } from "@durable-agents/host-tools";

/**
 * The app's half of the selfdev reload capability.
 *
 * `selfdev.ts` supervises the backend and sets {@link SELFDEV_ENV} on its child. A host
 * opened in that mode receives a {@link HostReloadPort}: `validate` runs this package's
 * own typecheck against the working tree, and `apply` resolves the promise `main.ts`
 * races against its stop signals. `main.ts` then exits with
 * {@link HOST_RELOAD_EXIT_CODE} and the supervisor respawns the host; the durable run
 * the close interrupted resumes on the new process.
 *
 * Nothing here opens files or reads a session: the gate is one `tsc` run, and the
 * restart is the ordinary shutdown path.
 */

/** The exit code that asks the selfdev supervisor to respawn this host. */
export const HOST_RELOAD_EXIT_CODE = 75;

/** The environment marker the supervisor sets on its child; the reload tool exists only under it. */
export const SELFDEV_ENV = "DURABLE_AGENTS_SELFDEV";

/** Whether this process was started by the selfdev supervisor. */
export function isSelfdev(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env[SELFDEV_ENV] === "1";
}

/** The backend package root: `src/reload.ts` lives one directory below it. */
const BACKEND_DIR = fileURLToPath(new URL("..", import.meta.url));

/** The gate's time budget. A hung compiler must fail the tool, not park the round. */
const TYPECHECK_TIMEOUT_MS = 180_000;

/** The diagnostics returned to the model are bounded here; the result boundary re-bounds too. */
const DIAGNOSTICS_MAX_CHARS = 64 * 1024;

/** The one `tsc` this gate runs: the package's own compiler, never a global one. */
function tscEntry(): string {
  const require = createRequire(import.meta.url);
  // `typescript`'s exports map has no `./bin/tsc` subpath, so resolve the package
  // manifest and reach the known bin path beside it.
  return join(dirname(require.resolve("typescript/package.json")), "bin", "tsc");
}

export interface TypecheckOptions {
  /** The directory `-p` resolves in. Defaults to the backend package root. */
  readonly directory?: string;
  /** The project file passed to `-p`. Defaults to `tsconfig.json`. */
  readonly tsconfig?: string;
}

/**
 * The gate: `tsc --noEmit` over the backend's program, which also typechecks every
 * workspace source it imports. A non-zero exit is a failed validation carrying the
 * compiler output, never a thrown error: the model fixes it and calls again.
 */
export async function runBackendTypecheck(
  options: TypecheckOptions = {},
): Promise<HostReloadValidation> {
  const directory = options.directory ?? BACKEND_DIR;
  const tsconfig = options.tsconfig ?? "tsconfig.json";
  let child: ChildProcess;
  try {
    // `--pretty false`: the compiler's terminal colors are noise in a tool result.
    child = spawn(process.execPath, [tscEntry(), "-p", tsconfig, "--noEmit", "--pretty", "false"], {
      cwd: directory,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
  } catch (error: unknown) {
    return { ok: false, diagnostics: `could not start the typecheck: ${errorMessage(error)}` };
  }
  let output = "";
  const collect = (chunk: Buffer): void => {
    if (output.length >= DIAGNOSTICS_MAX_CHARS) return;
    output += chunk.toString("utf8").slice(0, DIAGNOSTICS_MAX_CHARS - output.length);
  };
  child.stdout?.on("data", collect);
  child.stderr?.on("data", collect);
  let timedOut = false;
  let killTimer: NodeJS.Timeout | undefined;
  const timer = setTimeout(() => {
    timedOut = true;
    // The Node floor has `process.execve`, so TypeScript's launcher replaces itself with
    // the native compiler and SIGTERM reaches it; the SIGKILL is the fallback for a
    // launcher that stays in between and would otherwise park the tool round.
    child.kill("SIGTERM");
    killTimer = setTimeout(() => {
      child.kill("SIGKILL");
    }, 5_000);
    killTimer.unref();
  }, TYPECHECK_TIMEOUT_MS);
  let exit: { readonly code: number | null; readonly signal: NodeJS.Signals | null };
  try {
    exit = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code, signal) => resolve({ code, signal }));
    });
  } catch (error: unknown) {
    clearTimeout(timer);
    if (killTimer !== undefined) clearTimeout(killTimer);
    return { ok: false, diagnostics: `the typecheck did not run: ${errorMessage(error)}` };
  }
  clearTimeout(timer);
  if (killTimer !== undefined) clearTimeout(killTimer);
  if (timedOut) {
    return {
      ok: false,
      diagnostics: `the typecheck timed out after ${TYPECHECK_TIMEOUT_MS} ms`,
    };
  }
  if (exit.code === 0) return { ok: true };
  const diagnostics = output.trim();
  return {
    ok: false,
    diagnostics:
      diagnostics === ""
        ? `the typecheck exited ${exit.signal === null ? `with code ${String(exit.code)}` : `on ${exit.signal}`}`
        : diagnostics,
  };
}

/** The gate's concurrent calls share one run: two model calls must not start two compilers. */
let inFlight: Promise<HostReloadValidation> | undefined;

function validatedBackend(): Promise<HostReloadValidation> {
  inFlight ??= runBackendTypecheck().finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}

export interface ReloadPortOptions {
  /** The environment to test for the supervisor marker. Defaults to this process's. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Resolves the promise `main.ts` races: the host restarts and the supervisor respawns. */
  readonly onApplied: () => void;
  /** The validation gate. Defaults to {@link validatedBackend}; tests inject one. */
  readonly validate?: () => Promise<HostReloadValidation>;
}

/**
 * The host's reload seam, or `undefined` when this process is not supervised. Returning
 * `undefined` is what keeps `reload_host` out of every ordinary host's tool offer.
 */
export function createReloadPort(options: ReloadPortOptions): HostReloadPort | undefined {
  if (!isSelfdev(options.env ?? process.env)) return undefined;
  const validate = options.validate ?? validatedBackend;
  return { validate, apply: options.onApplied };
}
