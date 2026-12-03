import assert from "node:assert/strict";
import test from "node:test";

import {
  COMPACTION_FALLBACK_MARKER,
  COMPACTION_FALLBACK_MAX_BYTES,
  deterministicCompactionSummary,
  type CompactionFallbackEntry,
  type CompactionFallbackMessage,
} from "./compaction-fallback.js";

/** Pi's own summary wrapper: the head marker's message opens with it. */
const PREVIOUS_SUMMARY_PREFIX =
  "The conversation history before this point was compacted into the following summary:";

function userMessage(text: string): CompactionFallbackMessage {
  return { role: "user", content: [{ type: "text", text }] };
}

function assistantMessage(text: string, tools: readonly string[] = []): CompactionFallbackMessage {
  return {
    role: "assistant",
    content: [
      ...tools.map((name, index) => ({
        type: "toolCall",
        id: `call-${index}`,
        name,
        arguments: {},
      })),
      ...(text.length === 0 ? [] : [{ type: "text", text }]),
    ],
  };
}

function userEntry(text: string): CompactionFallbackEntry {
  return { kind: "pi.user", model: [userMessage(text)] };
}

function summaryEntry(text: string): CompactionFallbackEntry {
  return {
    kind: "pi.compaction",
    model: [userMessage(`${PREVIOUS_SUMMARY_PREFIX}\n\n<summary>\n${text}\n</summary>`)],
  };
}

test("the first line names the entry and message counts and the reason", () => {
  const decision = deterministicCompactionSummary({
    reason: "threshold",
    entries: [userEntry("hello"), { kind: "pi.assistant", model: [assistantMessage("hi")] }],
    messages: [userMessage("hello"), assistantMessage("hi")],
  });
  assert.ok(decision);
  assert.ok(
    decision.summary.startsWith(
      `[${COMPACTION_FALLBACK_MARKER}: 2 entries, 2 messages, reason threshold]`,
    ),
    decision.summary,
  );
  assert.ok(
    decision.summary.endsWith(
      "The full range remains in the session log; ask for a file or entry by name if it is missing.",
    ),
  );
});

test("the summary states the earliest and the last three user messages in order", () => {
  const texts = ["first request", "second request", "third request", "fourth request"];
  const decision = deterministicCompactionSummary({
    reason: "threshold",
    entries: texts.map(userEntry),
    messages: texts.map(userMessage),
  });
  assert.ok(decision);
  const { summary } = decision;
  assert.ok(summary.includes("Earliest user message:\nfirst request"), summary);
  const recent = summary.slice(summary.indexOf("Most recent user messages:"));
  assert.equal(recent.includes("- second request"), true);
  assert.equal(recent.includes("- third request"), true);
  assert.equal(recent.includes("- fourth request"), true);
  assert.ok(
    recent.indexOf("- second request") < recent.indexOf("- fourth request"),
    "the last three stay in conversation order",
  );
  assert.equal(recent.includes("first request"), false, "the earliest is stated once");
});

test("a range that opens with a previous summary never quotes it as user text", () => {
  const decision = deterministicCompactionSummary({
    reason: "threshold",
    entries: [
      summaryEntry("the old summary text"),
      userEntry("the newest request"),
      { kind: "pi.assistant", model: [assistantMessage("the newest answer")] },
    ],
    messages: [
      userMessage(`${PREVIOUS_SUMMARY_PREFIX}\n\n<summary>\nthe old summary text\n</summary>`),
      userMessage("the newest request"),
      assistantMessage("the newest answer"),
    ],
  });
  assert.ok(decision);
  assert.ok(decision.summary.includes("Earliest user message:\nthe newest request"));
  assert.equal(decision.summary.includes("the old summary text"), false);
});

test("host sourced context is never quoted as the user's words", () => {
  const decision = deterministicCompactionSummary({
    reason: "threshold",
    entries: [
      {
        kind: "da.context",
        model: [
          userMessage(
            "<system-reminder>\nThe following workspace instructions may be relevant to your work.",
          ),
        ],
      },
      userEntry("what changed?"),
      { kind: "pi.assistant", model: [assistantMessage("this", ["read_file", "read_file"])] },
    ],
    messages: [
      userMessage("<system-reminder>\nThe following workspace instructions may be relevant."),
      userMessage("what changed?"),
      assistantMessage("this", ["read_file", "read_file"]),
    ],
  });
  assert.ok(decision);
  assert.ok(decision.summary.includes("Earliest user message:\nwhat changed?"));
  assert.equal(decision.summary.includes("system-reminder"), false);
});

