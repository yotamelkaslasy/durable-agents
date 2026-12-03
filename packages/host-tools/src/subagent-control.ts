import {
  settlementNotice,
  SubagentError,
  type SubagentListStatus,
  type Subagents,
  type SubagentRow,
  type SubagentStopReason,
  type SubagentTree,
  type SubagentWaitResult,
} from "@durable-agents/host-subagent";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { subagentFailure, type SubagentToolFailureDetails } from "./subagent.js";
import { textOutput } from "./text-output.js";

/**
 * `send_message`, `interrupt_agent`, `list_agents` and `wait_agent`: the model-facing
 * control tools over the host's subagent service, ported from upstream's
 * `tool-subagent-control` (packages/subagent/tool-subagent-control/src/{index,list-agents}.ts)
 * plus the blocking wait this host adds over an activation's settlement.
 *
 * The tools are thin adapters: residency, adjacency, ancestor authorization, label
 * resolution, the interrupt reason and the wait's timer belong to the manager, and the
 * tools pass the calling conversation as both sender and authority. They add no lifecycle
 * logic of their own, and they live in one factory because the local surface installs all
 * four together (upstream splits `list_agents` into a separately loadable list plugin;
 * this host has no per-deployment plugin selection).
 *
 * Results are upstream's: `send_message` returns the accepted message id, `interrupt_agent`
 * the acceptance flag, `list_agents` the projected rows, and `wait_agent` the settled
 * child's account (or the timeout / unavailable outcome). A manager rejection is a
 * structured error result (`subagentFailure`); an unexpected throw propagates.
 */

/** Upstream's `send_message` description (tool-subagent-control/src/index.ts). */
const SEND_MESSAGE_DESCRIPTION =
  "Send a message to an agent. A working agent receives it at its next step; an idle agent " +
  "starts a new turn with it. Returns delivery confirmation, not the agent's answer.";

/** Upstream's `send_message` `agent_id` copy, extended with local name/path addressing. */
const SEND_MESSAGE_AGENT_ID_DESCRIPTION =
  "The session id, root-relative path, unique name, or unique label of your direct continuable " +
  "child, or of your direct parent when you are a resident continuable child.";

/** Upstream's `interrupt_agent` description, plus the local recorded reason. */
const INTERRUPT_AGENT_DESCRIPTION =
  "Ask a subagent to stop its current work. This call returns without waiting for it to stop. " +
  "You can continue a local direct child's conversation later with send_message. External " +
  "executions stop permanently and cannot receive follow-ups. Subagents it started will keep " +
  "running. An optional reason is recorded and shown in the child's settlement notice.";

/** Upstream's `interrupt_agent` `agent_id` copy, extended with local name/path addressing. */
const INTERRUPT_AGENT_AGENT_ID_DESCRIPTION =
  "The session id, root-relative path, unique name, or unique label of an agent created under " +
  "you: your direct child or a deeper descendant.";

/** DSH's whole-tree listing description, steered to the blocking wait. */
const LIST_AGENTS_DESCRIPTION =
  "List your entire subagent tree: the root agent (lead) and every reachable continuable " +
  "descendant, including yourself. Rows carry path names, descriptions, and status. A " +
  "descendant's name is its path from the root, such as reviewer/checker. running means it is " +
  "working; inactive means no turn is executing; neither indicates completion, success or " +
  "failure. corrupt, unsupported or unavailable means this row's own descriptor could not be " +
  "read; the row itself is still a member you can address by session id. You will be notified " +
  "when a subagent finishes; use wait_agent to block until a child settles instead of polling, " +
  "and send_message to continue the conversation.";

/** The local `wait_agent` description: the completion signal `list_agents` deliberately is not. */
const WAIT_AGENT_DESCRIPTION =
  "Wait for a subagent you started to settle, up to timeout_ms. agent_id is the child's " +
  "session id, root-relative path, unique name, or unique label among your descendants. The " +
  "call blocks until that child's activation settles, the timeout expires, or the call is " +
  "cancelled; it never cancels the child. A settled wait returns the child's stop reason and " +
  "closing message, timedOut means it is still running, and unavailable means it already " +
  "settled before this host retained its result.";

