import { Type } from "typebox";

/**
 * The session's persisted goal: a long-running objective the session keeps working on
 * across automatic continuation rounds. The goal is durable, revisioned state
 * (compare-and-set on every mutation); its `activation` is process-local and never
 * persisted, so reopening a session never silently resumes rounds.
 *
 * Absent on the view means the host never wrote a goal document, which reads as "no
 * goal"; the GoalBar renders nothing for it.
 */

/** The durable phases a goal can be in. */
export const GOAL_PHASES = ["active", "paused", "blocked", "complete"] as const;

export type GoalPhase = (typeof GOAL_PHASES)[number];

/** Whether this live process may automatically continue an active goal. Never persisted. */
export const GOAL_ACTIVATIONS = ["armed", "disarmed"] as const;

/**
 * The committed entry kind one automatic goal round is placed as. The entry's model
 * message is the `<goal_round>` instruction; its data names the goal, revision and
 * round, so the round is attributable in the durable log. The view draws it as the
 * human Turn it is (the row kind is the page's vocabulary).
 */
export const GOAL_ROUND_ENTRY_KIND = "da.goal-round";

/**
 * The committed entry kind one goal-judge verdict is recorded as. The entry carries no
 * model message and is not a turn: it is the durable record of one auxiliary decision
 * about the goal, so the transcript layout declares it log-only (see
 * `isLogOnlyEntryKind` in `jobs.ts`). One record per judge call, a fail-open `continue`
 * included.
 */
export const GOAL_VERDICT_ENTRY_KIND = "da.goal-verdict";

export type GoalActivation = (typeof GOAL_ACTIVATIONS)[number];

/** Machine-routable and human-readable reason a goal is blocked. */
export type GoalBlockReasonView = {
  /** Stable lower-kebab-case classification chosen by the blocking policy. */
  readonly code: string;
  /** Non-empty explanation shown to humans and models. */
  readonly message: string;
};

/**
 * Where an active goal is parked on a live background job: the job ids the registry held
 * when the judge asked to wait, and the instant the park expires. A park admits no round
 * and spends no budget; the deadline is checked at the next drive, and an expired park
 * blocks the goal rather than resuming it.
 */
export type GoalBarrierView = {
  readonly waitingSince: number;
  readonly waitingDeadline: number;
  /** The registry ids observed live at admission. Mutable: a Chord state init copies it. */
  readonly jobIds: string[];
};

/**
 * The current goal, as the view and the goal tools carry it: the durable snapshot plus
 * the session's admitted-round count and the live process activation.
 */
export interface GoalView {
  readonly id: string;
  /** Positive revision; every durable mutation increments it. */
  readonly revision: number;
  readonly objective: string;
  readonly phase: GoalPhase;
  /** Total admitted goal-round cap. */
  readonly maxGoalRounds: number;
  /** Highest admitted round number for this goal. */
  readonly roundsStarted: number;
  /** Process-local continuation eligibility; a reopened session starts disarmed. */
  readonly activation: GoalActivation;
  /** Present exactly while `phase` is `blocked`. */
  readonly blockedReason?: GoalBlockReasonView;
  /** Present exactly while the goal is parked on a live job, and only for an active goal. */
  readonly barrier?: GoalBarrierView;
  /**
   * The quality-gate shell command that must exit 0 before the judge may complete the
   * goal. Absent when the goal has no gate.
   */
  readonly gate?: string;
}

/** One human `/goal` command's answer. `text` is the reference copy, already rendered. */
export interface GoalCommandResult {
  /** True for a state read or a completed mutation; false for a refused command. */
  readonly ok: boolean;
  readonly text: string;
}

const [phaseActive, phasePaused, phaseBlocked, phaseComplete] = GOAL_PHASES;
const [activated, disarmed] = GOAL_ACTIVATIONS;

const GoalBlockReasonViewSchema = Type.Object({
  code: Type.String(),
  message: Type.String(),
});

const GoalBarrierViewSchema = Type.Object({
  waitingSince: Type.Number(),
  waitingDeadline: Type.Number(),
  jobIds: Type.Array(Type.String()),
});

/** The session's current goal. Absent on the view means no goal document exists. */
export const GoalViewSchema = Type.Object({
  id: Type.String(),
  revision: Type.Integer(),
  objective: Type.String(),
  phase: Type.Union([
    Type.Literal(phaseActive),
    Type.Literal(phasePaused),
    Type.Literal(phaseBlocked),
    Type.Literal(phaseComplete),
  ]),
  maxGoalRounds: Type.Integer(),
  roundsStarted: Type.Integer(),
  activation: Type.Union([Type.Literal(activated), Type.Literal(disarmed)]),
  blockedReason: Type.Optional(GoalBlockReasonViewSchema),
  barrier: Type.Optional(GoalBarrierViewSchema),
  gate: Type.Optional(Type.String({ minLength: 1 })),
});

export const GoalCommandResultSchema = Type.Object({
  ok: Type.Boolean(),
  text: Type.String(),
});
