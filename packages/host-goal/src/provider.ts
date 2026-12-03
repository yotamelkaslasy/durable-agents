import { randomUUID } from "node:crypto";
import type {
  GoalActivation,
  GoalBlockReasonView,
  GoalCommandResult,
  GoalView,
} from "@durable-agents/contracts";
import type { ConversationId } from "@earendil-works/pi-durable";
import type { Goal } from "./definition.js";
import type {
  GoalContext,
  GoalCreateRequest,
  GoalEditRequest,
  GoalJudgeCounts,
  GoalJudgeOutcome,
  GoalRef,
  GoalRuntime,
  GoalWaitRequest,
} from "./definition.js";
import { GOAL_USAGE, parseGoalCommand, phaseLabel, renderGoal } from "./command.js";
import {
  GOAL_DEFAULT_MAX_ROUNDS,
  GoalDoc,
  GoalError,
  goalViewOf,
  nextRevision,
  readGoal,
  requireGate,
  requireMaxRounds,
  requireObjective,
  requireRef,
  decodeStoredGoal,
  committedRoundOf,
  withCommittedRounds,
  type StoredGoal,
} from "./state.js";

/**
 * Provider. The local goal state: the `da.goal` document over the host's one harness,
 * compare-and-set mutations, and the process-local activation this live process reads.
 * One instance per host process.
 *
 * Activation is deliberately not durable: a reopened session starts disarmed, so a
 * goal never keeps running because a process restarted. `create` and `resume` arm;
 * `pause`, `complete`, `block`, `clear`, a stop and a new process all disarm.
 */

/** Closed-union backstop: an unhandled member is a compile error and a runtime refusal. */
function assertNever(value: never, label: string): never {
  throw new TypeError(`unknown ${label}: ${String(value)}`);
}

/** What one mutation writes: the new snapshot and, when it changes, the activation. */
interface Mutation {
  readonly goal: StoredGoal | null;
  readonly activation?: GoalActivation;
}

export class GoalProvider implements Goal {
  #runtime: GoalRuntime | undefined;
  /** Process-local activation by conversation id; absent reads as disarmed. */
  readonly #activations = new Map<ConversationId, GoalActivation>();

  bind(runtime: GoalRuntime): void {
    this.#runtime = runtime;
  }