test("a range with only host-authored user-role entries says it has no user text", () => {
  // A goal round and a sourced notice are user role in the model context but neither is the
  // model's reader; the entry kinds are what tell them apart from a human message.
  const decision = deterministicCompactionSummary({
    reason: "threshold",
    entries: [
      {
        kind: "da.context",
        model: [userMessage("<system-reminder>\nWorkspace instructions: never edit main.")],
      },
      { kind: "da.goal-round", model: [userMessage("fix the failing test")] },
      { kind: "pi.assistant", model: [assistantMessage("ok")] },
    ],
    messages: [
      userMessage("<system-reminder>\nWorkspace instructions: never edit main."),
      userMessage("fix the failing test"),
      assistantMessage("ok"),
    ],
  });
  assert.ok(decision);
  assert.ok(decision.summary.includes("No user text was found in the replaced range."));
  assert.equal(decision.summary.includes("system-reminder"), false);
  assert.equal(decision.summary.includes("fix the failing test"), false);
});

test("the user text is truncated to 400 and 200 characters", () => {
  const long = "a".repeat(500);
  const decision = deterministicCompactionSummary({
    reason: "overflow",
    entries: [userEntry(long)],
    messages: [userMessage(long)],
  });
  assert.ok(decision);
  const { summary } = decision;
  const earliest = summary.slice(
    summary.indexOf("Earliest user message:\n") + "Earliest user message:\n".length,
    summary.indexOf("\n\nMost recent user messages:"),
  );
  assert.equal(earliest, "a".repeat(400));
  const recent = summary.slice(summary.indexOf("Most recent user messages:"));
  assert.ok(recent.includes("- " + "a".repeat(200) + "\n"));
  assert.equal(recent.includes("a".repeat(201)), false);
});

test("the tool names used in the replaced range carry their call counts", () => {
  const decision = deterministicCompactionSummary({
    reason: "threshold",
    entries: [
      userEntry("run it"),
      {
        kind: "pi.assistant",
        model: [assistantMessage("", ["bash", "read_file"]), assistantMessage("", ["bash"])],
      },
    ],
    messages: [
      userMessage("run it"),
      assistantMessage("", ["bash", "read_file"]),
      assistantMessage("", ["bash"]),
    ],
  });
  assert.ok(decision);
  assert.ok(
    decision.summary.includes("Tools used in the replaced range:\n- bash × 2\n- read_file × 1"),
  );
});

test("a range with no user text says so instead of inventing intent", () => {
  const decision = deterministicCompactionSummary({
    reason: "threshold",
    entries: [{ kind: "pi.assistant", model: [assistantMessage("only the answer")] }],
    messages: [assistantMessage("only the answer")],
  });
  assert.ok(decision);
  assert.ok(decision.summary.includes("No user text was found in the replaced range."));
  assert.equal(decision.summary.includes("Earliest user message:"), false);
});

test("the hook supplies no summary for an empty message list", () => {
  assert.equal(
    deterministicCompactionSummary({
      reason: "threshold",
      entries: [userEntry("kept")],
      messages: [],
    }),
    undefined,
  );
});

test("the summary is bounded at 4 KiB and keeps its contract lines", () => {
  const emoji = "😀".repeat(1_000);
  const decision = deterministicCompactionSummary({
    reason: "threshold",
    entries: [userEntry(emoji), userEntry(emoji), userEntry(emoji), userEntry(emoji)],
    messages: [userMessage(emoji), userMessage(emoji), userMessage(emoji), userMessage(emoji)],
  });
  assert.ok(decision);
  assert.ok(Buffer.byteLength(decision.summary, "utf8") <= COMPACTION_FALLBACK_MAX_BYTES);
  assert.ok(decision.summary.startsWith(`[${COMPACTION_FALLBACK_MARKER}: `));
  assert.ok(decision.summary.includes("Earliest user message:"));
  assert.ok(decision.summary.includes("The full range remains in the session log"));
  assert.equal(decision.summary.includes("\uFFFD"), false, "the bound never splits a code point");

  // A long tool list is shed before the bound can be exceeded: it is the one block with no
  // fixed size, so it must not be able to push the summary past its contract.
  const names = Array.from({ length: 200 }, (_, index) => `tool_${index}`);
  const toolHeavy = deterministicCompactionSummary({
    reason: "threshold",
    entries: [
      userEntry("run them"),
      { kind: "pi.assistant", model: [assistantMessage("", names)] },
    ],
    messages: [userMessage("run them"), assistantMessage("", names)],
  });
  assert.ok(toolHeavy);
  assert.ok(Buffer.byteLength(toolHeavy.summary, "utf8") <= COMPACTION_FALLBACK_MAX_BYTES);
  assert.ok(toolHeavy.summary.includes("Earliest user message:\nrun them"));
});
