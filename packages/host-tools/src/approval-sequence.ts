import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import type { InteractionBroker } from "@durable-agents/host-interaction";
import { writeSessionStatus } from "@durable-agents/host-session";
import type { ToolContext, JsonValue, WaitForDecision } from "./types.js";

/**
 * The one fail-closed tool-call approval sequence: register the approval request, then
 * park the run as `interrupted` (the status the rail reads), publish the decision
 * request, and wait for the reader inside one cleanup scope, so a failed status write,
 * a failed publish, a synchronous wait-helper throw, or an aborted wait forgets the
 * request and leaves no card. Only a settled wait puts the run back to `running` and
 * publishes the answer.
 *
 * The permission gate and the sandbox escalation ask are two callers of this one
 * sequence: a mutation approval and a widen approval differ only in the summary the
 * card shows, so the ordering and the two status writes live here instead of being
 * repeated (and drifting) per caller. The backend's pre-run session checkout admission
 * is the exception: it uses the same broker but parks no run, and its wait is bound to
 * the submit call rather than a tool task.
 */

/** The reader's answer to one approval request. Structurally the broker's `ApprovalDecision`. */
export interface ApprovalOutcome {
  readonly approved: boolean;
  /** The denial's own words, when the reader gave any. */
  readonly feedback?: string;
  /**
   * Milliseconds the call stayed parked between its approval request and the reader's
   * answer. The caller records it on the tool result: a wait no entry carries is
   * otherwise invisible to the model and to the transcript that outlives the broker.
   */
  readonly waitedMs: number;
}

/** The gates that park a call. One vocabulary so a refusal can say which one held it. */
export type ApprovalGate = "permission" | "sandbox-escalation";

/**
 * A wait as a person reads it: milliseconds under a second, whole seconds under a
 * minute, then minutes and seconds. The result details carry the exact milliseconds.
 */
export function formatApprovalWait(ms: number): string {
  if (ms < 1_000) return `${ms} ms`;
  const seconds = Math.round(ms / 1_000);
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** One approval request: the broker, the wait helper, and the call's own identity and summary. */
export interface ApprovalRequest {
  /** The host's waiting-decision broker. */
  readonly decisions: InteractionBroker;
  /** The app's `awaitWithContext` wrapper for the wait. */
  readonly waitForDecision: WaitForDecision;
  /** The tool the call is for, recorded on the approval request. */
  readonly toolName: string;
  /** The call id the approval prompt attaches to. */
  readonly callId: string;
  /** The one-line reason the approval card shows. */
  readonly summary: string;
}

/**
 * Resolve one approval request before the call runs. The caller owns what the answer
 * means (run or refuse; grant or throw) and the status choreography stays here.
 *
 * The cleanup scope opens as soon as `addApproval` returns: the initial `interrupted`
 * status write, the first publish, and the wait share one `finally`, so a setup failure
 * — or a wait helper that throws before returning its promise — cannot leave a card for
 * a call that never ran. A failure before the wait settles also skips the `running`
 * write, and the original rejection propagates unchanged.
 *
 * The outcome carries the park's duration, measured from the request's registration to
 * the reader's answer, so a caller can state on the committed result what no entry
 * otherwise records: a call that spent eleven minutes waiting for a person.
 */
export async function requestApproval(
  api: ToolExecutionApi,
  context: ToolContext,
  request: ApprovalRequest,
): Promise<ApprovalOutcome> {
  const { decisions, waitForDecision, toolName, callId, summary } = request;
  const parkedAt = Date.now();
  const approval = decisions.addApproval({
    sessionId: String(api.conversationId),
    toolName,
    callId,
    summary,
  });
  // The registration is the cleanup scope's start; `finally` forgets the request on
  // every exit, so no card outlives the call that asked.
  let answer: Awaited<typeof approval.wait>;
  try {
    await writeSessionStatus(api, api.conversationId, "interrupted", context);
    await decisions.publish(String(api.conversationId));
    answer = await waitForDecision(approval.wait, context);
  } finally {
    decisions.forget("approval", approval.request.id);
  }
  const decision: ApprovalOutcome = {
    approved: answer.approved,
    ...(answer.feedback === undefined ? {} : { feedback: answer.feedback }),
    waitedMs: Date.now() - parkedAt,
  };
  await writeSessionStatus(api, api.conversationId, "running", context);
  await decisions.publish(String(api.conversationId));
  return decision;
}

/**
 * Merge the approval facts into a tool result's `details`, keeping the result's own
 * fields. Both gates call this so a granted or a refused call states the same two
 * facts: which gate held it and for how long.
 */
export function withApprovalDetails(
  details: JsonValue | undefined,
  gate: ApprovalGate,
  waitedMs: number,
): JsonValue {
  const base: Record<string, JsonValue> = {};
  if (typeof details === "object" && details !== null && !Array.isArray(details)) {
    for (const [key, value] of Object.entries(details)) base[key] = value;
  }
  return { ...base, approvalGate: gate, waitedForApprovalMs: waitedMs };
}
