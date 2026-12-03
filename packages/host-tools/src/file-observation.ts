import type {
  ToolExecutionApi,
  ToolRegistration,
  ToolExecutionResult,
} from "@earendil-works/pi-durable";
import { FileError, type ExecutionEnv, type FileInfo } from "@earendil-works/pi-durable/env";
import type { JsonValue, ToolContext } from "./types.js";
import { textOutput } from "./text-output.js";
import { closestLine } from "./edit-miss.js";
import { shellReadPaths } from "./shell-read.js";
import { isToolPark } from "./tool-park.js";

export const FILE_NOT_OBSERVED = "FS_NOT_OBSERVED";
export const FILE_STALE_VERSION = "FS_STALE_VERSION";

/**
 * The largest observed file this wrapper reads before a `write` to build its diff.
 *
 * Upstream's local backend defaults `diffBasisMaxBytes` to 10 MiB and treats that bound as
 * exclusive (`packages/fs/fs-local/src/index.ts:49-57,233-244` at the pinned checkout);
 * this gate is inclusive (`size <= DIFF_BASIS_MAX_BYTES`) on purpose.
 */
export const DIFF_BASIS_MAX_BYTES = 10 * 1024 * 1024;

/** One successful file tool call the host may react to: the prompt/instructions refresh trigger. */
export interface FileTouch {
  /** The internal conversation id string (`String(api.conversationId)`) the call ran in. */
  readonly sessionId: string;
  /** The canonical path the tool read, wrote or edited. */
  readonly path: string;
  /** The first-party file tool that succeeded. */
  readonly tool: "read" | "write" | "edit";
}

/**
 * Who watches successful file tools. Both channels are host-supplied, so this package
 * never imports the host's transport or prompt modules: a touch is reported to the
 * composition root, which owns the instruction reconciler.
 */
export interface FileObservationHooks {
  /**
   * Called after a successful `read`/`write`/`edit` with the canonical path. Awaited, so a
   * reconciler that must admit context before the tool result commits can do so here.
   */
  readonly onFileTouched?: (sessionId: string, path: string) => void | Promise<void>;
  /** Reports a throwing or rejecting touch callback; it must not throw. */
  readonly onFileTouchedError?: (error: unknown, touch: FileTouch) => void;
}

type Observation =
  | { readonly kind: "absent" }
  | {
      readonly kind: "file";
      readonly size: number;
      readonly mtimeMs: number;
    };

function requestedPath(args: unknown): string | undefined {
  if (typeof args !== "object" || args === null) return undefined;
  const path = (args as { readonly path?: unknown }).path;
  return typeof path === "string" ? path : undefined;
}

function isNotFound(error: unknown): boolean {
  return error instanceof FileError && error.code === "not_found";
}

/** The canonical path a file change is recorded under, or the reason the path has none. */
type ObservationPath = { readonly key: string } | { readonly error: FileError };

async function observationPath(
  path: string,
  env: ExecutionEnv,
  context: ToolContext,
): Promise<ObservationPath> {
  const canonical = await env.canonicalPath(path, context);
  if (canonical.ok) return { key: canonical.value };
  if (canonical.error.code !== "not_found") return { error: canonical.error };
  const absolute = await env.absolutePath(path, context);
  return absolute.ok ? { key: absolute.value } : { error: absolute.error };
}

/**
 * Why a path has no observation. A path the environment refuses is not a stale file and a
 * re-read cannot clear it: the file tools are confined to the workspace, so a path outside
 * it needs a different location, not a different read.
 */
function unobservableReason(error: FileError, env: ExecutionEnv): string {
  return error.code === "permission_denied"
    ? `this path is outside the workspace the file tools may write (${env.cwd})`
    : `the environment cannot observe this path (${error.code})`;
}

function observedFile(info: FileInfo): Observation {
  return { kind: "file", size: info.size, mtimeMs: info.mtimeMs };
}

function matchesObservation(observation: Observation, info: FileInfo): boolean {
  return (
    info.kind !== "directory" &&
    observation.kind === "file" &&
    observation.size === info.size &&
    observation.mtimeMs === info.mtimeMs
  );
}

function refusal(code: string, message: string): ToolExecutionResult {
  const details: JsonValue = { code, error: message };
  return { output: textOutput(message), isError: true, details };
}

