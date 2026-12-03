import {
  GOAL_ROUND_ENTRY_KIND,
  GOAL_VERDICT_ENTRY_KIND,
  type GoalActivation,
  type GoalBlockReasonView,
  type GoalPhase,
  type GoalView,
} from "@durable-agents/contracts";
import {
  defineDoc,
  type ConversationId,
  type Cursor,
  type EntryRecord,
  type Harness,
  type Page,
} from "@earendil-works/pi-durable";
import type { GoalContext, GoalJudgeFailure, GoalVerdict } from "./definition.js";

/**
 * The goal document and the pure goal math.
 *
 * The goal is durable conversation state, not host memory: a reload must not silently
 * forget an objective, and the round counter is a fact about committed rounds. One
 * module owns the `da.goal` document and is its only writer, as docs/architecture.md
 * requires. Activation is the exception: it is process-local by design (a reopened
 * session must not continue rounds on its own) and lives in the provider, never here.
 */

/** The total rounds a goal is created with when the caller states no cap (the reference default). */
export const GOAL_DEFAULT_MAX_ROUNDS = 256;

/** Admitted goal rounds required before the model may report `blocked` (the reference policy). */
export const GOAL_BLOCKED_AFTER_ROUNDS = 3;

/**
 * Consecutive unreadable judge replies before the driver pauses a goal. The reference's
 * three (`hermes_cli/goals.py:40-46`) guard a small model that cannot follow the JSON
 * contract from burning every remaining round.
 */
export const GOAL_JUDGE_PARSE_FAILURE_LIMIT = 3;

/**
 * Consecutive unreachable judge calls before the driver pauses a goal. The reference's
 * five (`hermes_cli/goals.py:40-46`) guard a dead provider or a 401 from spending the
 * whole round budget on an answer that never comes.
 */
export const GOAL_JUDGE_TRANSPORT_FAILURE_LIMIT = 5;

/**
 * One quality-gate run's time bound. The reference caps a gate at five minutes
 * (`hermes_cli/goals.py:48-57`); a run past it is a typed `timeout` failure, never a
 * pass.
 */
export const GOAL_GATE_TIMEOUT_MS = 5 * 60 * 1_000;

/**
 * The output tail a failed gate feeds into the next round. The reference keeps the last
 * 3,000 characters (`_GATE_OUTPUT_TAIL_CHARS`); this bound is UTF-8 bytes so a large
 * multi-byte output cannot outgrow it.
 */
export const GOAL_GATE_OUTPUT_MAX_BYTES = 3_072;

/**
 * The longest gate command the record accepts. This host's own bound: a longer command
 * is refused at set time and is a typed `over-cap` failure if it reaches a run anyway.
 */
export const GOAL_GATE_COMMAND_MAX_CHARS = 4_096;

/**
 * How long one park on a live job may last. The reference caps a process wait at thirty
 * minutes so a forgotten watcher cannot park a goal forever (HA `goals.md:156-175`); an
 * expired park blocks the goal instead of silently resuming it.
 */
export const GOAL_WAIT_TIMEOUT_MS = 30 * 60 * 1_000;

/** The entry kind one automatic goal round is committed as (the contract owns the name). */
export { GOAL_ROUND_ENTRY_KIND };

/** The entry kind one goal-judge verdict is committed as (the contract owns the name). */
export { GOAL_VERDICT_ENTRY_KIND };

/** The entry data one goal round carries, so the round is attributable in the committed log. */
export type GoalRoundEntryData = {
  readonly goalId: string;
  readonly revision: number;
  readonly round: number;
};

/**
 * The durable park a `wait` verdict leaves on an active goal. It is a field beside the
 * phase, never a phase of its own: the phase union is closed and mirrored by the command
 * copy, the tool schema and the page. While a barrier is set the driver admits no round
 * and calls no judge; the barrier clears when every job it named is gone, and blocks the
 * goal when its deadline passes.
 */
export type GoalBarrier = {
  /** Epoch milliseconds the park was admitted. */
  readonly waitingSince: number;
  /** Epoch milliseconds the park expires; a drive at or past it blocks the goal. */
  readonly waitingDeadline: number;
  /** The registry ids observed live when the park was admitted. */
  readonly jobIds: string[];
};

/**
 * The entry data one judge verdict carries. The record is provenance, not state: the goal
 * document stays the one goal home, and this entry says which call decided what about
 * which revision, so a reader can rebuild the decision from the committed log.
 */
export type GoalVerdictEntryData = {
  readonly goalId: string;
  readonly revision: number;
  /** The admitted round the judge was asked about. */
  readonly round: number;
  readonly verdict: GoalVerdict;
  /** The objective exactly as the judge was shown it (the bounded window), never a guess. */
  readonly objective: string;
  /** The judge's one-sentence rationale, when it gave one. */
  readonly reason?: string;
  /** Why the call failed instead of answering; absent for a usable verdict. */
  readonly failure?: GoalJudgeFailure;
  /** The committed assistant entry the judge read, when the bounded scan found one. */
  readonly entryId?: string;
};

