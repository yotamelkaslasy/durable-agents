import assert from "node:assert/strict";
import test from "node:test";

import {
  projectSessionConversation,
  retainReferencedSession,
  truncateWithNotice,
  unwrapCompactionSummary,
  type ReferenceSourceEntry,
  type ReferenceSourceSnapshot,
} from "./projection.js";
import { stringifyTagSafeJson } from "./serialization.js";

/**
 * Direct unit tests for the referenced-session projection and upstream's retention order
 * (PLAN P9): user/assistant/checkpoint only, drop older non-checkpoints first, then a
 * head+tail shortening with exact omitted counts.
 */

function message(id: number, kind: string, role: string, content: unknown): ReferenceSourceEntry {
  return { id, kind, model: [{ role, content }] };
}

function snapshot(
  sessionId: string,
  entries: readonly ReferenceSourceEntry[],
): ReferenceSourceSnapshot {
  return {
    sessionId,
    label: "Source",
    cwd: "/work/source",
    capturedThroughEntryId: entries.at(-1) === undefined ? null : String(entries.at(-1)?.id),
    entries,
  };
}

function serializedSize(conversation: readonly { role: string; text: string }[]): number {
  return Buffer.byteLength(
    stringifyTagSafeJson({
      sessionId: "source",
      label: "Source",
      cwd: "/work/source",
      capturedThroughEntryId: "2",
      conversation,
    }),
    "utf8",
  );
}

test("the projection keeps direct user and assistant text only", () => {
  const entries: ReferenceSourceEntry[] = [
    message(1, "pi.user", "user", "hello"),
    message(2, "pi.assistant", "assistant", [
      { type: "thinking", thinking: "secret reasoning" },
      { type: "text", text: "answer" },
    ]),
    message(3, "da.context", "user", "injected context"),
    message(4, "da.skill-invocation", "user", "/skill"),
    message(5, "pi.tool-result", "toolResult", "tool output"),
    message(6, "pi.user", "user", "second question"),
  ];
  assert.deepEqual(
    projectSessionConversation(entries).map((item) => [item.role, item.text, item.checkpoint]),
    [
      ["user", "hello", false],
      ["assistant", "answer", false],
      ["user", "second question", false],
    ],
  );
});

test("a compaction summary is a user checkpoint with the envelope stripped", () => {
  const wrapped =
    "The conversation history before this point was compacted into the following summary:\n\n<summary>\nThe plan.\n</summary>";
  const entries: ReferenceSourceEntry[] = [message(1, "pi.compaction", "user", wrapped)];
  const projected = projectSessionConversation(entries);
  assert.deepEqual(
    projected.map((item) => [item.role, item.text, item.checkpoint]),
    [["user", "The plan.", true]],
  );
  assert.equal(unwrapCompactionSummary(wrapped), "The plan.");
  // A text without the envelope is returned unchanged.
  assert.equal(unwrapCompactionSummary("hand-written"), "hand-written");
});

test("an intact snapshot fits with no omission facts", () => {
  const retained = retainReferencedSession(
    snapshot("source", [
      message(1, "pi.user", "user", "hello"),
      message(2, "pi.assistant", "assistant", "hi"),
    ]),
    65_536,
  );
  assert.ok(retained !== undefined);
  assert.deepEqual(retained.data.conversation, [
    { role: "user", text: "hello" },
    { role: "assistant", text: "hi" },
  ]);
  // The full projection survives retention for the spill, not only the bounded preview.
  assert.deepEqual(retained.fullData.conversation, retained.data.conversation);
  assert.deepEqual(retained.stats, {
    compacted: false,
    originalMessages: 2,
    retainedMessages: 2,
    omittedMessages: 0,
    omittedBytes: 0,
    truncated: false,
  });
});

