/**
 * The queue rows on the view: only the two placement modes exist, a row's text and
 * non-text count are facts, and an absent field means the inbox is empty.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import { SessionViewSchema, type SessionQueueItemView, type SessionView } from "./index.js";

function viewWithQueue(queue: SessionQueueItemView[]): SessionView {
  return {
    sessionId: "session-queue",
    entries: [],
    running: true,
    queue,
    usage: null,
    model: null,
    thinkingLevel: "off",
    thinkingLevels: ["off"],
    blank: false,
  };
}

test("accepts a text row and an attachment-only row in either placement mode", () => {
  assert.equal(
    Value.Check(
      SessionViewSchema,
      viewWithQueue([
        { id: "sub-1", mode: "followUp", text: "also run the tests" },
        { id: "sub-2", mode: "steer", text: "", attachments: 2 },
      ]),
    ),
    true,
  );
});

test("stopped drafts are distinct from the live queue", () => {
  const queue = [{ id: "live", mode: "steer" as const, text: "running" }];
  const draft = { id: "123", text: "stopped", source: "user", attachmentCount: 1 };
  const view = { ...viewWithQueue(queue), recoveredInputs: [draft], recoveredInputCount: 1 };
  assert.equal(Value.Check(SessionViewSchema, view), true);
  assert.deepEqual(view.queue, queue);
  assert.notEqual(draft.id, queue[0]?.id);
});

test("accepts a view with no queue field: an empty inbox draws nothing", () => {
  const { queue: _queue, ...rest } = viewWithQueue([]);
  assert.equal(Value.Check(SessionViewSchema, rest), true);
});

test("refuses an unknown placement mode instead of reading it as a steer", () => {
  for (const mode of ["queue", "next", "", null]) {
    const rows = [{ id: "sub-1", mode, text: "x" }];
    assert.equal(
      Value.Check(SessionViewSchema, { ...viewWithQueue([]), queue: rows }),
      false,
      "mode " + String(mode),
    );
  }
});

test("refuses a malformed row rather than dropping it", () => {
  const malformed: Record<string, unknown>[] = [
    { id: 7, mode: "steer", text: "x" },
    { id: "sub-1", mode: "steer" },
    { id: "sub-1", mode: "steer", text: 7 },
    { id: "sub-1", mode: "steer", text: "x", attachments: -1 },
    { id: "sub-1", mode: "steer", text: "x", attachments: "two" },
  ];
  for (const row of malformed) {
    assert.equal(
      Value.Check(SessionViewSchema, { ...viewWithQueue([]), queue: [row] }),
      false,
      JSON.stringify(row),
    );
  }
});