/** The durable goal snapshot. `roundsStarted` is the producer note described in the plan (D2). */
export type StoredGoal = {
  readonly id: string;
  readonly revision: number;
  readonly objective: string;
  readonly phase: GoalPhase;
  readonly maxGoalRounds: number;
  readonly roundsStarted: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** The blocker while `phase` is blocked; null otherwise (JSON has no absent field). */
  readonly blockedReason: GoalBlockReasonView | null;
  /** The park while the goal waits on a live job; null otherwise. */
  readonly barrier: GoalBarrier | null;
  /** The quality-gate shell command the judge is gated on; null for no gate. */
  readonly gate: string | null;
  /** Consecutive unreadable judge replies; reset by any reply of another outcome. */
  readonly judgeParseFailures: number;
  /** Consecutive unreachable judge calls; reset by any reply of another outcome. */
  readonly judgeTransportFailures: number;
};

/** The document value: the current goal, or null before create and after a clear. */
export type GoalDocState = {
  goal: StoredGoal | null;
};

/**
 * Latest-only; a fork copies the current goal. Absent means this host never wrote a
 * goal document, which the view reads as "no goal".
 */
export const GoalDoc = defineDoc<GoalDocState>({
  kind: "da.goal",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ goal: null }),
});

/** One goal-domain refusal. The code is stable and the message names the field at fault. */
export class GoalError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = "GoalError";
    this.code = code;
  }
}

/** The non-empty objective, trimmed; the reference's validation words. */
export function requireObjective(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new GoalError("goal objective must be a non-empty string", "GOAL_INVALID_OBJECTIVE");
  }
  return value.trim();
}

/**
 * The quality gate: trimmed, empty clears it, and a command over the bound is refused.
 * The command is never parsed — it is a shell string the host runs under its sandbox.
 */
export function requireGate(value: unknown): string | null {
  if (typeof value !== "string") {
    throw new GoalError("goal gate must be a string", "GOAL_INVALID_GATE");
  }
  const gate = value.trim();
  if (gate.length === 0) return null;
  if (gate.length > GOAL_GATE_COMMAND_MAX_CHARS) {
    throw new GoalError(
      `goal gate must be at most ${GOAL_GATE_COMMAND_MAX_CHARS} characters`,
      "GOAL_INVALID_GATE",
    );
  }
  return gate;
}

/** A positive safe-integer round cap. */
export function requireMaxRounds(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new GoalError("maxGoalRounds must be a positive safe integer", "GOAL_INVALID_MAX_ROUNDS");
  }
  return value;
}

/** Refuse a compare-and-set that names another revision than the document holds. */
export function requireRef(goal: StoredGoal | null, id: string, revision: number): StoredGoal {
  if (goal === null) throw new GoalError("no current goal", "GOAL_NOT_FOUND");
  if (goal.id !== id || goal.revision !== revision) {
    throw new GoalError(
      `goal revision is stale: the current goal is "${goal.id}" revision ${goal.revision}`,
      "GOAL_REVISION_STALE",
    );
  }
  return goal;
}

/** The next durable revision. Every mutation increments it. */
export function nextRevision(goal: StoredGoal): number {
  return goal.revision + 1;
}

/** The view the host presents: the snapshot plus the live process activation. */
export function goalViewOf(
  goal: StoredGoal | null,
  activation: GoalActivation,
): GoalView | undefined {
  if (goal === null) return undefined;
  return {
    id: goal.id,
    revision: goal.revision,
    objective: goal.objective,
    phase: goal.phase,
    maxGoalRounds: goal.maxGoalRounds,
    roundsStarted: goal.roundsStarted,
    activation,
    ...(goal.blockedReason === null ? {} : { blockedReason: goal.blockedReason }),
    ...(goal.barrier === null ? {} : { barrier: goal.barrier }),
    ...(goal.gate === null ? {} : { gate: goal.gate }),
  };
}

/**
 * The newest round this goal has committed as a `da.goal-round` input. The document's
 * counter is written after the input is placed, so a crash between the two leaves it
 * one behind; the committed entry is the durable fact that cannot be lost.
 *
 * The scan is newest-first and returns the first matching entry: rounds are admitted
 * one at a time, so the newest entry for a goal carries its highest round. Entries
 * are the truth; a missing or malformed entry is skipped, not invented.
 */
export async function committedRoundOf(
  page: (cursor: Cursor | undefined) => Promise<Page<EntryRecord, Cursor>>,
  goalId: string,
): Promise<number> {
  let cursor: Cursor | undefined;
  for (;;) {
    const result = await page(cursor);
    for (const entry of result.items) {
      if (entry.kind !== GOAL_ROUND_ENTRY_KIND) continue;
      const data = entry.data;
      if (typeof data !== "object" || data === null || Array.isArray(data)) continue;
      const record = data as Record<string, unknown>;
      if (record["goalId"] !== goalId) continue;
      const round = record["round"];
      if (Number.isSafeInteger(round) && (round as number) > 0) return round as number;
    }
    if (result.next === undefined) return 0;
    cursor = result.next;
  }
}

/** A stored goal with its round counter raised to the newest committed round. */
export function withCommittedRounds(stored: StoredGoal, committed: number): StoredGoal {
  if (committed <= stored.roundsStarted) return stored;
  return { ...stored, roundsStarted: committed };
}

