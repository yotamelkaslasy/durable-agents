import { errorMessage } from "@durable-agents/shared";
import type { Goal, GoalRef } from "@durable-agents/host-goal";
import {
  GOAL_BLOCKED_AFTER_ROUNDS,
  GOAL_ROUND_ENTRY_KIND,
  type GoalRoundEntryData,
} from "@durable-agents/host-goal";
import type { GoalPhase, GoalView } from "@durable-agents/contracts";
import type { PromptRegistry } from "@durable-agents/host-system-prompt";
import {
  defineTool,
  type ToolExecutionApi,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { textOutput } from "./text-output.js";
import type { ToolContext } from "./types.js";

/**
 * The three model-facing goal tools, ported from upstream's `tool-goal` at the pin.
 *
 * The tools are the model's half of the goal capability: `get_goal` reads, `create_goal`
 * starts a long-running objective, and `update_goal` reports progress (edit, pause,
 * resume, complete, blocked). The model does not own the loop: the round driver starts
 * the next round, and the durable goal document is the one owner of the state.
 *
 * Authority is the local adaptation: upstream requires a direct human turn on a top-level
 * agent and matches the exact goal round. This host has no per-message source, so the
 * newest input entry decides — a `pi.user` entry is a direct human turn, a
 * `da.goal-round` entry is that goal's own round. The Agent Note names the deviation.
 */

/** The reference's guidance, with this host's threshold interpolated. */
const GOAL_GUIDANCE =
  "create_goal may infer goal intent from a direct human request in any language. " +
  "After session resume or fork, an active goal is disarmed: when a human asks to continue " +
  "or resume in any wording or language, use update_goal action resume to rearm it. Mark " +
  "complete only when the objective is actually achieved. Mark blocked only after the same " +
  `blocking condition persists for at least ${GOAL_BLOCKED_AFTER_ROUNDS} consecutive goal ` +
  "rounds, and report that concrete condition in blocked_reason; difficulty, uncertainty, " +
  "or useful remaining work is not blocked.";

/** Register the goal guidance section only while the goal tools are offered. */
export function registerGoalGuidance(prompt: PromptRegistry): void {
  prompt.section({
    name: "tool-goal",
    order: prompt.getSectionOrder("TOOL_GOAL"),
    text: (input) => (input.toolNames?.includes("get_goal") === true ? GOAL_GUIDANCE : ""),
  });
}

/** The canonical model-facing value, matching upstream's compact JSON. */
type GoalToolValue =
  | { goal: null }
  | {
      goal: {
        id: string;
        revision: number;
        objective: string;
        phase: GoalPhase;
        roundsStarted: number;
        maxGoalRounds: number;
        blockedReason: { code: string; message: string } | null;
        gate: string | null;
      };
      activation: "armed" | "disarmed";
    };

const goalValueSchema = Type.Union([
  Type.Object({ goal: Type.Null() }),
  Type.Object({
    goal: Type.Object({
      id: Type.String(),
      revision: Type.Integer(),
      objective: Type.String(),
      phase: Type.Union([
        Type.Literal("active"),
        Type.Literal("paused"),
        Type.Literal("blocked"),
        Type.Literal("complete"),
      ]),
      roundsStarted: Type.Integer(),
      maxGoalRounds: Type.Integer(),
      blockedReason: Type.Union([
        Type.Null(),
        Type.Object({ code: Type.String(), message: Type.String() }),
      ]),
      gate: Type.Union([Type.Null(), Type.String()]),
    }),
    activation: Type.Union([Type.Literal("armed"), Type.Literal("disarmed")]),
  }),
]);

/** The stable compact value for one call: no goal, or the goal plus its activation. */
function goalValue(view: GoalView | undefined): GoalToolValue {
  if (view === undefined) return { goal: null };
  return {
    goal: {
      id: view.id,
      revision: view.revision,
      objective: view.objective,
      phase: view.phase,
      roundsStarted: view.roundsStarted,
      maxGoalRounds: view.maxGoalRounds,
      blockedReason: view.blockedReason ?? null,
      gate: view.gate ?? null,
    },
    activation: view.activation,
  };
}

/** One refusal: a model-facing sentence, the stable code, and no state change. */
function refusal(
  message: string,
  code: string,
): {
  output: ReturnType<typeof textOutput>;
  isError: true;
  details: { error: string; code: string };
} {
  return { output: textOutput(message), isError: true, details: { error: message, code } };
}

/** The authority one state-changing call carries. */
type CallerAuthority =
  | { kind: "human" }
  | { kind: "goal-round"; goalId: string; revision: number; round: number }
  | { kind: "none" };

/** The newest input entry decides who asked: a human turn or this goal's own round. */
async function callerAuthority(
  api: ToolExecutionApi,
  context: ToolContext,
): Promise<CallerAuthority> {
  return api.commit(async (tx) => {
    let cursor;
    for (let page = 0; page < 10; page += 1) {
      const entries = await tx.scanEntries(
        { conversationId: api.conversationId, order: "descending" },
        100,
        cursor,
      );
      for (const entry of entries.items) {
        if (entry.kind === "pi.user") return { kind: "human" };
        if (entry.kind === GOAL_ROUND_ENTRY_KIND) {
          const data = roundDataOf(entry.data);
          if (data !== undefined) return { kind: "goal-round", ...data };
        }
      }
      if (entries.next === undefined) break;
      cursor = entries.next;
    }
    return { kind: "none" };
  }, context);
}

/** Tolerant decode of one round entry's data. */
function roundDataOf(data: unknown): GoalRoundEntryData | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const record = data as Record<string, unknown>;
  const goalId = record["goalId"];
  const revision = record["revision"];
  const round = record["round"];
  if (typeof goalId !== "string") return undefined;
  if (typeof revision !== "number" || typeof round !== "number") return undefined;
  return { goalId, revision, round };
}

