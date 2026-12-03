import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, lstat, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type {
  GitChangeStatus,
  GitChangeView,
  GitSummaryView,
  PermissionPresetKey,
} from "@durable-agents/contracts";
import { err, ok, type ExecutionEnv, type Result } from "@earendil-works/pi-durable/env";
import { canonicalBestEffort, isInsideRoot, safeShellEnv } from "./jail.js";

type Context = Parameters<ExecutionEnv["exec"]>[2];

export interface WorktreeResult {
  readonly path: string;
  readonly branch: string;
  readonly baseCommit: string;
}

export type WorktreeErrorCode =
  | "WORKTREE_NO_WORKSPACE"
  | "WORKTREE_INVALID_INPUT"
  | "WORKTREE_EXISTS"
  | "WORKTREE_UNRESOLVED"
  | "WORKTREE_COMMAND_FAILED";

export type SessionCheckoutCode =
  | "CHECKOUT_NOT_TOP_LEVEL"
  | "CHECKOUT_READ_ONLY"
  | "CHECKOUT_NOT_FIRST_TURN"
  | "CHECKOUT_ALREADY_SET"
  | "CHECKOUT_DIRECTORY_FAILED"
  | "CHECKOUT_NOT_APPROVED"
  | "CHECKOUT_IN_PROGRESS";

export type SessionCheckoutErrorCode = WorktreeErrorCode | SessionCheckoutCode;

/** One creation refusal, with the input or fact at fault and its host-side payload. */
export class SessionCheckoutError extends Error {
  readonly code: SessionCheckoutErrorCode;
  readonly field?: "session" | "name" | "from" | "root" | "path" | "preset" | "entry";
  readonly path?: string;
  readonly preset?: PermissionPresetKey;
  readonly entryKind?: string;
  readonly denial?: string;
  readonly retained?: boolean;
  readonly diagnostic?: string;

  constructor(
    code: SessionCheckoutErrorCode,
    message: string,
    payload: {
      field?: "session" | "name" | "from" | "root" | "path" | "preset" | "entry";
      path?: string;
      preset?: PermissionPresetKey;
      entryKind?: string;
      denial?: string;
      retained?: boolean;
      diagnostic?: string;
    } = {},
  ) {
    super(message);
    this.name = "SessionCheckoutError";
    this.code = code;
    if (payload.field !== undefined) this.field = payload.field;
    if (payload.path !== undefined) this.path = payload.path;
    if (payload.preset !== undefined) this.preset = payload.preset;
    if (payload.entryKind !== undefined) this.entryKind = payload.entryKind;
    if (payload.denial !== undefined) this.denial = payload.denial;
    if (payload.retained !== undefined) this.retained = payload.retained;
    if (payload.diagnostic !== undefined) this.diagnostic = payload.diagnostic;
  }
}

export interface WorktreeError {
  readonly code: WorktreeErrorCode;
  readonly message: string;
  readonly field?: "name" | "from" | "root" | "path";
  readonly path?: string;
  readonly retained?: boolean;
  readonly diagnostic?: string;
}

export interface GitRunOptions {
  readonly timeoutMs?: number;
  readonly maxBuffer?: number;
  readonly optionalLocks?: boolean;
  readonly signal?: AbortSignal;
}

export type GitFailure =
  | { readonly kind: "spawnFailed"; readonly message: string }
  | { readonly kind: "notRepository"; readonly message: string }
  | { readonly kind: "timeout"; readonly message: string }
  | { readonly kind: "outputTooLarge"; readonly message: string }
  | { readonly kind: "aborted"; readonly message: string }
  | { readonly kind: "exit"; readonly status: number | null; readonly message: string };

/** The reference's cap on listed changed files. Totals above it are "at least". */
const GIT_CHANGE_LIMIT = 200;

const GIT_TIMEOUT_MS = 4_000;
const GIT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

/**
 * The most of a failing git command's first line that a `gitError` keeps. The view
 * copies that string into every frame, and a repository controls what git prints,
 * so it is a UI-sized diagnostic rather than a transcript.
 */
const GIT_ERROR_MAX_CHARS = 400;

/**
 * What one git read produced. `git` is present for every successful read,
 * including the empty summary of a root that is not a repository; `gitError` is
 * present instead when the read failed for any other reason, such as an absent
 * `git` binary or a bound directory that has since gone.
 */
export interface GitRead {
  readonly git?: GitSummaryView;
  readonly gitError?: string;
}

