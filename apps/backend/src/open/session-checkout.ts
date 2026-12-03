import { join } from "node:path";
import type { Conversation, ConversationId } from "@earendil-works/pi-durable";
import type { PermissionPresetKey, SandboxMode } from "@durable-agents/contracts";
import type { InteractionBroker } from "@durable-agents/host-interaction";
import type { SandboxProvider } from "@durable-agents/host-sandbox";
import {
  boundRoot,
  UnknownSessionError,
  type SessionContext,
  type SessionRuntime,
} from "@durable-agents/host-session";
import {
  approvalSummary,
  readPermission,
  readSessionMutation,
  readWorkingDirectory,
  writeWorkingDirectory,
  type SessionMutationPermission,
  type ToolContext,
  type WaitForDecision,
} from "@durable-agents/host-tools";
import {
  confinedEnv,
  createGitWorktree,
  isSandboxAwareEnv,
  runGit,
  SessionCheckoutError,
  type WorktreeError,
} from "@durable-agents/host-workspace";
import type { Presentation } from "../view/presentation.js";

interface HostApprovalDeps {
  readonly decisions: InteractionBroker;
  readonly waitForDecision: WaitForDecision;
}

interface HostApprovalRequest {
  readonly sessionId: ConversationId;
  readonly toolName: "create_worktree";
  readonly callId: string;
  readonly summary: string;
  readonly context: ToolContext;
}

/** Composition-root dependencies: no second runtime, permission owner or git implementation. */
export interface SessionCheckoutDeps {
  readonly runtime: SessionRuntime;
  readonly context: SessionContext;
  readonly presentation: Pick<Presentation, "readTranscript">;
  readonly permission: SessionMutationPermission;
  readonly approvals: HostApprovalDeps;
  /** The durable header's origin, projected by the host's identity owner. */
  readonly isSubagent: (sessionId: string) => boolean;
  readonly defaultPermission: () => PermissionPresetKey;
  readonly sandboxProvider: SandboxProvider;
  readonly sandboxDefaultMode: () => SandboxMode;
  readonly additionalWritableRoots: () => readonly string[];
  readonly dataDirReal: string;
  readonly tempPaths: Set<string>;
  /** The store's identity bridge returns the public session-<uuid> id. */
  readonly sessionUuidFor: (conversationId: ConversationId) => string;
  readonly report: (error: unknown) => void;
}

export interface SessionCheckoutRequest {
  readonly conversationId: ConversationId;
  readonly context: ToolContext;
  /** False checks only the in-flight guard; omitted retains checkout admission. */
  readonly checkout?: boolean;
}

export type SessionCheckout = (request: SessionCheckoutRequest) => Promise<void>;

/** Admit the first checkout before submission: only its directory record proves ownership. */
export function createSessionCheckout(deps: SessionCheckoutDeps): SessionCheckout {
  const inflight = new Set<string>();
  return async (request) => {
    const key = String(request.conversationId);
    if (inflight.has(key)) {
      throw new SessionCheckoutError(
        "CHECKOUT_IN_PROGRESS",
        "Cannot create a worktree: another submit is still creating this session's checkout.",
        { field: "session" },
      );
    }
    if (request.checkout === false) return;
    inflight.add(key);
    try {
      const conversation = await deps.runtime.conversation(request.conversationId, deps.context);
      if (conversation === undefined) throw new UnknownSessionError(key);
      const publicId = deps.sessionUuidFor(conversation.id);
      if (deps.isSubagent(String(conversation.id))) throw notTopLevel();
      const permission = await readCheckoutPermission(deps, conversation.id);
      await assertFirstTurn(deps, conversation);
      const root = await boundRoot(deps.runtime, conversation.id, deps.context);
      if (root === undefined) {
        throw new SessionCheckoutError(
          "WORKTREE_NO_WORKSPACE",
          "Cannot create a worktree: this session has no workspace.",
          { field: "root" },
        );
      }
      const name = `wt-${publicId.slice("session-".length).replaceAll("-", "").slice(0, 8).toLowerCase()}`;
      const path = join(root, ".agents", "worktrees", name);
      if (await hasRecordedCheckout(deps, conversation.id, path)) return;
      if (permission.kind === "ask") {
        const head = await runGit(
          ["rev-parse", "--verify", "--end-of-options", "HEAD^{commit}"],
          root,
        );
        if (!head.ok || head.value.stdout.trim().length === 0) {
          throw primitiveRefusal(
            { code: "WORKTREE_UNRESOLVED", field: "from", message: "HEAD" },
            name,
          );
        }
        await requestHostApproval(
          deps.approvals,
          {
            sessionId: conversation.id,
            toolName: "create_worktree",
            callId: String(conversation.id),
            summary: approvalSummary("create_worktree", { name, from: "HEAD" }),
            context: request.context,
          },
          deps.report,
        );
        // Approval is an unbounded call-bound wait, not a snapshot of mutable facts.
        await readCheckoutPermission(deps, conversation.id);
        await assertFirstTurn(deps, conversation);
        if (await hasRecordedCheckout(deps, conversation.id, path)) return;
      }
      const policy = {
        mode: deps.sandboxDefaultMode(),
        workspaceRoot: root,
        additionalWritableRoots: deps.additionalWritableRoots(),
      };
      const env = confinedEnv(root, {
        deny: [deps.dataDirReal],
        onTempPath: (tempPath) => deps.tempPaths.add(tempPath),
        sandbox: { provider: deps.sandboxProvider, policy },
      });
      if (!isSandboxAwareEnv(env)) {
        const diagnostic = "the execution environment is not sandbox-aware";
        deps.report(new Error(diagnostic));
        throw primitiveRefusal(
          {
            code: "WORKTREE_COMMAND_FAILED",
            field: "path",
            path,
            retained: false,
            diagnostic,
            message: diagnostic,
          },
          name,
        );
      }
      const signal = request.context.abortSignal;
      const checkout = await createGitWorktree(root, {
        name,
        context: request.context,
        env,
        ...(signal === undefined ? {} : { signal }),
      });
      if (!checkout.ok) throw primitiveRefusal(checkout.error, name);
      if (request.context.abortSignal?.aborted === true) {
        throw primitiveRefusal(
          {
            code: "WORKTREE_COMMAND_FAILED",
            field: "path",
            path: checkout.value.path,
            retained: true,
            diagnostic: "submit cancelled",
            message: "submit cancelled",
          },
          name,
        );
      }
      try {
        await writeWorkingDirectory(
          deps.runtime,
          conversation.id,
          checkout.value.path,
          deps.context,
        );
      } catch (error) {
        throw new SessionCheckoutError(
          "CHECKOUT_DIRECTORY_FAILED",
          `Cannot create a worktree: the checkout is at "${checkout.value.path}", but the session directory could not be recorded. Remove it with git worktree remove and git branch -D.`,
          {
            field: "path",
            path: checkout.value.path,
            retained: true,
            diagnostic: errorMessage(error),
          },
        );
      }
    } finally {
      inflight.delete(key);
    }
  };
}

