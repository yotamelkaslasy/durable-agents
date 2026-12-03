import type { GoalBarrierView, GoalView } from "@durable-agents/contracts";
import type { Conversation, ConversationId } from "@earendil-works/pi-durable";
import type {
  Goal,
  GoalContext,
  GoalGateFailure,
  GoalGateResult,
  GoalGateRunner,
  GoalJudge,
  GoalJudgeCounts,
  GoalJudgeFailure,
  GoalJudgeOutcome,
  GoalJudgement,
} from "./definition.js";
import {
  GOAL_JUDGE_REASON_MAX_CHARS,
  goalObjectiveWindow,
  readLastAssistantText,
} from "./judge.js";
import {
  GOAL_GATE_OUTPUT_MAX_BYTES,
  GOAL_GATE_TIMEOUT_MS,
  GOAL_JUDGE_PARSE_FAILURE_LIMIT,
  GOAL_JUDGE_TRANSPORT_FAILURE_LIMIT,
  GOAL_ROUND_ENTRY_KIND,
  GOAL_WAIT_TIMEOUT_MS,
  GoalError,
  type GoalRoundEntryData,
  type GoalVerdictEntryData,
} from "./state.js";

/**
 * The automatic goal round: one model-visible instruction per quiescent settle while a
 * goal is active and this process is armed, capped by the goal's round budget.
 *
 * The round is an input submission whose entry kind is `da.goal-round` and whose data
 * names the goal, revision and round: the committed log is the round's provenance (the
 * plan's D4), and the model reads the text as its next instruction. Upstream attaches the
 * source to the user message; this host has no per-message source, so the entry kind
 * carries it and the Agent Note records the deviation.
 *
 * Two rules sit beside the round and are the reference's (`hermes_cli/goals.py:894-956`):
 *
 * - The **judge**: once per settle of an active, armed goal, an auxiliary call answers
 *   `done | continue | blocked | wait`. Its verdict is committed as a `da.goal-verdict`
 *   entry before the driver acts on it, and a broken judge answers `continue`, so a goal
 *   is never wedged by a failed auxiliary request.
 * - The **barrier**: a `wait` on a live job persists a park instead of admitting a round.
 *   The park is a field beside the phase, it admits no round and calls no judge while it
 *   holds, it clears itself when every job it named is gone, and it blocks the goal at its
 *   deadline rather than waiting forever.
 */

/** The reference prompt for one round, verbatim (`goal-round-driver/src/prompt.ts` at the pin). */
export function renderGoalRoundPrompt(
  goal: GoalView,
  round: number,
  gateFailure?: GoalGateFailure,
): string {
  return [
    "<goal_round>",
    `Objective: ${JSON.stringify(goal.objective)}`,
    `Round: ${round}/${goal.maxGoalRounds}`,
    "",
    "Continue working toward the objective in this same session. Treat the current workspace, tool results, and durable session state as authoritative; inspect them instead of assuming earlier narration is still current. Make concrete progress and verify the result. Before claiming completion, gather evidence that the whole objective is achieved, read the current goal, and mark it complete. If work remains, leave the goal active for the next round. Follow the configured goal-tool policy before reporting a blocker.",
    ...(gateFailure === undefined ? [] : ["", renderGateFailure(gateFailure)]),
    "</goal_round>",
  ].join("\n");
}

/**
 * One failed gate as the next round's instruction: the reference's rule that the gate's
 * output IS the continuation prompt (`hermes_cli/goals.py:96-110`), so the model repairs
 * concrete evidence instead of a prose verdict.
 */
export function renderGateFailure(failure: GoalGateFailure): string {
  const exit = failure.exitCode === null ? [] : [`Exit code: ${failure.exitCode}`];
  return [
    "<gate_failure>",
    "The goal's quality gate did not pass. The judge was skipped; this is your next instruction.",
    `Command: ${JSON.stringify(failure.command)}`,
    `Failure: ${failure.code}`,
    ...exit,
    "<gate_output>",
    failure.output,
    "</gate_output>",
    "Fix the underlying problem so this gate passes, then re-run it to confirm. Do not mark the goal complete while the gate fails.",
    "</gate_failure>",
  ].join("\n");
}

