/** Raw local CDP and explicitly owned process groups for the opt-in browser lane. */
import { spawn, execFile } from "node:child_process";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { access, lstat, mkdtemp, open, readFile, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { PerfError, serializePerfResult, type PerfResult } from "./perf-report.js";

export interface PerfTimers {
  now(): number;
  sleep(ms: number): Promise<void>;
  timer(run: () => void, ms: number): () => void;
}
const timers: PerfTimers = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timer: (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};
export function withPerfDeadline<T>(
  run: Promise<T>,
  operation: string,
  ms: number,
  clock = timers,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancel = clock.timer(
      () =>
        reject(new PerfError("PERF_TIMEOUT", operation, `${operation} exceeded ${ms} ms deadline`)),
      ms,
    );
    run.then(
      (value) => {
        cancel();
        resolve(value);
      },
      (error) => {
        cancel();
        reject(error);
      },
    );
  });
}

export async function discoverBrowser(
  options: {
    chromePath?: string;
    platform?: string;
    version?: (command: string) => Promise<string | null>;
  } = {},
): Promise<{ executable: string; version: string }> {
  const platform = options.platform ?? process.platform;
  if (platform !== "linux" && platform !== "darwin")
    throw new PerfError(
      "PERF_BROWSER_PLATFORM_UNSUPPORTED",
      "discover-browser",
      `Unsupported owned process platform ${platform}`,
      { field: "platform" },
    );
  const version =
    options.version ??
    (async (command: string) => {
      try {
        const result = await promisify(execFile)(command, ["--version"], {
          timeout: 5_000,
          maxBuffer: 16_384,
        });
        return result.stdout.trim() || null;
      } catch {
        return null;
      }
    });
  const chromePath = options.chromePath ?? process.env.CHROME_PATH;
  const attempts = [
    ...(chromePath ? [chromePath] : []),
    "google-chrome-stable",
    "google-chrome",
    "chromium",
    "chromium-browser",
    "brave-browser",
  ];
  for (const executable of attempts) {
    const found = await version(executable);
    if (found !== null) return { executable, version: found };
  }
  throw new PerfError(
    "PERF_BROWSER_MISSING",
    "discover-browser",
    `No browser found; attempted ${attempts.join(", ")}`,
  );
}

