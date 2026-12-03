import assert from "node:assert/strict";
import test from "node:test";
import type { SessionSummary } from "@durable-agents/contracts";
import { lineageDeleteOrder, sessionDescendants } from "./lineage.js";

function row(id: string, parentId?: string, origin?: "subagent"): SessionSummary {
  return {
    id,
    role: "session",
    createdAt: 0,
    ...(parentId === undefined ? {} : { parentId }),
    ...(origin === undefined ? {} : { origin }),
  };
}

test("descendants are every fork and subagent below one session, at any depth", () => {
  const summaries = [
    row("root"),
    row("fork", "root"),
    row("subagent", "root", "subagent"),
    row("grandchild", "fork"),
    row("unrelated"),
  ];
  assert.deepEqual(
    sessionDescendants(summaries, "root").map((summary) => summary.id),
    ["fork", "subagent", "grandchild"],
  );
  assert.deepEqual(
    sessionDescendants(summaries, "root", (summary) => summary.origin === "subagent").map(
      (summary) => summary.id,
    ),
    ["subagent"],
  );
});

test("the delete order puts every child before its parent and the named session last", () => {
  const summaries = [
    row("root"),
    row("fork", "root"),
    row("subagent", "root", "subagent"),
    row("grandchild", "fork"),
    row("unrelated"),
  ];
  const order = lineageDeleteOrder(summaries, "root");
  assert.deepEqual(order, ["grandchild", "subagent", "fork", "root"]);
  for (const id of order) {
    for (const descendant of sessionDescendants(summaries, id)) {
      assert.ok(
        order.indexOf(descendant.id) < order.indexOf(id),
        `${descendant.id} must precede its parent ${id}`,
      );
    }
  }
  assert.ok(!order.includes("unrelated"));
});

test("a header chain that names a loop is walked once instead of forever", () => {
  // A damaged registry can name A's parent as B and B's parent as A. The walk must
  // terminate, return each id once, and never hand back the root as its own descendant.
  const summaries = [row("a", "b"), row("b", "a"), row("c", "a")];
  assert.deepEqual(
    sessionDescendants(summaries, "a").map((summary) => summary.id),
    ["b", "c"],
  );
  assert.deepEqual(
    sessionDescendants(summaries, "a").filter((summary) => summary.id === "a"),
    [],
  );
  assert.deepEqual(lineageDeleteOrder(summaries, "a").slice(-1), ["a"]);
});

test("a session with no descendants deletes alone", () => {
  assert.deepEqual(lineageDeleteOrder([row("only")], "only"), ["only"]);
  assert.deepEqual(lineageDeleteOrder([], "missing"), ["missing"]);
});