/** The stored goal, or null when the document is absent. Never creates the document. */
export async function readGoal(
  harness: GoalRuntime,
  conversationId: ConversationId,
  context: GoalContext,
): Promise<StoredGoal | null> {
  const value: unknown = await harness.snapshot(GoalDoc, conversationId, context);
  if (value === null || value === undefined || typeof value !== "object") return null;
  const goal = (value as { goal?: unknown }).goal;
  if (goal === null || goal === undefined) return null;
  const stored = decodeStoredGoal(goal);
  if (stored === null) return null;
  const conversation = await harness.conversation(conversationId, context);
  if (conversation === undefined) return stored;
  const committed = await committedRoundOf(
    (cursor) => conversation.entries({ order: "descending" }, 100, cursor, context),
    stored.id,
  );
  return withCommittedRounds(stored, committed);
}

/**
 * Tolerant decode: a value this version cannot read is "no goal", never a throw. Only
 * this package writes the document, so a malformed value can only come from a future
 * or hand-edited incarnation.
 */
export function decodeStoredGoal(goal: unknown): StoredGoal | null {
  if (goal === null || typeof goal !== "object") return null;
  const record = goal as Record<string, unknown>;
  const id = record["id"];
  const revision = record["revision"];
  const objective = record["objective"];
  const phase = record["phase"];
  const maxGoalRounds = record["maxGoalRounds"];
  const roundsStarted = record["roundsStarted"];
  const createdAt = record["createdAt"];
  const updatedAt = record["updatedAt"];
  if (typeof id !== "string" || typeof objective !== "string") return null;
  if (!Number.isSafeInteger(revision) || (revision as number) < 1) return null;
  if (!isGoalPhase(phase)) return null;
  if (!Number.isSafeInteger(maxGoalRounds) || (maxGoalRounds as number) < 1) return null;
  if (!Number.isSafeInteger(roundsStarted) || (roundsStarted as number) < 0) return null;
  if (typeof createdAt !== "number" || typeof updatedAt !== "number") return null;
  const blocked = record["blockedReason"];
  let blockedReason: GoalBlockReasonView | null = null;
  if (blocked !== null && blocked !== undefined) {
    if (typeof blocked !== "object") return null;
    const reason = blocked as Record<string, unknown>;
    if (typeof reason["code"] !== "string" || typeof reason["message"] !== "string") return null;
    blockedReason = { code: reason["code"], message: reason["message"] };
  }
  const barrier = decodeBarrier(record["barrier"]);
  if (barrier === INVALID_BARRIER) return null;
  // A document written before the counters existed carries no field: zero failures is
  // the truth, not a malformed goal. A present field of the wrong shape is foreign.
  const judgeParseFailures = decodeCounter(record["judgeParseFailures"]);
  const judgeTransportFailures = decodeCounter(record["judgeTransportFailures"]);
  if (judgeParseFailures === null || judgeTransportFailures === null) return null;
  const gate = record["gate"];
  if (gate !== null && gate !== undefined && typeof gate !== "string") return null;
  return {
    id,
    revision: revision as number,
    objective,
    phase,
    maxGoalRounds: maxGoalRounds as number,
    roundsStarted: roundsStarted as number,
    createdAt,
    updatedAt,
    blockedReason,
    barrier,
    judgeParseFailures,
    judgeTransportFailures,
    gate: typeof gate === "string" ? gate : null,
  };
}

/** A consecutive-failure counter: absent reads as zero; a non-negative integer is kept. */
function decodeCounter(value: unknown): number | null {
  if (value === undefined || value === null) return 0;
  if (!Number.isSafeInteger(value) || (value as number) < 0) return null;
  return value as number;
}

/** A value this decoder cannot read, distinct from the absent field (`null`/`undefined`). */
const INVALID_BARRIER = Symbol("invalid-goal-barrier");

/**
 * The stored park. A goal written before the barrier existed carries no field, which
 * decodes as no park; a value of the wrong shape is a foreign document, never a guess.
 */
function decodeBarrier(value: unknown): GoalBarrier | null | typeof INVALID_BARRIER {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) return INVALID_BARRIER;
  const park = value as Record<string, unknown>;
  const waitingSince = park["waitingSince"];
  const waitingDeadline = park["waitingDeadline"];
  const jobIds = park["jobIds"];
  if (typeof waitingSince !== "number" || !Number.isFinite(waitingSince)) return INVALID_BARRIER;
  if (typeof waitingDeadline !== "number" || !Number.isFinite(waitingDeadline)) {
    return INVALID_BARRIER;
  }
  if (!Array.isArray(jobIds) || !jobIds.every((id): id is string => typeof id === "string")) {
    return INVALID_BARRIER;
  }
  return {
    waitingSince,
    waitingDeadline,
    jobIds: jobIds.map((id) => id),
  };
}

function isGoalPhase(value: unknown): value is GoalPhase {
  return value === "active" || value === "paused" || value === "blocked" || value === "complete";
}

type GoalRuntime = Awaited<ReturnType<typeof Harness.open>>;
