import type { Conversation, EntryRecord } from "@earendil-works/pi-durable";
import type { GoalContext, GoalJudgement, GoalVerdict } from "./definition.js";

/**
 * The goal judge's protocol: what the auxiliary model is asked, how its one-line answer
 * is read, and how the session's newest assistant text is found.
 *
 * This module owns the wording and the parsing; it never calls a model. The composition
 * root owns the route and the call (`apps/backend/src/goal-judge.ts`), the same split the
 * provider title uses. The reference is `hermes_cli/goals.py:894-956`: one JSON line with
 * `done | continue | blocked | wait`, a conservative judge, and a fail-open `continue` when
 * the answer cannot be read.
 */

/** How many of the newest entries the assistant-text scan reads. The bound is the claim. */
export const GOAL_JUDGE_SCAN_ENTRIES = 20;

/** The most of the assistant text the judge is shown, and the most one scan keeps. */
export const GOAL_JUDGE_RESPONSE_MAX_BYTES = 8_192;

/** The objective window the judge is shown; a longer objective is cut at the head. */
/** The objective window the judge is shown and the verdict record states. */
const GOAL_JUDGE_OBJECTIVE_MAX_CHARS = 2_000;

/** The output budget: the answer is one JSON line, so 256 tokens is ample. */
export const GOAL_JUDGE_MAX_TOKENS = 256;

/** The request's own bound. The reference defaults the judge to 30 s (`goals.py:33`). */
export const GOAL_JUDGE_TIMEOUT_MS = 30_000;

/** The longest rationale the record keeps; a judge that rambles cannot bloat the log. */
/** The longest rationale either a verdict record or a block message keeps. */
export const GOAL_JUDGE_REASON_MAX_CHARS = 500;

/** The instruction the judge request sends, recorded beside the facts it reads. */
export const GOAL_JUDGE_SYSTEM_PROMPT =
  "You judge whether a long-running session goal is achieved. Read the objective and the " +
  "assistant's last response, then reply with one JSON line: " +
  '{"verdict": "done" | "continue" | "blocked" | "wait", "reason": "<one sentence>"}. ' +
  'Answer "done" only when the response shows the whole objective achieved, with concrete ' +
  'evidence such as a command result, a file excerpt or test output. Answer "blocked" only ' +
  "when the response states the objective cannot be achieved without different instructions. " +
  'Answer "wait" only when the work is gated on a background job the response says is still ' +
  'running. Otherwise answer "continue". Reply with the JSON object only: no prose, no ' +
  "markdown and no code fence.";

/** The verdicts a reply may carry. Anything else is an unreadable answer, never a guess. */
const VERDICTS: readonly GoalVerdict[] = ["done", "continue", "blocked", "wait"];

/**
 * The user turn one judge call sends: the goal, the round, and the response under
 * judgement. Objective and response are bounded, so the request cannot grow with a long
 * session. The driver re-derives this message from durable state, which is what lets the
 * committed verdict record stand for a call the log cannot replay.
 */
export function renderGoalJudgePrompt(input: {
  readonly objective: string;
  readonly round: number;
  readonly maxGoalRounds: number;
  readonly lastAssistantText: string;
}): string {
  const objective = goalObjectiveWindow(input.objective);
  return [
    "<goal_judge>",
    `Objective: ${JSON.stringify(objective)}`,
    `Round: ${input.round}/${input.maxGoalRounds}`,
    "</goal_judge>",
    "",
    "<assistant_response>",
    input.lastAssistantText,
    "</assistant_response>",
  ].join("\n");
}

/**
 * The objective as the judge sees it and as the verdict record states it: the head of the
 * objective, bounded so neither a request nor a log entry grows with a long objective.
 */
export function goalObjectiveWindow(objective: string): string {
  return objective.length <= GOAL_JUDGE_OBJECTIVE_MAX_CHARS
    ? objective
    : objective.slice(0, GOAL_JUDGE_OBJECTIVE_MAX_CHARS);
}

/**
 * Reads one judge reply. A fenced or prose-wrapped object is tolerated (the first `{` to
 * the last `}` is the candidate); a missing object, an unknown verdict or a non-string
 * reason is `undefined`, which the caller records as a fail-open `continue`.
 */