/** The exact compare-and-set ref from model arguments. */
function goalRef(goalId: string, revision: number): GoalRef {
  if (
    goalId.length === 0 ||
    goalId !== goalId.trim() ||
    !Number.isSafeInteger(revision) ||
    revision < 1
  ) {
    throw new GoalToolArgumentError(
      "goal_id must be non-empty and revision must be a positive safe integer",
    );
  }
  return { id: goalId, revision };
}

/** A malformed argument, reported as a typed refusal rather than a thrown harness error. */
class GoalToolArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoalToolArgumentError";
  }
}

/** Whether the round in hand is the exact current goal round. */
function isCurrentGoalRound(authority: CallerAuthority, view: GoalView): boolean {
  return (
    authority.kind === "goal-round" &&
    authority.goalId === view.id &&
    authority.revision === view.revision &&
    authority.round === view.roundsStarted
  );
}

const CREATE_DESCRIPTION =
  "Create a persisted goal that keeps this session working across automatic continuation rounds. " +
  'Use it when the direct human request is a long-running objective, even if the user did not say "goal"; ' +
  "not for single-turn work.";

const GET_DESCRIPTION =
  "Read the current session goal, including the id and revision that update_goal requires.";

const UPDATE_DESCRIPTION = "Update the current goal.";

const createGoalSchema = Type.Object({
  objective: Type.String({
    minLength: 1,
    description: "The concrete completion objective inferred from the direct human request.",
  }),
  max_goal_rounds: Type.Optional(
    Type.Number({
      description: "Optional positive safe-integer limit on automatic continuation rounds.",
    }),
  ),
  gate: Type.Optional(
    Type.String({
      maxLength: 4096,
      description:
        "Optional quality-gate shell command. It must exit 0 before the judge may mark the " +
        "goal complete; a failure skips the judge and its output becomes the next round's " +
        "instruction. It runs in the session workspace under the same sandbox as the shell. " +
        "Prefer a deterministic command such as `pnpm test` or `git diff --check`.",
    }),
  ),
});

