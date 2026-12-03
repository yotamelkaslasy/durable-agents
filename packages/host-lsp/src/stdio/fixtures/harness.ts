/**
 * Shared test harness for the stdio LSP provider: temp workspaces, fixture-server configs, seam
 * mounting and small polling helpers. Test-only; not exported from the package index.
 *
 * @module @durable-agents/host-lsp/stdio/fixtures/harness
 */

import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createLspService } from "../../service.js";
import type {
  LspBackend,
  LspOperation,
  LspPosition,
  LspProviderQuery,
  LspService,
} from "../../types.js";
import { assertDiagnosticsCapabilities, createVtslsServer } from "../index.js";
import type { LspVtslsConfig } from "../index.js";
import { canonicalizeWorkspace, readHostSource } from "../host.js";
import { LspInstance } from "../instance.js";
import type { InstanceSpec } from "../instance.js";
import type { ConnectionWriter } from "../connection.js";

/** Absolute path of the scriptable fake language server. */
export const FIXTURE_SERVER = fileURLToPath(new URL("./lsp-server.mjs", import.meta.url));

/**
 * The hard bound for one fixture-driven protocol wait. Every helper a test uses to drive an
 * instance settles within it, so a regression fails with the step's name instead of leaving a
 * pending promise for node:test to cancel.
 */
export const FIXTURE_WAIT_MS = 15_000;

/** The hard bound for tearing one fixture instance down before the harness force-kills it. */
const FIXTURE_TEARDOWN_MS = 5_000;

/** One temp directory holding a workspace subdirectory; cleanup removes the root. */
export interface TempWorkspace {
  readonly root: string;
  readonly workspace: string;
  cleanup(): Promise<void>;
}

/**
 * Create a realpath-canonical temp root with an empty `ws` workspace.
 * @param prefix - mkdtemp prefix for failure diagnostics.
 * @returns the temp workspace.
 */
