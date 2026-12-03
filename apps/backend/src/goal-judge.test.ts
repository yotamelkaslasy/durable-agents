import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage, Models } from "@earendil-works/pi-ai";
import { GOAL_JUDGE_MAX_TOKENS, GOAL_JUDGE_SYSTEM_PROMPT } from "@durable-agents/host-goal";
import type { SessionRuntime } from "@durable-agents/host-session";
import type { GoalView } from "@durable-agents/contracts";
import { createGoalJudge } from "./goal-judge.js";

/**
 * The one goal judge: the session's route, a bounded request, and the fail-open contract.
 * Every failure answers `continue`, because a broken judge must never wedge a goal.
 */

const CONTEXT = undefined as unknown as Context;

const GOAL: GoalView = {
  id: "goal-1",
  revision: 2,
  objective: "Ship the release",
  phase: "active",
  maxGoalRounds: 8,
  roundsStarted: 1,
  activation: "armed",
};

/** One assistant message carrying the given text, as the model layer returns it. */
function reply(
  text: string,
  stopReason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    stopReason,
  } as unknown as AssistantMessage;
}

/** A runtime whose only session names the given route. */
function runtimeWith(route: { provider: string; modelId: string } | undefined): SessionRuntime {
  return {
    async conversation() {
      return { agent: async () => (route === undefined ? {} : { model: route }) };
    },
  } as unknown as SessionRuntime;
}

interface CapturedRequest {
  readonly systemPrompt: string | undefined;
  readonly prompt: string;
  readonly maxTokens: number | undefined;
}

/** A model collection that answers through `answer` and records the request. */
function modelsOf(
  answer: () => Promise<AssistantMessage> | AssistantMessage,
  captured: CapturedRequest[] = [],
  known = true,
): Models {
  return {
    getModel: () => (known ? { id: "mock-1" } : undefined),
    async completeSimple(
      _model: unknown,
      params: { systemPrompt: string; messages: readonly { content: string }[] },
      options: { maxTokens: number },
    ) {
      captured.push({
        systemPrompt: params.systemPrompt,
        prompt: params.messages[0]?.content ?? "",
        maxTokens: options.maxTokens,
      });
      return answer();
    },
  } as unknown as Models;
}

/** One judged settle over the given route, models and assistant text. */
function judgeOnce(
  runtime: SessionRuntime,
  models: Models,
  lastAssistantText: string,
  timeoutMs?: number,
) {
  return createGoalJudge({
    runtime,
    context: CONTEXT,
    models,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  }).judge({
    goal: GOAL,
    conversationId: 7 as never,
    lastAssistantText,
    round: 1,
  });
}

test("a readable verdict is returned and the request is the bounded judge prompt", async () => {
  const captured: CapturedRequest[] = [];
  const models = modelsOf(
    () => reply('{"verdict":"blocked","reason":"the artifact is missing"}'),
    captured,
  );
  const judgement = await judgeOnce(
    runtimeWith({ provider: "mock", modelId: "mock-1" }),
    models,
    "I could not find the artifact.",
  );
  assert.deepEqual(judgement, { verdict: "blocked", reason: "the artifact is missing" });
  assert.equal(captured.length, 1);
  assert.equal(captured[0]?.systemPrompt, GOAL_JUDGE_SYSTEM_PROMPT);
  assert.equal(captured[0]?.maxTokens, GOAL_JUDGE_MAX_TOKENS);
  assert.match(captured[0]?.prompt ?? "", /Objective: "Ship the release"/);
  assert.match(captured[0]?.prompt ?? "", /Round: 1\/8/);
  assert.match(captured[0]?.prompt ?? "", /I could not find the artifact\./);
});

test("an unreadable reply continues and says so", async () => {
  const judgement = await judgeOnce(
    runtimeWith({ provider: "mock", modelId: "mock-1" }),
    modelsOf(() => reply("Looks done to me.")),
    "all finished",
  );
  assert.deepEqual(judgement, {
    verdict: "continue",
    reason: "the judge reply was not a verdict object",
    failure: "parse",
    route: "mock/mock-1",
  });
});

test("a session with no route, an unknown model or no text never spends a call", async () => {
  const captured: CapturedRequest[] = [];
  assert.deepEqual(
    await judgeOnce(
      runtimeWith(undefined),
      modelsOf(() => reply("{}"), captured),
      "done",
    ),
    {
      verdict: "continue",
      reason: "the session has no model route to judge on",
      failure: "transport",
    },
  );
  assert.deepEqual(
    await judgeOnce(
      runtimeWith({ provider: "mock", modelId: "gone" }),
      modelsOf(() => reply("{}"), captured, false),
      "done",
    ),
    {
      verdict: "continue",
      reason: "unknown judge model: mock/gone",
      failure: "transport",
      route: "mock/gone",
    },
  );
  assert.deepEqual(
    await judgeOnce(
      runtimeWith({ provider: "mock", modelId: "mock-1" }),
      modelsOf(() => reply("{}"), captured),
      "   ",
    ),
    { verdict: "continue", reason: "the session has no assistant text to judge" },
  );
  assert.deepEqual(captured, []);
});

test("a failed request or a failed stop reason continues with the error", async () => {
  assert.deepEqual(
    await judgeOnce(
      runtimeWith({ provider: "mock", modelId: "mock-1" }),
      modelsOf(() => {
        throw new TypeError("the provider rejected the key");
      }),
      "done",
    ),
    {
      verdict: "continue",
      reason: "judge error: TypeError",
      failure: "transport",
      route: "mock/mock-1",
    },
  );
  assert.deepEqual(
    await judgeOnce(
      runtimeWith({ provider: "mock", modelId: "mock-1" }),
      modelsOf(() => reply("", "error")),
      "done",
    ),
    {
      verdict: "continue",
      reason: "the judge request ended error",
      failure: "transport",
      route: "mock/mock-1",
    },
  );
});

test("a request that outlives its bound continues instead of holding the drive", async () => {
  const stalled = modelsOf(() => new Promise<AssistantMessage>(() => {}));
  assert.deepEqual(
    await judgeOnce(
      runtimeWith({ provider: "mock", modelId: "mock-1" }),
      stalled,
      "still running",
      5,
    ),
    {
      verdict: "continue",
      reason: "judge error: Error",
      failure: "transport",
      route: "mock/mock-1",
    },
  );
});