/** An empty summary with no repository facts: absence is unknown, not a non-repository. */
export function emptyGitSummary(): GitSummaryView {
  return { changes: [], total: 0, omitted: 0, truncated: false };
}

export type GitRun = Result<{ readonly stdout: string }, GitFailure>;

/**
 * A failing git command's stderr as a UI-sized diagnostic: the first line (the
 * sentence that names the failure), capped, with a marker when text was dropped.
 * Later lines are usually a stack of hints, and the full stderr can be as large
 * as `GIT_MAX_OUTPUT_BYTES`.
 */
function errorDiagnostic(stderr: string, fallback: string): string {
  // Strip terminal escape sequences and controls before exposing repository output.
  const clean = (value: string) =>
    Array.from(stripVTControlCharacters(value))
      .filter((character) => {
        const code = character.charCodeAt(0);
        return character === "\n" || (code >= 32 && (code < 127 || code > 159));
      })
      .join("")
      .trim();
  const detail = clean(stderr);
  const line = detail.length === 0 ? clean(fallback) : detail;
  const firstLine = line.split("\n")[0] ?? line;
  if (line.length <= GIT_ERROR_MAX_CHARS && firstLine === line) return line;
  const marker = ` … (${line.length - Math.min(firstLine.length, 340)} more characters omitted)`;
  return firstLine.slice(0, GIT_ERROR_MAX_CHARS - marker.length) + marker;
}

/**
 * One git command in the jail's own directory, never through a shell, with
 * optional locks off so a read never takes the index lock. A failure keeps the
 * reason so the caller can tell "not a repository" from a real read failure.
 *
 * The environment is the same allowlist a confined shell gets — a read has no
 * business handing the provider key to a child — and `core.fsmonitor=false` is
 * forced on every command because repo-local config can otherwise make
 * `git status` run a repository-chosen program.
 */
export function runGit(
  args: readonly string[],
  cwd: string,
  options: GitRunOptions = {},
): Promise<GitRun> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-c", "core.fsmonitor=false", ...args],
      {
        cwd,
        env: {
          ...safeShellEnv(),
          ...(options.optionalLocks === false ? {} : { GIT_OPTIONAL_LOCKS: "0" }),
        },
        timeout: options.timeoutMs ?? GIT_TIMEOUT_MS,
        maxBuffer: options.maxBuffer ?? GIT_MAX_OUTPUT_BYTES,
        signal: options.signal,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve(ok({ stdout }));
          return;
        }
        const detail = stderr.trim();
        const code = error.code;
        const message = errorDiagnostic(detail, error.message);
        if (code === "ENOENT") resolve(err({ kind: "spawnFailed", message: "git is unavailable" }));
        else if (isAborted(options.signal))
          resolve(err({ kind: "aborted", message: "git command aborted" }));
        else if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
          resolve(
            err({
              kind: "outputTooLarge",
              message: `git output exceeded ${options.maxBuffer ?? GIT_MAX_OUTPUT_BYTES} bytes`,
            }),
          );
        else if (error.killed)
          resolve(
            err({
              kind: "timeout",
              message: `git command exceeded ${options.timeoutMs ?? GIT_TIMEOUT_MS} ms`,
            }),
          );
        else if (/not a git repository/i.test(`${detail}\n${error.message}`))
          resolve(err({ kind: "notRepository", message }));
        else
          resolve(err({ kind: "exit", status: typeof code === "number" ? code : null, message }));
      },
    );
  });
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function commandFailure(path: string, detail: string, retained = false): WorktreeError {
  const diagnostic = errorDiagnostic(detail, "git command failed");
  return {
    code: "WORKTREE_COMMAND_FAILED",
    field: "path",
    path,
    ...(retained ? { retained: true } : {}),
    diagnostic,
    message: /sandbox.*read-only|read-only file system/i.test(diagnostic)
      ? "Cannot create a worktree: the sandbox is read-only."
      : `Cannot create a worktree: git failed: ${diagnostic}.`,
  };
}

function existsError(path: string, pool = false): WorktreeError {
  return {
    code: "WORKTREE_EXISTS",
    field: "path",
    path,
    message: pool
      ? `Cannot create a worktree: ${path} is occupied; remove it or choose another workspace.`
      : `Cannot create a worktree: ${path} already exists. Enter an existing checkout with working_directory { cd }.`,
  };
}

async function entry(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
    )
      return undefined;
    throw error;
  }
}

