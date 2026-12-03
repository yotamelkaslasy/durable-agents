import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import { contextProjectionOf, type ContextProjectionInput } from "./context-pressure.js";

const MODEL = { provider: "mock", modelId: "mock-1", name: "Mock", contextWindow: 1_000_000 };

function usage(input: number, output: number, cacheRead = 0, cacheWrite = 0) {
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    totalTokens: input + output + cacheRead + cacheWrite,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

const user = (id: number, text: string) => ({
  id,
  kind: "pi.user",
  model: [{ role: "user", content: text, timestamp: id }],
});
const assistant = (id: number, text: string, recorded: ReturnType<typeof usage>) => ({
  id,
  kind: "pi.assistant",
  model: [
    {
      role: "assistant",
      content: [{ type: "text", text }],
      stopReason: "stop",
      timestamp: id,
      usage: recorded,
    },
  ],
});
const system = (
  id: number,
  sections: Record<string, string | null>,
  tools?: {
    added?: readonly { name: string; description?: string; parameters?: unknown }[];
    removed?: readonly { name: string }[];
  },
) => ({
  id,
  kind: "pi.system",
  model: [
    {
      role: "system",
      content: "",
      sections,
      ...(tools?.added === undefined ? {} : { toolsAdded: tools.added }),
      ...(tools?.removed === undefined ? {} : { toolsRemoved: tools.removed }),
      timestamp: id,
    },
  ],
});
const compaction = (id: number, head: number) => ({
  id,
  kind: "pi.compaction",
  head,
  data: { reason: "manual" },
  model: [{ role: "user", content: "sum", timestamp: id }],
});

test("the breakdown partitions the next-request surface in three parts", () => {
  // The marker shadowed the committed prompt render and both turns; the surface keeps
  // only the marker's summary and the last response. The next request still re-renders
  // the prompt, so the composition stays non-zero and its parts sum to the surface.
  const transcript = [
    system(1, { prompt: "dddd" }),
    user(2, "aaaaaa"),
    assistant(3, "cc", usage(100, 10, 20, 0)),
    user(4, "bbb"),
    assistant(5, "cc", usage(200, 10, 10, 0)),
    compaction(6, 5),
  ];
  const projection = contextProjectionOf({
    transcript,
    surface: [transcript[5]!, transcript[4]!],
    model: MODEL,
  });
  const breakdown = projection.contextBreakdown;
  assert.ok(breakdown !== undefined);
  // The last recorded render, not a sum of renders and never a measured-looking 0.
  assert.equal(breakdown.systemTokens, 2);
  assert.equal(breakdown.toolsTokens, undefined);
  assert.equal(breakdown.messageTokens, 2);
  assert.deepEqual(projection.contextPressure, {
    pressureTokens: 210,
    projectedTokens: 4,
    contextWindow: 1_000_000,
  });
  // The three parts are a partition of the surface the projection prices.
  assert.equal(
    (breakdown.systemTokens ?? 0) + (breakdown.toolsTokens ?? 0) + breakdown.messageTokens,
    projection.contextPressure?.projectedTokens,
  );
});

test("a compaction shadowed after the sample lowers the reading without clamping to zero", () => {
  const before = [
    system(1, { prompt: "dddd" }),
    user(2, "aaaaaa"),
    assistant(3, "cc", usage(100, 10, 20, 0)),
    user(4, "bbb"),
    assistant(5, "cc", usage(200, 10, 10, 0)),
  ];
  const after = [...before, compaction(6, 5)];
  const beforeProjection = contextProjectionOf({ transcript: before, model: MODEL });
  const afterProjection = contextProjectionOf({
    transcript: after,
    surface: [after[5]!, after[4]!],
    model: MODEL,
  });
  // The sample priced the pre-compaction surface and the estimator overprices it, so
  // Upstream's delta formula would clamp to 0. The host publishes the next-request estimate
  // instead and keeps the provider sample as its own fact.
  assert.ok((beforeProjection.contextPressure?.projectedTokens ?? 0) > 0);
  assert.ok((afterProjection.contextPressure?.projectedTokens ?? 0) > 0);
  assert.ok(
    (afterProjection.contextPressure?.projectedTokens ?? 0) <
      (beforeProjection.contextPressure?.projectedTokens ?? 0),
  );
  assert.equal(afterProjection.contextPressure?.pressureTokens, 210);
  assert.equal(
    afterProjection.contextPressure?.projectedTokens,
    (afterProjection.contextBreakdown?.systemTokens ?? 0) +
      (afterProjection.contextBreakdown?.toolsTokens ?? 0) +
      (afterProjection.contextBreakdown?.messageTokens ?? 0),
  );
});

test("a sample newer than the marker takes the reference's delta formula", () => {
  // The marker opens the context and a request priced it afterwards: the sample is
  // current, so the surface's movement since the sample is all that is estimated.
  const transcript = [
    compaction(1, 1),
    user(2, "aaaaaa"),
    assistant(3, "cc", usage(100, 10, 20, 0)),
  ];
  const projection = contextProjectionOf({ transcript, model: MODEL });
  // pressure = 100 input + 20 cacheRead; surface 4 heuristic tokens; the sample priced
  // the surface before its own response joined it, 3 tokens.
  assert.deepEqual(projection.contextPressure, {
    pressureTokens: 120,
    projectedTokens: 121,
    contextWindow: 1_000_000,
  });
  assert.equal(projection.contextBreakdown?.messageTokens, 4);
});

test("no provider sample publishes the surface estimate alone", () => {
  const projection = contextProjectionOf({ transcript: [user(1, "aaaaaa")], model: MODEL });
  assert.deepEqual(projection.contextPressure, {
    projectedTokens: 2,
    contextWindow: 1_000_000,
  });
  assert.deepEqual(projection.contextBreakdown, { systemTokens: 0, messageTokens: 2 });
});

test("the tool envelope is replayed, so a removal stops being priced", () => {
  const read = { name: "read", description: "read a file", parameters: { type: "object" } };
  const edit = { name: "edit", description: "edit a file", parameters: { type: "object" } };
  const transcript = [
    system(1, { prompt: "dddd" }, { added: [read, edit] }),
    system(2, { prompt: "eeeeee" }, { removed: [{ name: "read" }] }),
    user(3, "aaaaaa"),
    assistant(4, "cc", usage(100, 10, 20, 0)),
  ];
  const projection = contextProjectionOf({ transcript, model: MODEL });
  assert.equal(
    projection.contextBreakdown?.toolsTokens,
    estimateTextTokens(JSON.stringify([edit])),
  );
  // The baseline is the last nonempty render, not the sum of both renders.
  assert.equal(projection.contextBreakdown?.systemTokens, 2);
});

test("an absent window and an empty surface publish nothing to measure", () => {
  assert.deepEqual(contextProjectionOf({ transcript: [], model: null }), {});
  assert.deepEqual(contextProjectionOf({ transcript: [], model: MODEL }), {
    contextPressure: { contextWindow: 1_000_000 },
  });
});

test("the projection input is the transcript plus an optional surface", () => {
  const input: ContextProjectionInput = { transcript: [user(1, "aaaaaa")], model: MODEL };
  assert.equal(contextProjectionOf(input).contextBreakdown?.messageTokens, 2);
});