/** The local `wait_agent` `agent_id` copy. */
const WAIT_AGENT_AGENT_ID_DESCRIPTION =
  "The session id, root-relative path, unique name, or unique label of an agent created under " +
  "you: your direct child or a deeper descendant.";

/** One model-facing tree row: the root, a readable child, or a row-level diagnostic. */
export type SubagentListEntry = {
  readonly kind: "root" | "child" | "diagnostic";
  /** The root name `lead`, or the descendant's root-relative path. */
  readonly name: string;
  readonly status: SubagentListStatus;
  readonly id: string;
  readonly label: string;
  /** Why a diagnostic row cannot be read. */
  readonly detail?: string;
};

/** The canonical value `send_message` returns: the receipt and its admission state. */
export type SendMessageValue = {
  readonly messageId: string;
  readonly delivery: "admitted";
};

/** The canonical value `interrupt_agent` returns. */
export type InterruptAgentValue = {
  readonly accepted: boolean;
};

/** The canonical value `wait_agent` returns: the manager's wait result, unchanged. */
export type SubagentWaitValue = SubagentWaitResult;

/** The four registrations, one field per tool so the host can wrap each by name. */
export interface SubagentControlTools {
  readonly sendMessage: ToolRegistration<
    typeof sendMessageParameters,
    SendMessageValue | SubagentToolFailureDetails
  >;
  readonly interruptAgent: ToolRegistration<
    typeof interruptParameters,
    InterruptAgentValue | SubagentToolFailureDetails
  >;
  readonly listAgents: ToolRegistration<
    typeof listParameters,
    SubagentListEntry[] | SubagentToolFailureDetails
  >;
  readonly waitAgent: ToolRegistration<
    typeof waitParameters,
    SubagentWaitValue | SubagentToolFailureDetails
  >;
}

const sendMessageParameters = Type.Object({
  agent_id: Type.String({ description: SEND_MESSAGE_AGENT_ID_DESCRIPTION }),
  message: Type.String({ description: "The message to deliver to the agent." }),
});

/** Upstream's `send_message` result schema: the accepted message id. */
const sendMessageSchema = Type.Object({
  messageId: Type.String(),
  delivery: Type.Literal("admitted"),
});

const interruptParameters = Type.Object({
  agent_id: Type.String({ description: INTERRUPT_AGENT_AGENT_ID_DESCRIPTION }),
  reason: Type.Optional(
    Type.String({
      maxLength: 200,
      description: "Short reason to stop this child; recorded and shown in its settlement notice.",
    }),
  ),
});

/** Upstream's `interrupt_agent` result schema: the acceptance flag. */
const interruptSchema = Type.Object({ accepted: Type.Boolean() });

/** The model-facing wait bounds the tool schema validates and the tool applies by default. */
const WAIT_TIMEOUT_DEFAULT_MS = 30_000;
const WAIT_TIMEOUT_MIN_MS = 10_000;
const WAIT_TIMEOUT_MAX_MS = 3_600_000;

const waitParameters = Type.Object({
  agent_id: Type.String({ description: WAIT_AGENT_AGENT_ID_DESCRIPTION }),
  timeout_ms: Type.Optional(
    Type.Integer({
      minimum: WAIT_TIMEOUT_MIN_MS,
      maximum: WAIT_TIMEOUT_MAX_MS,
      description:
        `Max wait in milliseconds, from ${WAIT_TIMEOUT_MIN_MS} through ${WAIT_TIMEOUT_MAX_MS}. ` +
        `Defaults to ${WAIT_TIMEOUT_DEFAULT_MS}.`,
    }),
  ),
});

/** The stop reasons a settled wait reports; kept in step with the manager's closed union. */
const STOP_REASONS = [
  "completed",
  "aborted",
  "max-tokens",
  "refusal",
  "error",
] as const satisfies readonly SubagentStopReason[];

/** The `wait_agent` result schema: the settled account or the wait's own outcome. */
const waitSchema = Type.Object({
  id: Type.String(),
  label: Type.String(),
  name: Type.String(),
  status: Type.Union([
    Type.Literal("settled"),
    Type.Literal("timedOut"),
    Type.Literal("unavailable"),
  ]),
  timedOut: Type.Boolean(),
  stopReason: Type.Optional(Type.Unsafe<SubagentStopReason>(Type.Enum([...STOP_REASONS]))),
  output: Type.Optional(Type.String()),
  diagnostic: Type.Optional(Type.String()),
  interruptReason: Type.Optional(Type.String()),
});