async function readCheckoutPermission(deps: SessionCheckoutDeps, id: ConversationId) {
  const { preset } = await readSessionMutation(
    () => readPermission(deps.runtime, id, deps.context),
    deps.defaultPermission,
  );
  const permission = deps.permission({ preset, isSubagent: false });
  switch (permission.kind) {
    case "refuse":
      switch (permission.reason) {
        case "subagent":
          throw notTopLevel();
        case "read-only":
          throw new SessionCheckoutError(
            "CHECKOUT_READ_ONLY",
            'Cannot create a worktree: the session permission preset is "read-only".',
            { field: "preset", preset },
          );
        default:
          return assertNever(permission.reason);
      }
    case "ask":
    case "allow":
      return permission;
    default:
      return assertNever(permission);
  }
}

async function assertFirstTurn(
  deps: SessionCheckoutDeps,
  conversation: Conversation,
): Promise<void> {
  const [first] = await deps.presentation.readTranscript(conversation);
  if (first !== undefined) {
    throw new SessionCheckoutError(
      "CHECKOUT_NOT_FIRST_TURN",
      `Cannot create a worktree: the session already has a committed entry ("${first.kind}").`,
      { field: "entry", entryKind: first.kind },
    );
  }
}

async function hasRecordedCheckout(
  deps: SessionCheckoutDeps,
  id: ConversationId,
  path: string,
): Promise<boolean> {
  const recorded = await readWorkingDirectory(deps.runtime, id, deps.context);
  if (recorded === path) return true;
  if (recorded !== undefined) {
    throw new SessionCheckoutError(
      "CHECKOUT_ALREADY_SET",
      `Cannot create a worktree: the session's effective directory is already "${recorded}", not this session's generated checkout.`,
      { field: "session", path: recorded },
    );
  }
  return false;
}

/** No run exists: publish a call-bound card without writing any run status. */
async function requestHostApproval(
  approvals: HostApprovalDeps,
  request: HostApprovalRequest,
  report: (error: unknown) => void,
): Promise<"approve"> {
  const { decisions } = approvals;
  const sessionId = String(request.sessionId);
  const approval = decisions.addApproval({
    sessionId,
    toolName: request.toolName,
    callId: request.callId,
    summary: request.summary,
  });
  try {
    try {
      await decisions.publish(sessionId);
    } catch (error) {
      report(error);
      throw error;
    }
    const answer = await approvals.waitForDecision(approval.wait, request.context);
    if (!answer.approved) {
      throw new SessionCheckoutError(
        "CHECKOUT_NOT_APPROVED",
        "Cannot create a worktree: the reader did not approve the new checkout.",
        { field: "session", ...(answer.feedback === undefined ? {} : { denial: answer.feedback }) },
      );
    }
    return "approve";
  } finally {
    decisions.forget("approval", approval.request.id);
    try {
      await decisions.publish(sessionId);
    } catch (error) {
      report(error);
    }
  }
}

function notTopLevel(): SessionCheckoutError {
  return new SessionCheckoutError(
    "CHECKOUT_NOT_TOP_LEVEL",
    "Cannot create a worktree: this is a subagent session, and only a top-level session can own a checkout.",
    { field: "session" },
  );
}

/** Translate the primitive's model-facing copy once; retain every structured refusal fact. */
function primitiveRefusal(error: WorktreeError, name: string): SessionCheckoutError {
  let message: string;
  switch (error.code) {
    case "WORKTREE_NO_WORKSPACE":
      message = "Cannot create a worktree: this session has no workspace.";
      break;
    case "WORKTREE_INVALID_INPUT":
      message = "Cannot create a worktree: the branch name is not valid.";
      break;
    case "WORKTREE_EXISTS":
      message = `Cannot create a worktree: the branch or path "${error.path ?? name}" already exists. Remove it with git worktree remove and git branch -D, or choose another session.`;
      break;
    case "WORKTREE_UNRESOLVED":
      message =
        "Cannot create a worktree: this workspace is not a repository root, or HEAD has no commit.";
      break;
    case "WORKTREE_COMMAND_FAILED":
      message =
        error.diagnostic === undefined
          ? "Cannot create a worktree: git failed."
          : `Cannot create a worktree: git failed: ${error.diagnostic}.`;
      break;
    default:
      return assertNever(error.code);
  }
  return new SessionCheckoutError(error.code, message, error);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assertNever(value: never): never {
  throw new Error(`Unexpected checkout state: ${String(value)}`);
}
