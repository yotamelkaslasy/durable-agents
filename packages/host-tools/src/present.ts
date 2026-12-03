import { isAbsolute, relative, sep } from "node:path";
import type { ExecutionEnv, FileError } from "@earendil-works/pi-durable/env";
import {
  defineDoc,
  defineTool,
  type ConversationId,
  type Harness,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import type { PresentedFileView, PresentedView } from "@durable-agents/contracts";
import { Type } from "typebox";
import { OUTSIDE_WORKSPACE } from "@durable-agents/host-workspace";
import { isSecretEnvPath } from "./secret-path.js";
import type { ToolContext } from "./types.js";
import { textOutput } from "./text-output.js";

/**
 * `present`: declare finished files to the user. Every path is resolved through
 * the same jail as the file tools — the call's own `ExecutionEnv` — and answered
 * by a **stat, never by reading content**, so a multi-megabyte or binary file is
 * never opened to answer a yes/no question. The durable half is the `da.presented`
 * conversation document.
 *
 * `needsApproval` is not a thing on pi-durable: this tool is not gated.
 */

/** The document's own payload: a mutable JSON shape, so a draft can be written. */
type PresentedState = { files: { path: string; description: string }[] };

/**
 * Latest-only conversation document. A successful call replaces it whole.
 * @public Exported so the host can read the declaration the `present` tool writes.
 */
export const PresentedDoc = defineDoc<PresentedState>({
  kind: "da.presented",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ files: [] }),
});

/**
 * The one writer of a fork reset: a child starts with no inherited deliverables.
 * The owner of `da.presented` remains this module.
 */
export async function resetPresented(
  runtime: Awaited<ReturnType<typeof Harness.open>>,
  id: ConversationId,
  context: ToolContext,
): Promise<void> {
  await runtime.commit(async (tx) => {
    const draft = await tx.doc(PresentedDoc, id);
    draft.files = [];
  }, context);
}

type Runtime = Awaited<ReturnType<typeof Harness.open>>;

/** The reference's tolerant decode: a row that is not the stored shape is no declaration, never a throw. */
function presentedFromStored(stored: Readonly<PresentedState>): PresentedFileView[] | undefined {
  const raw: unknown = stored.files;
  if (!Array.isArray(raw)) return undefined;
  const files: PresentedFileView[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) return undefined;
    const { path, description } = entry as { path?: unknown; description?: unknown };
    if (typeof path !== "string" || path.length === 0) return undefined;
    if (description !== undefined && typeof description !== "string") return undefined;
    files.push(
      description === undefined || description.length === 0 ? { path } : { path, description },
    );
  }
  return files;
}

/**
 * The last declaration, or undefined when no call succeeded or the stored value is
 * not the stored shape. Paths only: the tool stats a file, it never reads it, so
 * nothing here is content.
 */
export async function readPresented(
  harness: Runtime,
  id: ConversationId,
  context: ToolContext,
): Promise<PresentedView | undefined> {
  const value = await harness.snapshot(PresentedDoc, id, context);
  if (value === undefined) return undefined;
  const files = presentedFromStored(value);
  return files === undefined ? undefined : { files };
}

/** One declaration's file cap: the schema, the description and the manual check share it. */
export const PRESENT_MAX_FILES = 4;

type PresentRefusalCode =
  | "PRESENT_NO_WORKSPACE"
  | "PRESENT_INVALID_INPUT"
  | "PRESENT_PATH_NOT_FOUND"
  | "PRESENT_PATH_NOT_FILE"
  | "PRESENT_PATH_SECRET"
  | "PRESENT_PATH_OUTSIDE"
  | "PRESENT_PATH_UNREADABLE"
  | "PRESENT_SAVE_FAILED";

const secretRefusal = (path: string) =>
  `Cannot present ${path}: the workspace policy refuses that path`;
const outsideRefusal = (path: string) =>
  `Cannot present ${path}: the path is outside the attached workspace`;
