import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";

import {
  type CapturedRequestMessage,
  captureRequestMessages,
  committedContextEntries,
  tempDir,
} from "./testing/host-suite.js";
import { openTestHost } from "./testing/test-host.js";

const ENTRY = "The reader prefers Hebrew.";

/** The one `memory` call this suite scripts: an add into the agent-notes store. */
function rememberCall() {
  return fauxAssistantMessage(
    [
      fauxToolCall(
        "memory",
        { store: "agent-notes", operations: [{ kind: "add", entry: ENTRY }] },
        { id: "memory-record-1" },
      ),
    ],
    { stopReason: "toolUse" },
  );
}

test("a committed write is a record that reaches the next request, never the one that made it", async () => {
  const dir = await tempDir();
  const dataDir = join(dir, "data");
  const requests: CapturedRequestMessage[][] = [];
  const host = await openTestHost({
    dataDir,
    reply: (_prompt, context) => {
      requests.push(captureRequestMessages(context));
      return requests.length === 1 ? rememberCall() : "done";
    },
  });
  try {
    const result = await host.submit("Remember that.", "memory-record-1");
    assert.equal(result.status, "done");
    assert.equal(requests.length, 2, "the tool round and its follow-up request");

    // The request that carried the call was prepared before the write; it cannot carry the
    // record. The follow-up request renders the committed snapshot, header and entry.
    const first = requests[0];
    const second = requests[1];
    assert.ok(first !== undefined && second !== undefined);
    assert.equal(
      first.some((message) => message.text.includes("agent-notes store —")),
      false,
    );
    const injected = second.find((message) =>
      message.text.startsWith("<system-reminder>\nagent-notes store —"),
    );
    assert.ok(injected, "the follow-up request carries the store's record");
    assert.equal(injected.role, "user");
    assert.equal(injected.text.includes(ENTRY), true);
    assert.equal(injected.text.endsWith("</system-reminder>"), true);

    // The record, not the file, is the prompt surface: one snapshot per committed store,
    // and its text is exactly what the request carried.
    const records = (await committedContextEntries(dataDir)).filter(
      (entry) => entry.data?.["source"] === "memory" && entry.data["form"] === "snapshot",
    );
    assert.equal(records.length, 1);
    assert.equal(records[0]?.data?.["store"], "agent-notes");
    assert.equal(records[0]?.text, injected.text);

    // The durable store holds the entry the record was rendered from.
    const file = await readFile(join(dataDir, "memory", "MEMORY.md"), "utf8");
    assert.equal(file, `${ENTRY}\n`);
  } finally {
    await host.close();
  }
});

test("a compaction rebuild re-injects the committed snapshot instead of rendering the file", async () => {
  const dir = await tempDir();
  const dataDir = join(dir, "data");
  // A one-token window forces a blocking compaction on the second host's first submit;
  // zero retention replaces the range that holds the memory record from the first host.
  const compaction = {
    DURABLE_AGENTS_COMPACTION_RESERVE_TOKENS: "0",
    DURABLE_AGENTS_COMPACTION_KEEP_RECENT_TOKENS: "0",
  };
  const first = await openTestHost({
    dataDir,
    contextWindow: 1,
    settingsEnv: compaction,
    reply: (_prompt, context) => {
      const messages = captureRequestMessages(context);
      const askedAlready = messages.some((message) => message.text === "Remember that.");
      return askedAlready ? rememberCall() : "stored";
    },
  });
  try {
    assert.equal((await first.submit("Remember that.", "memory-compaction-1")).status, "done");
  } finally {
    await first.close();
  }

  // A render from the store file at prompt time would show this text. The record is the
  // only source, so the resumed host must still carry the entry it committed.
  await writeFile(join(dataDir, "memory", "MEMORY.md"), "The reader prefers French.\n");

  const requests: CapturedRequestMessage[][] = [];
  const second = await openTestHost({
    dataDir,
    contextWindow: 1,
    settingsEnv: compaction,
    reply: (_prompt, context) => {
      requests.push(captureRequestMessages(context));
      return "mock: still here";
    },
  });
  try {
    const result = await second.submit("What do you remember?", "memory-compaction-2");
    assert.equal(result.status, "done");
    const request = requests[0];
    assert.ok(request !== undefined);
    const injected = request.find((message) => message.text.includes(ENTRY));
    assert.ok(injected, "the post-compaction request carries the committed snapshot");
    assert.equal(
      request.some((message) => message.text.includes("French")),
      false,
      "the store file was not rendered into the prompt",
    );
    assert.equal(injected.text.endsWith("</system-reminder>"), true);

    // The compaction replaced the active record, so the guard restored the log's text.
    const view = await second.snapshot();
    assert.equal(
      view.entries.some((entry) => entry.kind === "pi.compaction"),
      true,
      "the submit compacted the range that held the record",
    );
    const records = (await committedContextEntries(dataDir)).filter(
      (entry) => entry.data?.["source"] === "memory" && entry.data["form"] === "snapshot",
    );
    assert.equal(records.length, 1, "the compaction never rewrites the log");
    assert.equal(records[0]?.text, injected.text);
  } finally {
    await second.close();
  }
});
