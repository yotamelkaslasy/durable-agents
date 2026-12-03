import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { chmod, mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { SandboxMode } from "@durable-agents/contracts";
import {
  classifyRunnerFailure,
  isRunnerSpawnFailure,
  matchesSignature,
  SandboxUnavailableError,
  SANDBOX_UNAVAILABLE,
} from "@durable-agents/host-sandbox";
import type {
  ConfinedArgv,
  SandboxEnforcement,
  SandboxExecutionPolicy,
  SandboxPolicy,
  SandboxProvider,
} from "@durable-agents/host-sandbox";
import {
  err,
  ExecutionError,
  FileError,
  ok,
  type BinaryReader,
  type DirReader,
  type ExecutionEnv,
  type FileChange,
  type FileInfo,
  type FileWatcher,
  type Result,
  type ShellExecOptions,
  type ShellExecResult,
  type TextLineReader,
  type WatchTarget,
} from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";

/** The invocation context `ExecutionEnv` already requires. This package does not import Chord. */
type Context = Parameters<ExecutionEnv["absolutePath"]>[1];

/** The refusal every confined path returns. The page renders the host's own words. */
export const OUTSIDE_WORKSPACE = "path is outside the session workspace";

/** The refusal a path inside the host data directory returns; the page renders it verbatim. */
export const INSIDE_DATA_DIR = "path is inside the host data directory";

/**
 * What one command settled with under its environment's policy. The shell wrapper
 * merges this into the tool result's details; a scope's cell holds the command
 * that most recently settled through that view.
 */
export interface SandboxCommandFacts {
  readonly mode: SandboxMode;
  /** How completely the backend enforced the policy; absent when nothing wrapped the command. */
  readonly enforcement?: SandboxEnforcement;
  /** A nonzero exit whose stderr matched the backend's denial signatures. */
  readonly denied: boolean;
  /** The confinement runner never let the command run: fail-closed, not a denial. */
  readonly runnerFailed?: boolean;
  /** The matched denial line, the runner's refusing line, or the refusal/spawn message. */
  readonly detail?: string;
}

/** The host's shell-confinement seam: the provider and the environment's standing policy. */
export interface SandboxEnvConfig {
  readonly provider: SandboxProvider;
  /** The environment's standing policy. A per-call escalation is applied through a scoped view. */
  readonly policy: SandboxExecutionPolicy;
}

/** One policy-scoped view of a sandbox-aware environment. */
export interface SandboxEnvScope {
  readonly env: ExecutionEnv;
  /** The facts of the last command that settled through this view, if any. */
  facts(): SandboxCommandFacts | undefined;
}

/** An execution environment whose command executions can run under a per-call policy. */
export interface SandboxAwareEnv extends ExecutionEnv {
  /** A view whose command executions run under `policy`; one facts cell per view. */
  sandboxScope(policy: SandboxExecutionPolicy): SandboxEnvScope;
}

/**
 * Whether this environment composes the host's shell-confinement seam. A bare
 * `confinedEnv` (no `sandbox` config) is a path jail only and answers false, so a
 * composed sandbox policy cannot silently run commands unconfined against it.
 */
export function isSandboxAwareEnv(env: ExecutionEnv): env is SandboxAwareEnv {
  return env instanceof ConfinedEnv && env.sandboxAware;
}

/** Negative roots a confined environment refuses beyond the session workspace. */
export interface ConfinedEnvOptions {
  /**
   * The host data directory and anything under it. Canonicalized once when the
   * environment is built, so a symlink to it cannot become a workspace.
   */
  readonly deny?: readonly string[];
  /**
   * The host's registry of filesystem paths a command created outside the
   * workspace: a shell spill's directory and the tree behind each temp helper.
   * Every reported path is removed recursively by the host, which owns their
   * lifecycle; the jail only reports them.
   */
  readonly onTempPath?: (path: string) => void;
  /**
   * The host's shell-confinement seam. Supplied, `exec` asks the provider for the
   * enforcing argv for this environment's standing policy and never runs the
   * command unconfined when it refuses; omitted, `exec` delegates exactly as
   * before and a bare `confinedEnv` is a path jail only.
   */
  readonly sandbox?: SandboxEnvConfig;
}

/**
 * A path inside a root, tested with `path.relative` rather than a string prefix:
 * a sibling named `..foo` is inside, and `/root/other` must not match `/root`.
 */
export function isInsideRoot(root: string, candidate: string): boolean {
  const nested = relative(root, candidate);
  return (
    nested === "" || (!isAbsolute(nested) && nested !== ".." && !nested.startsWith(`..${sep}`))
  );
}

/**
 * The canonical form of a path, or its resolved form when the path does not exist
 * yet. Roots are compared canonically, so a symlinked temp directory (macOS
 * `/tmp`, a linked checkout) does not read as an escape or a different root.
 */
export function canonicalBestEffort(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch {
    return absolute;
  }
}

/** The ordinary variables a confined shell keeps: enough to find a program and a home, no credentials. */
const POSIX_SHELL_ENV = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "PWD",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "TMPDIR",
  "TEMP",
  "TMP",
  "TZ",
] as const;

