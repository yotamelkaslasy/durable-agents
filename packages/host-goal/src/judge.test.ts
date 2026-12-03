import assert from "node:assert/strict";
import { test } from "node:test";
import type { Conversation, EntryRecord } from "@earendil-works/pi-durable";
import type { GoalContext } from "./definition.js";
import {
  GOAL_JUDGE_RESPONSE_MAX_BYTES,
  GOAL_JUDGE_SCAN_ENTRIES,
  parseGoalVerdict,
  readLastAssistantText,
  renderGoalJudgePrompt,
} from "./judge.js";

/** The judge protocol: the bounded prompt, the tolerant reply read, and the scan bound. */

const CONTEXT = undefined as unknown as GoalContext;

/** One committed assistant entry with the given text blocks and optional stop reason. */
function assistant(id: number, texts: readonly string[], stopReason?: string): EntryRecord {
  return {
    id,
    conversationId: 7,
    kind: "pi.assistant",
    model: [
      {
        role: "assistant",
        content: texts.map((text) => ({ type: "text" as const, text })),
        ...(stopReason === undefined ? {} : { stopReason }),
      },
    ],
  } as unknown as EntryRecord;
}

/** One committed entry of another kind. */
function user(id: number): EntryRecord {
  return { id, conversationId: 7, kind: "pi.user" } as unknown as EntryRecord;
}

/** A conversation whose descending entry page returns exactly what the test supplies. */
function conversationOf(entries: readonly EntryRecord[]): {
  conversation: Conversation;
  limits: number[];
} {
  const limits: number[] = [];
  const conversation = {
    id: 7,
    async entries(_query: unknown, limit: number) {
      limits.push(limit);
      return { items: entries.slice(0, limit), next: undefined };
    },
  } as unknown as Conversation;
  return { conversation, limits };
}

test("the judge prompt is bounded and names the objective, the round and the response", () => {
  assert.equal(
    renderGoalJudgePrompt({
      objective: 'Ship "the" release',
      round: 3,
      maxGoalRounds: 8,
      lastAssistantText: "tests pass",
    }),
    [
      "<goal_judge>",
      'Objective: "Ship \\"the\\" release"',
      "Round: 3/8",
      "</goal_judge>",
      "",
      "<assistant_response>",
      "tests pass",
      "</assistant_response>",
    ].join("\n"),
  );
  const long = renderGoalJudgePrompt({
    objective: "x".repeat(5_000),
    round: 0,
    maxGoalRounds: 8,
    lastAssistantText: "",
  });
  assert.match(long, /Objective: "x{2000}"/);
  assert.equal(long.includes("x".repeat(2_001)), false);
});

test("a reply is read tolerantly and an unreadable one is not a verdict", () => {
  assert.deepEqual(parseGoalVerdict('{"verdict":"done","reason":"the tests pass"}'), {
    verdict: "done",
    reason: "the tests pass",
  });
  // A fence and surrounding prose are tolerated: the object is the answer.
  assert.deepEqual(
    parseGoalVerdict('Here it is:\n```json\n{"verdict":"wait","reason":"build running"}\n```'),
    { verdict: "wait", reason: "build running" },
  );
  // An absent or empty reason is no reason at all.
  assert.deepEqual(parseGoalVerdict('{"verdict":"continue"}'), { verdict: "continue" });
  assert.deepEqual(parseGoalVerdict('{"verdict":"continue","reason":"   "}'), {
    verdict: "continue",
  });
  for (const raw of [
    "",
    "done",
    "{",
    '{"verdict":"finished"}',
    '{"verdict":1}',
    '{"verdict":"done","reason":7}',
    '{"done":true,"reason":"legacy shape"}',
    '["done"]',
  ]) {
    assert.equal(parseGoalVerdict(raw), undefined, raw);
  }
  // A rambling reason is clipped to the record's bound.
  const clipped = parseGoalVerdict(`{"verdict":"blocked","reason":"${"r".repeat(900)}"}`);
  assert.equal(clipped?.reason?.length, 500);
});

test("the assistant scan reads the newest text inside its entry bound", async () => {
  const { conversation, limits } = conversationOf([
    user(4),
    assistant(3, ["first block", "second block"]),
    assistant(2, ["older reply"]),
  ]);
  assert.deepEqual(await readLastAssistantText(conversation, CONTEXT), {
    text: "first block\nsecond block",
    entryId: "3",
    newestEntryId: "3",
  });
  assert.deepEqual(limits, [GOAL_JUDGE_SCAN_ENTRIES]);
});

test("the scan stops at its entry bound instead of walking the transcript", async () => {
  const entries: EntryRecord[] = [];
  for (let index = 0; index < GOAL_JUDGE_SCAN_ENTRIES; index += 1) entries.push(user(index + 1));
  entries.push(assistant(99, ["too old to read"]));
  const { conversation } = conversationOf(entries);
  assert.deepEqual(await readLastAssistantText(conversation, CONTEXT), { text: "" });
});

test("the scan reports the newest generation's stop reason and keeps its text rule", async () => {
  // An errored newest generation answered nothing: the text still comes from the newest
  // entry that has some, and the stop reason is the newest generation's own, not that
  // entry's. The driver counts the settle instead of judging the older round.
  const errored = conversationOf([assistant(5, [], "error"), assistant(4, ["older reply"])]);
  assert.deepEqual(await readLastAssistantText(errored.conversation, CONTEXT), {
    text: "older reply",
    entryId: "4",
    newestEntryId: "5",
    stopReason: "error",
  });
  // A tool-only newest entry is not an error: the scan reads back to the answer, and the
  // caller judges normally. This is the distinction a stop-the-scan fix would break.
  const toolOnly = conversationOf([assistant(6, [], "toolUse"), assistant(5, ["the answer"])]);
  assert.deepEqual(await readLastAssistantText(toolOnly.conversation, CONTEXT), {
    text: "the answer",
    entryId: "5",
    newestEntryId: "6",
    stopReason: "toolUse",
  });
  // A partial answer that stopped on `error` is its own text: `entryId` and `newestEntryId`
  // agree, so the driver judges it instead of counting a transport failure.
  const partial = conversationOf([assistant(7, ["half the answer"], "error")]);
  assert.deepEqual(await readLastAssistantText(partial.conversation, CONTEXT), {
    text: "half the answer",
    entryId: "7",
    newestEntryId: "7",
    stopReason: "error",
  });
  // A page with no assistant entry at all stays "nothing to judge", with no stop reason.
  const empty = conversationOf([user(1)]);
  assert.deepEqual(await readLastAssistantText(empty.conversation, CONTEXT), { text: "" });
});

test("the scan keeps the tail of a long reply, within its byte bound", async () => {
  const head = "a".repeat(20_000);
  const tail = "the objective is complete";
  const { conversation } = conversationOf([assistant(5, [head + tail])]);
  const read = await readLastAssistantText(conversation, CONTEXT);
  assert.equal(Buffer.byteLength(read.text, "utf8") <= GOAL_JUDGE_RESPONSE_MAX_BYTES, true);
  assert.equal(read.text.endsWith(tail), true);
  // The cut is on a code-point boundary: no leading replacement character.
  assert.equal(read.text.startsWith("\uFFFD"), false);
});
