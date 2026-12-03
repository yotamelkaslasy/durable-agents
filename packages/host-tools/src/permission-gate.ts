import type { JsonValue, WaitForDecision } from "./types.js";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import type { TSchema } from "typebox";
import type { PermissionPresetKey } from "@durable-agents/contracts";
import type { InteractionBroker } from "@durable-agents/host-interaction";
import {
  approvalSummary,
  MUTATING_TOOL_NAMES,
  PERMISSION_REFUSAL_CODE,
  PermissionDoc,
  readSessionMutation,
  sessionMutationPermission,
} from "./permission.js";
import { requestApproval, formatApprovalWait, withApprovalDetails } from "./approval-sequence.js";
import { textOutput } from "./text-output.js";
import { isToolPark } from "./tool-park.js";

/**
 * The permission gate around the mutating tools (`write`, `edit`, `bash` and the four terminal
 * tools that execute or control a process — `terminal_open`, `terminal_send`, `terminal_signal`,
 * `terminal_close`; `terminal_read` and `terminal_list` are read-only). Upstream's tool-terminal
 * declares no approval at all, so gating the second exec path is a deliberate local strengthening.
 *
 * It is a wrapper, like every policy in this directory, so a tool keeps its own
 * schema and result shape. The preset is read from the durable document on every
 * call, so a change lands on the next call. A session with no document (or an
 * unreadable one) uses the host's live `defaultPreset` getter — the configurable
 * `general.defaultPermission`; with no getter supplied it stays `auto`. Under `ask`
 * the call parks the run as `interrupted` (whose view the rail reads) and waits for
 * the host's decision command; `auto` runs it unchanged.
 *
 * A subagent session is the exception to the `ask` wait. The parent fixed the child's
 * permission scope when it delegated (upstream's `approvalPolicy: 'never'`), and no human
 * reads the child's approval panel, so parking the child's run would hang until the
 * parent's teardown. The gate refuses instead, with a fixed-scope reason, on a session
 * the host's `isSubagent` predicate identifies.
 */

const READ_ONLY = "this session is read-only";

/**
 * The fixed-scope refusal a subagent session receives under `ask`: the child may not
 * widen what the parent pinned, and this host has no reader for a child's approval.
 */
export const SUBAGENT_APPROVAL_FIXED =
  "approval prompts are disabled in this subagent session; the parent fixed its permission " +
  "scope when it delegated";

/** The live default preset: the host settings getter, or `auto` when there is none. */
type DefaultPreset = () => PermissionPresetKey;

/** Whether one conversation id belongs to a subagent session, read per gate call. */
export type IsSubagent = (conversationId: string) => boolean;

const AUTO: DefaultPreset = () => "auto";

export function withPermissionGate<TParameters extends TSchema, TDetails extends JsonValue>(
  tool: ToolRegistration<TParameters, TDetails>,
  decisions: InteractionBroker,
  waitForDecision: WaitForDecision,
  defaultPreset: DefaultPreset = AUTO,
  isSubagent?: IsSubagent,
): ToolRegistration<TParameters, TDetails> {
  if (!MUTATING_TOOL_NAMES.has(tool.name)) return tool;
  return {
    ...tool,
    async execute(args, api, context) {
      const permission = await readSessionMutation(
        () => api.snapshot(PermissionDoc, api.conversationId, context),
        defaultPreset,
      );
      const mutation = sessionMutationPermission({
        preset: permission.preset,
        // Preserve the gate's lazy child read: auto/read-only never consult it.
        isSubagent:
          permission.preset === "ask" && isSubagent?.(String(api.conversationId)) === true,
      });
      switch (mutation.kind) {
        case "allow":
          return tool.execute(args, api, context);
        case "refuse":
          return refusal(
            tool.name,
            mutation.reason === "read-only" ? READ_ONLY : SUBAGENT_APPROVAL_FIXED,
          );
        case "ask":
          break;
        default:
          return assertNever(mutation);
      }
      // ask: park the run on the shared approval sequence, then run or refuse from its answer.
      const decision = await requestApproval(api, context, {
        decisions,
        waitForDecision,
        toolName: tool.name,
        callId: api.callId,
        summary: approvalSummary(tool.name, args),
      });
      if (decision.approved) {
        const result = await tool.execute(args, api, context);
        if (isToolPark(result)) return result;
        return {
          ...result,
          details: withApprovalDetails(result.details, "permission", decision.waitedMs) as TDetails,
        };
      }
      // The refusal names the gate, not only the reader's words: the model must be able
      // to tell a permission refusal from a sandbox one, and see what the wait cost.
      const waited = formatApprovalWait(decision.waitedMs);
      const words =
        decision.feedback === undefined || decision.feedback.trim().length === 0
          ? `The reader denied this call at the permission gate after waiting ${waited}.`
          : `The reader denied this call at the permission gate after waiting ${waited}: ${decision.feedback.trim()}`;
      const details: JsonValue = withApprovalDetails(
        { code: "approval_denied", error: words, toolName: tool.name },
        "permission",
        decision.waitedMs,
      );
      return { output: textOutput(words), isError: true, details: details as TDetails };
    },
  };
}

function assertNever(value: never): never {
  throw new Error(`Unexpected mutation decision: ${String(value)}`);
}

/** The refusal result, built once so both refusal paths state the same shape. */
function refusal<TDetails extends JsonValue>(
  toolName: string,
  reason: string,
): { output: ReturnType<typeof textOutput>; isError: true; details: TDetails } {
  const error = `Cannot ${toolName}: ${reason}`;
  // The view reads this code and gives the row its neutral `denied` outcome.
  const details: JsonValue = { code: PERMISSION_REFUSAL_CODE, error };
  return { output: textOutput(error), isError: true, details: details as TDetails };
}