const notFoundRefusal = (path: string) =>
  `Cannot present ${path}: file not found. Check the path, create the file if needed, and retry.`;
const notFileRefusal = (path: string) => `Cannot present ${path}: not a regular file`;

type PresentedValidation = { ok: true; files: PresentedFileView[] } | { ok: false; error: string };

function normalizePresentedFiles(
  raw: readonly { readonly path: string; readonly description?: string }[],
): PresentedValidation {
  if (raw.length === 0 || raw.length > PRESENT_MAX_FILES) {
    return {
      ok: false,
      error: `present accepts 1 to ${PRESENT_MAX_FILES} files; nothing was recorded`,
    };
  }
  const files: PresentedFileView[] = [];
  for (const file of raw) {
    const path = file.path.trim();
    if (path === "") {
      return {
        ok: false,
        error: "invalid present: `path` must be a non-empty string; nothing was recorded",
      };
    }
    const description = file.description?.trim();
    files.push(description === undefined || description === "" ? { path } : { path, description });
  }
  return { ok: true, files };
}

function presentSummary(files: readonly PresentedFileView[]): string {
  return files.map((file) => `Presented ${file.path}`).join("\n");
}

type PresentCheck =
  | { ok: true; path: string }
  | { ok: false; code: PresentRefusalCode; error: string };

/**
 * The workspace-relative, `/`-separated form a declaration stores: the wire contract
 * says never absolute. The jail already proved the target is inside the root, so a
 * path that still leaves it is a refusal, never a stored value.
 */
function relativeToRoot(env: ExecutionEnv, absolute: string): string | undefined {
  const root = env.cwd;
  if (root.length === 0) return undefined;
  const nested = relative(root, absolute);
  if (nested === "" || isAbsolute(nested) || nested === ".." || nested.startsWith(`..${sep}`)) {
    return undefined;
  }
  return sep === "/" ? nested : nested.split(sep).join("/");
}

/** The reference's mapping of an environment refusal to a structured code. */
function refusalFor(path: string, error: FileError): { code: PresentRefusalCode; error: string } {
  if (error.code === "permission_denied" && error.message === OUTSIDE_WORKSPACE) {
    return { code: "PRESENT_PATH_OUTSIDE", error: outsideRefusal(path) };
  }
  if (error.code === "not_found") {
    return { code: "PRESENT_PATH_NOT_FOUND", error: notFoundRefusal(path) };
  }
  if (error.code === "is_directory" || error.code === "not_directory") {
    return { code: "PRESENT_PATH_NOT_FILE", error: notFileRefusal(path) };
  }
  return { code: "PRESENT_PATH_UNREADABLE", error: `Cannot present ${path}: ${error.message}` };
}

/**
 * The canonical target's workspace-relative form, re-checked against the secret
 * predicate so an alias cannot disclose a secret the lexical check let through.
 */
function secretAgainstRoot(env: ExecutionEnv, canonical: string): boolean {
  const root = env.cwd;
  if (root.length === 0) return false;
  return isSecretEnvPath(relative(root, canonical));
}

/**
 * The reference's order: lexical secret check, then resolve, then stat. A symlink
 * is followed through the jail's own `canonicalPath`, which refuses one that
 * resolves outside the root, and the target is what must be a regular file.
 */