function lineList(content: string): string[] {
  if (content.length === 0) return [];
  const lines = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function writeDiff(path: string, before: string, after: string): string {
  const oldLines = lineList(before);
  const newLines = lineList(after);
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - suffix - 1] === newLines[newLines.length - suffix - 1]
  ) {
    suffix += 1;
  }
  const removed = oldLines.slice(prefix, oldLines.length - suffix);
  const added = newLines.slice(prefix, newLines.length - suffix);
  const oldStart = removed.length === 0 ? prefix : prefix + 1;
  const newStart = added.length === 0 ? prefix : prefix + 1;
  const hunk = `@@ -${oldStart},${removed.length} +${newStart},${added.length} @@`;
  return [
    `--- a/${path}`,
    `+++ b/${path}`,
    hunk,
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
  ].join("\n");
}

function withWriteDetails(
  result: ToolExecutionResult,
  path: string,
  diff: string,
): ToolExecutionResult {
  const details =
    typeof result.details === "object" && result.details !== null && !Array.isArray(result.details)
      ? { ...result.details, path, diff }
      : { path, diff };
  return { ...result, details };
}

/** Report one successful touch; neither the callback nor its reporter can fail the tool. */
async function notifyTouched(hooks: FileObservationHooks, touch: FileTouch): Promise<void> {
  const onFileTouched = hooks.onFileTouched;
  if (onFileTouched === undefined) return;
  try {
    await onFileTouched(touch.sessionId, touch.path);
  } catch (error) {
    if (hooks.onFileTouchedError === undefined) return;
    try {
      hooks.onFileTouchedError(error, touch);
    } catch {
      // A reporter must not fail the tool either.
    }
  }
}

async function currentMatches(
  observation: Observation,
  path: string,
  env: ExecutionEnv,
  context: ToolContext,
): Promise<boolean> {
  const current = await env.fileInfo(path, context);
  if (observation.kind === "absent") {
    return !current.ok && current.error.code === "not_found";
  }
  return current.ok && matchesObservation(observation, current.value);
}

/** The text a tool result carries, for the one place an error is inspected. */
function resultText(result: ToolExecutionResult): string {
  const output: unknown = result.output;
  if (typeof output === "string") return output;
  if (!Array.isArray(output)) return "";
  const parts: string[] = [];
  for (const part of output) {
    if (typeof part === "string") parts.push(part);
    else if (typeof part === "object" && part !== null) {
      const text = (part as { readonly text?: unknown }).text;
      if (typeof text === "string") parts.push(text);
    }
  }
  return parts.join("\n");
}

/** The text an edit asked for, from either argument shape the edit tool accepts. */
function requestedEditText(args: unknown): string | undefined {
  if (typeof args !== "object" || args === null) return undefined;
  const record = args as { readonly oldText?: unknown; readonly edits?: unknown };
  if (typeof record.oldText === "string") return record.oldText;
  if (!Array.isArray(record.edits)) return undefined;
  for (const edit of record.edits) {
    if (typeof edit !== "object" || edit === null) continue;
    const oldText = (edit as { readonly oldText?: unknown }).oldText;
    if (typeof oldText === "string") return oldText;
  }
  return undefined;
}

const EDIT_MISS = /could not find the exact text/i;
/** The largest file the miss hint reads back: past this, a re-read is the cheaper answer. */
const EDIT_HINT_MAX_CHARACTERS = 2 * 1024 * 1024;

/**
 * Answer an edit's "could not find the exact text" with the line it most nearly named.
 * The hint adds a location to an error that has none; it never edits and never claims the
 * line is the one the caller meant.
 */
async function withEditMissHint(
  result: ToolExecutionResult,
  args: unknown,
  key: string,
  env: ExecutionEnv,
  context: ToolContext,
): Promise<ToolExecutionResult> {
  const text = resultText(result);
  if (!EDIT_MISS.test(text)) return result;
  const needle = requestedEditText(args);
  if (needle === undefined) return result;
  const file = await env.readTextFile(key, context);
  if (!file.ok || file.value.length > EDIT_HINT_MAX_CHARACTERS) return result;
  const closest = closestLine(file.value, needle);
  if (closest === undefined) return result;
  return {
    ...result,
    output: textOutput(
      `${text}\nThe closest line is ${closest.line}: ${closest.text}\nThe request's text differs from the file on disk; read that region before the next edit.`,
    ),
  };
}

