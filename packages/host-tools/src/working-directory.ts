import { isAbsolute, resolve } from "node:path";
import {
  defineDoc,
  defineTool,
  type ConversationId,
  type Harness,
  type ToolExecutionApi,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { INSIDE_DATA_DIR, OUTSIDE_WORKSPACE } from "@durable-agents/host-workspace";
import { Type, type TSchema } from "typebox";
import { textOutput } from "./text-output.js";
import type { JsonValue, ToolContext } from "./types.js";

/**
 * The session's effective directory. `pi.agent.cwd` stays the workspace binding
 * (rail, jail root, sandbox root). This document is the directory new shells and
 * relative reads use. Absent means the workspace root.
 *
 * Pi rebuilds the execution environment per call from the agent cwd and does not
 * cache it, so assigning `env.cwd` on one call cannot move another session. The
 * wrap sets that call's cwd from this document when the path still exists inside
 * the jail. Callers that omit a shell cwd still land on the jail root.
 */

const WORKING_DIRECTORY_TOOL_NAME = "working_directory";

export const WORKING_DIRECTORY_NOTICE_SOURCE = "working-directory";

export const WORKING_DIRECTORY_NOTICE_PRODUCER = "host";

export const WORKING_DIRECTORY_NOTICE_FORM = "notice";

export const WORKING_DIRECTORY_NOTICE_KEY = "working-directory:notice";

const EMPTY_CD = "working-directory: cd must not be empty";

/** Upstream's missing-directory sentence. The path is the one the caller named. */
function missingDirectoryError(path: string): string {
  return `working-directory: directory does not exist: ${JSON.stringify(path)}`;
}

/** Upstream's change notice. */
export function directoryChangeNotice(previous: string, next: string): string {
  return `The working directory changed from ${JSON.stringify(previous)} to ${JSON.stringify(next)}.`;
}

/** Upstream's recovery notice. */
export function directoryRecoveryNotice(previous: string, next: string): string {
  return (
    `The working directory ${JSON.stringify(previous)} is unavailable. ` +
    `The working directory is now ${JSON.stringify(next)}.`
  );
}

type WorkingDirectoryState = {
  cwd: string;
};

/**
 * Latest-only. Fork copies the current directory. An empty `cwd` is absent: the
 * workspace root is the effective directory until a change is committed.
 */
export const WorkingDirectoryDoc = defineDoc<WorkingDirectoryState>({
  kind: "da.working-directory",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ cwd: "" }),
});

/**
 * The one writer of a fork reset: the child's effective directory is the directory it
 * was started at, not the parent's. The owner of `da.working-directory` remains this
 * module (the tool writes the same document for a reader's own `cd`).
 */
export async function writeWorkingDirectory(
  runtime: Awaited<ReturnType<typeof Harness.open>>,
  id: ConversationId,
  cwd: string,
  context: ToolContext,
): Promise<void> {
  await runtime.commit(async (tx) => {
    const draft = await tx.doc(WorkingDirectoryDoc, id);
    draft.cwd = cwd;
  }, context);
}

export interface DirectoryChange {
  readonly sessionId: string;
  readonly previous: string;
  readonly next: string;
  readonly recovered: boolean;
  readonly notice: string;
}

export interface WorkingDirectoryToolOptions {
  /** Admits the sourced notice and refreshes the runtime snapshot. A throw is reported, not a tool failure. */
  readonly onChanged?: (change: DirectoryChange) => void | Promise<void>;
  readonly onReport?: (error: unknown) => void;
}

const parameters = Type.Object({
  cd: Type.Optional(
    Type.String({
      description:
        "Existing directory to enter. A relative path uses the current directory. Omit to read it.",
    }),
  ),
});

const outputSchema = Type.Object({
  cwd: Type.String({ description: "Current absolute working directory." }),
});

const DESCRIPTION =
  "Read the current working directory, or change it with cd. Relative paths use the current directory. " +
  "Existing shells and running processes keep their own directories. The workspace root and its sandbox " +
  "boundary do not move.";

type ToolFailure = {
  output: ReturnType<typeof textOutput>;
  isError: true;
  details: { error: string };
};

type ToolSuccess = {
  output: ReturnType<typeof textOutput>;
  structuredOutput: { cwd: string };
  details: { cwd: string };
};

function errorResult(message: string): ToolFailure {
  return { output: textOutput(message), isError: true, details: { error: message } };
}

function success(cwd: string): ToolSuccess {
  return { output: textOutput(cwd), structuredOutput: { cwd }, details: { cwd } };
}

export async function workspaceRootForCall(
  api: ToolExecutionApi,
  context: ToolContext,
): Promise<string | undefined> {
  const agent = await api.agent(context);
  const cwd = agent.cwd;
  return typeof cwd === "string" && cwd.length > 0 ? cwd : undefined;
}

export async function storedDirectory(
  api: ToolExecutionApi,
  context: ToolContext,
): Promise<string | undefined> {
  const stored = await api.snapshot(WorkingDirectoryDoc, api.conversationId, context);
  const cwd = stored?.cwd;
  return cwd === undefined || cwd.length === 0 ? undefined : cwd;
}

type DirectoryLookup =
  | { readonly kind: "directory"; readonly directory: string }
  | { readonly kind: "refused"; readonly error: string }
  | { readonly kind: "missing" };