/** Shared preflight and post-failure race classification; never forces or removes. */
async function classifyWorktreeConflict(
  root: string,
  name: string,
  destination: string,
  signal?: AbortSignal,
): Promise<WorktreeError | undefined> {
  if ((await entry(destination)) !== undefined) return existsError(destination);
  const branch = await runGit(
    ["show-ref", "--verify", "--quiet", `refs/heads/${name}`],
    root,
    signal === undefined ? {} : { signal },
  );
  if (branch.ok)
    return {
      code: "WORKTREE_EXISTS",
      field: "name",
      message: `Cannot create a worktree: branch "${name}" already exists. Enter an existing checkout with working_directory { cd }.`,
    };
  if (branch.error.kind !== "exit" || branch.error.status !== 1)
    return commandFailure(destination, branch.error.message);
  return undefined;
}

/** Inspect only: no allocation before all refusing reads have completed. */
async function inspectPool(pool: string): Promise<WorktreeError | "absent" | "guarded"> {
  const found = await entry(pool);
  if (found === undefined) return "absent";
  if (!found.isDirectory() || found.isSymbolicLink()) return existsError(pool, true);
  const ignore = join(pool, ".gitignore");
  try {
    const content = await readFile(ignore, "utf8");
    if (content.split(/\r?\n/).some((line) => line === "*")) {
      await access(pool, constants.W_OK);
      return "guarded";
    }
    return commandFailure(ignore, `pool ignore file ${ignore} must contain a line exactly *`);
  } catch (error) {
    return commandFailure(ignore, error instanceof Error ? error.message : String(error));
  }
}

