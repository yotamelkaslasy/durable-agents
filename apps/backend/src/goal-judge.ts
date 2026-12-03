import type { Context } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import {
  GOAL_JUDGE_MAX_TOKENS,
  GOAL_JUDGE_SYSTEM_PROMPT,
  GOAL_JUDGE_TIMEOUT_MS,
  parseGoalVerdict,
  renderGoalJudgePrompt,
  type GoalJudge,
  type GoalJudgeInput,
  type GoalJudgement,
} from "@durable-agents/host-goal";
import type { SessionRuntime as Runtime } from "@durable-agents/host-session";

/**
 * The host's one real goal judge: a bounded completion on the session's own route.
 *
 * The plan's D3: no second provider, no second key. The route is read from the session
 * (`conversation.agent(context).model`) at call time — the same read the provider title
 * makes — so a judge always answers on the model the reader selected.
 *
 * Like the title generator it uses the raw model collection, not `instrumentModels`: an
 * auxiliary call commits no assistant entry, so it must not queue a request observation
 * nothing would drain. The durable account of the call is the `da.goal-verdict` entry the
 * driver commits, which carries the verdict and the goal revision it was about.
 *
 * Fail-open is the contract (`hermes_cli/goals.py:947-956`): every failure path answers
 * `continue` with a reason naming what broke, so a broken judge never wedges a goal.
 */

export interface GoalJudgeOptions {
  /** The opened runtime: the route read goes through it, like every other session read. */
  readonly runtime: Runtime;
  /** The host's shared background context. */
  readonly context: Context;
  /** The raw model collection (not the instrumented one the harness streams through). */
  readonly models: Models;
  /** The request's own bound; tests shorten it. Defaults to the reference's 30 s. */
  readonly timeoutMs?: number;
}

/** Build the one goal judge this host process carries. */
export function createGoalJudge(options: GoalJudgeOptions): GoalJudge {
  return {
    async judge(input: GoalJudgeInput): Promise<GoalJudgement> {
      try {
        return await judgeOnce(options, input);
      } catch (error: unknown) {
        // The call already happened or never left. It is a transport failure, not a
        // verdict: the driver counts it and pauses a goal whose judge keeps failing.
        return {
          verdict: "continue",
          reason: `judge error: ${errorName(error)}`,
          failure: "transport",
        };
      }
    },
  };
}

/** One judged settle: the route read, the bounded call, and the tolerant reply read. */
async function judgeOnce(options: GoalJudgeOptions, input: GoalJudgeInput): Promise<GoalJudgement> {
  // The reference's first rule: an empty response is nothing to evaluate.
  if (input.lastAssistantText.trim().length === 0) {
    return { verdict: "continue", reason: "the session has no assistant text to judge" };
  }
  const conversation = await options.runtime.conversation(input.conversationId, options.context);
  const route =
    conversation === undefined ? undefined : (await conversation.agent(options.context)).model;
  if (route === undefined) {
    return {
      verdict: "continue",
      reason: "the session has no model route to judge on",
      failure: "transport",
    };
  }
  const routeLabel = `${route.provider}/${route.modelId}`;
  const model = options.models.getModel(route.provider, route.modelId);
  if (model === undefined) {
    return {
      verdict: "continue",
      reason: `unknown judge model: ${routeLabel}`,
      failure: "transport",
      route: routeLabel,
    };
  }
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? GOAL_JUDGE_TIMEOUT_MS;
  const timer = setTimeout(
    () => controller.abort(new Error(`the goal judge timed out after ${timeoutMs} ms`)),
    timeoutMs,
  );
  timer.unref();
  try {
    const startedAt = Date.now();
    // Raced, not merely awaited: a provider that ignores its signal cannot hold this path
    // past the bound. The losing promise keeps a handler, so a late rejection is handled.
    const message = await Promise.race([
      options.models.completeSimple(
        model,
        {
          systemPrompt: GOAL_JUDGE_SYSTEM_PROMPT,
          messages: [
            {
              role: "user" as const,
              content: renderGoalJudgePrompt({
                objective: input.goal.objective,
                round: input.round,
                maxGoalRounds: input.goal.maxGoalRounds,
                lastAssistantText: input.lastAssistantText,
              }),
              timestamp: startedAt,
            },
          ],
        },
        { maxTokens: GOAL_JUDGE_MAX_TOKENS, reasoning: "minimal", signal: controller.signal },
      ),
      aborted(controller.signal),
    ]);
    if (message.stopReason === "error" || message.stopReason === "aborted") {
      // The stop reason only: a provider's own error text can carry the request key, and
      // this string becomes a committed record.
      return {
        verdict: "continue",
        reason: `the judge request ended ${message.stopReason}`,
        failure: "transport",
        route: routeLabel,
      };
    }
    const text = message.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("");
    return (
      parseGoalVerdict(text) ?? {
        verdict: "continue",
        reason: "the judge reply was not a verdict object",
        // A reply that arrived but broke the contract is a parse failure: a model that
        // cannot follow the JSON rule pauses the goal after the reference's three tries.
        failure: "parse",
        route: routeLabel,
      }
    );
  } catch (error: unknown) {
    // A provider throw, an abort or the timeout is a transport failure. The route was
    // resolved before the call, so the pause copy can name it; the outer catch only
    // covers a failure before that resolution.
    return {
      verdict: "continue",
      reason: `judge error: ${errorName(error)}`,
      failure: "transport",
      route: routeLabel,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Rejects when the request's own bound aborts it; the losing call is left to settle. */
function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    const rejectWithReason = (): void =>
      reject(signal.reason ?? new Error("the goal judge aborted"));
    if (signal.aborted) {
      rejectWithReason();
      return;
    }
    signal.addEventListener("abort", rejectWithReason, { once: true });
  });
}

/** The error type the fail-open reason names; a message may carry a provider key. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