export async function createTempWorkspace(prefix: string): Promise<TempWorkspace> {
  const root = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  const workspace = join(root, "ws");
  await mkdir(workspace);
  return {
    root,
    workspace,
    async cleanup(): Promise<void> {
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** Write a source file inside the workspace. */
export async function writeSource(workspace: string, name: string, text: string): Promise<string> {
  const path = join(workspace, name);
  await writeFile(path, text);
  return path;
}

/**
 * One fake stdio server config with optional behavior env and host-bound overrides.
 * @param fakeEnv - fixture behavior environment.
 * @param overrides - config fields to override.
 * @returns the config entry.
 */
export function fakeServerConfig(
  fakeEnv: Record<string, string> = {},
  overrides: Partial<LspVtslsConfig> = {},
): LspVtslsConfig {
  const config: LspVtslsConfig = {
    command: process.execPath,
    args: [FIXTURE_SERVER],
    env: { ...fakeEnv },
    extensionToLanguage: { ".ts": "typescript" },
  };
  return Object.assign(config, overrides);
}

/**
 * One provider query with the language id the seam would derive.
 * @param workspaceRoot - workspace the query resolves against.
 * @param operation - the semantic operation.
 * @param filePath - source path relative to the workspace.
 * @param position - zero-based cursor.
 * @returns the provider query.
 */
function providerQuery(
  workspaceRoot: string,
  operation: LspOperation,
  filePath = "a.ts",
  position: LspPosition = { line: 0, character: 6 },
): LspProviderQuery {
  return { operation, filePath, position, workspaceRoot, languageId: "typescript" };
}

/** A single wire `Location` in the workspace file, for fixture result env. */
export function locationJson(
  workspace: string,
  line: number,
  filePath = "a.ts",
  startCharacter = 0,
  endCharacter = 3,
): unknown {
  return {
    uri: pathToFileURL(join(workspace, filePath)).href,
    range: {
      start: { line, character: startCharacter },
      end: { line, character: endCharacter },
    },
  };
}

/** The seam plus the published stdio backend, with ordered teardown. */
export interface MountedStdio {
  readonly service: LspService;
  readonly backend: LspBackend;
  dispose(): Promise<void>;
}

/**
 * Create a local LSP seam, build the one configured stdio backend and publish it.
 * @param config - the fake/language-server config.
 * @returns the mounted seam and its teardown.
 */
export function mountStdio(config: LspVtslsConfig): MountedStdio {
  const backend = createVtslsServer(config);
  const service = createLspService();
  service.setBackend(backend);
  return {
    service,
    backend,
    async dispose(): Promise<void> {
      service.setBackend(undefined);
      await backend.dispose();
    },
  };
}

/**
 * Build one LspInstance driving the fixture server.
 * @param workspace - canonical workspace path.
 * @param fakeEnv - fixture behavior environment.
 * @param overrides - instance spec overrides.
 * @param writer - optional connection writer used by transport conformance tests.
 * @returns the instance (caller disposes it).
 */
export async function createFixtureInstance(
  workspace: string,
  fakeEnv: Record<string, string> = {},
  overrides: Partial<InstanceSpec> = {},
  writer?: ConnectionWriter,
): Promise<LspInstance> {
  const canonical = await canonicalizeWorkspace(workspace);
  const base: InstanceSpec = {
    command: process.execPath,
    args: [FIXTURE_SERVER],
    cwd: canonical.canonicalPath,
    workspaceUri: canonical.fileUrl,
    env: { ...fakeEnv },
    configuration: { setting: 42 },
    initializationOptions: { init: true },
    maxMessageBytes: 16_000_000,
    maxStderrBytes: 100_000,
    shutdownTimeoutMs: 200,
    killGraceMs: 200,
  };
  return new LspInstance(Object.assign(base, overrides), writer);
}

/** Run one instance query, reading the source first the way the provider does. */
export async function runInstanceQuery(
  instance: LspInstance,
  workspaceRoot: string,
  operation: LspOperation,
  filePath = "a.ts",
  signal?: AbortSignal,
): Promise<Awaited<ReturnType<LspInstance["query"]>>> {
  const workspace = await canonicalizeWorkspace(workspaceRoot);
  const source = await readHostSource(filePath, workspace, 4_000_000);
  return await within(
    instance.query(providerQuery(workspaceRoot, operation, filePath), source, signal),
    FIXTURE_WAIT_MS,
    `${operation} query for "${filePath}"`,
  );
}

/** Run one documentSymbol query, reading the source first the way the backend does. */
export async function runInstanceDocumentSymbol(
  instance: LspInstance,
  workspaceRoot: string,
  filePath = "a.ts",
  signal?: AbortSignal,
): Promise<Awaited<ReturnType<LspInstance["query"]>>> {
  const workspace = await canonicalizeWorkspace(workspaceRoot);
  const source = await readHostSource(filePath, workspace, 4_000_000);
  return await within(
    instance.query(
      { operation: "documentSymbol", filePath, workspaceRoot, languageId: "typescript" },
      source,
      signal,
    ),
    FIXTURE_WAIT_MS,
    `documentSymbol query for "${filePath}"`,
  );
}

/** Run one diagnostics query, reading the source first the way the backend does. */
export async function runInstanceDiagnostics(
  instance: LspInstance,
  workspaceRoot: string,
  filePath = "a.ts",
  signal?: AbortSignal,
): Promise<Awaited<ReturnType<LspInstance["query"]>>> {
  const workspace = await canonicalizeWorkspace(workspaceRoot);
  const source = await readHostSource(filePath, workspace, 4_000_000);
  return await within(
    instance.queryDiagnostics(
      { operation: "diagnostics", filePath, workspaceRoot, languageId: "typescript" },
      source,
      signal,
      assertDiagnosticsCapabilities,
    ),
    FIXTURE_WAIT_MS,
    `diagnostics query for "${filePath}"`,
  );
}

/**
 * Poll a predicate until it holds or the timeout elapses. Each invocation is itself bounded: a
 * predicate that awaits work which never settles must fail the wait, not outlive it with no timer
 * left to keep node:test's event loop alive.
 * @param predicate - condition, possibly async.
 * @param timeoutMs - bound for the whole wait.
 * @param label - what is being awaited, for the failure message.
 */
export async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5_000,
  label = "condition",
): Promise<void> {
  const started = Date.now();
  for (;;) {
    const remaining = timeoutMs - (Date.now() - started);
    if (remaining <= 0) {
      throw new Error(`waitFor(${label}) timed out after ${String(timeoutMs)}ms`);
    }
    if (await within(Promise.resolve(predicate()), remaining, `waitFor(${label}) predicate`)) {
      return;
    }
    await sleep(10);
  }
}

/** Sleep without blocking the event loop. */
export function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** The bound expiry thrown by {@link within}; the awaited work was abandoned, not cancelled. */
export class FixtureTimeoutError extends Error {
  override readonly name = "FixtureTimeoutError";

  /**
   * @param label - what was being awaited.
   * @param timeoutMs - the bound that expired.
   */
  constructor(
    readonly label: string,
    readonly timeoutMs: number,
  ) {
    super(`${label} did not settle within ${String(timeoutMs)}ms`);
  }
}

/**
 * Await work under a hard bound so a regression fails its assertion instead of hanging the suite.
 * @param work - the asynchronous work to await.
 * @param timeoutMs - bound for the wait.
 * @param label - what is being awaited, for the failure message.
 * @returns the work result.
 * @throws FixtureTimeoutError when the bound expires first.
 */
export async function within<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new FixtureTimeoutError(label, timeoutMs));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Dispose one fixture instance under the harness bound. If the provider's own bounded teardown
 * still does not settle, take the server's process group down directly so a failed test cannot
 * leave a child holding the event loop open, then surface the bound failure.
 * @param instance - the fixture instance to close.
 * @param timeoutMs - bound for the provider's teardown.
 * @throws FixtureTimeoutError when the provider's teardown overruns the bound.
 */
export async function disposeFixtureInstance(
  instance: LspInstance,
  timeoutMs = FIXTURE_TEARDOWN_MS,
): Promise<void> {
  const pid = instance.pid;
  const label =
    pid === undefined
      ? "fixture instance dispose"
      : `fixture instance dispose (pid ${String(pid)})`;
  try {
    await within(instance.dispose(), timeoutMs, label);
  } catch (error) {
    // Only an expired bound can leave the child running; a teardown rejection already observed
    // closure (or closed everything it could), so it must not signal a possibly reused pid.
    if (error instanceof FixtureTimeoutError) forceKill(pid);
    throw error;
  }
}

/** Best-effort SIGKILL of a fixture's process group after a timed-out teardown. */
function forceKill(pid: number | undefined): void {
  if (pid === undefined) return;
  // The fixture spawns in its own process group on POSIX (host.ts spawnServer); Windows has no
  // groups, so only the direct child can be signalled there.
  const target = process.platform === "win32" ? pid : -pid;
  try {
    process.kill(target, "SIGKILL");
  } catch {
    // The group or child is already gone; teardown remains best effort.
  }
}

/** Read a JSON-lines marker file, returning no entries before it exists. */
export async function markerLines<T = unknown>(path: string): Promise<T[]> {
  try {
    const text = await readFile(path, "utf8");
    return text
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as T);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Read a text marker file, returning '' before it exists. */
export async function markerText(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}
