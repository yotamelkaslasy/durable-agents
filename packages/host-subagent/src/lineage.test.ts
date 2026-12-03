import assert from "node:assert/strict";
import { test } from "node:test";
import type { EntryRecord } from "@earendil-works/pi-durable";
import {
  ancestorsOf,
  headerOf,
  insideRoot,
  lastAssistantStopReason,
  type SubagentHeaderFacts,
  type SubagentStorageFacts,
} from "./lineage.js";

const header = (id: string, parentSession?: string): SubagentHeaderFacts => ({
  id,
  conversation: id,
  createdAt: 0,
  ...(parentSession === undefined ? {} : { parentSession }),
});

const store = (headers: readonly SubagentHeaderFacts[]): SubagentStorageFacts => ({
  sessionIdFor: (id) => String(id),
  conversationIdFor: (id) => id,
  sessionHeaders: () => headers,
});

test("insideRoot accepts the root and its descendants only", () => {
  assert.equal(insideRoot("/w", "/w"), true);
  assert.equal(insideRoot("/w", "/w/a/b"), true);
  assert.equal(insideRoot("/w", "/w2"), false);
  assert.equal(insideRoot("/w", "/other"), false);
  assert.equal(insideRoot("/w", "/w/../escape"), false);
});

test("the parent chain is nearest-first and cycle-safe", () => {
  const storage = store([header("root"), header("child", "root"), header("grandchild", "child")]);
  assert.deepEqual(
    ancestorsOf(storage, "grandchild").map((row) => row.id),
    ["child", "root"],
  );
  assert.equal(headerOf(storage, "child")?.parentSession, "root");
  assert.equal(headerOf(storage, "missing"), undefined);

  const cyclic = store([header("a", "b"), header("b", "a")]);
  assert.deepEqual(
    ancestorsOf(cyclic, "a").map((row) => row.id),
    ["b"],
  );
});

const entry = (id: number, role: "user" | "assistant", stopReason?: string): EntryRecord =>
  ({
    id,
    kind: role === "user" ? "pi.user" : "pi.assistant",
    model: [{ role, ...(stopReason === undefined ? {} : { stopReason }) }],
  }) as never;

test("the stop reason is read only after the child's own task prompt", () => {
  // A seeded fork's parent answer precedes the child prompt and is never this run's ending.
  const entries = [
    entry(1, "assistant", "parent-stop"),
    entry(2, "user"),
    entry(3, "assistant", "child-stop"),
  ];
  assert.equal(lastAssistantStopReason(entries), "child-stop");
  assert.equal(lastAssistantStopReason([entry(1, "user")]), undefined);
});