export async function createGitWorktree(
  root: string,
  options: {
    readonly name: string;
    readonly from?: string;
    readonly signal?: AbortSignal;
    readonly context: Context;
    readonly env: ExecutionEnv;
    readonly timeoutMs?: number;
  },
): Promise<Result<WorktreeResult, WorktreeError>> {
  root = canonicalBestEffort(root);
  const pool = join(root, ".agents", "worktrees");
  const destination = join(pool, options.name);
  const signal = options.signal ?? options.context.abortSignal;
  try {
    if (isAborted(signal))
      return err(commandFailure(destination, "git command aborted before allocation"));
    const repository = await runGit(
      ["rev-parse", "--show-toplevel"],
      root,
      signal === undefined ? {} : { signal },
    );
    if (!repository.ok) {
      if (repository.error.kind !== "notRepository" && repository.error.kind !== "exit")
        return err(commandFailure(root, repository.error.message));
      return err({
        code: "WORKTREE_UNRESOLVED",
        field: "root",
        message: `Cannot create a worktree: ${root} is not a git work tree.`,
      });
    }
    const repositoryRoot = canonicalBestEffort(repository.value.stdout.trim());
    if (repositoryRoot !== root)
      return err({
        code: "WORKTREE_UNRESOLVED",
        field: "root",
        message: `Cannot create a worktree: the workspace root ${root} is not the repository root (${repositoryRoot}).`,
      });
    const invalidName: WorktreeError = {
      code: "WORKTREE_INVALID_INPUT",
      field: "name",
      message: `Cannot create a worktree: "${options.name}" is not a valid branch name.`,
    };
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(options.name)) return err(invalidName);
    const nameCheck = await runGit(
      ["check-ref-format", "--branch", options.name],
      root,
      signal === undefined ? {} : { signal },
    );
    if (!nameCheck.ok)
      return err(
        nameCheck.error.kind === "exit"
          ? invalidName
          : commandFailure(destination, nameCheck.error.message),
      );
    const from = options.from ?? "HEAD";
    if (from.length === 0 || from.startsWith("-") || /[\s\0]/.test(from))
      return err({
        code: "WORKTREE_INVALID_INPUT",
        field: "from",
        message: `Cannot create a worktree: "${from}" is not a commit, branch or tag.`,
      });
    const resolved = await runGit(
      ["rev-parse", "--verify", "--end-of-options", `${from}^{commit}`],
      root,
      signal === undefined ? {} : { signal },
    );
    if (
      !resolved.ok &&
      (resolved.error.kind === "spawnFailed" ||
        resolved.error.kind === "aborted" ||
        resolved.error.kind === "timeout" ||
        resolved.error.kind === "outputTooLarge")
    )
      return err(commandFailure(destination, resolved.error.message));
    if (!resolved.ok || resolved.value.stdout.trim().length === 0)
      return err({
        code: "WORKTREE_UNRESOLVED",
        field: "from",
        message: `Cannot create a worktree: "${from}" does not resolve to a commit.`,
      });
    const commit = resolved.value.stdout.trim();
    const conflict = await classifyWorktreeConflict(root, options.name, destination, signal);
    if (conflict !== undefined) return err(conflict);
    const verdict = await inspectPool(pool);
    if (verdict !== "absent" && verdict !== "guarded") return err(verdict);
    // A missing leaf has no realpath yet; its existing .agents parent may be a symlink.
    if (
      !isInsideRoot(root, canonicalBestEffort(join(root, ".agents"))) ||
      !isInsideRoot(root, canonicalBestEffort(pool))
    )
      return err(commandFailure(pool, `pool ${pool} resolves outside the workspace root`));
    if (isAborted(signal))
      return err(commandFailure(destination, "git command aborted before allocation"));
    if (verdict === "absent") {
      let created: string | undefined;
      try {
        created = await mkdir(pool, { recursive: true });
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "EEXIST") {
          const raced = await inspectPool(pool);
          if (raced !== "guarded")
            return err(typeof raced === "string" ? commandFailure(pool, error.message) : raced);
        } else
          return err(commandFailure(pool, error instanceof Error ? error.message : String(error)));
      }
      if (created !== undefined) {
        const ignore = join(pool, ".gitignore");
        try {
          await writeFile(ignore, "*\n", { flag: "wx" });
        } catch (error) {
          return err(
            commandFailure(ignore, error instanceof Error ? error.message : String(error)),
          );
        }
      } else {
        const raced = await inspectPool(pool);
        if (raced !== "guarded")
          return err(
            typeof raced === "string"
              ? commandFailure(pool, `pool ${pool} disappeared during creation`)
              : raced,
          );
      }
    }
    if (isAborted(signal))
      return err(commandFailure(destination, "git command aborted before add"));
    // Pi's execution port has seconds-based timeout and no maxBuffer. Enforce both
    // exact millisecond and byte bounds through this call's derived cancellation.
    const controller = new AbortController();
    const signals = [controller.signal, ...(signal === undefined ? [] : [signal])];
    const abortSignal = AbortSignal.any(signals);
    const context: Context = {
      abortSignal,
      telemetry: options.context.telemetry,
      value: (key) => options.context.value(key),
      toString: () => options.context.toString(),
    };
    const timeoutMs = options.timeoutMs ?? 300_000;
    let timedOut = false;
    let outputTooLarge = false;
    let bytes = 0;
    let diagnostic = "";
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const added = await options.env.exec(
        [
          "git",
          "-c",
          "core.fsmonitor=false",
          "-c",
          "core.hooksPath=",
          "worktree",
          "add",
          "-b",
          options.name,
          destination,
          commit,
        ],
        {
          cwd: root,
          inheritEnv: false,
          env: { ...safeShellEnv(), GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
          onOutput: (text, _context, info) => {
            bytes += Buffer.byteLength(text, "utf8");
            if (info.stream === "stderr" && diagnostic.length < GIT_ERROR_MAX_CHARS * 2)
              diagnostic += text.slice(0, GIT_ERROR_MAX_CHARS * 2 - diagnostic.length);
            if (bytes > GIT_MAX_OUTPUT_BYTES) {
              outputTooLarge = true;
              controller.abort();
            }
          },
        },
        context,
      );
      const retained = (await entry(destination)) !== undefined;
      if (
        timedOut ||
        outputTooLarge ||
        isAborted(signal) ||
        (!added.ok && added.error.code === "aborted")
      ) {
        const bound = timedOut
          ? `git command exceeded ${timeoutMs} ms`
          : outputTooLarge
            ? `git output exceeded ${GIT_MAX_OUTPUT_BYTES} bytes`
            : "git command aborted";
        return err(commandFailure(destination, bound, retained));
      }
      if (!added.ok || added.value.exitCode !== 0) {
        const failure = !added.ok ? added.error.message : diagnostic;
        const raced = await classifyWorktreeConflict(root, options.name, destination);
        if (raced?.code === "WORKTREE_EXISTS")
          return err({ ...raced, ...(retained ? { retained: true } : {}) });
        return err(commandFailure(destination, failure, retained));
      }
      return ok({
        path: canonicalBestEffort(destination),
        branch: options.name,
        baseCommit: commit,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    return err(
      commandFailure(
        destination,
        error instanceof Error ? error.message : String(error),
        await entry(destination).then(
          (value) => value !== undefined,
          () => false,
        ),
      ),
    );
  }
}

export async function readGitBranch(root: string): Promise<string | undefined> {
  const branch = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], root);
  return branch.ok ? branch.value.stdout.trim() || undefined : undefined;
}