/** The whole tree is one call: no `scope` argument remains. */
const listParameters = Type.Object({});

/** The listing statuses, kept in step with the manager's closed union. */
const LIST_STATUSES = [
  "running",
  "inactive",
  "corrupt",
  "unsupported",
  "unavailable",
] as const satisfies readonly SubagentListStatus[];

/** The `list_agents` result schema: the root plus every readable or diagnostic row. */
const listSchema = Type.Array(
  Type.Object({
    kind: Type.Union([Type.Literal("root"), Type.Literal("child"), Type.Literal("diagnostic")]),
    name: Type.String(),
    status: Type.Unsafe<SubagentListStatus>(Type.Enum([...LIST_STATUSES])),
    id: Type.String(),
    label: Type.String(),
    detail: Type.Optional(Type.String()),
  }),
);

/** The root row: `lead`, never a control target. */
function projectRoot(row: SubagentRow): SubagentListEntry {
  return {
    kind: "root",
    name: row.name,
    status: row.status,
    id: row.id,
    label: row.label,
  };
}

/** Project one manager row; a status outside turn activity is a diagnostic row. */
function projectRow(row: SubagentRow): SubagentListEntry {
  const diagnostic =
    row.status === "corrupt" || row.status === "unsupported" || row.status === "unavailable";
  return {
    kind: diagnostic ? "diagnostic" : "child",
    name: row.path,
    status: row.status,
    id: row.id,
    label: row.label,
    ...(row.detail === undefined ? {} : { detail: row.detail }),
  };
}

/** Render one row per line: path name, status, description, and a diagnostic's reason. */
function renderList(entries: readonly SubagentListEntry[]): string {
  return entries
    .map(
      (entry) =>
        `${entry.name} [${entry.status}] — ${entry.label}` +
        (entry.detail === undefined ? "" : ` (${entry.detail})`),
    )
    .join("\n");
}

/** Closed-union backstop: an unhandled member is a compile error and a runtime refusal. */
function assertNever(value: never, label: string): never {
  throw new TypeError(`unknown ${label}: ${String(value)}`);
}

/**
 * The model-facing text for one wait outcome. A settled wait reuses the settlement
 * notice's account (summary line, interrupt reason, closing message, diagnostic), so the
 * blocking wait and the asynchronous parent notice report a child the same way.
 */
function renderWait(waited: SubagentWaitValue, timeoutMs: number): string {
  switch (waited.status) {
    case "settled": {
      const stopReason = waited.stopReason;
      if (stopReason === undefined) {
        throw new TypeError(`settled wait result for ${waited.id} has no stop reason`);
      }
      return settlementNotice(
        waited.id,
        {
          output: waited.output ?? "",
          stopReason,
          ...(waited.diagnostic === undefined ? {} : { diagnostic: waited.diagnostic }),
          ...(waited.interruptReason === undefined
            ? {}
            : { interruptReason: waited.interruptReason }),
        },
        waited.name,
      ).text;
    }
    case "timedOut":
      return (
        `Background subagent ${waited.name} (${waited.label}) is still running after ` +
        `${timeoutMs} ms; it was not cancelled.`
      );
    case "unavailable":
      return (
        `Background subagent ${waited.name} (${waited.label}) already settled and its result is ` +
        "no longer retained."
      );
    default:
      return assertNever(waited.status, "subagent wait status");
  }
}

/**
 * Build the four control tools over the host's subagent service.
 * @param subagents - the host's manager; this package constructs none.
 * @returns the registrations keyed by role; the host installs them, holds
 * `send_message` and `interrupt_agent` while plan mode is on, and bounds `list_agents`
 * and `wait_agent` (a closing message can be large).
 */