async function checkPresentable(
  env: ExecutionEnv,
  path: string,
  context: ToolContext,
): Promise<PresentCheck> {
  if (isSecretEnvPath(path)) {
    return { ok: false, code: "PRESENT_PATH_SECRET", error: secretRefusal(path) };
  }
  const info = await env.fileInfo(path, context);
  if (!info.ok) return { ok: false, ...refusalFor(path, info.error) };

  let canonical = info.value.path;
  let kind = info.value.kind;
  if (kind === "symlink") {
    const resolved = await env.canonicalPath(path, context);
    if (!resolved.ok) return { ok: false, ...refusalFor(path, resolved.error) };
    canonical = resolved.value;
    const target = await env.fileInfo(canonical, context);
    if (!target.ok) return { ok: false, ...refusalFor(path, target.error) };
    kind = target.value.kind;
  }
  if (secretAgainstRoot(env, canonical)) {
    return { ok: false, code: "PRESENT_PATH_SECRET", error: secretRefusal(path) };
  }
  if (kind !== "file")
    return { ok: false, code: "PRESENT_PATH_NOT_FILE", error: notFileRefusal(path) };
  // The path the caller named, made relative to the workspace root: an absolute form
  // and a `./` form both commit the same declaration the contract describes.
  const stored = relativeToRoot(env, info.value.path);
  if (stored === undefined) {
    return { ok: false, code: "PRESENT_PATH_OUTSIDE", error: outsideRefusal(path) };
  }
  return { ok: true, path: stored };
}

function refusal(code: PresentRefusalCode, error: string) {
  return {
    output: textOutput(error),
    isError: true,
    details: { files: [], summary: "", error, code },
  };
}

const presentedFileSchema = Type.Object({
  path: Type.String({
    minLength: 1,
    maxLength: 1024,
    description: "Path of an existing regular file inside the attached workspace.",
  }),
  description: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 200,
      description: "Brief description for the user.",
    }),
  ),
});

const presentSchema = Type.Object({
  files: Type.Array(presentedFileSchema, {
    minItems: 1,
    maxItems: PRESENT_MAX_FILES,
    description: `Usually the 1-2 most important deliverables; at most ${PRESENT_MAX_FILES} per call.`,
  }),
});

const presentedFileOutputSchema = Type.Object({
  path: Type.String(),
  description: Type.String(),
});

/** The canonical value programs receive: exactly the `details` shape of a declaration. */
const presentOutputSchema = Type.Object({
  files: Type.Array(presentedFileOutputSchema),
  summary: Type.String(),
});

const PRESENT_DESCRIPTION =
  "Declare existing files as final deliverables for the user. Use it when the user needs a separate file, especially documents, " +
  "spreadsheets, and slide decks; prefer your final response when that suffices. Every path must be an existing regular file inside " +
  "the attached workspace. The user opens the current files; their contents are not copied.";

export const presentTool: ToolRegistration<typeof presentSchema> = defineTool({
  name: "present",
  description: PRESENT_DESCRIPTION,
  parameters: presentSchema,
  structuredOutputSchema: presentOutputSchema,
  executionMode: "sequential",
  async execute(args, api, context) {
    const normalized = normalizePresentedFiles(args.files);
    if (!normalized.ok) return refusal("PRESENT_INVALID_INPUT", normalized.error);
    const env = api.env;
    if (env === undefined) {
      return refusal("PRESENT_NO_WORKSPACE", "Attach a workspace to present files.");
    }
    const declared: PresentedFileView[] = [];
    for (const file of normalized.files) {
      const check = await checkPresentable(env, file.path, context);
      if (!check.ok) return refusal(check.code, check.error);
      declared.push(
        file.description === undefined
          ? { path: check.path }
          : { path: check.path, description: file.description },
      );
    }
    const stored: PresentedState["files"] = declared.map((file) => ({
      path: file.path,
      description: file.description ?? "",
    }));
    try {
      await api.commit(async (tx) => {
        const draft = await tx.doc(PresentedDoc, api.conversationId);
        draft.files = stored;
      }, context);
    } catch {
      // The write failed, so nothing is recorded: the refusal lists no files, exactly
      // as the stat refusals above do. The paths that were checked are not a record.
      return {
        output: textOutput("The delivery record could not be saved; it will not survive a reload"),
        isError: true,
        details: {
          files: [],
          summary: "",
          error: "The delivery record could not be saved; it will not survive a reload",
          code: "PRESENT_SAVE_FAILED",
        },
      };
    }
    const summary = presentSummary(declared);
    const details = { files: stored, summary };
    return { output: textOutput(summary), structuredOutput: details, details };
  },
});