export async function countPoolCheckouts(workspaceRoot: string): Promise<number | undefined> {
  const listed = await runGit(["worktree", "list", "--porcelain", "-z"], workspaceRoot);
  if (!listed.ok) return undefined;
  const pool = canonicalBestEffort(join(workspaceRoot, ".agents", "worktrees"));
  return listed.value.stdout
    .split("\0")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => canonicalBestEffort(line.slice(9)))
    .filter((path) => path !== pool && isInsideRoot(pool, path)).length;
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

type ChangeRecord = {
  readonly path: string;
  readonly status: GitChangeStatus;
  readonly modeChanged: boolean;
};

type Numstat = { readonly added: number; readonly deleted: number } | "binary";

function changeStatus(xy: string): GitChangeStatus {
  const staged = xy[0] ?? ".";
  const worktree = xy[1] ?? ".";
  if (staged === "R" || staged === "C" || worktree === "R" || worktree === "C") return "renamed";
  const codes = staged + worktree;
  if (codes.includes("D") && !codes.includes("A")) return "deleted";
  if (codes.includes("A")) return "added";
  return "modified";
}

/** The head and worktree modes differ, so the change touched the mode. */
function modeChanged(headMode: string, worktreeMode: string): boolean {
  return (
    headMode.length > 0 &&
    worktreeMode.length > 0 &&
    headMode !== "000000" &&
    worktreeMode !== "000000" &&
    headMode !== worktreeMode
  );
}

/**
 * `git status --porcelain=v2 -z`: one record per NUL-terminated token. A rename
 * carries its old path in the next token, which is why the parse is token-based.
 */
function parsePorcelainV2(output: string): ChangeRecord[] {
  const tokens = output.split("\0");
  const records: ChangeRecord[] = [];
  let index = 0;
  while (index < tokens.length) {
    const line = tokens[index] ?? "";
    index += 1;
    if (line.length === 0) continue;
    if (line.startsWith("? ")) {
      records.push({ path: line.slice(2), status: "untracked", modeChanged: false });
      continue;
    }
    if (line.startsWith("! ")) continue;
    if (line.startsWith("1 ")) {
      const fields = line.split(" ");
      records.push({
        path: fields.slice(8).join(" "),
        status: changeStatus(fields[1] ?? ".."),
        modeChanged: modeChanged(fields[3] ?? "", fields[5] ?? ""),
      });
      continue;
    }
    if (line.startsWith("2 ")) {
      const fields = line.split(" ");
      index += 1; // the old path token
      records.push({
        path: fields.slice(9).join(" "),
        status: changeStatus(fields[1] ?? ".."),
        modeChanged: modeChanged(fields[3] ?? "", fields[5] ?? ""),
      });
      continue;
    }
    if (line.startsWith("u ")) {
      const fields = line.split(" ");
      records.push({
        path: fields.slice(10).join(" "),
        status: "modified",
        modeChanged: false,
      });
    }
  }
  return records;
}

type BranchStatus = {
  readonly branch: string;
  readonly head: "attached" | "detached" | "unborn";
  readonly changes: string;
};

/** Split the NUL-delimited branch records from changes without treating a rename's old path as a header. */
function parseBranchStatus(output: string): Result<BranchStatus, string> {
  let oid: string | undefined;
  let branch: string | undefined;
  const changes: string[] = [];
  const tokens = output.split("\0");
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? "";
    if (token.startsWith("# branch.oid ")) {
      if (oid !== undefined) return err("git status returned duplicate branch.oid records");
      oid = token.slice(13);
    } else if (token.startsWith("# branch.head ")) {
      if (branch !== undefined) return err("git status returned duplicate branch.head records");
      branch = token.slice(14);
    } else if (!token.startsWith("# branch.")) {
      changes.push(token);
      if (token.startsWith("2 ")) {
        index += 1;
        changes.push(tokens[index] ?? "");
      }
    }
  }
  if (oid === undefined || (oid !== "(initial)" && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid)))
    return err("git status returned an unrecognized branch.oid record");
  if (
    branch === undefined ||
    branch.length === 0 ||
    Array.from(branch).some((character) => {
      const code = character.charCodeAt(0);
      return code <= 32 || code === 127;
    }) ||
    (branch === "(detached)" && oid === "(initial)")
  )
    return err("git status returned an unrecognized branch.head record");
  return ok({
    branch: branch === "(detached)" ? "HEAD" : branch,
    head: oid === "(initial)" ? "unborn" : branch === "(detached)" ? "detached" : "attached",
    changes: changes.join("\0"),
  });
}

