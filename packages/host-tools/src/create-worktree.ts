import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import type * as hostWorkspace from "@durable-agents/host-workspace";
import type { WorktreeError } from "@durable-agents/host-workspace";
import { Type } from "typebox";
import { stripInvisibleText } from "./result-text.js";
import { textOutput } from "./text-output.js";
import {
  commitDirectoryChange,
  storedDirectory,
  workspaceRootForCall,
  type WorkingDirectoryToolOptions,
} from "./working-directory.js";

export interface CreateWorktreeToolOptions extends WorkingDirectoryToolOptions {
  readonly primitive: Pick<typeof hostWorkspace, "createGitWorktree" | "countPoolCheckouts">;
}

const parameters = Type.Object({
  name: Type.String({
    description:
      "New branch name: ^[a-z0-9][a-z0-9._-]{0,63}$ (at most 64 characters); must also be a valid git branch name.",
  }),
  from: Type.Optional(Type.String({ description: "Commit, branch or tag; defaults to HEAD." })),
});

const outputSchema = Type.Object({
  path: Type.String(),
  branch: Type.String(),
  baseCommit: Type.String(),
  poolCount: Type.Optional(Type.Number()),
});

function failure(error: WorktreeError) {
  const code = error.code;
  switch (code) {
    case "WORKTREE_NO_WORKSPACE":
    case "WORKTREE_INVALID_INPUT":
    case "WORKTREE_EXISTS":
    case "WORKTREE_UNRESOLVED":
    case "WORKTREE_COMMAND_FAILED":
      return {
        output: textOutput(stripInvisibleText(error.message)),
        isError: true as const,
        details: {
          code,
          ...(error.field === undefined ? {} : { field: error.field }),
          ...(error.path === undefined ? {} : { path: error.path }),
          ...(error.retained === undefined ? {} : { retained: error.retained }),
          ...(error.diagnostic === undefined
            ? {}
            : { diagnostic: stripInvisibleText(error.diagnostic) }),
        },
      };
    default:
      return assertNever(code);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected worktree error code: ${String(value)}`);
}

export function createWorktreeTool(
  options: CreateWorktreeToolOptions,
): ToolRegistration<typeof parameters> {
  return defineTool({
    name: "create_worktree",
    description:
      "Create a new branch and checkout under the workspace's .agents/worktrees, then make it the effective directory. " +
      "The primary checkout and its dirty files stay untouched. Use working_directory { cd } to return to the primary checkout " +
      "or enter an existing checkout. Checkouts remain until you remove them with git worktree remove/prune.",
    parameters,
    structuredOutputSchema: outputSchema,
    async execute(args, api, context) {
      const root = await workspaceRootForCall(api, context);
      if (root === undefined) {
        return failure({
          code: "WORKTREE_NO_WORKSPACE",
          message: "Cannot create a worktree: no workspace is attached.",
        });
      }
      const env = api.env;
      if (env === undefined) {
        return failure({
          code: "WORKTREE_COMMAND_FAILED",
          field: "root",
          path: root,
          message: `Cannot create a worktree: missing execution environment for ${root}.`,
        });
      }
      const result = await options.primitive.createGitWorktree(root, {
        name: args.name,
        ...(args.from === undefined ? {} : { from: args.from }),
        ...(context.abortSignal === undefined ? {} : { signal: context.abortSignal }),
        context,
        env,
      });
      if (!result.ok) return failure(result.error);
      const created = result.value;
      if (context.abortSignal?.aborted) {
        return failure({
          code: "WORKTREE_COMMAND_FAILED",
          path: created.path,
          retained: true,
          message: `Cannot create a worktree: aborted after creating ${created.path}.`,
        });
      }
      try {
        await commitDirectoryChange(
          api,
          context,
          {
            previous: (await storedDirectory(api, context)) ?? root,
            next: created.path,
            recovered: false,
          },
          options,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return failure({
          code: "WORKTREE_COMMAND_FAILED",
          path: created.path,
          retained: true,
          message: `Created ${created.path}, but the session directory could not be recorded: ${message}.`,
        });
      }
      let poolCount: number | undefined;
      try {
        poolCount = await options.primitive.countPoolCheckouts(root);
      } catch {
        // The count is best-effort; the committed directory is already the state change.
      }
      const details = {
        path: created.path,
        branch: created.branch,
        baseCommit: created.baseCommit,
        ...(poolCount === undefined ? {} : { poolCount }),
      };
      const count = poolCount === undefined ? "" : ` (${poolCount} checkouts in the pool)`;
      return {
        output: textOutput(
          `Created ${created.branch} at ${created.baseCommit.slice(0, 7)} in ${created.path}${count}`,
        ),
        structuredOutput: details,
        details,
      };
    },
  });
}
