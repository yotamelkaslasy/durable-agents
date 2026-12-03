import { fileURLToPath } from "node:url";
import { errorMessage } from "@durable-agents/shared";
import { spawnHostChild } from "./selfdev/host-child.js";
import { runSupervisor, type HostChild } from "./selfdev/supervisor.js";

/**
 * `pnpm selfdev`: run the backend under a supervisor that owns restarts.
 *
 * The host cannot respawn itself — the process that reloads its own code is the process
 * the reload ends — and the data-directory lock must be released before a successor
 * opens the same store. This entry starts one backend, waits for it to end, and starts
 * another only when the host exited with `HOST_RELOAD_EXIT_CODE` (the `reload_host`
 * tool's signal). An operator SIGINT/SIGTERM stops the child and ends the supervisor; a
 * second signal kills it outright.
 *
 * The child is the ordinary `src/main.ts` start under `vite-plus/register`, plus the
 * environment marker that installs the `reload_host` tool. `pnpm dev` keeps its
 * `vpx --watch` and its eager, uncontrolled restarts; `pnpm selfdev` is the explicit loop.
 */

const BACKEND_DIR = fileURLToPath(new URL("..", import.meta.url));

/** The one live child, so a second operator signal can kill it instead of waiting. */
let liveChild: HostChild | undefined;
const controller = new AbortController();

function spawnHost(): HostChild {
  liveChild = spawnHostChild({
    backendDir: BACKEND_DIR,
    env: process.env,
    report: (line) => console.error(`[selfdev] ${line}`),
  });
  return liveChild;
}

function stop(signal: NodeJS.Signals): void {
  if (controller.signal.aborted) {
    // The host ignored the graceful stop long enough for a second Ctrl-C: kill it and
    // let the loop end; the supervisor's own grace covers a stop nobody repeats.
    console.error(`[selfdev] second ${signal}: killing the host`);
    liveChild?.kill("SIGKILL");
    return;
  }
  console.error(`[selfdev] ${signal}: stopping the host`);
  controller.abort();
}
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));

console.error(
  "[selfdev] host supervisor: `reload_host` applies edited backend source at a safe point; Ctrl-C stops",
);

try {
  process.exitCode = await runSupervisor({
    spawnHost,
    signal: controller.signal,
    report: (line) => console.error(`[selfdev] ${line}`),
  });
} catch (error: unknown) {
  console.error(`[selfdev] supervisor failed: ${errorMessage(error)}`);
  process.exitCode = 1;
}