export function createSubagentControlTools(subagents: Subagents): SubagentControlTools {
  const sendMessage = defineTool<
    typeof sendMessageParameters,
    SendMessageValue | SubagentToolFailureDetails
  >({
    name: "send_message",
    description: SEND_MESSAGE_DESCRIPTION,
    parameters: sendMessageParameters,
    structuredOutputSchema: sendMessageSchema,
    async execute(args, api) {
      try {
        const sent = await subagents.sendMessage({
          fromConversationId: String(api.conversationId),
          toAgentId: args.agent_id,
          message: args.message,
        });
        const value: SendMessageValue = {
          messageId: sent.messageId,
          delivery: sent.delivery,
        };
        return {
          output: textOutput(
            `message delivered to agent ${args.agent_id} (admitted; the settlement reports whether it was read)`,
          ),
          structuredOutput: value,
          details: value,
        };
      } catch (error: unknown) {
        if (error instanceof SubagentError) return subagentFailure(error);
        throw error;
      }
    },
  });

  const interruptAgent = defineTool<
    typeof interruptParameters,
    InterruptAgentValue | SubagentToolFailureDetails
  >({
    name: "interrupt_agent",
    description: INTERRUPT_AGENT_DESCRIPTION,
    parameters: interruptParameters,
    structuredOutputSchema: interruptSchema,
    async execute(args, api) {
      try {
        // The manager authorizes the exact caller against the target's recorded
        // lineage; acceptance is the whole result, not the target's eventual quiet.
        await subagents.interrupt({
          callerConversationId: String(api.conversationId),
          targetAgentId: args.agent_id,
          ...(args.reason === undefined ? {} : { reason: args.reason }),
        });
        const value: InterruptAgentValue = { accepted: true };
        return {
          output: textOutput(`interrupt requested for agent ${args.agent_id}`),
          structuredOutput: value,
          details: value,
        };
      } catch (error: unknown) {
        if (error instanceof SubagentError) return subagentFailure(error);
        throw error;
      }
    },
  });

  const listAgents = defineTool<
    typeof listParameters,
    SubagentListEntry[] | SubagentToolFailureDetails
  >({
    name: "list_agents",
    description: LIST_AGENTS_DESCRIPTION,
    parameters: listParameters,
    structuredOutputSchema: listSchema,
    async execute(_args, api) {
      try {
        const tree: SubagentTree = await subagents.listAgentTree({
          callerConversationId: String(api.conversationId),
        });
        const entries = [projectRoot(tree.root), ...tree.rows.map(projectRow)];
        return {
          output: textOutput(renderList(entries)),
          structuredOutput: entries,
          details: entries,
        };
      } catch (error: unknown) {
        if (error instanceof SubagentError) return subagentFailure(error);
        throw error;
      }
    },
  });

  const waitAgent = defineTool<
    typeof waitParameters,
    SubagentWaitValue | SubagentToolFailureDetails
  >({
    name: "wait_agent",
    description: WAIT_AGENT_DESCRIPTION,
    parameters: waitParameters,
    structuredOutputSchema: waitSchema,
    async execute(args, api, context) {
      // The schema bounds the model's JSON; a direct call with an out-of-range value is
      // still a typed refusal rather than a timer that fires at once.
      const timeoutMs = args.timeout_ms ?? WAIT_TIMEOUT_DEFAULT_MS;
      try {
        if (
          !Number.isSafeInteger(timeoutMs) ||
          timeoutMs < WAIT_TIMEOUT_MIN_MS ||
          timeoutMs > WAIT_TIMEOUT_MAX_MS
        ) {
          throw new SubagentError(
            `timeout_ms must be an integer from ${WAIT_TIMEOUT_MIN_MS} through ` +
              `${WAIT_TIMEOUT_MAX_MS}`,
            "WAIT_INVALID_TIMEOUT",
          );
        }
        const waited = await subagents.waitFor({
          callerConversationId: String(api.conversationId),
          agentId: args.agent_id,
          timeoutMs,
          ...(context.abortSignal === undefined ? {} : { signal: context.abortSignal }),
        });
        return {
          output: textOutput(renderWait(waited, timeoutMs)),
          structuredOutput: waited,
          details: waited,
        };
      } catch (error: unknown) {
        if (error instanceof SubagentError) return subagentFailure(error);
        throw error;
      }
    },
  });

  return { sendMessage, interruptAgent, listAgents, waitAgent };
}