const updateGoalSchema = Type.Object({
  goal_id: Type.String({ minLength: 1, description: "Exact id returned by get_goal." }),
  revision: Type.Number({ description: "Exact positive revision returned by get_goal." }),
  action: Type.Union(
    [
      Type.Literal("edit"),
      Type.Literal("pause"),
      Type.Literal("resume"),
      Type.Literal("complete"),
      Type.Literal("blocked"),
    ],
    {
      description:
        "edit, pause, and resume require a direct top-level human request. complete and blocked are also allowed " +
        "during an automatic continuation of this goal; blocked is rejected before the configured minimum round count.",
    },
  ),
  objective: Type.Optional(
    Type.String({ description: "Replacement objective; valid only with action edit." }),
  ),
  max_goal_rounds: Type.Optional(
    Type.Number({ description: "Replacement cap; valid only with action edit." }),
  ),
  gate: Type.Optional(
    Type.String({
      maxLength: 4096,
      description:
        "Replacement quality-gate shell command; the empty string clears it. Valid only with action edit.",
    }),
  ),
  blocked_reason: Type.Optional(
    Type.String({
      description:
        "Required only with action blocked: the concrete condition that persisted across rounds and blocks progress.",
    }),
  ),
});

function hasText(value: string | undefined): value is string {
  return value !== undefined && value !== "";
}

function hasRoundCap(value: number | undefined): value is number {
  return value !== undefined && value !== 0;
}