export interface PerfProcessPorts {
  spawn(command: string, args: readonly string[], options: SpawnOptions): ChildProcess;
  kill(pid: number, signal: NodeJS.Signals | 0): void;
  timers: PerfTimers;
}
const processPorts: PerfProcessPorts = {
  spawn: (command, args, options) => spawn(command, args, options),
  kill: (pid, signal) => {
    process.kill(pid, signal);
  },
  timers,
};
export interface PerfProcessExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}
export interface OwnedProcess {
  readonly pid: number;
  readonly operation: string;
  readonly executable: string;
  readonly exit: Promise<PerfProcessExit>;
  readonly exited: boolean;
  isAlive(): boolean;
  onExit(listener: () => void): () => void;
}
function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}
export async function spawnOwnedProcess(
  operation: string,
  command: string,
  args: readonly string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv; ports?: PerfProcessPorts },
): Promise<OwnedProcess> {
  const ports = options.ports ?? processPorts;
  let child: ChildProcess;
  try {
    child = ports.spawn(command, args, {
      cwd: options.cwd,
      ...(options.env ? { env: options.env } : {}),
      detached: true,
      stdio: "ignore",
    });
  } catch (cause) {
    throw new PerfError("PERF_PROCESS_FAILED", operation, `Cannot spawn ${command}`, {
      path: command,
      cause,
    });
  }
  let exited = false;
  const listeners = new Set<() => void>();
  let resolveExit!: (exit: PerfProcessExit) => void;
  const exit = new Promise<PerfProcessExit>((resolve) => {
    resolveExit = resolve;
  });
  child.once("exit", (code, signal) => {
    exited = true;
    resolveExit({ code, signal });
    for (const listener of [...listeners]) listener();
  });
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", (cause) =>
      reject(
        new PerfError("PERF_PROCESS_FAILED", operation, `Cannot spawn ${command}`, {
          path: command,
          cause,
        }),
      ),
    );
  });
  const pid = child.pid;
  if (pid === undefined || !Number.isSafeInteger(pid) || pid <= 0)
    throw new PerfError("PERF_PROCESS_FAILED", operation, `Missing pid for ${command}`, {
      path: command,
    });
  return {
    pid,
    operation,
    executable: command,
    exit,
    get exited() {
      return exited;
    },
    isAlive() {
      try {
        ports.kill(-pid, 0);
        return true;
      } catch (cause) {
        if (hasCode(cause, "ESRCH")) return false;
        if (hasCode(cause, "EPERM")) return true;
        throw new PerfError(
          "PERF_CLEANUP_FAILED",
          operation,
          `Cannot inspect owned process group ${pid}`,
          { cause },
        );
      }
    },
    onExit(listener) {
      if (exited) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
/** Always call, even after a launcher exits successfully: descendants still belong to this group. */
export async function cleanupOwnedProcess(
  owner: OwnedProcess,
  ports = processPorts,
): Promise<{ escalated: boolean }> {
  const wait = async () => {
    const end = ports.timers.now() + 5_000;
    while (owner.isAlive() && ports.timers.now() < end)
      await ports.timers.sleep(Math.min(50, end - ports.timers.now()));
    return !owner.isAlive();
  };
  const signal = (name: NodeJS.Signals) => {
    try {
      ports.kill(-owner.pid, name);
    } catch (cause) {
      if (!hasCode(cause, "ESRCH"))
        throw new PerfError(
          "PERF_CLEANUP_FAILED",
          `cleanup-${owner.operation}`,
          `Cannot ${name} owned process group ${owner.pid}`,
          { cause },
        );
    }
  };
  if (!owner.isAlive()) return { escalated: false };
  signal("SIGTERM");
  if (await wait()) return { escalated: false };
  signal("SIGKILL");
  if (await wait()) return { escalated: true };
  throw new PerfError(
    "PERF_CLEANUP_FAILED",
    `cleanup-${owner.operation}`,
    `Owned process group ${owner.pid} survived TERM 5000 ms and KILL 5000 ms`,
  );
}
/** Waiting is not cleanup. The caller's finally must clean the group for every build outcome. */
export async function waitForOwnedExit(
  owner: OwnedProcess,
  deadlineMs = 300_000,
  clock = timers,
): Promise<PerfProcessExit> {
  const exit = await withPerfDeadline(owner.exit, owner.operation, deadlineMs, clock);
  if (exit.code !== 0)
    throw new PerfError(
      owner.operation === "build" ? "PERF_BUILD_FAILED" : "PERF_PROCESS_FAILED",
      owner.operation,
      `${owner.executable} exited code=${exit.code} signal=${exit.signal}`,
    );
  return exit;
}

export const PERF_BROWSER_VIEWPORT = { width: 1440, height: 900 } as const;
export function browserArguments(profile: string, headless = false): string[] {
  if (!isAbsolute(profile))
    throw new PerfError("PERF_CDP_FAILED", "browser-profile", "Profile must be absolute", {
      path: profile,
    });
  return [
    `--user-data-dir=${profile}`,
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    "--enable-automation",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1440,900",
    ...(headless ? ["--headless=new"] : []),
    "about:blank",
  ];
}
export async function createBrowserProfile(parent: string): Promise<string> {
  try {
    return await mkdtemp(join(await realpath(parent), "browser-profile-"));
  } catch (cause) {
    throw new PerfError(
      "PERF_PROCESS_FAILED",
      "browser-profile",
      `Cannot create fresh browser profile under ${parent}`,
      { path: parent, cause },
    );
  }
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function verifyBrowserCommandLine(value: unknown, profile: string): void {
  if (
    !record(value) ||
    !Array.isArray(value.arguments) ||
    !value.arguments.every((arg) => typeof arg === "string")
  )
    throw new PerfError(
      "PERF_CDP_FAILED",
      "Browser.getBrowserCommandLine",
      "Malformed browser command line",
    );
  const args: string[] = value.arguments;
  for (const prefix of [
    "--user-data-dir=",
    "--remote-debugging-address=",
    "--remote-debugging-port=",
  ]) {
    const expected =
      prefix === "--user-data-dir="
        ? `${prefix}${profile}`
        : prefix === "--remote-debugging-address="
          ? `${prefix}127.0.0.1`
          : `${prefix}0`;
    const matching = args.filter((arg) => arg.startsWith(prefix));
    if (matching.length !== 1 || matching[0] !== expected)
      throw new PerfError(
        "PERF_CDP_FAILED",
        "Browser.getBrowserCommandLine",
        `Browser ownership argument mismatch: ${prefix}`,
        { path: profile },
      );
  }
  if (!args.includes("--enable-automation"))
    throw new PerfError(
      "PERF_CDP_FAILED",
      "Browser.getBrowserCommandLine",
      "Browser missing --enable-automation",
      { path: profile },
    );
}
export function parseDevToolsActivePort(text: string): string {
  const lines = text.trim().split(/\r?\n/);
  const port = Number(lines[0]);
  if (
    lines.length !== 2 ||
    !/^\d+$/.test(lines[0] ?? "") ||
    !Number.isSafeInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !/^\/devtools\/browser\/[A-Za-z0-9-]+$/.test(lines[1] ?? "")
  )
    throw new PerfError(
      "PERF_CDP_FAILED",
      "read-devtools-port",
      "Malformed owned DevToolsActivePort",
    );
  return `ws://127.0.0.1:${port}${lines[1]}`;
}
export async function readOwnedBrowserEndpoint(
  owner: OwnedProcess,
  profile: string,
  options: {
    read?: (path: string) => Promise<string>;
    timers?: PerfTimers;
    timeoutMs?: number;
  } = {},
): Promise<string> {
  const clock = options.timers ?? timers;
  const read = options.read ?? ((path) => readFile(path, "utf8"));
  const end = clock.now() + (options.timeoutMs ?? 30_000);
  while (clock.now() < end) {
    if (owner.exited || !owner.isAlive())
      throw new PerfError(
        "PERF_PROCESS_FAILED",
        "read-devtools-port",
        `Browser ${owner.executable} exited before CDP attach`,
      );
    try {
      const path = join(profile, "DevToolsActivePort");
      const endpoint = parseDevToolsActivePort(
        await withPerfDeadline(
          read(path),
          "read-devtools-port",
          Math.max(1, end - clock.now()),
          clock,
        ),
      );
      if (owner.exited || !owner.isAlive())
        throw new PerfError(
          "PERF_PROCESS_FAILED",
          "read-devtools-port",
          "Browser exited during CDP discovery",
        );
      return endpoint;
    } catch (cause) {
      if (!hasCode(cause, "ENOENT")) {
        if (cause instanceof PerfError) throw cause;
        throw new PerfError(
          "PERF_CDP_FAILED",
          "read-devtools-port",
          "Cannot read owned DevToolsActivePort",
          { path: join(profile, "DevToolsActivePort"), cause },
        );
      }
    }
    await clock.sleep(Math.min(50, Math.max(0, end - clock.now())));
  }
  throw new PerfError(
    "PERF_TIMEOUT",
    "read-devtools-port",
    "Owned browser endpoint exceeded 30000 ms deadline",
    { path: profile },
  );
}

export type PerfSocket = Pick<
  WebSocket,
  "readyState" | "send" | "close" | "addEventListener" | "removeEventListener"
>;
export interface PerfCdp {
  send(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>>;
  evaluate(expression: string, sessionId?: string): Promise<unknown>;
  beginClosing(): void;
  close(): void;
  readonly failed: boolean;
}
export async function connectCdp(
  url: string,
  owner: OwnedProcess,
  options: {
    socketFactory?: (url: string) => PerfSocket;
    timers?: PerfTimers;
    timeoutMs?: number;
  } = {},
): Promise<PerfCdp> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    throw new PerfError("PERF_CDP_FAILED", "connect", "Invalid owned CDP endpoint", { cause });
  }
  if (
    parsed.protocol !== "ws:" ||
    parsed.hostname !== "127.0.0.1" ||
    !parsed.port ||
    parsed.username ||
    parsed.password ||
    !parsed.pathname.startsWith("/devtools/browser/")
  )
    throw new PerfError(
      "PERF_CDP_FAILED",
      "connect",
      "CDP must use the owned loopback browser endpoint",
    );
  const clock = options.timers ?? timers;
  let socket: PerfSocket;
  try {
    socket = (options.socketFactory ?? ((url) => new WebSocket(url)))(url);
  } catch (cause) {
    throw new PerfError("PERF_CDP_FAILED", "connect", "Cannot open owned CDP WebSocket", { cause });
  }
  let closing = false;
  let failed = false;
  let disconnected = false;
  let nextId = 1;
  const pending = new Map<
    number,
    {
      method: string;
      resolve(value: Record<string, unknown>): void;
      reject(error: unknown): void;
      cancel(): void;
    }
  >();
  const fail = (error: PerfError) => {
    disconnected = true;
    if (!closing) failed = true;
    for (const request of pending.values()) {
      request.cancel();
      request.reject(error);
    }
    pending.clear();
  };
  const disconnect = () =>
    fail(new PerfError("PERF_CDP_FAILED", "disconnect", "Owned CDP WebSocket disconnected"));
  const exited = () =>
    fail(new PerfError("PERF_PROCESS_FAILED", "browser", "Owned browser launcher exited"));
  const removeExit = owner.onExit(exited);
  const message = (event: Event) => {
    try {
      if (!(event instanceof MessageEvent) || typeof event.data !== "string")
        throw new Error("Expected text CDP message");
      const value: unknown = JSON.parse(event.data);
      if (!record(value)) throw new Error("Expected CDP object");
      if (value.id === undefined) {
        if (
          typeof value.method !== "string" ||
          (value.params !== undefined && !record(value.params))
        )
          throw new Error("Malformed CDP event");
        return;
      }
      if (!Number.isSafeInteger(value.id) || typeof value.id !== "number")
        throw new Error("Invalid CDP response id");
      const request = pending.get(value.id);
      if (!request) {
        if (closing) return;
        throw new Error("Unexpected CDP response id");
      }
      request.cancel();
      pending.delete(value.id);
      if (value.error !== undefined) {
        if (!closing) failed = true;
        request.reject(
          new PerfError(
            "PERF_CDP_FAILED",
            request.method,
            `CDP protocol error ${JSON.stringify(value.error)}`,
          ),
        );
        return;
      }
      if (!record(value.result)) {
        request.reject(new PerfError("PERF_CDP_FAILED", request.method, "Malformed CDP result"));
        failed = true;
        return;
      }
      request.resolve(value.result);
    } catch (cause) {
      fail(new PerfError("PERF_CDP_FAILED", "response", "Malformed CDP response", { cause }));
    }
  };
  socket.addEventListener("message", message);
  socket.addEventListener("close", disconnect);
  socket.addEventListener("error", disconnect);
  const dispose = () => {
    removeExit();
    socket.removeEventListener("message", message);
    socket.removeEventListener("close", disconnect);
    socket.removeEventListener("error", disconnect);
  };
  let clearOpening = () => {};
  try {
    await withPerfDeadline(
      new Promise<void>((resolve, reject) => {
        if (socket.readyState === 1) {
          resolve();
          return;
        }
        if (disconnected || owner.exited) {
          reject(new PerfError("PERF_PROCESS_FAILED", "connect", "Browser exited before CDP open"));
          return;
        }
        const open = () => {
          clear();
          resolve();
        };
        const error = () => {
          clear();
          reject(new PerfError("PERF_CDP_FAILED", "connect", "CDP WebSocket failed to open"));
        };
        const remove = owner.onExit(error);
        const clear = () => {
          remove();
          socket.removeEventListener("open", open);
          socket.removeEventListener("close", error);
          socket.removeEventListener("error", error);
        };
        clearOpening = clear;
        socket.addEventListener("open", open);
        socket.addEventListener("close", error);
        socket.addEventListener("error", error);
      }),
      "connect",
      options.timeoutMs ?? 30_000,
      clock,
    );
  } catch (error) {
    closing = true;
    try {
      socket.close();
    } catch {
      /* Preserve the original connection failure; group cleanup remains the caller's duty. */
    } finally {
      dispose();
    }
    throw error;
  } finally {
    clearOpening();
  }
  const cdp: PerfCdp = {
    send(method, params = {}, sessionId, timeoutMs = 30_000) {
      if (disconnected || owner.exited || socket.readyState !== 1)
        return Promise.reject(new PerfError("PERF_CDP_FAILED", method, "CDP is disconnected"));
      return new Promise((resolve, reject) => {
        const id = nextId++;
        const cancel = clock.timer(() => {
          pending.delete(id);
          reject(
            new PerfError("PERF_TIMEOUT", method, `${method} exceeded ${timeoutMs} ms deadline`),
          );
        }, timeoutMs);
        pending.set(id, { method, resolve, reject, cancel });
        try {
          socket.send(
            JSON.stringify({
              id,
              method,
              params,
              ...(sessionId === undefined ? {} : { sessionId }),
            }),
          );
        } catch (cause) {
          cancel();
          pending.delete(id);
          reject(new PerfError("PERF_CDP_FAILED", method, "CDP send failed", { cause }));
        }
      });
    },
    async evaluate(expression, sessionId) {
      const result = await cdp.send(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
      );
      if (result.exceptionDetails !== undefined || !record(result.result))
        throw new PerfError(
          "PERF_CDP_FAILED",
          "Runtime.evaluate",
          "Page evaluation failed or malformed result",
        );
      if (result.result.type === "undefined") return undefined;
      if (!Object.hasOwn(result.result, "value"))
        throw new PerfError(
          "PERF_CDP_FAILED",
          "Runtime.evaluate",
          "Expected JSON-by-value page result",
        );
      return result.result.value;
    },
    beginClosing() {
      closing = true;
    },
    close() {
      closing = true;
      fail(new PerfError("PERF_CDP_FAILED", "close", "CDP closed"));
      try {
        socket.close();
      } finally {
        dispose();
      }
    },
    get failed() {
      return failed;
    },
  };
  return cdp;
}
/** Command-line ownership is checked before any target navigation or application interaction. */
export async function attachOwnedBrowser(owner: OwnedProcess, profile: string): Promise<PerfCdp> {
  const endpoint = await readOwnedBrowserEndpoint(owner, profile);
  const cdp = await connectCdp(endpoint, owner);
  try {
    verifyBrowserCommandLine(await cdp.send("Browser.getBrowserCommandLine"), profile);
    return cdp;
  } catch (error) {
    try {
      cdp.close();
    } catch {
      /* Preserve the ownership check failure. */
    }
    throw error;
  }
}
/** Graceful CDP failure is recoverable only by independently reaching group extinction. */
export async function closeOwnedBrowser(
  cdp: PerfCdp | null,
  owner: OwnedProcess,
  sessionId?: string,
  ports = processPorts,
): Promise<{ escalated: boolean }> {
  if (cdp !== null) {
    cdp.beginClosing();
    try {
      if (sessionId !== undefined) await cdp.send("Page.close", {}, sessionId, 1_000);
    } catch {
      /* process-group cleanup is authoritative */
    }
    try {
      await cdp.send("Browser.close", {}, undefined, 1_000);
    } catch {
      /* process-group cleanup is authoritative */
    } finally {
      try {
        cdp.close();
      } catch {
        /* A transport close must never skip owned-group termination. */
      }
    }
  }
  return cleanupOwnedProcess(owner, ports);
}

async function bindLoopbackPort(port: number): Promise<void> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port, exclusive: true }, resolve);
  });
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
export async function assertPortAvailable(
  port: number,
  field = "CHORD_PORT",
  bind = bindLoopbackPort,
): Promise<void> {
  try {
    await bind(port);
  } catch (cause) {
    throw new PerfError(
      hasCode(cause, "EADDRINUSE") ? "PERF_PORT_BUSY" : "PERF_PROCESS_FAILED",
      "port-preflight",
      `Cannot bind loopback port ${port}`,
      { field, cause },
    );
  }
}
export async function findAvailablePort(): Promise<number> {
  try {
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    const port = address !== null && typeof address !== "string" ? address.port : null;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    if (port === null) throw new Error("No ephemeral loopback port allocated");
    return port;
  } catch (cause) {
    throw new PerfError(
      "PERF_PROCESS_FAILED",
      "server-port",
      "Cannot allocate an ephemeral loopback port",
      { field: "PORT", cause },
    );
  }
}
export async function waitForServer(
  url: string,
  owner: OwnedProcess,
  options: { timers?: PerfTimers; fetch?: typeof fetch; timeoutMs?: number } = {},
): Promise<void> {
  const clock = options.timers ?? timers;
  const end = clock.now() + (options.timeoutMs ?? 30_000);
  while (clock.now() < end) {
    if (owner.exited || !owner.isAlive())
      throw new PerfError(
        "PERF_PROCESS_FAILED",
        "server-ready",
        "Owned web server exited before readiness",
      );
    try {
      const remaining = Math.max(1, Math.ceil(Math.min(1000, end - clock.now())));
      const response = await (options.fetch ?? fetch)(url, {
        signal: AbortSignal.timeout(remaining),
      });
      if (response.ok) return;
    } catch {
      /* A refused connection is expected before the owned server starts listening. */
    }
    await clock.sleep(Math.min(50, Math.max(0, end - clock.now())));
  }
  throw new PerfError(
    "PERF_TIMEOUT",
    "server-ready",
    "Web server readiness exceeded 30000 ms deadline",
  );
}
/** Removed lane-owned roots still constrain output after cleanup; resolve their surviving ancestor. */
async function canonicalRoot(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (cause) {
    if (!hasCode(cause, "ENOENT")) throw cause;
    const parent = dirname(path);
    if (parent === path) throw cause;
    return join(await canonicalRoot(parent), basename(path));
  }
}
function contained(parent: string, target: string): boolean {
  const rel = relative(parent, target);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}