/**
 * A host-local, per-session read-before-mutate gate. The token is intentionally the
 * metadata pi-durable exposes, so this is a best-effort stale check, not an atomic lock.
 */
export function withFileObservation(
  tool: ToolRegistration,
  observedBySession: Map<string, Map<string, Observation>>,
  hooks: FileObservationHooks = {},
): ToolRegistration {
  if (!["read", "write", "edit"].includes(tool.name)) return tool;
  return {
    ...tool,
    // A write/edit changes the file a later call in the same round may read or write,
    // so the round runs one call at a time (Pi 1.4's round-level mode). Reads stay
    // parallel: the wrapper returns them with the tool's own default.
    ...(tool.name === "read" ? {} : { executionMode: "sequential" as const }),
    async execute(args, api: ToolExecutionApi, context: ToolContext) {
      const path = requestedPath(args);
      const env = api.env;
      if (path === undefined || env === undefined) return tool.execute(args, api, context);

      const sessionId = String(api.conversationId);
      let observed = observedBySession.get(sessionId);
      if (observed === undefined) {
        observed = new Map();
        observedBySession.set(sessionId, observed);
      }
      const resolution = await observationPath(path, env, context);
      if ("error" in resolution) {
        if (tool.name === "read") return tool.execute(args, api, context);
        return refusal(
          FILE_STALE_VERSION,
          `Cannot ${tool.name} ${path}: ${unobservableReason(resolution.error, env)}.`,
        );
      }
      const key = resolution.key;

      if (tool.name === "read") {
        const before = await env.fileInfo(key, context);
        try {
          const result = await tool.execute(args, api, context);
          if (isToolPark(result)) return result;
          const after = await env.fileInfo(key, context);
          // A refused read (for example the binary gate's FS_NOT_TEXT) never handed the
          // model the file, so it must not satisfy a later mutation's read-before-mutate
          // gate. Only a successful read records the observation it saw.
          if (
            result.isError !== true &&
            before.ok &&
            after.ok &&
            before.value.size === after.value.size &&
            before.value.mtimeMs === after.value.mtimeMs
          ) {
            observed.set(key, observedFile(after.value));
          } else {
            observed.delete(key);
          }
          if (result.isError !== true) {
            await notifyTouched(hooks, { sessionId, path: key, tool: "read" });
          }
          return result;
        } catch (error) {
          if (!before.ok && before.error.code === "not_found" && isNotFound(error)) {
            observed.set(key, { kind: "absent" });
          }
          throw error;
        }
      }

      let observation = observed.get(key);
      if (observation === undefined) {
        // A create has no version to check. The gate exists so a mutation cannot land on a
        // version the session has not seen; a path that provably does not exist has no
        // such version, so a `write` may create it exactly as a `read` of the 404 would
        // have admitted it. An `edit` has nothing to edit and keeps the refusal, and a
        // path that exists but was never read still needs its read.
        const current = tool.name === "write" ? await env.fileInfo(key, context) : undefined;
        if (current !== undefined && !current.ok && current.error.code === "not_found") {
          observation = { kind: "absent" };
        } else {
          return refusal(
            FILE_NOT_OBSERVED,
            `Cannot ${tool.name} ${path}: read the file first. Re-read it, then retry the change.`,
          );
        }
      }
      if (!(await currentMatches(observation, key, env, context))) {
        observed.delete(key);
        return refusal(
          FILE_STALE_VERSION,
          `Cannot ${tool.name} ${path}: the file changed since it was read. Re-read it, then retry the change.`,
        );
      }

      // The before-content exists only to build a write's diff: an edit never carries one
      // and Pi's edit reads the file itself. Over the diff basis the write proceeds without
      // one instead of reading a file whose size was already recorded past the bound.
      let beforeContent: string | undefined;
      if (tool.name === "write") {
        if (observation.kind === "absent") {
          beforeContent = "";
        } else if (observation.size <= DIFF_BASIS_MAX_BYTES) {
          const read = await env.readTextFile(key, context);
          if (!read.ok) {
            observed.delete(key);
            return refusal(
              FILE_STALE_VERSION,
              `Cannot ${tool.name} ${path}: the file could not be re-read for a safe change. Read it again before retrying.`,
            );
          }
          beforeContent = read.value;
        }
      }

      const result = await tool.execute(args, api, context);
      if (isToolPark(result)) return result;
      if (result.isError === true) {
        // A refused edit never changed the file, so its observation still stands; the hint
        // only adds the location the tool's own message omitted.
        return tool.name === "edit" ? withEditMissHint(result, args, key, env, context) : result;
      }

      const after = await env.fileInfo(key, context);
      if (after.ok) observed.set(key, observedFile(after.value));
      else observed.delete(key);
      // A file this call created had no canonical path when the call started; resolve it now so
      // the host's instruction reconciler matches the path the filesystem will report.
      let touchPath = key;
      if (observation.kind === "absent") {
        const canonical = await env.canonicalPath(key, context);
        if (canonical.ok) touchPath = canonical.value;
      }
      await notifyTouched(hooks, {
        sessionId,
        path: touchPath,
        tool: tool.name === "write" ? "write" : "edit",
      });

      if (tool.name !== "write") return result;
      const content =
        typeof args === "object" && args !== null
          ? (args as { readonly content?: unknown }).content
          : undefined;
      if (typeof content !== "string" || beforeContent === undefined) return result;
      return withWriteDetails(result, path, writeDiff(path, beforeContent, content));
    },
  };
}