/** `get_goal`, `create_goal` and `update_goal` over one `Goal` service. */
export function createGoalTools(goal: Goal): ToolRegistration[] {
  const readTool = defineTool({
    name: "get_goal",
    description: GET_DESCRIPTION,
    parameters: Type.Object({}),
    structuredOutputSchema: goalValueSchema,
    executionMode: "sequential",
    async execute(_args, api, context) {
      const value = goalValue(await goal.view(api.conversationId, context));
      return { output: textOutput(JSON.stringify(value)), structuredOutput: value, details: value };
    },
  });

  const createTool = defineTool({
    name: "create_goal",
    description: CREATE_DESCRIPTION,
    parameters: createGoalSchema,
    structuredOutputSchema: goalValueSchema,
    executionMode: "sequential",
    async execute(args, api, context) {
      try {
        const authority = await callerAuthority(api, context);
        if (authority.kind !== "human") {
          return refusal(
            "create_goal requires a direct human turn on a top-level agent",
            "GOAL_TOOL_AUTHORITY_REQUIRED",
          );
        }
        const view = await goal.create(
          api.conversationId,
          {
            objective: args.objective,
            ...(args.max_goal_rounds === undefined ? {} : { maxGoalRounds: args.max_goal_rounds }),
            ...(args.gate === undefined ? {} : { gate: args.gate }),
          },
          context,
        );
        const value = goalValue(view);
        return {
          output: textOutput(JSON.stringify(value)),
          structuredOutput: value,
          details: value,
        };
      } catch (error: unknown) {
        return refusal(
          errorMessage(error, error instanceof Error ? "" : undefined),
          goalErrorCode(error),
        );
      }
    },
  });

  const updateTool = defineTool({
    name: "update_goal",
    description: UPDATE_DESCRIPTION,
    parameters: updateGoalSchema,
    structuredOutputSchema: goalValueSchema,
    executionMode: "sequential",
    async execute(args, api, context) {
      try {
        const ref = goalRef(args.goal_id, args.revision);
        const authority = await callerAuthority(api, context);
        const current = await goal.view(api.conversationId, context);
        if (args.action === "edit") {
          if (authority.kind !== "human") {
            return refusal(
              "edit requires a direct human turn on a top-level agent",
              "GOAL_TOOL_AUTHORITY_REQUIRED",
            );
          }
          if (hasText(args.blocked_reason)) {
            return refusal(
              "blocked_reason is valid only with action blocked",
              "GOAL_TOOL_INVALID_UPDATE",
            );
          }
          if (
            !hasText(args.objective) &&
            !hasRoundCap(args.max_goal_rounds) &&
            args.gate === undefined
          ) {
            return refusal(
              "edit requires objective, max_goal_rounds and/or gate",
              "GOAL_TOOL_INVALID_UPDATE",
            );
          }
          const view = await goal.edit(
            api.conversationId,
            ref,
            {
              ...(hasText(args.objective) ? { objective: args.objective } : {}),
              ...(hasRoundCap(args.max_goal_rounds) ? { maxGoalRounds: args.max_goal_rounds } : {}),
              ...(args.gate === undefined ? {} : { gate: args.gate }),
            },
            context,
          );
          return goalToolValue(view);
        }
        if (args.action === "pause" || args.action === "resume") {
          if (authority.kind !== "human") {
            return refusal(
              `${args.action} requires a direct human turn on a top-level agent`,
              "GOAL_TOOL_AUTHORITY_REQUIRED",
            );
          }
          if (
            hasText(args.objective) ||
            hasRoundCap(args.max_goal_rounds) ||
            hasText(args.blocked_reason) ||
            args.gate !== undefined
          ) {
            return refusal(
              "objective and max_goal_rounds are valid only with action edit; blocked_reason is valid only with action blocked",
              "GOAL_TOOL_INVALID_UPDATE",
            );
          }
          if (args.action === "resume" && current !== undefined && current.phase === "paused") {
            return refusal(
              "the model cannot resume a paused goal; the user must resume it",
              "GOAL_TOOL_RESUME_PAUSED",
            );
          }
          const view =
            args.action === "pause"
              ? await goal.pause(api.conversationId, ref, context)
              : await goal.resume(api.conversationId, ref, context);
          return goalToolValue(view);
        }
        // complete | blocked
        const allowedByRound =
          current !== undefined &&
          authority.kind === "goal-round" &&
          isCurrentGoalRound(authority, current);
        if (authority.kind !== "human" && !allowedByRound) {
          return refusal(
            "complete and blocked require a direct human turn or the current goal round",
            "GOAL_TOOL_AUTHORITY_REQUIRED",
          );
        }
        if (
          hasText(args.objective) ||
          hasRoundCap(args.max_goal_rounds) ||
          args.gate !== undefined
        ) {
          return refusal(
            "objective, max_goal_rounds and gate are valid only with action edit",
            "GOAL_TOOL_INVALID_UPDATE",
          );
        }
        if (args.action === "complete") {
          if (hasText(args.blocked_reason)) {
            return refusal(
              "blocked_reason is valid only with action blocked",
              "GOAL_TOOL_INVALID_UPDATE",
            );
          }
          return goalToolValue(await goal.complete(api.conversationId, ref, context));
        }
        if (!hasText(args.blocked_reason) || args.blocked_reason.trim().length === 0) {
          return refusal(
            "blocked_reason is required with action blocked",
            "GOAL_TOOL_INVALID_UPDATE",
          );
        }
        if (
          authority.kind === "goal-round" &&
          current !== undefined &&
          current.roundsStarted < GOAL_BLOCKED_AFTER_ROUNDS
        ) {
          return refusal(
            `blocked requires at least ${GOAL_BLOCKED_AFTER_ROUNDS} consecutive goal rounds; current round is ${current.roundsStarted}`,
            "GOAL_TOOL_BLOCK_THRESHOLD",
          );
        }
        return goalToolValue(
          await goal.block(
            api.conversationId,
            ref,
            { code: "model-reported", message: args.blocked_reason },
            context,
          ),
        );
      } catch (error: unknown) {
        return refusal(
          errorMessage(error, error instanceof Error ? "" : undefined),
          goalErrorCode(error),
        );
      }
    },
  });

  return [readTool, createTool, updateTool];
}

/** The canonical value every goal tool returns on success. */
function goalToolValue(view: GoalView): {
  output: ReturnType<typeof textOutput>;
  structuredOutput: GoalToolValue;
  details: GoalToolValue;
} {
  const value = goalValue(view);
  return { output: textOutput(JSON.stringify(value)), structuredOutput: value, details: value };
}

function goalErrorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  if (error instanceof GoalToolArgumentError) return "GOAL_TOOL_INVALID_UPDATE";
  return "GOAL_TOOL_FAILED";
}