async function lookupDirectory(
  env: ExecutionEnv,
  path: string,
  context: ToolContext,
): Promise<DirectoryLookup> {
  const absolute = await env.absolutePath(path, context);
  if (!absolute.ok) {
    if (
      absolute.error.message === OUTSIDE_WORKSPACE ||
      absolute.error.message === INSIDE_DATA_DIR
    ) {
      return { kind: "refused", error: absolute.error.message };
    }
    return { kind: "missing" };
  }
  const canonical = await env.canonicalPath(absolute.value, context);
  const directory = canonical.ok ? canonical.value : absolute.value;
  const info = await env.fileInfo(directory, context);
  if (!info.ok || info.value.kind !== "directory") return { kind: "missing" };
  return { kind: "directory", directory };
}

/**
 * The effective directory for this call, when it still exists inside the jail.
 * A missing or refused path returns undefined so the call stays on the workspace
 * root. Recovery is the tool's read path, not a silent commit here.
 */
export async function effectiveDirectoryForCall(
  api: ToolExecutionApi,
  context: ToolContext,
): Promise<string | undefined> {
  const env = api.env;
  if (env === undefined) return undefined;
  const stored = await storedDirectory(api, context);
  if (stored === undefined) return undefined;
  const lookup = await lookupDirectory(env, stored, context);
  return lookup.kind === "directory" ? lookup.directory : undefined;
}

/** Commit the directory first; a failed notice is reported without undoing the state change. */
export async function commitDirectoryChange(
  api: ToolExecutionApi,
  context: ToolContext,
  change: Pick<DirectoryChange, "previous" | "next" | "recovered">,
  options: WorkingDirectoryToolOptions,
): Promise<void> {
  await api.commit(async (tx) => {
    const draft = await tx.doc(WorkingDirectoryDoc, api.conversationId);
    draft.cwd = change.next;
  }, context);
  await notify(api, change, options);
}

/**
 * Set this call's environment cwd to the effective directory before the tool
 * resolves a relative path or starts a shell.
 */
export function withEffectiveDirectory<TParameters extends TSchema, TDetails extends JsonValue>(
  tool: ToolRegistration<TParameters, TDetails>,
): ToolRegistration<TParameters, TDetails> {
  return {
    ...tool,
    async execute(args, api, context) {
      const env = api.env;
      if (env !== undefined) {
        const effective = await effectiveDirectoryForCall(api, context);
        if (effective !== undefined) env.cwd = effective;
      }
      return tool.execute(args, api, context);
    },
  };
}

/** Resolve a `cd` against the current effective directory. Absolute paths stay absolute. */
function resolveWorkingDirectory(cd: string, base: string): string {
  return isAbsolute(cd) ? resolve(cd) : resolve(base, cd);
}

type Runtime = Awaited<ReturnType<typeof Harness.open>>;

/** The stored effective directory, or undefined when the host has never written one. */
export async function readWorkingDirectory(
  harness: Runtime,
  id: ConversationId,
  context: ToolContext,
): Promise<string | undefined> {
  const value = await harness.snapshot(WorkingDirectoryDoc, id, context);
  if (value === undefined) return undefined;
  const cwd = value.cwd;
  return cwd === undefined || cwd.length === 0 ? undefined : cwd;
}

export function createWorkingDirectoryTool(
  options: WorkingDirectoryToolOptions = {},
): ToolRegistration<typeof parameters> {
  return defineTool({
    name: WORKING_DIRECTORY_TOOL_NAME,
    description: DESCRIPTION,
    parameters,
    structuredOutputSchema: outputSchema,
    async execute(args, api, context) {
      const env = api.env;
      if (env === undefined) {
        return errorResult("working-directory: this host has no execution environment");
      }
      const root = await workspaceRootForCall(api, context);
      if (root === undefined) return errorResult("working-directory: the session has no workspace");
      const stored = await storedDirectory(api, context);
      const current = stored ?? root;
      if (args.cd === "") return errorResult(EMPTY_CD);
      if (args.cd === undefined) return readOrRecover(api, context, env, root, current, options);
      return changeDirectory(api, context, env, current, args.cd, options);
    },
  });
}

async function readOrRecover(
  api: ToolExecutionApi,
  context: ToolContext,
  env: ExecutionEnv,
  root: string,
  current: string,
  options: WorkingDirectoryToolOptions,
): Promise<ToolSuccess | ToolFailure> {
  const lookup = await lookupDirectory(env, current, context);
  if (lookup.kind === "directory") return success(lookup.directory);
  if (current === root) return errorResult(missingDirectoryError(root));
  await commitDirectoryChange(
    api,
    context,
    { previous: current, next: root, recovered: true },
    options,
  );
  return success(root);
}

async function changeDirectory(
  api: ToolExecutionApi,
  context: ToolContext,
  env: ExecutionEnv,
  current: string,
  cd: string,
  options: WorkingDirectoryToolOptions,
): Promise<ToolSuccess | ToolFailure> {
  const requested = resolveWorkingDirectory(cd, current);
  const lookup = await lookupDirectory(env, requested, context);
  if (lookup.kind === "missing") return errorResult(missingDirectoryError(cd));
  if (lookup.kind === "refused") return errorResult(lookup.error);
  if (lookup.directory === current) return success(current);
  await commitDirectoryChange(
    api,
    context,
    { previous: current, next: lookup.directory, recovered: false },
    options,
  );
  return success(lookup.directory);
}

async function notify(
  api: ToolExecutionApi,
  change: { readonly previous: string; readonly next: string; readonly recovered: boolean },
  options: WorkingDirectoryToolOptions,
): Promise<void> {
  if (options.onChanged === undefined) return;
  const notice = change.recovered
    ? directoryRecoveryNotice(change.previous, change.next)
    : directoryChangeNotice(change.previous, change.next);
  try {
    await options.onChanged({
      sessionId: String(api.conversationId),
      previous: change.previous,
      next: change.next,
      recovered: change.recovered,
      notice,
    });
  } catch (error) {
    options.onReport?.(error);
  }
}
