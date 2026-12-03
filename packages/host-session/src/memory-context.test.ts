import assert from "node:assert/strict";
import { test } from "node:test";
import type { EntryRecord } from "@earendil-works/pi-durable";
import {
  lastMemorySnapshots,
  MEMORY_CONTEXT_FORM,
  MEMORY_CONTEXT_SOURCE,
  memoryContextKey,
  memoryContextText,
  requiredMemoryTexts,
} from "./memory-context.js";

/** One committed sourced-context entry, as the guard scans it. */
function entry(source: string, form: string, store: unknown, text: string): EntryRecord {
  return {
    kind: "da.context",
    model: [{ role: "user", content: text, timestamp: 1 }],
    data: { source, producer: "host", form, store },
  } as unknown as EntryRecord;
}

test("the memory block is an instruction record, not reader speech", () => {
  assert.equal(
    memoryContextText("agent-notes store — [0% — 0/2200 chars]\n\nbody\n"),
    "<system-reminder>\nagent-notes store — [0% — 0/2200 chars]\n\nbody\n</system-reminder>",
  );
  assert.equal(memoryContextKey("user-profile"), "memory:user-profile");
});

test("the newest committed snapshot per store wins, in store order", () => {
  const entries = [
    entry(MEMORY_CONTEXT_SOURCE, MEMORY_CONTEXT_FORM, "user-profile", "profile v1"),
    entry(MEMORY_CONTEXT_SOURCE, MEMORY_CONTEXT_FORM, "agent-notes", "notes v1"),
    entry("skill-catalog", "catalog", undefined, "a catalog"),
    entry(MEMORY_CONTEXT_SOURCE, MEMORY_CONTEXT_FORM, "user-profile", "profile v2"),
  ];
  assert.deepEqual(
    [...lastMemorySnapshots(entries)],
    [
      ["user-profile", "profile v2"],
      ["agent-notes", "notes v1"],
    ],
  );
  assert.deepEqual(requiredMemoryTexts(entries), ["notes v1", "profile v2"]);
});

test("a record for another source, form or store contributes nothing", () => {
  const entries = [
    entry("working-directory", MEMORY_CONTEXT_FORM, "agent-notes", "not memory"),
    entry(MEMORY_CONTEXT_SOURCE, "catalog", "agent-notes", "not a snapshot"),
    entry(MEMORY_CONTEXT_SOURCE, MEMORY_CONTEXT_FORM, "notes", "an unknown store"),
    entry(MEMORY_CONTEXT_SOURCE, MEMORY_CONTEXT_FORM, "agent-notes", "the real one"),
  ];
  assert.deepEqual(requiredMemoryTexts(entries), ["the real one"]);
  assert.deepEqual(requiredMemoryTexts([]), []);
});