test("retention drops older non-checkpoint messages before shortening", () => {
  const newestOnly = serializedSize([{ role: "user", text: "second message" }]);
  const retained = retainReferencedSession(
    snapshot("source", [
      message(1, "pi.user", "user", "first message"),
      message(2, "pi.assistant", "assistant", "answer"),
      message(3, "pi.user", "user", "second message"),
    ]),
    newestOnly,
  );
  assert.ok(retained !== undefined);
  // The newest message is never dropped: both older messages go first.
  assert.deepEqual(retained.data.conversation, [{ role: "user", text: "second message" }]);
  // The spill keeps the whole projection the preview dropped from.
  assert.deepEqual(retained.fullData.conversation, [
    { role: "user", text: "first message" },
    { role: "assistant", text: "answer" },
    { role: "user", text: "second message" },
  ]);
  assert.equal(retained.stats.originalMessages, 3);
  assert.equal(retained.stats.retainedMessages, 1);
  assert.equal(retained.stats.omittedMessages, 2);
  assert.equal(retained.stats.truncated, true);
});

test("a checkpoint survives the drop pass and its summary is retained", () => {
  const wrapped =
    "The conversation history before this point was compacted into the following summary:\n\n<summary>\nCheckpoint body.\n</summary>";
  const kept = [
    { role: "user", text: "Checkpoint body." },
    { role: "user", text: "newest question" },
  ];
  const retained = retainReferencedSession(
    snapshot("source", [
      message(1, "pi.user", "user", "old question"),
      message(2, "pi.compaction", "user", wrapped),
      message(3, "pi.user", "user", "newest question"),
    ]),
    serializedSize(kept),
  );
  assert.ok(retained !== undefined);
  assert.deepEqual(retained.data.conversation, kept);
  assert.equal(retained.stats.compacted, true);
  assert.equal(retained.stats.omittedMessages, 1);
});

test("the shortening keeps a head+tail and states the exact omitted bytes", () => {
  const text = "x".repeat(5_000);
  const cap = serializedSize([{ role: "user", text: "x".repeat(200) }]);
  const retained = retainReferencedSession(
    snapshot("source", [message(1, "pi.user", "user", text)]),
    cap,
  );
  assert.ok(retained !== undefined);
  const shortened = retained.data.conversation[0]?.text ?? "";
  // Head + tail, then the marker: the retained body is the source's own bytes.
  const marker = /omitted (\d+) UTF-8 bytes/.exec(shortened);
  assert.equal(shortened.startsWith("x"), true);
  assert.equal(shortened.slice(0, shortened.indexOf("\n[… omitted")).includes("x"), true);
  assert.ok(marker !== null, shortened.slice(-80));
  assert.equal(Number(marker[1]), retained.stats.omittedBytes);
  assert.equal(retained.stats.omittedMessages, 0);
  assert.equal(retained.stats.truncated, true);
  assert.equal(retained.stats.omittedBytes > 0, true);
  assert.equal(retained.stats.omittedBytes < 5_000, true);
  // The retained data still fits the exact serialized byte cap.
  assert.equal(Buffer.byteLength(stringifyTagSafeJson(retained.data), "utf8") <= cap, true);
});

test("a snapshot whose fixed JSON cannot fit answers undefined", () => {
  assert.equal(
    retainReferencedSession(snapshot("source", [message(1, "pi.user", "user", "text")]), 1),
    undefined,
  );
});

test("truncateWithNotice never splits a surrogate pair and counts bytes exactly", () => {
  const text = "🙂".repeat(400);
  const shortened = truncateWithNotice(text, 600);
  assert.equal(shortened.omittedBytes > 0, true);
  // Whole code points only: the retained head+tail is a run of whole emoji plus the marker.
  const marker = /omitted (\d+) UTF-8 bytes/.exec(shortened.text);
  assert.ok(marker !== null);
  assert.equal(Number(marker[1]), shortened.omittedBytes);
  const retainedBody = shortened.text.slice(0, shortened.text.indexOf("\n[… omitted"));
  assert.equal(
    Array.from(retainedBody).every((point) => point === "🙂"),
    true,
  );
});
