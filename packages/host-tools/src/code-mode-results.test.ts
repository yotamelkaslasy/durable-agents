import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { withCodeModeResults, withNestedResultObservation } from "./code-mode-results.js";
import type { ToolContext } from "./types.js";

const context = {} as ToolContext;

function tool(result: ToolExecutionResult): ToolRegistration {
  return {
    name: "fixture",
    description: "fixture",
    parameters: Type.Object({}),
    execute: async () => result,
  };
}

function invocation(options: { nested?: boolean; marked?: boolean; retained?: string } = {}) {
  let observation: Record<string, unknown> | undefined;
  let writes = 0;
  const api = {
    taskId: "nested-task",
    callId: options.nested === false ? "ordinary-call" : "parent-call/c1",
    getTask: async () => ({ owner: "parent-task" }),
    snapshot: async () => (options.marked === false ? undefined : { active: true }),
    retainedOutput: () => ({ text: options.retained ?? "retained text", truncated: false }),
    commit: async (change: (tx: unknown) => Promise<void>) => {
      writes += 1;
      observation = {};
      await change({ doc: async () => observation });
    },
  } as unknown as ToolExecutionApi;
  return { api, observation: () => observation, writes: () => writes };
}

test("observation preserves real text and structured details without changing VM-facing channels", async () => {
  const result: ToolExecutionResult = {
    output: [{ type: "text", text: "actual result" }],
    structuredOutput: { value: 42 },
    details: { kind: "question", answer: "yes" },
  };
  const call = invocation();
  const returned = await withNestedResultObservation(tool(result)).execute({}, call.api, context);
  assert.equal(returned, result);
  assert.deepEqual(call.observation(), {
    args: "{}",
    output: "actual result",
    details: result.details,
  });
});

test("an omitted output uses the retained output and an explicit empty output stays empty", async () => {
  for (const [result, expected] of [
    [{}, "retained text"],
    [{ output: [] }, ""],
    [{ output: [{ type: "text", text: "" }] }, ""],
  ] satisfies [ToolExecutionResult, string][]) {
    const call = invocation();
    await withNestedResultObservation(tool(result)).execute({}, call.api, context);
    assert.equal(call.observation()?.output, expected);
  }
});

test("image-only results do not acquire invented output text", async () => {
  const result: ToolExecutionResult = {
    output: [{ type: "image", data: "aGVsbG8=", mimeType: "image/png" }],
  };
  const call = invocation();
  assert.equal(
    await withNestedResultObservation(tool(result)).execute({}, call.api, context),
    result,
  );
  assert.deepEqual(call.observation(), { args: "{}" });
});

test("parent enrichment retains the c-prefixed nested lookup and the tool's own call fields", async () => {
  const lookups: string[] = [];
  const result: ToolExecutionResult = { details: { calls: [{ id: 3, name: "read" }] } };
  const api = {
    taskId: 11,
    callId: "parent-call",
    commit: async (change: (tx: unknown) => Promise<void>) => {
      await change({ doc: async () => ({}) });
    },
    snapshot: async (_token: unknown, _taskId: unknown, key: string) => {
      lookups.push(key);
      return { args: '{"path":"a.txt"}', output: "observed" };
    },
  } as unknown as ToolExecutionApi;
  const returned = await withCodeModeResults(tool(result)).execute({}, api, context);
  assert.deepEqual(lookups, ["parent-call/c3"]);
  assert.deepEqual(returned.details, {
    calls: [{ id: 3, name: "read", args: '{"path":"a.txt"}', output: "observed" }],
  });
});

test("ordinary and unrelated nested calls write no observation", async () => {
  for (const options of [{ nested: false }, { marked: false }]) {
    const result: ToolExecutionResult = { output: [{ type: "text", text: "unchanged" }] };
    const call = invocation(options);
    assert.equal(
      await withNestedResultObservation(tool(result)).execute({}, call.api, context),
      result,
    );
    assert.equal(call.writes(), 0);
  }
});