/** The shell tools whose simple reads the observation gate records. POSIX shapes only. */
const SHELL_READ_TOOL_NAMES: ReadonlySet<string> = new Set(["bash"]);

/** The command one shell call runs, when the call has one. */
function requestedCommand(args: unknown): string | undefined {
  if (typeof args !== "object" || args === null) return undefined;
  const command = (args as { readonly command?: unknown }).command;
  return typeof command === "string" ? command : undefined;
}

/**
 * Record a simple shell read as an observation of the file it read.
 *
 * The gate's question is "has this session seen the current version of the file", and a
 * `cat`/`head`/`tail`/`sed -n '<range>p'`/`nl`/`wc` of one file answers it exactly as
 * Pi's `read` tool does — including the paginated read, which records its observation
 * whatever range it printed. A command list is read segment by segment (`;`, `&&`, a
 * leading `cd`, an `echo` banner), so the multi-file read a session actually types —
 * `sed -n 1,80p a; echo ====; sed -n 1,80p b` — records both files. A list with any
 * segment outside that shape (a mutation, a pipeline, a redirection, a glob, a substitution)
 * records nothing, so the previous behaviour stands.
 *
 * The metadata is sampled before and after the call and only recorded when it did not
 * move, the same rule the `read` branch applies: a file that changed while the command
 * ran was not the version the model saw.
 */
export function withShellObservation(
  tool: ToolRegistration,
  observedBySession: Map<string, Map<string, Observation>>,
  hooks: FileObservationHooks = {},
): ToolRegistration {
  if (!SHELL_READ_TOOL_NAMES.has(tool.name)) return tool;
  return {
    ...tool,
    async execute(args, api: ToolExecutionApi, context: ToolContext) {
      const command = requestedCommand(args);
      const env = api.env;
      if (command === undefined || env === undefined) return tool.execute(args, api, context);
      const paths = shellReadPaths(command);
      if (paths.length === 0) return tool.execute(args, api, context);

      const sessionId = String(api.conversationId);
      let observed = observedBySession.get(sessionId);
      if (observed === undefined) {
        observed = new Map();
        observedBySession.set(sessionId, observed);
      }
      const readable: { key: string; before: FileInfo }[] = [];
      for (const path of paths) {
        const resolution = await observationPath(path, env, context);
        if ("error" in resolution) continue;
        const before = await env.fileInfo(resolution.key, context);
        if (!before.ok || before.value.kind === "directory") continue;
        readable.push({ key: resolution.key, before: before.value });
      }
      const result = await tool.execute(args, api, context);
      if (isToolPark(result)) return result;
      if (result.isError === true || readable.length === 0) return result;
      for (const { key, before } of readable) {
        const after = await env.fileInfo(key, context);
        if (!after.ok) continue;
        if (after.value.size !== before.size || after.value.mtimeMs !== before.mtimeMs) continue;
        observed.set(key, observedFile(after.value));
        // The same touch a successful `read` reports: the host's instruction reconciler
        // admits a subtree's `AGENTS.md` on the first file the session reads below it.
        await notifyTouched(hooks, { sessionId, path: key, tool: "read" });
      }
      return result;
    },
  };
}
