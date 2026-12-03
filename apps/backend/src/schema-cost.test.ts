import assert from "node:assert/strict";
import { test } from "node:test";
import { SessionViewSchema, type SessionView } from "@durable-agents/contracts";
import type { JsonValue } from "@earendil-works/chord/json";
import { Value } from "typebox/value";

/** The median a hold's whole-view check may take for the synthetic ~6,000-node view. */
const CHECK_BUDGET_MS = 50;

/** Counts the JSON nodes the old recursive schema walked one by one. */
function jsonNodes(value: unknown): number {
  if (value === null || typeof value !== "object") return 1;
  if (Array.isArray(value))
    return 1 + value.reduce<number>((sum, item) => sum + jsonNodes(item), 0);
  const record = value as Record<string, unknown>;
  return 1 + Object.values(record).reduce<number>((sum, item) => sum + jsonNodes(item), 0);
}

/**
 * A `grep_files`-shaped result of exactly 6,000 JSON nodes: 1,499 matches at 4 nodes each
 * (the object plus `path`, `line` and `text`) and 4 more for the root object, its `matches`
 * array, `total` and `truncated`. The shape is incidental; the node count is what the old
 * recursive schema charged for.
 */
function detailsWithNodes(): JsonValue {
  const matches: JsonValue[] = [];
  for (let index = 0; index < 1_499; index += 1) {
    matches.push({
      path: `src/generated/file-${index}.ts`,
      line: index + 1,
      text: "export const x = 1;",
    });
  }
  return { total: 1_499, truncated: false, matches };
}

/** A valid view whose one committed tool call carries the synthetic details payload. */
function viewWithDetails(details: JsonValue): SessionView {
  return {
    sessionId: "session-157",
    entries: [
      {
        id: "entry-1",
        kind: "assistant",
        text: "done",
        tools: [
          {
            id: "call-1",
            name: "grep_files",
            rowState: "ok",
            input: "{}",
            output: "ok",
            details,
          },
        ],
      },
    ],
    running: false,
    usage: { input: 0, output: 0, cost: 0, costFromProvider: false },
    model: null,
    thinkingLevel: "off",
    thinkingLevels: ["off"],
    blank: false,
  };
}

/**
 * Guards the regression that made every session hold expensive: `entries[].tools[].details`
 * as a recursive `Type.Cyclic` JSON schema. Chord validates the whole `SessionView` on the
 * first state snapshot of every hold, and the recursive union cost ~65-70 µs per JSON node:
 * the captured session-157 view (6,086 nodes) measured ~234 ms per check and dominated the
 * session switch, where the shallow schema measures 0.2-1.2 ms on the same views. A 50 ms
 * budget is far above the shallow cost and far below the recursive one, so a reintroduced
 * deep per-node walk fails here instead of in the page.
 */
test("a ~6,000-node details view validates inside the per-hold budget", () => {
  const details = detailsWithNodes();
  assert.equal(jsonNodes(details), 6_000);
  const view = viewWithDetails(details);

  // Warm-up: the first check pays module/JIT warm-up, which is not the regression.
  assert.equal(Value.Check(SessionViewSchema, view), true);

  const runs: number[] = [];
  for (let round = 0; round < 3; round += 1) {
    const startedAt = performance.now();
    assert.equal(Value.Check(SessionViewSchema, view), true);
    runs.push(performance.now() - startedAt);
  }
  const median = runs.sort((left, right) => left - right)[1]!;
  assert.ok(
    median < CHECK_BUDGET_MS,
    `median Value.Check was ${median.toFixed(1)} ms; the details schema is walking JSON nodes again`,
  );
});
