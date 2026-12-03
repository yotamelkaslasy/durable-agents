import assert from "node:assert/strict";
import { test } from "node:test";
import type { StoreUsageView } from "@durable-agents/contracts";
import { readSessionUsageTotal, readStoreUsage } from "./usage.js";

const CONTEXT = undefined as unknown as never;

/** One fake store usage read: the rows Pi's ledger already summed over every session. */
function runtime(models: Record<string, unknown>): Parameters<typeof readStoreUsage>[0] {
  return { usage: async () => ({ models, tools: {} }) } as unknown as Parameters<
    typeof readStoreUsage
  >[0];
}

function row(input: number, output: number, total: number, fromProvider: boolean) {
  return {
    input,
    output,
    cacheRead: 10,
    cacheWrite: 2,
    totalTokens: input + output,
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total,
      totalFromProvider: fromProvider,
    },
  };
}

/** One fake conversation read: the `pi.usage` snapshot, or a throw when it is damaged. */
function ledger(state: unknown): Parameters<typeof readSessionUsageTotal>[0] {
  return {
    snapshot: async () => state,
  } as unknown as Parameters<typeof readSessionUsageTotal>[0];
}

function throwingLedger(): Parameters<typeof readSessionUsageTotal>[0] {
  return {
    snapshot: async () => {
      throw new Error("damaged pi.usage document");
    },
  } as unknown as Parameters<typeof readSessionUsageTotal>[0];
}

function usageRow(
  input: unknown,
  output: unknown,
  cacheRead?: unknown,
  cacheWrite?: unknown,
): Record<string, unknown> {
  return {
    input,
    output,
    ...(cacheRead === undefined ? {} : { cacheRead }),
    ...(cacheWrite === undefined ? {} : { cacheWrite }),
  };
}

test("the session total sums the four model counters and ignores tool buckets", async () => {
  const total = await readSessionUsageTotal(
    ledger({
      models: {
        "openai/gpt-5": usageRow(100, 40, 10, 2),
        "anthropic/claude": usageRow(50, 25, 5, 1),
      },
      // Tool spend has no model identity; the store total excludes it, so this excludes it.
      tools: { bash: usageRow(9_999, 9_999, 9_999, 9_999) },
    }),
    1 as never,
    CONTEXT,
  );
  assert.equal(total, 233);
});

test("the session total skips a row without finite non-negative input and output", async () => {
  // The cache counters coerce to zero when absent or invalid; a recorded zero is data.
  const total = await readSessionUsageTotal(
    ledger({
      models: {
        "a/b": usageRow(10, 5),
        "c/d": usageRow(10, 5, "not a number", -3),
        "e/f": usageRow("10", 5),
        "g/h": { output: 5 },
        "i/j": [] as unknown,
      },
      tools: {},
    }),
    1 as never,
    CONTEXT,
  );
  assert.equal(total, 30);

  // A ledger whose only model rows are malformed has no recorded total, not zero.
  assert.equal(
    await readSessionUsageTotal(
      ledger({ models: { "a/b": "not a usage" }, tools: {} }),
      1 as never,
      CONTEXT,
    ),
    undefined,
  );
  assert.equal(
    await readSessionUsageTotal(ledger({ models: {}, tools: {} }), 1 as never, CONTEXT),
    undefined,
  );
  assert.equal(
    await readSessionUsageTotal(
      ledger({ models: { "a/b": usageRow(0, 0, 0, 0) }, tools: {} }),
      1 as never,
      CONTEXT,
    ),
    0,
  );
});

test("a missing or throwing ledger answers undefined, never an invented total", async () => {
  assert.equal(await readSessionUsageTotal(ledger(undefined), 1 as never, CONTEXT), undefined);
  assert.equal(await readSessionUsageTotal(throwingLedger(), 1 as never, CONTEXT), undefined);
  assert.equal(
    await readSessionUsageTotal(ledger({ models: 4, tools: {} }), 1 as never, CONTEXT),
    undefined,
  );
});

test("two sessions' rows over two models sum to one total", async () => {
  // The two rows are the ledger's store-wide sum: provider A's session and provider B's.
  const usage = await readStoreUsage(
    runtime({
      "openai/gpt-5": row(100, 40, 1.5, true),
      "anthropic/claude": row(50, 25, 0.75, true),
    }),
    CONTEXT,
  );
  assert.deepEqual(usage.total, {
    key: "all",
    input: 150,
    output: 65,
    cacheRead: 20,
    cacheWrite: 4,
    cost: 2.25,
    costFromProvider: true,
  });
  assert.deepEqual(
    usage.models.map((bucket) => bucket.key),
    ["anthropic/claude", "openai/gpt-5"],
  );
  assert.deepEqual(
    usage.providers.map((bucket) => [bucket.key, bucket.cost]),
    [
      ["anthropic", 0.75],
      ["openai", 1.5],
    ],
  );
});

test("one estimated price makes the total an estimate, never a stated zero", async () => {
  const usage = await readStoreUsage(
    runtime({
      "openai/gpt-5": row(10, 5, 0.25, true),
      // No provider total: the catalog estimate is not billed spend.
      "local/model": {
        ...row(1, 1, 0, false),
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    }),
    CONTEXT,
  );
  assert.equal(usage.total.costFromProvider, false);
  assert.equal(usage.total.cost, 0.25);
  const local = usage.models.find((bucket) => bucket.key === "local/model");
  assert.equal(local?.costFromProvider, false);

  // A row with no cost object at all is unpriced: zero cost, never billed.
  const unpriced = await readStoreUsage(runtime({ "x/y": { input: 1, output: 2 } }), CONTEXT);
  assert.equal(unpriced.total.cost, 0);
  assert.equal(unpriced.total.costFromProvider, false);
});

test("a foreign row is skipped, and no rows is an empty total", async () => {
  const usage = await readStoreUsage(runtime({ "a/b": "not a usage" }), CONTEXT);
  const empty: StoreUsageView = {
    total: {
      key: "all",
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      cost: 0,
      costFromProvider: true,
    },
    models: [],
    providers: [],
  };
  assert.deepEqual(usage, empty);
});