/** What one drive found: driven, judged, parked, blocked, or nothing to do. */
export type GoalDriveOutcome =
  | "idle"
  | "not-drivable"
  | "rounded"
  | "limit"
  | "disarmed"
  /** A park holds: the goal waits on a live job and no round was admitted. */
  | "waiting"
  /** The judge completed the goal; this process is disarmed. */
  | "complete"
  /** The judge, a wait deadline or a failed submission blocked the goal. */
  | "blocked";

/** One live job row, as the barrier reads it. The registry satisfies this structurally. */
export interface GoalLiveJob {
  readonly id: string;
  readonly terminal: boolean;
}

export interface GoalRoundDriverOptions {
  readonly goal: Goal;
  /** The host's background context: the round is host work, not a reader's wait. */
  readonly context: GoalContext;
  /** Receives a failure; an observation never fails the frame that reported it. */
  readonly onReport?: (error: unknown) => void;
  /**
   * The judge consulted once per settle of an active, armed goal. Absent, rounds continue
   * unjudged (GOL-3 still ships); a judge without `recordVerdict` is misconfiguration and
   * the constructor refuses it.
   */
  readonly judge?: GoalJudge;
  /** Commits one verdict record. The driver awaits it before acting on the verdict. */
  readonly recordVerdict?: (
    conversation: Conversation,
    record: GoalVerdictEntryData,
  ) => Promise<void>;
  /**
   * The live job roster, keyed by owner (the decimal conversation id). Absent, a `wait`
   * verdict has nothing to observe and degrades to `continue`.
   */
  readonly jobs?: { list(sessionId: string): readonly GoalLiveJob[] };
  /**
   * The quality-gate runner. Given, a goal with a gate runs it before the judge; a
   * failing gate skips the judge and becomes the next round's instruction. Absent, a
   * gate on the record is inert (there is no judge to outrank).
   */
  readonly gate?: GoalGateRunner;
  /** The clock a barrier deadline is read against. Default `Date.now`. */
  readonly now?: () => number;
}

/** Closed-union backstop: an unhandled member is a compile error and a runtime refusal. */
function assertNever(value: never, label: string): never {
  throw new TypeError(`unknown ${label}: ${String(value)}`);
}

/** The error type name a failed judge call is recorded as; the message may carry a key. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

/** The consecutive-failure limit for one judge failure kind (the reference's numbers). */
function judgeFailureLimit(kind: GoalJudgeFailure): number {
  return kind === "parse" ? GOAL_JUDGE_PARSE_FAILURE_LIMIT : GOAL_JUDGE_TRANSPORT_FAILURE_LIMIT;
}

/**
 * The copy one judge-failure pause carries. It names the route the judge answered on, so
 * a reader knows which model to re-route; an unresolved route says so rather than
 * inventing one.
 */
function renderJudgeFailurePause(
  kind: GoalJudgeFailure,
  count: number,
  route: string | undefined,
): string {
  const on = route === undefined ? "the session's model route" : `the judge route ${route}`;
  return kind === "parse"
    ? `Goal paused: the judge model on ${on} returned no readable verdict ${count} times in a row. Route the goal judge to a model that follows the JSON contract, then resume.`
    : `Goal paused: the judge model on ${on} could not be reached ${count} times in a row. Check the goal judge route and credentials, then resume.`;
}

/** The last `maxBytes` of one UTF-8 string, cut on a code-point boundary. */
function tailUtf8(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= maxBytes) return text;
  const tail = bytes.subarray(bytes.length - maxBytes).toString("utf8");
  return tail.startsWith("\uFFFD") ? tail.slice(1) : tail;
}

/** The bounded job list one blocker message names. */
function describeJobs(ids: readonly string[]): string {
  const shown = ids.slice(0, 3).map((id) => `job ${id}`);
  const rest = ids.length - shown.length;
  const names = shown.length === 0 ? "no job" : shown.join(", ");
  return rest > 0 ? `${names} and ${rest} more` : names;
}

/** One barrier check's answer: the goal to keep driving, or the drive's outcome. */
type BarrierStep =
  | { readonly outcome: "waiting" | "blocked" | "not-drivable" }
  | { readonly goal: GoalView };