  #harness(): GoalRuntime {
    if (this.#runtime === undefined) {
      throw new GoalError("goal provider is not bound to a harness", "GOAL_NOT_BOUND");
    }
    return this.#runtime;
  }

  activationOf(conversationId: ConversationId): GoalActivation {
    return this.#activations.get(conversationId) ?? "disarmed";
  }

  disarm(conversationId: ConversationId): void {
    this.#activations.set(conversationId, "disarmed");
  }

  async view(conversationId: ConversationId, context: GoalContext): Promise<GoalView | undefined> {
    const stored = await readGoal(this.#harness(), conversationId, context);
    return goalViewOf(stored, this.activationOf(conversationId));
  }

  async create(
    conversationId: ConversationId,
    request: GoalCreateRequest,
    context: GoalContext,
  ): Promise<GoalView> {
    const objective = requireObjective(request.objective);
    const maxGoalRounds =
      request.maxGoalRounds === undefined
        ? GOAL_DEFAULT_MAX_ROUNDS
        : requireMaxRounds(request.maxGoalRounds);
    const gate = request.gate === undefined ? null : requireGate(request.gate);
    const now = Date.now();
    return this.#requireView(
      await this.#mutate(conversationId, context, (current) => {
        if (current !== null && current.phase !== "complete") {
          throw new GoalError(
            `goal "${current.id}" already exists with phase "${current.phase}"`,
            "GOAL_ALREADY_EXISTS",
          );
        }
        const goal: StoredGoal = {
          id: randomUUID(),
          revision: 1,
          objective,
          phase: "active",
          maxGoalRounds,
          roundsStarted: 0,
          createdAt: now,
          updatedAt: now,
          blockedReason: null,
          barrier: null,
          gate,
          judgeParseFailures: 0,
          judgeTransportFailures: 0,
        };
        return { goal, activation: "armed" };
      }),
    );
  }

  async edit(
    conversationId: ConversationId,
    ref: GoalRef,
    request: GoalEditRequest,
    context: GoalContext,
  ): Promise<GoalView> {
    if (
      request.objective === undefined &&
      request.maxGoalRounds === undefined &&
      request.gate === undefined
    ) {
      throw new GoalError(
        "goal edit requires objective, maxGoalRounds and/or gate",
        "GOAL_INVALID_EDIT",
      );
    }
    const objective =
      request.objective === undefined ? undefined : requireObjective(request.objective);
    const maxGoalRounds =
      request.maxGoalRounds === undefined ? undefined : requireMaxRounds(request.maxGoalRounds);
    const gate = request.gate === undefined ? undefined : requireGate(request.gate);
    const now = Date.now();
    return this.#requireView(
      await this.#mutate(conversationId, context, (current) => {
        const goal = requireRef(current, ref.id, ref.revision);
        if (goal.phase === "complete") {
          throw new GoalError(
            "a complete goal cannot be edited; create a new goal",
            "GOAL_INVALID_TRANSITION",
          );
        }
        return {
          goal: {
            ...goal,
            revision: nextRevision(goal),
            objective: objective ?? goal.objective,
            maxGoalRounds: maxGoalRounds ?? goal.maxGoalRounds,
            gate: gate === undefined ? goal.gate : gate,
            updatedAt: now,
          },
        };
      }),
    );
  }

  async pause(
    conversationId: ConversationId,
    ref: GoalRef,
    context: GoalContext,
  ): Promise<GoalView> {
    const now = Date.now();
    return this.#requireView(
      await this.#mutate(conversationId, context, (current) => {
        const goal = requireRef(current, ref.id, ref.revision);
        if (goal.phase !== "active") {
          throw this.#transitionError(goal, "pause", ["active"]);
        }
        return {
          goal: {
            id: goal.id,
            revision: nextRevision(goal),
            objective: goal.objective,
            phase: "paused",
            maxGoalRounds: goal.maxGoalRounds,
            roundsStarted: goal.roundsStarted,
            createdAt: goal.createdAt,
            updatedAt: now,
            blockedReason: null,
            // A pause drops the park: the reference drops a barrier on pause, resume and
            // clear, and a paused goal has no round to gate.
            barrier: null,
            gate: goal.gate,
            judgeParseFailures: goal.judgeParseFailures,
            judgeTransportFailures: goal.judgeTransportFailures,
          },
          activation: "disarmed",
        };
      }),
    );
  }

  async resume(
    conversationId: ConversationId,
    ref: GoalRef,
    context: GoalContext,
  ): Promise<GoalView> {
    const now = Date.now();
    return this.#requireView(
      await this.#mutate(conversationId, context, (current) => {
        const goal = requireRef(current, ref.id, ref.revision);
        // The reference's resumable set: a paused or blocked goal, or an active goal this
        // process disarmed (a reload or a stop). A blocked goal resumes while its round
        // budget has capacity; an exhausted one does not.
        if (
          goal.phase !== "paused" &&
          goal.phase !== "blocked" &&
          !(goal.phase === "active" && this.activationOf(conversationId) === "disarmed")
        ) {
          throw this.#transitionError(goal, "resume", ["paused", "blocked", "active"]);
        }
        if (goal.roundsStarted >= goal.maxGoalRounds) {
          throw new GoalError(
            `goal "${goal.id}" exhausted ${goal.maxGoalRounds} goal rounds; increase maxGoalRounds before resuming`,
            "GOAL_ROUNDS_EXHAUSTED",
          );
        }
        return {
          goal: {
            id: goal.id,
            revision: nextRevision(goal),
            objective: goal.objective,
            phase: "active",
            maxGoalRounds: goal.maxGoalRounds,
            roundsStarted: goal.roundsStarted,
            createdAt: goal.createdAt,
            updatedAt: now,
            blockedReason: null,
            // A resume re-arms and drops the park: the next drive judges the goal afresh.
            barrier: null,
            gate: goal.gate,
            judgeParseFailures: goal.judgeParseFailures,
            judgeTransportFailures: goal.judgeTransportFailures,
          },
          activation: "armed",
        };
      }),
    );
  }

  async complete(
    conversationId: ConversationId,
    ref: GoalRef,
    context: GoalContext,
  ): Promise<GoalView> {
    const now = Date.now();
    return this.#requireView(
      await this.#mutate(conversationId, context, (current) => {
        const goal = requireRef(current, ref.id, ref.revision);
        if (goal.phase === "complete") {
          throw this.#transitionError(goal, "complete", ["active", "paused", "blocked"]);
        }
        return {
          goal: {
            id: goal.id,
            revision: nextRevision(goal),
            objective: goal.objective,
            phase: "complete",
            maxGoalRounds: goal.maxGoalRounds,
            roundsStarted: goal.roundsStarted,
            createdAt: goal.createdAt,
            updatedAt: now,
            blockedReason: null,
            barrier: null,
            gate: goal.gate,
            judgeParseFailures: goal.judgeParseFailures,
            judgeTransportFailures: goal.judgeTransportFailures,
          },
          activation: "disarmed",
        };
      }),
    );
  }

  async block(
    conversationId: ConversationId,
    ref: GoalRef,
    reason: GoalBlockReasonView,
    context: GoalContext,
  ): Promise<GoalView> {
    if (typeof reason.code !== "string" || reason.code.trim().length === 0) {
      throw new GoalError("blocked reason requires a non-empty code", "GOAL_INVALID_BLOCK_REASON");
    }
    if (typeof reason.message !== "string" || reason.message.trim().length === 0) {
      throw new GoalError(
        "blocked reason requires a non-empty message",
        "GOAL_INVALID_BLOCK_REASON",
      );
    }
    const now = Date.now();
    return this.#requireView(
      await this.#mutate(conversationId, context, (current) => {
        const goal = requireRef(current, ref.id, ref.revision);
        // The reference blocks an active goal only: a paused goal has no work to block,
        // and re-blocking a blocked one changes nothing but its revision.
        if (goal.phase !== "active") {
          throw this.#transitionError(goal, "block", ["active"]);
        }
        return {
          goal: {
            ...goal,
            revision: nextRevision(goal),
            phase: "blocked",
            updatedAt: now,
            blockedReason: { code: reason.code, message: reason.message },
            barrier: null,
          },
          activation: "disarmed",
        };
      }),
    );
  }

  async wait(
    conversationId: ConversationId,
    ref: GoalRef,
    request: GoalWaitRequest,
    context: GoalContext,
  ): Promise<GoalView> {
    if (request.jobIds.length === 0 || request.jobIds.some((id) => id.trim().length === 0)) {
      throw new GoalError(
        "a goal park requires at least one non-empty job id",
        "GOAL_INVALID_PARK",
      );
    }
    if (!Number.isFinite(request.waitingDeadline)) {
      throw new GoalError("a goal park requires a finite deadline", "GOAL_INVALID_PARK");
    }
    const now = Date.now();
    return this.#requireView(
      await this.#mutate(conversationId, context, (current) => {
        const goal = requireRef(current, ref.id, ref.revision);
        if (goal.phase !== "active") {
          throw this.#transitionError(goal, "wait", ["active"]);
        }
        return {
          goal: {
            ...goal,
            revision: nextRevision(goal),
            updatedAt: now,
            barrier: {
              waitingSince: now,
              waitingDeadline: request.waitingDeadline,
              jobIds: [...request.jobIds],
            },
          },
        };
      }),
    );
  }

  async clearWait(
    conversationId: ConversationId,
    ref: GoalRef,
    context: GoalContext,
  ): Promise<GoalView> {
    const stored = requireRef(
      await readGoal(this.#harness(), conversationId, context),
      ref.id,
      ref.revision,
    );
    // An absent park is a no-op: the driver may clear one another trigger already dropped,
    // and a revision bump for a write nothing reads would only make the next CAS fail.
    if (stored.barrier === null) {
      return this.#requireView(goalViewOf(stored, this.activationOf(conversationId)));
    }
    return this.#requireView(
      await this.#mutate(conversationId, context, (stored) => {
        const parked = requireRef(stored, ref.id, ref.revision);
        return {
          goal: { ...parked, revision: nextRevision(parked), updatedAt: Date.now(), barrier: null },
        };
      }),
    );
  }

  async clear(conversationId: ConversationId, ref: GoalRef, context: GoalContext): Promise<void> {
    await this.#mutate(conversationId, context, (current) => {
      requireRef(current, ref.id, ref.revision);
      return { goal: null, activation: "disarmed" };
    });
  }

  async recordRoundStarted(
    conversationId: ConversationId,
    ref: GoalRef,
    round: number,
    context: GoalContext,
  ): Promise<void> {
    await this.#mutate(conversationId, context, (current) => {
      const goal = requireRef(current, ref.id, ref.revision);
      if (!Number.isSafeInteger(round) || round !== goal.roundsStarted + 1) {
        throw new GoalError(
          `goal round must be the next admitted round (${goal.roundsStarted + 1}), got ${String(round)}`,
          "GOAL_INVALID_ROUND",
        );
      }
      if (goal.phase !== "active") {
        throw new GoalError(
          `goal "${goal.id}" is ${goal.phase}; no round is admitted`,
          "GOAL_INVALID_TRANSITION",
        );
      }
      return {
        goal: { ...goal, roundsStarted: round, updatedAt: Date.now() },
      };
    });
  }

  async recordJudgeOutcome(
    conversationId: ConversationId,
    ref: GoalRef,
    outcome: GoalJudgeOutcome,
    context: GoalContext,
  ): Promise<GoalJudgeCounts> {
    let counts: GoalJudgeCounts = { parseFailures: 0, transportFailures: 0 };
    await this.#mutate(conversationId, context, (current) => {
      const goal = requireRef(current, ref.id, ref.revision);
      // The reference's rule (`goals.py:1520-1521`): each counter counts its own kind
      // consecutively, so any other outcome clears it.
      const parseFailures = outcome === "parse" ? goal.judgeParseFailures + 1 : 0;
      const transportFailures = outcome === "transport" ? goal.judgeTransportFailures + 1 : 0;
      counts = { parseFailures, transportFailures };
      return {
        goal: {
          ...goal,
          judgeParseFailures: parseFailures,
          judgeTransportFailures: transportFailures,
          updatedAt: Date.now(),
        },
      };
    });
    return counts;
  }

  async command(
    conversationId: ConversationId,
    input: string,
    context: GoalContext,
  ): Promise<GoalCommandResult> {
    const command = parseGoalCommand(input);
    try {
      const current = await this.view(conversationId, context);
      switch (command.kind) {
        case "show":
          return current === undefined
            ? { ok: true, text: `No goal is currently set.\n${GOAL_USAGE}` }
            : renderGoal("Goal", current);
        case "invalid-edit":
          return {
            ok: false,
            text: `Goal editing requires a replacement objective.\n${GOAL_USAGE}`,
          };
        case "create": {
          if (current !== undefined && current.phase !== "complete") {
            return {
              ok: false,
              text: `A goal is already ${phaseLabel(current.phase)}. Use /goal edit <objective> to change it or /goal clear before replacing it.`,
            };
          }
          return renderGoal(
            "Goal created",
            await this.create(conversationId, { objective: command.objective }, context),
          );
        }
        case "edit": {
          if (current === undefined) {
            return {
              ok: false,
              text: `No goal is currently set; /goal edit requires one. ${GOAL_USAGE}`,
            };
          }
          if (current.phase === "complete") {
            return renderGoal(
              "Goal created",
              await this.create(conversationId, { objective: command.objective }, context),
            );
          }
          return renderGoal(
            "Goal updated",
            await this.edit(
              conversationId,
              { id: current.id, revision: current.revision },
              { objective: command.objective },
              context,
            ),
          );
        }
        case "pause": {
          if (current === undefined) {
            return {
              ok: false,
              text: `No goal is currently set; /goal pause requires one. ${GOAL_USAGE}`,
            };
          }
          return renderGoal(
            "Goal paused",
            await this.pause(
              conversationId,
              { id: current.id, revision: current.revision },
              context,
            ),
          );
        }
        case "resume": {
          if (current === undefined) {
            return {
              ok: false,
              text: `No goal is currently set; /goal resume requires one. ${GOAL_USAGE}`,
            };
          }
          return renderGoal(
            "Goal resumed",
            await this.resume(
              conversationId,
              { id: current.id, revision: current.revision },
              context,
            ),
          );
        }
        case "clear": {
          if (current === undefined) return { ok: true, text: "No goal to clear." };
          await this.clear(conversationId, { id: current.id, revision: current.revision }, context);
          return { ok: true, text: "Goal cleared." };
        }
        default:
          return assertNever(command, "goal command");
      }
    } catch (error: unknown) {
      if (error instanceof GoalError) {
        return {
          ok: false,
          text: "The goal command is not valid for the current state. Run /goal to view available commands.",
        };
      }
      throw error;
    }
  }

  #transitionError(goal: StoredGoal, action: string, allowed: readonly string[]): GoalError {
    return new GoalError(
      `goal "${goal.id}" is ${goal.phase}; ${action} is valid only from ${allowed.join(", ")}`,
      "GOAL_INVALID_TRANSITION",
    );
  }

  #requireView(view: GoalView | undefined): GoalView {
    if (view === undefined) {
      throw new GoalError("the goal document disappeared during the mutation", "GOAL_NOT_FOUND");
    }
    return view;
  }

  async #mutate(
    conversationId: ConversationId,
    context: GoalContext,
    change: (current: StoredGoal | null) => Mutation,
  ): Promise<GoalView | undefined> {
    const harness = this.#harness();
    const result = await harness.commit(async (tx) => {
      const draft = await tx.doc(GoalDoc, conversationId);
      const stored = decodeStoredGoal(draft.goal);
      // The committed round is the producer note's truth: a crash between placing a
      // round input and writing the counter must not let the next drive reuse its
      // number or exceed the cap. The read is in the same transaction as the write.
      const current =
        stored === null
          ? null
          : withCommittedRounds(
              stored,
              await committedRoundOf(
                (cursor) => tx.scanEntries({ conversationId, order: "descending" }, 100, cursor),
                stored.id,
              ),
            );
      const mutation = change(current);
      draft.goal = mutation.goal;
      return mutation;
    }, context);
    if (result.activation !== undefined) this.#activations.set(conversationId, result.activation);
    return goalViewOf(result.goal, this.activationOf(conversationId));
  }
}