/** What Node and git need to start a process on Windows; omitted everywhere else. */
const WINDOWS_SHELL_ENV = [
  "SystemRoot",
  "ComSpec",
  "PATHEXT",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "ProgramData",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
] as const;

/**
 * The proxy variables a child needs to reach the network the host can reach. Both
 * casings are kept because tools disagree on which they read, and the Node flag lets a
 * child Node honour them; none of these names reads as a credential, and the values are
 * whatever the user exported.
 */
const PROXY_SHELL_ENV = [
  "http_proxy",
  "HTTP_PROXY",
  "https_proxy",
  "HTTPS_PROXY",
  "all_proxy",
  "ALL_PROXY",
  "no_proxy",
  "NO_PROXY",
  "NODE_USE_ENV_PROXY",
] as const;

/** A name that reads as a credential is never forwarded, even when a caller asks for it. */
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH/i;

/**
 * The environment one shell command runs with. `NodeExecutionEnv` would otherwise
 * inherit the backend's whole environment, including the provider key this process
 * reads at boot, so a command sees an allowlist and a tool's own non-secret
 * additions — never the host's ambient variables.
 */
export function safeShellEnv(extra?: Readonly<Record<string, string>>): Record<string, string> {
  const names: readonly string[] =
    process.platform === "win32"
      ? [...POSIX_SHELL_ENV, ...WINDOWS_SHELL_ENV, ...PROXY_SHELL_ENV]
      : [...POSIX_SHELL_ENV, ...PROXY_SHELL_ENV];
  const env: Record<string, string> = {};
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined && !SECRET_NAME.test(name)) env[name] = value;
  }
  // A tool may need a variable of its own; the filter is the second line of
  // defence, because a caller must not be able to reintroduce a credential.
  for (const [name, value] of Object.entries(extra ?? {})) {
    if (!SECRET_NAME.test(name)) env[name] = value;
  }
  return env;
}