export function parseGoalVerdict(raw: string): GoalJudgement | undefined {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const verdict = record["verdict"];
  if (typeof verdict !== "string" || !VERDICTS.includes(verdict as GoalVerdict)) return undefined;
  const reason = record["reason"];
  if (reason !== undefined && typeof reason !== "string") return undefined;
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  return {
    verdict: verdict as GoalVerdict,
    ...(trimmed.length === 0 ? {} : { reason: trimmed.slice(0, GOAL_JUDGE_REASON_MAX_CHARS) }),
  };
}

/** One scan's answer: the newest assistant text and the entry it came from. */
export interface LastAssistantText {
  /** The newest committed assistant text, tail-bounded; empty when the session has none. */
  readonly text: string;
  /** The entry the text came from; absent when the scan found no assistant text. */
  readonly entryId?: string;
  /** The newest assistant entry: the generation whose stop reason this scan reports. */
  readonly newestEntryId?: string;
  /**
   * The newest assistant generation's stop reason, when the log records one — read whether
   * or not that generation committed text. `error` with no text of its own is a generation
   * that answered nothing: the driver counts that settle as a transport failure instead of
   * judging an older round's text (`GOL-8`). A partial answer that stopped on `error` still
   * carries text, and `newestEntryId === entryId` says the text is its own, so it is judged.
   */
  readonly stopReason?: string;
}

/**
 * The newest committed assistant text, read from the newest
 * `GOAL_JUDGE_SCAN_ENTRIES` entries only.
 *
 * The scan is one descending page, so a long session costs one bounded read and the
 * judge's input is reproducible: the same log yields the same text. A page that holds no
 * assistant text is "nothing to judge", never a reason to walk the whole transcript.
 *
 * The first assistant entry in the page is the newest generation, and its stop reason
 * travels beside the text: `error` means that generation failed, so a caller must not
 * treat older text on the page as this round's answer unless the ids say it is the same
 * entry's own partial answer.
 */
export async function readLastAssistantText(
  conversation: Conversation,
  context: GoalContext,
): Promise<LastAssistantText> {
  const page = await conversation.entries(
    { order: "descending" },
    GOAL_JUDGE_SCAN_ENTRIES,
    undefined,
    context,
  );
  let newestEntryId: string | undefined;
  let stopReason: string | undefined;
  for (const entry of page.items) {
    if (entry.kind !== "pi.assistant") continue;
    const id = String(entry.id);
    // The first assistant entry of the page is the newest generation: the stop reason is
    // its own, and it is read even when the entry committed no text (GOL-8).
    if (newestEntryId === undefined) {
      newestEntryId = id;
      stopReason = assistantStopReasonOf(entry);
    }
    const text = assistantTextOf(entry);
    if (text.trim().length === 0) continue;
    return {
      text: tailBytes(text, GOAL_JUDGE_RESPONSE_MAX_BYTES),
      entryId: id,
      newestEntryId,
      ...(stopReason === undefined ? {} : { stopReason }),
    };
  }
  return {
    text: "",
    ...(newestEntryId === undefined ? {} : { newestEntryId }),
    ...(stopReason === undefined ? {} : { stopReason }),
  };
}

/** The stop reason of one committed assistant generation, when the log records one. */
function assistantStopReasonOf(entry: EntryRecord): string | undefined {
  for (const message of entry.model ?? []) {
    if (message.role === "assistant") return message.stopReason;
  }
  return undefined;
}

/** The text blocks of one committed assistant entry, in message order. */
function assistantTextOf(entry: EntryRecord): string {
  const parts: string[] = [];
  for (const message of entry.model ?? []) {
    if (message.role !== "assistant") continue;
    for (const block of message.content) {
      if (block.type === "text" && block.text.length > 0) parts.push(block.text);
    }
  }
  return parts.join("\n");
}

/**
 * The last `maxBytes` of one UTF-8 string, cut on a code-point boundary.
 *
 * The closing text is the part that states an outcome, so the tail is the half worth
 * keeping. Decoding a cut byte sequence leaves at most one replacement character at the
 * head; dropping it makes the bound exact instead of approximate.
 */
function tailBytes(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= maxBytes) return text;
  const tail = bytes.subarray(bytes.length - maxBytes).toString("utf8");
  return tail.startsWith("\uFFFD") ? tail.slice(1) : tail;
}