/** Check before work and again immediately before exclusive creation; never unlink a refused output. */
export async function validateOutputPath(
  output: string,
  repository: string,
  ownedRoots: readonly string[],
): Promise<string> {
  const path = resolve(output);
  try {
    const canonicalParent = await realpath(dirname(path));
    const canonicalPath = join(canonicalParent, basename(path));
    const forbidden = [
      await realpath(repository),
      ...(await Promise.all(ownedRoots.map((root) => canonicalRoot(resolve(root))))),
    ];
    if (forbidden.some((root) => contained(root, canonicalPath)))
      throw new Error("Output is inside repository or an owned temporary root");
    try {
      await lstat(path);
      throw new Error("Output already exists (including symlinks)");
    } catch (cause) {
      if (!hasCode(cause, "ENOENT")) throw cause;
    }
    await access(canonicalParent, constants.W_OK);
    return canonicalPath;
  } catch (cause) {
    throw new PerfError("PERF_OUTPUT_REFUSED", "validate-output", `Refused output ${path}`, {
      field: "out",
      path,
      cause,
    });
  }
}
export async function writePerfOutput(
  output: string,
  result: PerfResult,
  repository: string,
  ownedRoots: readonly string[],
): Promise<void> {
  const path = await validateOutputPath(output, repository, ownedRoots);
  const json = serializePerfResult(result);
  try {
    const file = await open(path, "wx", 0o600);
    try {
      await file.writeFile(json, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
  } catch (cause) {
    throw new PerfError(
      "PERF_OUTPUT_REFUSED",
      "write-output",
      `Cannot exclusively write output ${path}`,
      { field: "out", path, cause },
    );
  }
}