/** A Node filesystem failure's stable `code`, or undefined for another thrown value. */
function nodeErrorCode(error: unknown): string | undefined {
  if (!(error instanceof Error) || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

/**
 * Pi's `FileError` view of a filesystem failure: the code mapping mirrors the delegate's,
 * while the path is always the write target (never the temp), so a failed atomic replacement
 * names the file the caller asked about.
 */
function toFileError(error: unknown, path: string): FileError {
  if (error instanceof FileError) return error;
  const cause = error instanceof Error ? error : new Error(String(error));
  switch (nodeErrorCode(error)) {
    case "ABORT_ERR":
      return new FileError("aborted", cause.message, path, cause);
    case "ENOENT":
      return new FileError("not_found", cause.message, path, cause);
    case "EACCES":
    case "EPERM":
      return new FileError("permission_denied", cause.message, path, cause);
    case "ENOTDIR":
      return new FileError("not_directory", cause.message, path, cause);
    case "EISDIR":
      return new FileError("is_directory", cause.message, path, cause);
    case "EINVAL":
      return new FileError("invalid", cause.message, path, cause);
    default:
      return new FileError("unknown", cause.message, path, cause);
  }
}

/** The one delegate and path boundary every view of an environment family shares. */
interface ConfinedEnvShared {
  readonly root: string;
  readonly deny: readonly string[];
  readonly onTempPath: ((path: string) => void) | undefined;
  readonly inner: NodeExecutionEnv;
  readonly provider: SandboxProvider | undefined;
}

/** One policy-scoped view's constructor input: the shared family plus its own policy. */
interface ConfinedEnvView {
  readonly shared: ConfinedEnvShared;
  readonly policy: SandboxExecutionPolicy;
}

/**
 * The jail pi-durable does not ship: a decorator over `NodeExecutionEnv` that
 * refuses every path resolving outside the session workspace.
 *
 * File tools are path-confined here in every sandbox mode. `exec` adds the
 * shell boundary: with a `sandbox` config it asks the provider for the enforcing
 * argv for the environment's standing policy and never runs the command
 * unconfined when the provider refuses. Without one it delegates exactly as
 * before — the host composes the seam (`apps/backend/src/host.ts`), and a bare
 * `confinedEnv` in a test is a path jail only.
 *
 * The environment is a separate boundary: a shell command gets an allowlist of
 * ordinary variables (`safeShellEnv`) in every mode, so the credentials the
 * backend process holds are not handed to it.
 *
 * A second negative root is optional: the host passes its data directory as
 * `deny`, so a workspace that happens to contain it still cannot reach the store
 * store or the artifact store through a file tool.
 *
 * `createTempDir`/`createTempFile` are delegated: they create under the OS temp
 * directory and take no caller path. A path they return is outside the root, so
 * every file operation on it is refused here. The host owns the lifecycle of the
 * paths reported through `onTempPath` and sweeps them on shutdown.
 */
class ConfinedEnv implements SandboxAwareEnv {
  readonly id: string;
  /** The one delegate, root and deny list every view of this environment shares. */
  readonly #shared: ConfinedEnvShared;
  /** This view's standing policy; undefined when the host composed no sandbox. */
  readonly #policy: SandboxExecutionPolicy | undefined;
  /** The facts of the command that most recently settled through this view. */
  #facts: SandboxCommandFacts | undefined = undefined;

  constructor(root: string, options?: ConfinedEnvOptions, view?: ConfinedEnvView) {
    if (view === undefined) {
      const canonicalRoot = canonicalBestEffort(root);
      this.#shared = {
        root: canonicalRoot,
        deny: (options?.deny ?? []).map(canonicalBestEffort),
        onTempPath: options?.onTempPath,
        inner: new NodeExecutionEnv({ cwd: canonicalRoot }),
        provider: options?.sandbox?.provider,
      };
      this.#policy = options?.sandbox?.policy;
    } else {
      this.#shared = view.shared;
      this.#policy = view.policy;
    }
    this.id = this.#shared.inner.id;
  }

  /**
   * A view whose command executions run under `policy`, sharing this
   * environment's filesystem, cwd and temp-path lifecycle but carrying its own
   * policy and facts cell: a per-call escalation cannot leak into the base
   * environment or into another call's view.
   */
  sandboxScope(policy: SandboxExecutionPolicy): SandboxEnvScope {
    const view = new ConfinedEnv(this.#shared.root, undefined, { shared: this.#shared, policy });
    return { env: view, facts: () => view.#facts };
  }

  /** Whether the host composed the seam; the `isSandboxAwareEnv` guard's one condition. */
  get sandboxAware(): boolean {
    return this.#shared.provider !== undefined;
  }

  /** The shared delegate. */
  get #inner(): NodeExecutionEnv {
    return this.#shared.inner;
  }

  /** The canonical workspace root. */
  get #root(): string {
    return this.#shared.root;
  }

  /** Canonical negative roots: a candidate inside one is refused, never entered. */
  get #deny(): readonly string[] {
    return this.#shared.deny;
  }

  /** The host's registry of paths created outside the workspace, or undefined. */
  get #onTempPath(): ((path: string) => void) | undefined {
    return this.#shared.onTempPath;
  }

  get cwd(): string {
    return this.#inner.cwd;
  }

  set cwd(value: string) {
    this.#inner.cwd = value;
  }

  async absolutePath(path: string, context: Context): Promise<Result<string, FileError>> {
    const denied = await this.#denied(path, context);
    if (denied !== undefined) return err(denied);
    return this.#inner.absolutePath(path, context);
  }

  async joinPath(parts: string[], context: Context): Promise<Result<string, FileError>> {
    const denied = await this.#denied(join(...parts), context);
    if (denied !== undefined) return err(denied);
    return this.#inner.joinPath(parts, context);
  }

  async canonicalPath(path: string, context: Context): Promise<Result<string, FileError>> {
    const denied = await this.#denied(path, context);
    if (denied !== undefined) return err(denied);
    return this.#inner.canonicalPath(path, context);
  }

  async readTextFile(path: string, context: Context): Promise<Result<string, FileError>> {
    return this.#read(path, context, () => this.#inner.readTextFile(path, context));
  }

  async readTextLines(
    path: string,
    options: { maxLines?: number } | undefined,
    context: Context,
  ): Promise<Result<string[], FileError>> {
    return this.#read(path, context, () => this.#inner.readTextLines(path, options, context));
  }

  async readBinaryFile(path: string, context: Context): Promise<Result<Uint8Array, FileError>> {
    return this.#read(path, context, () => this.#inner.readBinaryFile(path, context));
  }

  async openTextLineReader(
    path: string,
    context: Context,
  ): Promise<Result<TextLineReader, FileError>> {
    return this.#read(path, context, () => this.#inner.openTextLineReader(path, context));
  }

  async openBinaryReader(
    path: string,
    options: { noFollow?: boolean } | undefined,
    context: Context,
  ): Promise<Result<BinaryReader, FileError>> {
    return this.#read(path, context, () => this.#inner.openBinaryReader(path, options, context));
  }

  /**
   * Replace the target atomically. The jail gate resolves and vets the path
   * first, then the content goes to a random-suffix sibling in the same directory
   * opened with exclusive create, and a rename commits it over the target, so a
   * reader sees either the old or the new complete content and never a
   * truncation in progress. The existing target's permission bits move onto the
   * replacement; a fresh file keeps Node's default. The temp is removed on any
   * failure. Upstream stages the same shape (packages/util/atomic-write/src/index.ts:80-95);
   * durability (fsync) is out of scope there and here.
   */
  async writeFile(
    path: string,
    content: string | Uint8Array,
    context: Context,
  ): Promise<Result<void, FileError>> {
    const denied = await this.#denied(path, context);
    if (denied !== undefined) return err(denied);
    // The non-canonical target: the rename replaces a symlink leaf itself instead
    // of writing through to its referent.
    const resolved = await this.#inner.absolutePath(path, context);
    if (!resolved.ok) return err(resolved.error);
    return this.#writeAtomic(resolved.value, content, context);
  }

  async appendFile(
    path: string,
    content: string | Uint8Array,
    context: Context,
  ): Promise<Result<void, FileError>> {
    return this.#read(path, context, () => this.#inner.appendFile(path, content, context));
  }

  async truncateFile(
    path: string,
    size: number,
    context: Context,
  ): Promise<Result<void, FileError>> {
    return this.#read(path, context, () => this.#inner.truncateFile(path, size, context));
  }

  async flushFile(path: string, context: Context): Promise<Result<void, FileError>> {
    return this.#read(path, context, () => this.#inner.flushFile(path, context));
  }

  /** Both sides of a rename resolve inside the root; a move is a read and a write. */
  async renameFile(
    sourcePath: string,
    destinationPath: string,
    context: Context,
  ): Promise<Result<void, FileError>> {
    for (const path of [sourcePath, destinationPath]) {
      const denied = await this.#denied(path, context);
      if (denied !== undefined) return err(denied);
    }
    return this.#inner.renameFile(sourcePath, destinationPath, context);
  }

  async fileInfo(path: string, context: Context): Promise<Result<FileInfo, FileError>> {
    return this.#read(path, context, () => this.#inner.fileInfo(path, context));
  }

  async listDir(path: string, context: Context): Promise<Result<FileInfo[], FileError>> {
    return this.#read(path, context, () => this.#inner.listDir(path, context));
  }

  async openDirReader(path: string, context: Context): Promise<Result<DirReader, FileError>> {
    return this.#read(path, context, () => this.#inner.openDirReader(path, context));
  }

  async exists(path: string, context: Context): Promise<Result<boolean, FileError>> {
    return this.#read(path, context, () => this.#inner.exists(path, context));
  }

  async createDir(
    path: string,
    options: { recursive?: boolean } | undefined,
    context: Context,
  ): Promise<Result<void, FileError>> {
    return this.#read(path, context, () => this.#inner.createDir(path, options, context));
  }

  async remove(
    path: string,
    options: { recursive?: boolean; force?: boolean } | undefined,
    context: Context,
  ): Promise<Result<void, FileError>> {
    return this.#read(path, context, () => this.#inner.remove(path, options, context));
  }

  async watch(
    targets: readonly WatchTarget[],
    onChange: (change: FileChange) => void,
    context: Context,
  ): Promise<Result<FileWatcher, FileError>> {
    for (const target of targets) {
      const denied = await this.#denied(target.path, context);
      if (denied !== undefined) return err(denied);
    }
    return this.#inner.watch(targets, onChange, context);
  }

  async exec(
    command: string | readonly string[],
    options: ShellExecOptions | undefined,
    context: Context,
  ): Promise<Result<ShellExecResult, ExecutionError>> {
    const cwd = await this.#execCwd(options?.cwd, context);
    if (!cwd.ok) return err(cwd.error);
    const env = safeShellEnv(options?.env);
    // The inherited PWD names the backend's directory, not the one this command
    // runs in; state the directory the spawn really uses.
    env["PWD"] = cwd.value;
    const policy = this.#policy;
    // Full access (or a host that composed no sandbox) delegates exactly as
    // before; the facts still state the mode the call ran under.
    if (policy === undefined || policy.mode === "danger-full-access") {
      const result = await this.#inner.exec(
        command,
        { ...options, cwd: cwd.value, inheritEnv: false, env },
        context,
      );
      if (policy !== undefined) this.#facts = { mode: policy.mode, denied: false };
      this.#reportSpill(result);
      return result;
    }
    const confinedPolicy: SandboxPolicy = {
      mode: policy.mode,
      workspaceRoot: policy.workspaceRoot,
      additionalWritableRoots: policy.additionalWritableRoots,
    };
    // Upstream wraps a shell command as `bash -c <command>` and hands an argv array
    // through unchanged; the provider is what makes either one confined. The
    // delegate's own stderr is collected on the way to the caller: the selected
    // backend's denial dialect and its runner-failure rules are classified from
    // it, and the caller's onOutput still sees every chunk unchanged.
    const stderr: string[] = [];
    const callerOnOutput = options?.onOutput;
    const onOutput: NonNullable<ShellExecOptions["onOutput"]> = (text, outputContext, info) => {
      if (info.stream === "stderr") stderr.push(text);
      callerOnOutput?.(text, outputContext, info);
    };
    const argv: readonly string[] = typeof command === "string" ? ["bash", "-c", command] : command;
    let confined: ConfinedArgv;
    try {
      const provider = this.#shared.provider;
      if (provider === undefined) {
        throw new SandboxUnavailableError(
          confinedPolicy.mode,
          "no sandbox provider is composed for this environment",
        );
      }
      confined = await provider.confine(argv, confinedPolicy, context.abortSignal);
    } catch (error) {
      // Cancellation before the wrap is not a runner failure.
      if (context.abortSignal?.aborted === true) {
        this.#facts = { mode: confinedPolicy.mode, denied: false };
        return err(new ExecutionError("aborted", "aborted"));
      }
      // The provider refused (or could not prepare) the wrap: fail closed and
      // record the infrastructure failure, never run the command unconfined.
      const detail = error instanceof Error ? error.message : String(error);
      this.#facts = { mode: confinedPolicy.mode, denied: false, runnerFailed: true, detail };
      return err(
        new ExecutionError(
          "shell_unavailable",
          `${SANDBOX_UNAVAILABLE}: ${detail}`,
          error instanceof Error ? error : undefined,
        ),
      );
    }
    const result = await this.#inner.exec(
      confined.argv,
      { ...options, cwd: cwd.value, inheritEnv: false, env, onOutput },
      context,
    );
    this.#reportSpill(result);
    const enforcement = confined.enforcement;
    const mode = confinedPolicy.mode;
    if (result.ok) {
      const stderrText = stderr.join("");
      // Runner failure outranks denial: the command did not run. Carry the
      // matched fatal line, not an informational line that preceded it.
      const runnerFailure = classifyRunnerFailure(
        result.value.exitCode,
        stderrText,
        confined.runnerFailureRules,
      );
      if (runnerFailure !== undefined) {
        this.#facts = {
          mode,
          enforcement,
          denied: false,
          runnerFailed: true,
          detail: runnerFailure.detail,
        };
        const error = new ExecutionError(
          "shell_unavailable",
          `${SANDBOX_UNAVAILABLE}: ${runnerFailure.detail}`,
        );
        if (result.value.spillPath !== undefined) error.spillPath = result.value.spillPath;
        return err(error);
      }
      this.#facts = {
        mode,
        enforcement,
        denied: matchesSignature(result.value.exitCode, stderrText, confined.denialSignatures),
      };
      return result;
    }
    // A spawn rejection that names the runner (argv[0]) with a usable cwd is the
    // runner failing to start, not the command failing: fail closed as well.
    const spawnCause = result.error.cause;
    if (isRunnerSpawnFailure(spawnCause, confined.argv[0], cwd.value)) {
      const detail = result.error.message;
      this.#facts = { mode, enforcement, denied: false, runnerFailed: true, detail };
      const error = new ExecutionError(
        "shell_unavailable",
        `${SANDBOX_UNAVAILABLE}: ${detail}`,
        spawnCause instanceof Error ? spawnCause : undefined,
      );
      if (result.error.spillPath !== undefined) error.spillPath = result.error.spillPath;
      return err(error);
    }
    // Timeout, cancellation, a callback failure or a non-runner spawn error: the
    // mode is known but nothing was denied.
    this.#facts = { mode, enforcement, denied: false };
    return result;
  }

  /**
   * Report the delegate's spill directory. A spill is the delegate's own
   * temporary directory and it never removes it; the host sweeps these paths on
   * shutdown.
   */
  #reportSpill(result: Result<ShellExecResult, ExecutionError>): void {
    const spillPath = result.ok ? result.value.spillPath : result.error.spillPath;
    if (spillPath !== undefined) this.#reportTempPath(dirname(spillPath));
  }

  async createTempDir(
    prefix: string | undefined,
    context: Context,
  ): Promise<Result<string, FileError>> {
    const result = await this.#inner.createTempDir(prefix, context);
    if (result.ok) this.#reportTempPath(result.value);
    return result;
  }

  async createTempFile(
    options: { prefix?: string; suffix?: string } | undefined,
    context: Context,
  ): Promise<Result<string, FileError>> {
    const result = await this.#inner.createTempFile(options, context);
    // The delegate creates the file inside a fresh mkdtemp directory; report that
    // directory, because the host removes each reported path recursively and
    // removing only the file would leave the empty parent behind.
    if (result.ok) this.#reportTempPath(dirname(result.value));
    return result;
  }

  /** Report a path the host removes recursively on shutdown; a throwing callback never fails a tool. */
  #reportTempPath(path: string): void {
    if (this.#onTempPath === undefined) return;
    try {
      this.#onTempPath(path);
    } catch {
      // The host's registry is not a reason to change a tool's result.
    }
  }

  async cleanup(context: Context): Promise<void> {
    return this.#inner.cleanup(context);
  }

  /** The refusal, or undefined when the path resolves and canonicalizes inside the root. */
  async #denied(path: string, context: Context): Promise<FileError | undefined> {
    const resolved = await this.#inner.absolutePath(path, context);
    // A path the delegate cannot resolve is the delegate's own error to report.
    if (!resolved.ok) return undefined;
    if (!isInsideRoot(this.#root, resolved.value)) return this.#outside(path);
    // The workspace check comes first; a denied root is a second negative root.
    if (this.#insideDenied(resolved.value)) return this.#dataDir(path);
    // After symlinks: a resolved path inside the root may still point out of it.
    const canonical = await this.#canonical(resolved.value, context);
    if (canonical !== undefined && !isInsideRoot(this.#root, canonical)) return this.#outside(path);
    if (canonical !== undefined && this.#insideDenied(canonical)) return this.#dataDir(path);
    return undefined;
  }

  /** True when an absolute candidate is inside one of the negative roots. */
  #insideDenied(candidate: string): boolean {
    return this.#deny.some((root) => isInsideRoot(root, candidate));
  }

  #outside(path: string): FileError {
    return new FileError("permission_denied", OUTSIDE_WORKSPACE, path);
  }

  #dataDir(path: string): FileError {
    return new FileError("permission_denied", INSIDE_DATA_DIR, path);
  }

  /**
   * The canonical path of `absolute`, or of its deepest existing ancestor with the
   * remaining segments joined back on — a write target that does not exist yet is
   * still judged by where it would land.
   */
  async #canonical(absolute: string, context: Context): Promise<string | undefined> {
    const suffix: string[] = [];
    let current = absolute;
    for (;;) {
      const result = await this.#inner.canonicalPath(current, context);
      if (result.ok)
        return suffix.length === 0 ? result.value : join(result.value, ...suffix.reverse());
      const parent = dirname(current);
      if (parent === current) return undefined;
      suffix.push(basename(current));
      current = parent;
    }
  }

  async #read<T>(
    path: string,
    context: Context,
    read: () => Promise<Result<T, FileError>>,
  ): Promise<Result<T, FileError>> {
    const denied = await this.#denied(path, context);
    if (denied !== undefined) return err(denied);
    return read();
  }

  /**
   * Write `content` to `target` through a same-directory temp and a rename; the
   * caller already passed the jail gate, so the temp is inside the root too. Upstream
   * stages a random-suffix sibling opened `wx` and renames it over the target
   * (packages/util/atomic-write/src/index.ts:80-95).
   */
  async #writeAtomic(
    target: string,
    content: string | Uint8Array,
    context: Context,
  ): Promise<Result<void, FileError>> {
    const aborted = this.#aborted(target, context);
    if (aborted !== undefined) return err(aborted);
    let temp: string | undefined;
    try {
      await mkdir(dirname(target), { recursive: true });
      const afterMkdir = this.#aborted(target, context);
      if (afterMkdir !== undefined) return err(afterMkdir);
      const mode = await this.#targetMode(target);
      temp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
      await writeFile(temp, content, {
        flag: "wx",
        ...(mode === undefined ? {} : { mode }),
        ...(context.abortSignal === undefined ? {} : { signal: context.abortSignal }),
      });
      // The create mode is subject to the process umask; chmod makes the existing
      // target's bits exact on the replacement inode.
      if (mode !== undefined) await chmod(temp, mode);
      await rename(temp, target);
      return ok(undefined);
    } catch (error) {
      if (temp !== undefined) await this.#discardTemp(temp);
      return err(toFileError(error, target));
    }
  }

  /** The delegate's cancellation result before any file work and after the parent is created. */
  #aborted(target: string, context: Context): FileError | undefined {
    return context.abortSignal?.aborted === true
      ? new FileError("aborted", "aborted", target)
      : undefined;
  }

  /**
   * The permission bits a replacement carries: the existing target's, or
   * undefined for a fresh file. `stat` follows a symlink leaf, so the replacement
   * keeps the bits of the content it replaces.
   */
  async #targetMode(target: string): Promise<number | undefined> {
    try {
      return (await stat(target)).mode & 0o777;
    } catch (error) {
      // Absence is the fresh-file case; any other metadata fault surfaces on the write.
      if (nodeErrorCode(error) === "ENOENT") return undefined;
      throw error;
    }
  }

  /** Remove a replacement temp; cleanup never replaces the write's own failure. */
  async #discardTemp(temp: string): Promise<void> {
    try {
      await rm(temp, { force: true });
    } catch {
      // A temp the process cannot remove is a leftover; the write failure is the result.
    }
  }

  /**
   * `exec`'s working directory always lands inside the root. A caller asking for
   * one outside is refused; an absent one is forced to the root rather than the
   * delegate's mutable `cwd`, so a changed `cwd` cannot move a shell.
   */
  async #execCwd(
    requested: string | undefined,
    context: Context,
  ): Promise<
    | { readonly ok: true; readonly value: string }
    | { readonly ok: false; readonly error: ExecutionError }
  > {
    if (requested === undefined) return { ok: true, value: this.#root };
    const denied = await this.#denied(requested, context);
    if (denied !== undefined) {
      return { ok: false, error: new ExecutionError("spawn_error", OUTSIDE_WORKSPACE) };
    }
    const resolved = await this.#inner.absolutePath(requested, context);
    return resolved.ok ? { ok: true, value: resolved.value } : { ok: true, value: this.#root };
  }
}

/** One conversation's execution environment, confined to `root` for its lifetime. */
export function confinedEnv(root: string, options?: ConfinedEnvOptions): ExecutionEnv {
  return new ConfinedEnv(root, options);
}
