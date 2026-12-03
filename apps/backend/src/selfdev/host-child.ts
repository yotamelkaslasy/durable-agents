import { spawn } from "node:child_process";
import { errorMessage } from "@durable-agents/shared";
import { SELFDEV_ENV } from "../reload.js";
import { SELFDEV_HOST_ARGV, type HostChild, type HostProcessExit } from "./supervisor.js";

/**
 * One backend child for the selfdev supervisor: the ordinary `src/main.ts` start under
 * `vite-plus/register`, plus the environment marker that installs the `reload_host` tool. Kept apart
 * from the entry so the argv and the marker are testable without starting a host.
 */

/** The child's environment: the supervisor's own, with the reload marker forced on. */
export function hostChildEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, [SELFDEV_ENV]: "1" };
}

export interface HostChildOptions {
  /** The backend package directory; the child's cwd and the argv's `.env` resolve here. */
  readonly backendDir: string;
  /** The environment to inherit. The marker is added, never taken from this value. */
  readonly env: NodeJS.ProcessEnv;
  /** Reports a spawn failure. */
  readonly report: (line: string) => void;
}

export function spawnHostChild(options: HostChildOptions): HostChild {
  const child = spawn(process.execPath, [...SELFDEV_HOST_ARGV], {
    cwd: options.backendDir,
    stdio: "inherit",
    env: hostChildEnv(options.env),
  });
  const exited = new Promise<HostProcessExit>((resolve) => {
    child.once("error", (error) => {
      options.report(`host did not start: ${errorMessage(error)}`);
      resolve({ code: null, signal: null, spawnFailed: true });
    });
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  return { kill: (signal) => child.kill(signal), exited };
}