/** `--numstat -z` rows: `added\tdeleted\tpath`, where `-` is a binary file. */
function parseNumstat(output: string): Map<string, Numstat> {
  const stats = new Map<string, Numstat>();
  const tokens = output.split("\0");
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index] ?? "";
    index += 1;
    if (token.length === 0) continue;
    const fields = token.split("\t");
    let path = fields.slice(2).join("\t");
    if (path.length === 0) {
      // A rename record is `added\tdeleted\t\0oldPath\0newPath\0`: both path
      // tokens belong to this row, and the stat belongs to the new path the
      // status record names. Consuming only the old path made the next record's
      // first field read as a path and silently dropped its own stat.
      const newPath = tokens[index + 1];
      if (newPath === undefined) break;
      path = newPath;
      index += 2;
    }
    if (path.length === 0) continue;
    const added = fields[0] ?? "";
    const deleted = fields[1] ?? "";
    stats.set(
      path,
      added === "-" || deleted === "-"
        ? "binary"
        : { added: Number.parseInt(added, 10) || 0, deleted: Number.parseInt(deleted, 10) || 0 },
    );
  }
  return stats;
}

function mergeNumstat(into: Map<string, Numstat>, from: Map<string, Numstat>): void {
  for (const [path, entry] of from) into.set(path, entry);
}

/** Line counts for staged and unstaged work. An unborn HEAD needs the pair, without a failing HEAD probe. */
async function readNumstat(root: string, unborn: boolean): Promise<Map<string, Numstat>> {
  if (!unborn) {
    const againstHead = await runGit(["diff", "HEAD", "--numstat", "-z", "-M"], root);
    return parseNumstat(againstHead.ok ? againstHead.value.stdout : "");
  }
  const staged = await runGit(["diff", "--cached", "--numstat", "-z", "-M"], root);
  const unstaged = await runGit(["diff", "--numstat", "-z", "-M"], root);
  const stats = parseNumstat(staged.ok ? staged.value.stdout : "");
  mergeNumstat(stats, parseNumstat(unstaged.ok ? unstaged.value.stdout : ""));
  return stats;
}

/**
 * The bound root's working tree as a summary. A root that is not a repository is
 * the empty summary with no branch, so the page renders nothing rather than
 * "0 changed files"; a read that fails for any other reason is a `gitError`
 * instead. No per-file diff is read in this phase.
 */
export async function readGitSummary(root: string): Promise<GitRead> {
  // A bound directory removed after binding is a real failure, not a repository.
  if (!(await isDirectory(root))) return { gitError: "workspace directory no longer exists" };

  const status = await runGit(
    ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"],
    root,
  );
  if (!status.ok) {
    if (status.error.kind === "notRepository")
      return { git: { ...emptyGitSummary(), repository: false } };
    if (status.error.kind === "spawnFailed") return { gitError: "git is unavailable" };
    return { gitError: status.error.message };
  }

  const parsed = parseBranchStatus(status.value.stdout);
  if (!parsed.ok) return { gitError: parsed.error };
  const { branch, head, changes: changeText } = parsed.value;
  const toplevel = await runGit(["rev-parse", "--show-toplevel"], root);
  const workspaceIsRoot = toplevel.ok
    ? canonicalBestEffort(toplevel.value.stdout.trim()) === canonicalBestEffort(root)
    : undefined;
  const stats = await readNumstat(root, head === "unborn");
  const records = parsePorcelainV2(changeText);

  const rows: GitChangeView[] = records.map((record) => {
    const stat = stats.get(record.path);
    const lines =
      record.status === "untracked" || stat === undefined || stat === "binary" ? undefined : stat;
    return {
      path: record.path,
      status: record.status,
      ...(lines === undefined ? {} : { added: lines.added }),
      ...(lines === undefined ? {} : { deleted: lines.deleted }),
      binary: stat === "binary",
      // A mode-only change moved a mode and no line.
      modeOnly:
        record.modeChanged && lines !== undefined && lines.added === 0 && lines.deleted === 0,
    };
  });
  const changes = rows.slice(0, GIT_CHANGE_LIMIT);
  return {
    git: {
      repository: true,
      ...(workspaceIsRoot === undefined ? {} : { workspaceIsRoot }),
      head,
      branch,
      changes,
      total: rows.length,
      omitted: rows.length - changes.length,
      truncated: rows.length > changes.length,
    },
  };
}