/**
 * The round driver. It owns the "one round at a time" rule: a schedule while a drive is
 * in flight is remembered, and the drive re-runs once it finishes, so a settle that
 * lands during the previous drive is not lost. Every decision re-reads the durable goal;
 * nothing about the loop is cached.
 */
export class GoalRoundDriver {
  readonly #options: GoalRoundDriverOptions;
  readonly #busy = new Set<string>();
  readonly #pending = new Set<string>();
  /** Set by `dispose`: a host that is closing admits no round it cannot report. */
  #closed = false;

  constructor(options: GoalRoundDriverOptions) {
    if (options.judge !== undefined && options.recordVerdict === undefined) {
      throw new TypeError(
        "goal round driver: a judge requires a recordVerdict port, or its verdicts would be unlogged",
      );
    }
    this.#options = options;
  }

  /** Ask for one drive of this conversation; safe to call on every settle. */
  schedule(conversation: Conversation): void {
    if (this.#closed) return;
    void this.#drive(conversation);
  }

  /** Stop driving; a settle that arrives after close admits nothing. */
  dispose(): void {
    this.#closed = true;
  }

  async #drive(conversation: Conversation): Promise<void> {
    const key = String(conversation.id);
    if (this.#busy.has(key)) {
      this.#pending.add(key);
      return;
    }
    this.#busy.add(key);
    try {
      await this.#driveOnce(conversation);
    } catch (error: unknown) {
      this.#options.goal.disarm(conversation.id);
      this.#options.onReport?.(error);
    } finally {
      this.#busy.delete(key);
      if (this.#pending.delete(key)) this.schedule(conversation);
    }
  }

  async #driveOnce(conversation: Conversation): Promise<GoalDriveOutcome> {
    const id = conversation.id;
    const context = this.#options.context;
    // A round starts only at quiescence: a live run, or a queued follow-up, keeps the
    // conversation busy, and starting a round into it would place two rounds at once.
    await conversation.waitForIdle(context);
    if (this.#closed) return "idle";
    const view = await this.#options.goal.view(id, context);
    if (view === undefined) return "disarmed";
    const notDrivable = this.#drivability(view);
    if (notDrivable !== undefined) return notDrivable;
    let goal = view;
    // GOL-3: a parked goal admits no round while any job it named is still live.
    const barrier = goal.barrier;
    if (barrier !== undefined) {
      const step = await this.#honourBarrier(conversation, goal, barrier);
      if ("outcome" in step) return step.outcome;
      const afterBarrier = this.#drivability(step.goal);
      if (afterBarrier !== undefined) return afterBarrier;
      goal = step.goal;
    }
    // The judge decides whether a *round* may end the loop, so it runs from the first
    // admitted round: the turn that created the goal is not evidence about the goal.
    // A gate runs first: a deterministic exit code outranks prose, so a failing gate
    // skips the judge entirely and its output becomes the next round's instruction.
    let gateFailure: GoalGateFailure | undefined;
    if (this.#options.judge !== undefined && goal.roundsStarted >= 1) {
      gateFailure = await this.#runGate(conversation, goal);
      // A failing gate skips the judge entirely: the round below carries its output.
      if (gateFailure === undefined) {
        const verdict = await this.#judge(conversation, goal);
        // No verdict means the record could not be committed, so the driver acts on nothing.
        if (verdict === undefined) return "not-drivable";
        if (this.#closed) return "idle";
        const failure = verdict.failure;
        // The counters are durable, so a dead judge pauses instead of spending the whole
        // round budget quietly: the reference's 3 parse and 5 transport failures.
        const counts = await this.#recordJudgeOutcome(id, goal, failure ?? "usable");
        if (counts === undefined) return "not-drivable";
        if (failure !== undefined) {
          const failed = failure === "parse" ? counts.parseFailures : counts.transportFailures;
          if (failed >= judgeFailureLimit(failure)) {
            return this.#block(id, goal, {
              code: "judge-failed",
              message: renderJudgeFailurePause(failure, failed, verdict.route),
            });
          }
          // Below the limit the judge stays fail-open: the failure is recorded and the
          // round below runs, exactly as a `continue` verdict would.
        } else {
          const judged = await this.#act(id, conversation, goal, verdict);
          if (judged !== undefined) return judged;
        }
        // The auxiliary call takes seconds, so the conversation can be busy again (a human
        // turn, a completion notice) and the goal can have moved. The round starts from
        // quiescence and from a fresh read, never from the snapshot the judge saw.
        await conversation.waitForIdle(context);
        if (this.#closed) return "idle";
        const reread = await this.#options.goal.view(id, context);
        if (reread === undefined) return "disarmed";
        const stillDrivable = this.#drivability(reread);
        if (stillDrivable !== undefined) return stillDrivable;
        goal = reread;
      }
    }
    if (goal.roundsStarted >= goal.maxGoalRounds) {
      await this.#block(id, goal, {
        code: "round-limit",
        message: `Goal reached its configured limit of ${goal.maxGoalRounds} rounds.`,
      });
      return "limit";
    }
    if (this.#closed) return "idle";
    const round = goal.roundsStarted + 1;
    const text = renderGoalRoundPrompt(goal, round, gateFailure);
    const data: GoalRoundEntryData = { goalId: goal.id, revision: goal.revision, round };
    let submission;
    try {
      submission = await conversation.submit(
        {
          type: "input",
          content: text,
          entry: { kind: GOAL_ROUND_ENTRY_KIND, data },
        },
        context,
      );
    } catch (error: unknown) {
      await this.#blockQueueFailure(id, goal, round, error);
      return "not-drivable";
    }
    const admitted = await submission.status(context);
    // A queued round is admitted, not refused: the input is durably in the inbox and places
    // at the next boundary. Blocking the goal because a human typed at the wrong moment
    // would turn a race into a goal failure.
    if (admitted.status !== "placed" && admitted.status !== "queued") {
      await this.#blockQueueFailure(
        id,
        goal,
        round,
        new Error(`the round input settled as ${admitted.status}`),
      );
      return "not-drivable";
    }
    await this.#recordRound(id, goal, round);
    // Hold the drive until this round's run quiesces, so a settle that lands now is
    // remembered rather than racing a second admission.
    await conversation.waitForIdle(context);
    return "rounded";
  }

  /** Why this snapshot is not drivable, or undefined when the drive may proceed. */
  #drivability(goal: GoalView): GoalDriveOutcome | undefined {
    if (goal.phase !== "active" || goal.activation !== "armed") {
      return goal.activation !== "armed" ? "disarmed" : "not-drivable";
    }
    return undefined;
  }

  /**
   * One barrier check at a drive's start. The deadline is read here, not by a timer: the
   * settle hook and the job registry's settlement are the only triggers this host has, so
   * an expired park is discovered at the next one.
   */
  async #honourBarrier(
    conversation: Conversation,
    goal: GoalView,
    barrier: GoalBarrierView,
  ): Promise<BarrierStep> {
    const id = conversation.id;
    const context = this.#options.context;
    const live = this.#liveJobIds(conversation);
    const stillLive = barrier.jobIds.filter((jobId) => live.has(jobId));
    // Finishing work wins over the deadline: a job that settled at (or just past) the bound
    // resumes the goal instead of blocking it, which is also the common case — the drive
    // that checks is triggered by that very settlement.
    if (stillLive.length > 0) {
      if ((this.#options.now?.() ?? Date.now()) >= barrier.waitingDeadline) {
        const blocked = await this.#block(id, goal, {
          code: "wait-timeout",
          message: `Goal stopped waiting on ${describeJobs(barrier.jobIds)} after ${Math.round(GOAL_WAIT_TIMEOUT_MS / 60_000)} minutes.`,
        });
        return { outcome: blocked };
      }
      return { outcome: "waiting" };
    }
    // Every job the park named settled or left the registry: drop the park and judge the
    // goal once more. A park is never self-arming, so this cannot start a round by itself.
    try {
      return {
        goal: await this.#options.goal.clearWait(
          id,
          { id: goal.id, revision: goal.revision },
          context,
        ),
      };
    } catch (error: unknown) {
      if (error instanceof GoalError) return { outcome: "not-drivable" };
      throw error;
    }
  }

  /** The live job ids of this conversation's owner, read from the registry's live roster. */
  #liveJobIds(conversation: Conversation): Set<string> {
    const jobs = this.#options.jobs;
    if (jobs === undefined) return new Set();
    return new Set(
      jobs
        .list(String(conversation.id))
        .filter((job) => !job.terminal)
        .map((job) => job.id),
    );
  }

  /**
   * One judge call, recorded before it is acted on.
   *
   * The call fails open: any throw, from the assistant-text read or from the judge
   * itself, becomes `continue` with the error type in the reason, so a broken auxiliary
   * path can never wedge the loop. The returned verdict is undefined only when the record
   * could not be committed — an unlogged judgement is not acted on.
   */
  async #judge(conversation: Conversation, goal: GoalView): Promise<GoalJudgement | undefined> {
    const judge = this.#options.judge;
    const record = this.#options.recordVerdict;
    if (judge === undefined || record === undefined) return { verdict: "continue" };
    let judgement: GoalJudgement;
    let entryId: string | undefined;
    try {
      const last = await readLastAssistantText(conversation, this.#options.context);
      entryId = last.entryId;
      // A generation that ended `error` with no text of its own answered nothing: the
      // provider never delivered the round's response, and any text the scan found belongs
      // to an older round. That is a transport failure and spends no judge call, so the
      // counters below pause a goal on a dead provider instead of judging stale text round
      // after round (GOL-8). A partial answer that stopped on `error` carries its own text
      // (`entryId` is the newest entry), so it is judged normally.
      const erroredBeforeAnswering =
        last.stopReason === "error" && last.entryId !== last.newestEntryId;
      judgement = erroredBeforeAnswering
        ? {
            verdict: "continue",
            failure: "transport",
            reason: "the last generation errored before answering",
          }
        : await judge.judge({
            goal,
            conversationId: conversation.id,
            lastAssistantText: last.text,
            round: goal.roundsStarted,
            ...(last.entryId === undefined ? {} : { entryId: last.entryId }),
          });
    } catch (error: unknown) {
      // A call that never answered is a transport failure, not a verdict: the driver
      // counts it so a dead provider pauses the goal instead of buying a round per settle.
      judgement = {
        verdict: "continue",
        reason: `judge error: ${errorName(error)}`,
        failure: "transport",
      };
    }
    const trimmed = judgement.reason?.trim();
    // One bound for both the record and any block message: a judge (or a provider error a
    // custom judge returned) cannot write an unbounded string into the log.
    const reason =
      trimmed === undefined || trimmed.length === 0
        ? undefined
        : trimmed.slice(0, GOAL_JUDGE_REASON_MAX_CHARS);
    const data: GoalVerdictEntryData = {
      goalId: goal.id,
      revision: goal.revision,
      round: goal.roundsStarted,
      verdict: judgement.verdict,
      // The objective exactly as the judge was shown it, so the record stands for the call
      // even after the goal document's latest-only value is edited.
      objective: goalObjectiveWindow(goal.objective),
      ...(reason === undefined ? {} : { reason }),
      ...(judgement.failure === undefined ? {} : { failure: judgement.failure }),
      ...(entryId === undefined ? {} : { entryId }),
    };
    try {
      await record(conversation, data);
    } catch (error: unknown) {
      // The log could not state the verdict, so no transition and no round follows it:
      // an unlogged auxiliary decision would break the model-visible ⟺ logged rule (the
      // provider title's rule). The next settle judges again.
      this.#options.onReport?.(error);
      return undefined;
    }
    return {
      verdict: judgement.verdict,
      ...(reason === undefined ? {} : { reason }),
      ...(judgement.failure === undefined ? {} : { failure: judgement.failure }),
      ...(judgement.route === undefined ? {} : { route: judgement.route }),
    };
  }

  /** Applies one recorded verdict. Undefined means "continue", the round path below. */
  async #act(
    id: ConversationId,
    conversation: Conversation,
    goal: GoalView,
    judgement: GoalJudgement,
  ): Promise<GoalDriveOutcome | undefined> {
    const context = this.#options.context;
    switch (judgement.verdict) {
      case "continue":
        return undefined;
      case "done": {
        try {
          await this.#options.goal.complete(id, { id: goal.id, revision: goal.revision }, context);
          return "complete";
        } catch (error: unknown) {
          // The goal moved while the judge ran: the model's own terminal call wins, and a
          // terminal phase is never overwritten by a verdict about an older revision.
          if (error instanceof GoalError) return "not-drivable";
          throw error;
        }
      }
      case "blocked":
        return this.#block(id, goal, {
          code: "judge-blocked",
          message: judgement.reason ?? "The goal judge reported the objective unachievable.",
        });
      case "wait": {
        const live = [...this.#liveJobIds(conversation)];
        // A wait with nothing live to observe would park the goal on nothing; the
        // reference continues in that case, and so does this driver.
        if (live.length === 0) return undefined;
        try {
          await this.#options.goal.wait(
            id,
            { id: goal.id, revision: goal.revision },
            {
              jobIds: live,
              waitingDeadline: (this.#options.now?.() ?? Date.now()) + GOAL_WAIT_TIMEOUT_MS,
            },
            context,
          );
          return "waiting";
        } catch (error: unknown) {
          if (error instanceof GoalError) return "not-drivable";
          throw error;
        }
      }
      default:
        return assertNever(judgement.verdict, "goal verdict");
    }
  }

  async #block(
    id: ConversationId,
    goal: GoalView,
    reason: { readonly code: string; readonly message: string },
  ): Promise<"blocked" | "not-drivable"> {
    try {
      await this.#options.goal.block(
        id,
        { id: goal.id, revision: goal.revision },
        reason,
        this.#options.context,
      );
      return "blocked";
    } catch (error: unknown) {
      if (error instanceof GoalError) return "not-drivable";
      throw error;
    }
  }

  /**
   * The round counter is the producer note (plan D2): recorded after the input is durably
   * placed, never before, so a refused submission cannot consume a round. A goal that
   * changed state in between (pause, clear, another revision) leaves the counter one
   * behind; the round itself is committed and its own settle stops the loop, so this is
   * not a driver failure.
   */
  async #recordRound(id: ConversationId, goal: GoalView, round: number): Promise<void> {
    try {
      await this.#options.goal.recordRoundStarted(
        id,
        { id: goal.id, revision: goal.revision },
        round,
        this.#options.context,
      );
    } catch (error: unknown) {
      if (!(error instanceof GoalError)) throw error;
    }
  }

  /**
   * One gate run before the judge. A runner that throws is a `runner-failed` failure,
   * never a pass; the output is tail-bounded here as well, so a runner that ignores its
   * own bound cannot grow the round instruction.
   */
  async #runGate(conversation: Conversation, goal: GoalView): Promise<GoalGateFailure | undefined> {
    const runner = this.#options.gate;
    const command = goal.gate;
    if (runner === undefined || command === undefined) return undefined;
    let result: GoalGateResult;
    try {
      result = await runner.run({
        conversationId: conversation.id,
        command,
        timeoutMs: GOAL_GATE_TIMEOUT_MS,
        outputMaxBytes: GOAL_GATE_OUTPUT_MAX_BYTES,
      });
    } catch (error: unknown) {
      result = {
        status: "failed",
        code: "runner-failed",
        exitCode: null,
        output: `the gate runner failed: ${errorName(error)}`,
      };
    }
    if (result.status === "passed") return undefined;
    return {
      command,
      code: result.code,
      exitCode: result.exitCode,
      output: tailUtf8(result.output, GOAL_GATE_OUTPUT_MAX_BYTES),
    };
  }

  /**
   * One judge outcome, recorded durably before it is acted on. A stale ref is a goal that
   * moved while the judge ran: the drive stops rather than acting on a counter about an
   * older revision.
   */
  async #recordJudgeOutcome(
    id: ConversationId,
    goal: GoalView,
    outcome: GoalJudgeOutcome,
  ): Promise<GoalJudgeCounts | undefined> {
    try {
      return await this.#options.goal.recordJudgeOutcome(
        id,
        { id: goal.id, revision: goal.revision },
        outcome,
        this.#options.context,
      );
    } catch (error: unknown) {
      if (error instanceof GoalError) return undefined;
      throw error;
    }
  }

  async #blockQueueFailure(
    id: ConversationId,
    goal: GoalView,
    round: number,
    error: unknown,
  ): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    await this.#block(id, goal, {
      code: "queue-failed",
      message: `Could not queue goal round ${round}: ${message}`,
    });
  }
}
