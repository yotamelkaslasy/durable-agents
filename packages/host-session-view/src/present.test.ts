import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HISTORY_PAGE_ENTRIES,
  HISTORY_PAGE_TURNS,
  HISTORY_TURN_LIMIT,
  earlierPageStartId,
  presentSessionView,
  tailPageStartId,
  type PresenterEntry,
  type RequestRetryFacts,
  type SessionViewPresenter,
} from "./index.js";
import { requestsOf } from "./present.js";
import type { SourcedContextFacts } from "@durable-agents/contracts";

const THINKING = { thinkingLevel: "off" as const, thinkingLevels: ["off" as const] };
const MODEL = { provider: "mock", modelId: "mock-1", name: "Mock", contextWindow: 1_000_000 };

test("submission projects an admitted receipt before any entry exists and omits an absent receipt", () => {
  const input: SessionViewPresenter = {
    sessionId: "session-1",
    entries: [],
    model: null,
    ...THINKING,
  };
  assert.equal("submission" in presentSessionView(input), false);
  const submission = { requestId: "request-1", submissionId: "42" };
  const view = presentSessionView({ ...input, submission });
  assert.deepEqual(view.submission, submission);
  assert.deepEqual(view.entries, []);
});

test("recovered input facts remain bounded host-owned data and omit absent projection", () => {
  const base: SessionViewPresenter = {
    sessionId: "session-1",
    entries: [],
    model: null,
    ...THINKING,
  };
  const absent = presentSessionView(base);
  assert.equal("recoveredInputs" in absent, false);
  assert.equal("recoveredInputCount" in absent, false);
  const page = {
    items: [{ id: "13", text: "queued", source: "user", attachmentCount: 2 }],
    total: 200,
    nextCursor: "opaque-cursor",
  };
  const presented = presentSessionView({ ...base, recoveredInputs: page });
  assert.deepEqual(presented.recoveredInputs, page.items);
  assert.equal(presented.recoveredInputCount, 200);
  assert.equal(presented.recoveredInputsNextCursor, "opaque-cursor");
  const final = presentSessionView({ ...base, recoveredInputs: { items: [], total: 0 } });
  assert.deepEqual(final.recoveredInputs, []);
  assert.equal(final.recoveredInputCount, 0);
  assert.equal("recoveredInputsNextCursor" in final, false);
});

test("checkout names the observed root for root, nested, sibling and manual checkout facts", () => {
  for (const [workingDirectory, checkoutRoot, checkoutBranch] of [
    ["/repo/.agents/worktrees/auth", "/repo/.agents/worktrees/auth", "auth"],
    ["/repo/.agents/worktrees/auth/src", "/repo/.agents/worktrees/auth", "auth"],
    ["/sibling/src", "/sibling", "sibling-branch"],
    ["/repo/.agents/worktrees/manual-dir", "/repo/.agents/worktrees/manual-dir", "other"],
  ] as const) {
    const view = presentSessionView({
      sessionId: "1",
      entries: [],
      cwd: "/repo",
      workingDirectory,
      checkoutRoot,
      checkoutBranch,
      model: null,
      ...THINKING,
    });
    assert.deepEqual(view.checkout, { path: checkoutRoot, branch: checkoutBranch });
  }
});

test("checkout is absent at the bound root, for another repository and for missing facts", () => {
  const base: SessionViewPresenter = {
    sessionId: "1",
    entries: [],
    cwd: "/repo",
    workingDirectory: "/checkout",
    checkoutRoot: "/checkout",
    checkoutBranch: "auth",
    model: null,
    ...THINKING,
  };
  const { cwd: _cwd, ...noCwd } = base;
  const { workingDirectory: _workingDirectory, ...noDirectory } = base;
  const { checkoutRoot: _checkoutRoot, ...unverifiedRepository } = base;
  const { checkoutBranch: _checkoutBranch, ...noBranch } = base;
  for (const facts of [
    noCwd,
    noDirectory,
    unverifiedRepository,
    noBranch,
    { ...base, workingDirectory: "/repo", checkoutRoot: "/repo" },
    { ...noBranch, workingDirectory: "/another-repo" },
  ])
    assert.equal(presentSessionView(facts).checkout, undefined);
});

/**
 * One response's recorded usage. `fromProvider` is `pi-ai`'s `cost.totalFromProvider`;
 * left out, the response is an old committed entry whose cost is only an estimate.
 */
function usage(
  input: number,
  output: number,
  cacheRead = 0,
  cacheWrite = 0,
  fromProvider?: boolean,
) {
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    totalTokens: input + output + cacheRead + cacheWrite,
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
      ...(fromProvider === undefined ? {} : { totalFromProvider: fromProvider }),
    },
  };
}

function userEntry(id: number, text: string): PresenterEntry {
  return { id, kind: "pi.user", model: [{ role: "user", content: text, timestamp: id }] };
}

function assistantEntry(
  id: number,
  text: string,
  recorded?: ReturnType<typeof usage>,
): PresenterEntry {
  return {
    id,
    kind: "pi.assistant",
    model: [
      {
        role: "assistant",
        content: [{ type: "text", text }],
        stopReason: "stop",
        timestamp: id,
        ...(recorded === undefined ? {} : { usage: recorded }),
      },
    ],
  };
}

function systemEntry(
  id: number,
  sections: Record<string, string | null>,
  toolsAdded?: readonly { name: string; description?: string; parameters?: unknown }[],
): PresenterEntry {
  return {
    id,
    kind: "pi.system",
    model: [
      {
        role: "system",
        content: "",
        sections,
        ...(toolsAdded === undefined ? {} : { toolsAdded }),
        timestamp: id,
      },
    ],
  };
}

function compactionEntry(id: number, head: number): PresenterEntry {
  return {
    id,
    kind: "pi.compaction",
    head,
    data: { reason: "manual" },
    model: [{ role: "user", content: "sum", timestamp: id }],
  };
}

/** One committed log-only job record: the durable journal, with no model message. */
function jobEntry(id: number, kind: "registered" | "settled"): PresenterEntry {
  return {
    id,
    kind: kind === "registered" ? "da.job-registered" : "da.job-settled",
    data: { jobId: `job-${String(id)}` },
  };
}

function viewOf(
  entries: readonly PresenterEntry[],
  extras: {
    fromEntryId?: string;
    contextEntries?: readonly PresenterEntry[];
    /** The harness's `pi.inbox` document, when the fixture has one. */
    inbox?: unknown;
    /** The harness's `pi.live` document, when the fixture has one. */
    live?: unknown;
  } = {},
): ReturnType<typeof presentSessionView> {
  const input: SessionViewPresenter = {
    sessionId: "session-1",
    entries,
    ...(extras.fromEntryId === undefined ? {} : { fromEntryId: extras.fromEntryId }),
    ...(extras.contextEntries === undefined ? {} : { contextEntries: extras.contextEntries }),
    ...(extras.inbox === undefined ? {} : { inbox: extras.inbox }),
    ...(extras.live === undefined ? {} : { live: extras.live }),
    model: MODEL,
    ...THINKING,
  };
  return presentSessionView(input);
}

/** One `pi.inbox` item an admitted input waits as. */
function inboxInput(
  id: number,
  mode: "steer" | "followUp",
  content: string | readonly Record<string, unknown>[],
) {
  return { id, mode, content };
}

/** One durable retry record as `da.request-retry` stores it. */
const RETRY_RECORD: RequestRetryFacts = {
  id: "retry:7:2",
  attempt: 2,
  maxAttempts: 4,
  error: "429 Too Many Requests",
  delayMs: 2_000,
  at: 12_000,
  scheduledAt: 10_000,
  state: "scheduled",
  anchorEntryId: "3",
  taskId: "7",
};

test("a retry record's cancelled reading comes from the run's own committed end", () => {
  const transcript: PresenterEntry[] = [
    systemEntry(1, { prompt: "p" }),
    userEntry(2, "go"),
    assistantEntry(3, "done"),
  ];
  const view = (extras: {
    requestRetries?: readonly RequestRetryFacts[];
    live?: unknown;
    fromEntryId?: string;
  }) =>
    presentSessionView({
      sessionId: "session-1",
      entries: transcript,
      model: MODEL,
      ...THINKING,
      requestRetries: extras.requestRetries ?? [RETRY_RECORD],
      ...(extras.live === undefined ? {} : { live: extras.live }),
      ...(extras.fromEntryId === undefined ? {} : { fromEntryId: extras.fromEntryId }),
    });

  // The failing generation is the live run: the retry is still waiting out its backoff.
  assert.equal(
    view({ live: { run: { taskId: 7, inputs: [] } } }).requestRetries?.[0]?.state,
    "scheduled",
  );
  // A different live run means the failing run ended: the retry can never begin.
  assert.equal(
    view({ live: { run: { taskId: 9, inputs: [] } } }).requestRetries?.[0]?.state,
    "cancelled",
  );
  // No live run at all (the reader's stop settled the conversation): cancelled.
  assert.equal(view({ live: {} }).requestRetries?.[0]?.state, "cancelled");
  // A recorded start is the written fact, whatever the run is doing now.
  assert.equal(
    view({
      requestRetries: [{ ...RETRY_RECORD, state: "started", startedAt: 11_000 }],
      live: { run: { taskId: 9, inputs: [] } },
    }).requestRetries?.[0]?.state,
    "started",
  );
  // The record keeps its committed facts: attempt budget, delay and the failure's words.
  const [record] = view({ live: { run: { taskId: 7 } } }).requestRetries ?? [];
  assert.equal(record?.attempt, 2);
  assert.equal(record?.maxAttempts, 4);
  assert.equal(record?.delayMs, 2_000);
  assert.equal(record?.error, "429 Too Many Requests");
  assert.equal(record?.anchorEntryId, "3");
  // An anchor outside the loaded window waits for its page; an absent anchor stands alone.
  assert.equal(
    view({
      fromEntryId: "3",
      requestRetries: [{ ...RETRY_RECORD, anchorEntryId: "2" }],
      live: { run: { taskId: 7 } },
    }).requestRetries,
    undefined,
  );
  const unanchored: RequestRetryFacts = {
    id: RETRY_RECORD.id,
    attempt: RETRY_RECORD.attempt,
    maxAttempts: RETRY_RECORD.maxAttempts,
    error: RETRY_RECORD.error,
    delayMs: RETRY_RECORD.delayMs,
    at: RETRY_RECORD.at,
    scheduledAt: RETRY_RECORD.scheduledAt,
    state: "scheduled",
    taskId: "7",
  };
  assert.equal(
    view({ requestRetries: [unanchored], live: { run: { taskId: 7 } } }).requestRetries?.[0]?.id,
    "retry:7:2",
  );
  // No records is the absent field, not an empty claim.
  assert.equal(
    presentSessionView({
      sessionId: "session-1",
      entries: transcript,
      model: MODEL,
      ...THINKING,
    }).requestRetries,
    undefined,
  );
});

test("a compaction marker keeps its committed position and its shadowed counts", () => {
  // The model's active context after the marker is entries 5 and 6 only; the committed
  // transcript still carries the whole log, so the page draws it in commit order.
  const transcript: PresenterEntry[] = [
    systemEntry(1, { prompt: "dddd" }),
    userEntry(2, "aaaaaa"),
    assistantEntry(3, "cc", usage(100, 10, 20, 0)),
    userEntry(4, "bbb"),
    assistantEntry(5, "cc", usage(200, 10, 10, 0)),
    compactionEntry(6, 5),
  ];
  const surface = transcript.slice(5);
  const view = viewOf(transcript, { contextEntries: surface });

  // Commit order, marker last: the active view would have hoisted the marker first.
  assert.deepEqual(
    view.entries.map((entry) => entry.id),
    ["1", "2", "3", "4", "5", "6"],
  );
  assert.equal(view.entries[0]?.kind, "pi.system");
  assert.equal(view.entries.at(-1)?.kind, "pi.compaction");
  // Both human turns survive, because turns and statistics fold the committed log.
  assert.deepEqual(
    view.entries.filter((entry) => entry.kind === "pi.user").map((entry) => entry.id),
    ["2", "4"],
  );
  assert.deepEqual(
    view.turns?.map((turn) => turn.index),
    [1, 2],
  );
  assert.equal(view.sessionStats?.turns, 2);
  assert.equal(view.sessionStats?.steps, 2);
  // shadowedCount is the committed prefix before the marker's head; shadowedTokens is
  // that prefix's price under the same estimator the context surface uses:
  // system "dddd" (2) + user "aaaaaa" (2) + assistant "cc" (1) + user "bbb" (1).
  const compaction = view.entries.at(-1)?.compaction;
  assert.equal(compaction?.manual, true);
  assert.equal(compaction?.reason, "manual");
  assert.equal(compaction?.shadowedCount, 4);
  assert.equal(compaction?.shadowedTokens, 6);
  // The marker's own committed row stays addressable as a compaction request.
  assert.equal(view.compactionRequests?.[0]?.checkpointEntryId, "6");
});

test("a log-only job entry is not projected into the transcript", () => {
  // The job journal is the durable account of what ran; the job roster reads it, the
  // page's transcript does not. Projecting one would hand the page an entry no renderer
  // claims, and the trajectory would show it as an UNKNOWN row.
  const transcript: PresenterEntry[] = [
    systemEntry(1, { prompt: "p" }),
    userEntry(2, "run it"),
    jobEntry(3, "registered"),
    jobEntry(4, "settled"),
    assistantEntry(5, "done"),
  ];
  const view = viewOf(transcript);

  assert.deepEqual(
    view.entries.map((entry) => entry.id),
    ["1", "2", "5"],
  );
  assert.equal(
    view.entries.some((entry) => entry.kind.startsWith("da.job-")),
    false,
  );
  // The visible rows keep their place: the journal does not open a Turn or split a run.
  assert.deepEqual(
    view.turns?.map((turn) => turn.index),
    [1],
  );
});

test("a marker whose head is outside the loaded transcript invents no counts", () => {
  // A window can start after the entry the marker's head names; the counts are absent
  // rather than guessed from whatever prefix the window happens to hold.
  const transcript: PresenterEntry[] = [
    assistantEntry(5, "cc", usage(200, 10, 10, 0)),
    compactionEntry(6, 4),
  ];
  const view = viewOf(transcript);
  const compaction = view.entries.at(-1)?.compaction;
  assert.equal(compaction?.manual, true);
  assert.equal(compaction?.shadowedCount, undefined);
  assert.equal(compaction?.shadowedTokens, undefined);
});

test("usage sums the committed responses, never the compaction summary", () => {
  const transcript: PresenterEntry[] = [
    userEntry(1, "one"),
    assistantEntry(2, "cc", usage(100, 10, 20, 0)),
    userEntry(3, "two"),
    assistantEntry(4, "cc", usage(200, 30, 10, 0)),
    compactionEntry(5, 4),
  ];
  const view = viewOf(transcript, { contextEntries: transcript.slice(4) });
  // The summary is a user message: it records no usage. 300/40/30/0 is the committed
  // response spend; the summarization call the ledger counts is excluded.
  assert.deepEqual(view.usage, {
    input: 300,
    output: 40,
    cacheRead: 30,
    cacheWrite: 0,
    cost: 0,
    // Both responses predate the flag, so the total is a catalog estimate.
    costFromProvider: false,
  });
});

test("usage calls its total billed only when every committed response's cost came from the provider", () => {
  // `pi-ai` sets `cost.totalFromProvider` only when the provider billed the number; an
  // absent flag is the estimate case, so a mixed or old transcript says false.
  const billed = viewOf([
    assistantEntry(1, "one", usage(10, 1, 0, 0, true)),
    assistantEntry(2, "two", usage(20, 2, 0, 0, true)),
  ]);
  assert.equal(billed.usage?.costFromProvider, true);

  const mixed = viewOf([
    assistantEntry(1, "one", usage(10, 1, 0, 0, true)),
    assistantEntry(2, "two", usage(20, 2, 0, 0, false)),
  ]);
  assert.equal(mixed.usage?.costFromProvider, false);

  const old = viewOf([assistantEntry(1, "one", usage(10, 1))]);
  assert.equal(old.usage?.costFromProvider, false);
});

test("a request's usage carries pi-ai's totalFromProvider flag", () => {
  const billed = viewOf([assistantEntry(1, "one", usage(10, 1, 0, 0, true))]);
  assert.equal(billed.requests?.[0]?.usage?.costFromProvider, true);

  const estimated = viewOf([assistantEntry(1, "one", usage(10, 1))]);
  assert.equal(estimated.requests?.[0]?.usage?.costFromProvider, false);
});

test("a Turn's facts sum its committed requests' cache counters", () => {
  const transcript: PresenterEntry[] = [
    userEntry(1, "one"),
    assistantEntry(2, "cc", usage(100, 10, 20, 5)),
    assistantEntry(3, "cc", usage(200, 20, 10, 5)),
    userEntry(4, "two"),
    assistantEntry(5, "cc", usage(300, 30, 7, 0)),
    // No request commits in this Turn, so it records no counters at all.
    userEntry(6, "three"),
  ];
  const view = viewOf(transcript);
  const [first, second, third] = view.turns ?? [];
  // Steps count the requests; the prompt and cache buckets sum over both responses.
  assert.equal(first?.steps, 2);
  assert.equal(first?.inputTokens, 300);
  assert.equal(first?.outputTokens, 30);
  assert.equal(first?.cacheRead, 30);
  assert.equal(first?.cacheWrite, 10);
  assert.equal(second?.steps, 1);
  assert.equal(second?.cacheRead, 7);
  // A recorded zero cache write stays a measurement, not an absent bucket.
  assert.equal(second?.cacheWrite, 0);
  assert.equal(third?.steps, undefined);
  assert.equal(third?.cacheRead, undefined);
  assert.equal(third?.cacheWrite, undefined);
});

test("a Turn whose request recorded no usage keeps its cache counters absent", () => {
  const view = viewOf([userEntry(1, "one"), assistantEntry(2, "cc")]);
  const turn = view.turns?.[0];

  assert.equal(turn?.steps, 1);
  assert.equal(turn?.inputTokens, undefined);
  // Never a fabricated 0: the response recorded no usage, so no cache bucket was read.
  assert.equal(turn?.cacheRead, undefined);
  assert.equal(turn?.cacheWrite, undefined);
});

test("the window pages the committed transcript and keeps whole-log facts", () => {
  const entries: PresenterEntry[] = [];
  let id = 1;
  const turns = 30;
  for (let turn = 0; turn < turns; turn += 1) {
    entries.push(userEntry(id, `question ${turn}`));
    id += 1;
    entries.push(assistantEntry(id, `answer ${turn}`, usage(10, 1, 0, 0)));
    id += 1;
  }
  entries.push(compactionEntry(id, id - 2));
  const start = tailPageStartId(entries) ?? "";
  assert.notEqual(start, "");
  const page = viewOf(entries, { fromEntryId: start });
  // Upstream's first paint: at least 50 entries and 2 turns, starting on a turn boundary.
  assert.ok(page.entries.length >= HISTORY_PAGE_ENTRIES);
  assert.ok((page.turns?.length ?? 0) >= HISTORY_PAGE_TURNS);
  assert.equal(page.entries[0]?.kind, "pi.user");
  assert.equal(page.hasMoreEarlier, true);
  assert.ok((page.omittedTurns ?? 0) > 0);
  const ascending = page.entries.map((entry) => Number(entry.id));
  assert.equal(
    ascending.every((value, index) => index === 0 || value > (ascending[index - 1] ?? 0)),
    true,
  );
  // Whole-log statistics and request numbering ignore the window cut: the first
  // visible request keeps its durable number after the omitted turns.
  assert.equal(page.sessionStats?.turns, turns);
  assert.equal(page.sessionStats?.steps, turns);
  assert.equal(page.turns?.[0]?.index, (page.omittedTurns ?? 0) + 1);
  assert.equal(page.requests?.[0]?.index, (page.omittedTurns ?? 0) + 1);
  // Load earlier walks back to the transcript's first entry.
  const earlier = earlierPageStartId(entries, start);
  const whole = viewOf(entries, {
    ...(earlier === undefined ? {} : { fromEntryId: earlier }),
  });
  assert.equal(whole.entries[0]?.id, "1");
  assert.equal(whole.hasMoreEarlier, undefined);
  assert.equal(whole.omittedTurns, undefined);
});

test("the Load-earlier window stops at the 100-turn tail cap", () => {
  const entries: PresenterEntry[] = [];
  let id = 1;
  const turnCount = HISTORY_TURN_LIMIT + 30;
  for (let turn = 0; turn < turnCount; turn += 1) {
    entries.push(userEntry(id, `question ${turn}`));
    id += 1;
    entries.push(assistantEntry(id, `answer ${turn}`, usage(10, 1, 0, 0)));
    id += 1;
  }
  let from = tailPageStartId(entries);
  assert.ok(from !== undefined);
  const starts: string[] = [];
  for (let page = 0; page < 10; page += 1) {
    const next = earlierPageStartId(entries, from);
    assert.ok(next !== undefined, "the cap never reveals the prefix as one page");
    if (next === from) break;
    starts.push(next);
    from = next;
  }
  // The walk stops at the cap's turn start, never before it and never past it.
  assert.deepEqual(starts, [
    String(1 + (turnCount - 50) * 2),
    String(1 + (turnCount - 75) * 2),
    String(1 + (turnCount - HISTORY_TURN_LIMIT) * 2),
  ]);
  const capped = viewOf(entries, { fromEntryId: from });
  assert.equal(capped.omittedTurns, turnCount - HISTORY_TURN_LIMIT);
  assert.equal(capped.turns?.length, HISTORY_TURN_LIMIT);
  assert.equal(capped.entries.length, HISTORY_TURN_LIMIT * 2);
  assert.equal(capped.entries[0]?.kind, "pi.user");
  assert.equal(capped.entries[0]?.text, `question ${String(turnCount - HISTORY_TURN_LIMIT)}`);
  // At the boundary the control is absent and the next request answers the same id.
  assert.equal(capped.hasMoreEarlier, undefined);
  assert.equal(earlierPageStartId(entries, from), from);
});

test("a page that would cross the cap is clamped to the cap's turn start", () => {
  const entries: PresenterEntry[] = [];
  let id = 1;
  const turnCount = 130;
  for (let turn = 0; turn < turnCount; turn += 1) {
    entries.push(userEntry(id, `question ${turn}`));
    id += 1;
    entries.push(assistantEntry(id, `answer ${turn}`));
    id += 1;
  }
  let from = tailPageStartId(entries);
  assert.ok(from !== undefined);
  // A 110-turn cap puts the limit 20 turns from the start. The walk that would land on
  // turn 5 instead lands on turn 20, and only then refuses to move.
  let guard = 0;
  for (;;) {
    const next = earlierPageStartId(entries, from, 110);
    assert.ok(next !== undefined);
    if (next === from) break;
    from = next;
    guard += 1;
    assert.ok(guard < 10);
  }
  const capped = viewOf(entries, { fromEntryId: from });
  assert.equal(capped.omittedTurns, 20);
  assert.equal(capped.turns?.length, 110);
  assert.equal(capped.hasMoreEarlier, undefined);
});

test("a windowed present attaches the prompt snapshot only to requests the window keeps", () => {
  const entries: PresenterEntry[] = [
    systemEntry(1, { prompt: "system prompt text" }, [
      { name: "read", description: "read a file", parameters: { type: "object" } },
    ]),
  ];
  let id = 2;
  for (let turn = 0; turn < 30; turn += 1) {
    entries.push(userEntry(id, `question ${turn}`));
    id += 1;
    entries.push(assistantEntry(id, `answer ${turn}`, usage(10, 1)));
    id += 1;
  }
  const start = tailPageStartId(entries) ?? "";
  const page = viewOf(entries, { fromEntryId: start });
  const whole = viewOf(entries);
  assert.ok((page.requests?.length ?? 0) < (whole.requests?.length ?? 0));
  assert.ok((page.requests?.length ?? 0) > 0);
  for (const request of page.requests ?? []) {
    const prompt =
      request.promptVersion === undefined
        ? undefined
        : page.promptSnapshots?.[request.promptVersion];
    assert.equal(prompt?.sections[0]?.key, "prompt");
    assert.equal(prompt?.sections[0]?.text, "system prompt text");
    assert.equal(prompt?.toolDeclarationCount, 1);
    assert.equal(prompt?.tools?.[0]?.name, "read");
  }
  // The omitted prefix still numbered the visible request, and its prompt is the
  // prefix's system state, not a snapshot rebuilt from the window alone.
  assert.equal(page.requests?.[0]?.index, (page.omittedTurns ?? 0) + 1);
  // An unwindowed present keeps one snapshot for every request of the same prompt
  // version: the 30 requests share the one system message.
  assert.equal(whole.requests?.length, 30);
  assert.equal(whole.promptSnapshots?.length, 1);
  assert.equal(
    whole.requests?.every(
      (request) =>
        whole.promptSnapshots?.[request.promptVersion ?? -1]?.sections[0]?.text ===
        "system prompt text",
    ),
    true,
  );
});

test("the windowed prompt copy skips a paged-out request's snapshot", () => {
  const entries: PresenterEntry[] = [
    systemEntry(1, { prompt: "system prompt text" }, [
      { name: "read", description: "read a file", parameters: { type: "object" } },
    ]),
    userEntry(2, "question"),
    assistantEntry(3, "answer", usage(10, 1)),
    userEntry(4, "next"),
    assistantEntry(5, "next answer", usage(10, 1)),
  ];
  // The kept-id set is the presenter's window: only entry 5 is visible. The first
  // request is still numbered and still advances the prompt state, but its snapshot
  // is not copied. A window that copied every snapshot would fail here.
  const { requests, promptSnapshots } = requestsOf(
    { conversation: { id: "session-1" }, entries, docs: {} },
    undefined,
    undefined,
    new Set(["5"]),
  );
  assert.equal(requests.length, 2);
  assert.equal(requests[0]?.promptVersion, undefined);
  assert.equal(requests[1]?.promptVersion, 0);
  assert.deepEqual(promptSnapshots, [
    {
      sections: [{ key: "prompt", text: "system prompt text" }],
      toolDeclarationCount: 1,
      tools: [{ name: "read", description: "read a file", parameters: { type: "object" } }],
    },
  ]);
});

test("the prompt snapshot is deduped per version and a system message opens a new one", () => {
  const entries: PresenterEntry[] = [
    systemEntry(1, { prompt: "one" }, [{ name: "read" }]),
    userEntry(2, "first"),
    assistantEntry(3, "one", usage(10, 1)),
    userEntry(4, "second"),
    assistantEntry(5, "two", usage(10, 1)),
    systemEntry(6, { prompt: "two" }),
    userEntry(7, "third"),
    assistantEntry(8, "three", usage(10, 1)),
  ];
  const { requests, promptSnapshots } = requestsOf(
    { conversation: { id: "session-1" }, entries, docs: {} },
    undefined,
    undefined,
    new Set(["3", "5", "8"]),
  );
  assert.equal(promptSnapshots.length, 2);
  assert.deepEqual(
    requests.map((request) => request.promptVersion),
    [0, 0, 1],
  );
  assert.deepEqual(
    promptSnapshots.map((snapshot) => snapshot.sections[0]?.text),
    ["one", "two"],
  );
});

test("a request projects the recorded Pi level and the host-observed max tokens", () => {
  const entries: PresenterEntry[] = [
    userEntry(1, "question"),
    {
      id: 2,
      kind: "pi.assistant",
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: "answer" }],
          stopReason: "stop",
          timestamp: 2,
          thinkingLevel: "xhigh",
        },
      ],
    },
  ];
  const [request] = requestsOf(
    { conversation: { id: "session-1" }, entries, docs: {} },
    undefined,
    { "request:2:0": { maxTokens: 4_096 } },
    new Set(),
  ).requests;
  assert.equal(request?.thinkingLevel, "xhigh");
  assert.equal(request?.maxTokens, 4_096);
});

test("an unknown recorded level and an unobserved option stay absent, never guessed", () => {
  const entries: PresenterEntry[] = [
    userEntry(1, "question"),
    {
      id: 2,
      kind: "pi.assistant",
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: "answer" }],
          stopReason: "stop",
          timestamp: 2,
          thinkingLevel: "ultra",
        },
      ],
    },
  ];
  const [request] = requestsOf(
    { conversation: { id: "session-1" }, entries, docs: {} },
    undefined,
    undefined,
    new Set(),
  ).requests;
  assert.equal("thinkingLevel" in (request ?? {}), false);
  assert.equal("maxTokens" in (request ?? {}), false);
});

test("the projections price the active context while the transcript is presented", () => {
  // The transcript carries a committed prompt render and tool envelope the compaction
  // shadowed; the surface no longer carries them, but the next request still pays for
  // both, so the composition stays non-zero and partitioned.
  const transcript: PresenterEntry[] = [
    systemEntry(1, { prompt: "dddd" }, [
      { name: "read", description: "read a file", parameters: { type: "object" } },
    ]),
    userEntry(2, "aaaaaa"),
    assistantEntry(3, "cc", usage(100, 10, 20, 0)),
    userEntry(4, "bbb"),
    assistantEntry(5, "cc", usage(200, 10, 10, 0)),
    compactionEntry(6, 5),
  ];
  const view = viewOf(transcript, { contextEntries: [transcript[5]!, transcript[4]!] });
  const breakdown = view.contextBreakdown;
  assert.ok(breakdown !== undefined);
  assert.equal(breakdown.systemTokens, 2);
  assert.ok((breakdown.toolsTokens ?? 0) > 0);
  assert.equal(breakdown.messageTokens, 2);
  assert.equal(
    (breakdown.systemTokens ?? 0) + (breakdown.toolsTokens ?? 0) + breakdown.messageTokens,
    view.contextPressure?.projectedTokens,
  );
  assert.equal(view.contextPressure?.pressureTokens, 210);
  // The replay meter reuses the newest matching recorded call and keeps the
  // compaction's signed movement. It does not replace the heuristic breakdown.
  assert.equal(view.tokenMeasurement?.baseline, "usage");
  assert.equal(view.tokenMeasurement?.baselineTokens, 220);
  assert.equal(
    view.tokenMeasurement?.totalTokens,
    220 + (view.tokenMeasurement?.surfaceDeltaTokens ?? 0),
  );
  assert.ok((view.tokenMeasurement?.surfaceDeltaTokens ?? 0) < 0);
});

test("the inbox projects its queued inputs oldest-first, with text and a part count", () => {
  const view = viewOf([], {
    inbox: {
      items: [
        inboxInput(1, "followUp", "first prompt"),
        // A display-only write is appended at once, never waits, and is not a row.
        { id: 2, mode: "write", entry: { kind: "app.note", data: "opened" } },
        inboxInput(3, "steer", [
          { type: "text", text: "second " },
          { type: "text", text: "prompt" },
          { type: "image", data: "AAAA", mimeType: "image/png" },
        ]),
      ],
    },
  });
  assert.deepEqual(view.queue, [
    { id: "1", mode: "followUp", text: "first prompt" },
    { id: "3", mode: "steer", text: "second prompt", attachments: 1 },
  ]);
});

test("an attachment-only queued row carries its count and empty text", () => {
  const view = viewOf([], {
    inbox: {
      items: [
        inboxInput(4, "followUp", [
          { type: "image", data: "AAAA", mimeType: "image/png" },
          { type: "image", data: "BBBB", mimeType: "image/png" },
        ]),
      ],
    },
  });
  assert.deepEqual(view.queue, [{ id: "4", mode: "followUp", text: "", attachments: 2 }]);
});

test("an empty inbox presents no queue field", () => {
  assert.equal("queue" in viewOf([]), false);
  assert.equal("queue" in viewOf([], { inbox: { items: [] } }), false);
  // A foreign or malformed inbox is the absent state rather than an invented row.
  assert.equal("queue" in viewOf([], { inbox: { items: "nope" } }), false);
  assert.equal("queue" in viewOf([], { inbox: [{ id: 1 }] }), false);
});

test("the projection caps the queue at the oldest 50 rows", () => {
  const items = Array.from({ length: 51 }, (_value, index) =>
    inboxInput(index + 1, "followUp", `prompt ${index + 1}`),
  );
  const view = viewOf([], { inbox: { items } });
  assert.equal(view.queue?.length, 50);
  assert.equal(view.queue?.[0]?.id, "1");
  assert.equal(view.queue?.at(-1)?.id, "50");
});

test("a malformed inbox item is dropped, not invented", () => {
  const view = viewOf([], {
    inbox: {
      items: [
        { id: 1, mode: "followUp", content: "kept" },
        { id: 2, mode: "unknown", content: "dropped" },
        { mode: "followUp", content: "no id" },
        { id: 4, mode: "steer" },
      ],
    },
  });
  assert.deepEqual(view.queue, [
    { id: "1", mode: "followUp", text: "kept" },
    { id: "4", mode: "steer", text: "" },
  ]);
});
test("a committed goal round opens a Turn and owns its own request", () => {
  // The round is a custom entry kind: the transcript draws it as the human Turn it is,
  // and the request projection must advance with it, or the round's tokens and cost are
  // charged to the Turn before.
  const transcript: PresenterEntry[] = [
    systemEntry(1, { prompt: "x" }),
    userEntry(2, "hello"),
    assistantEntry(3, "answer", usage(10, 5)),
    {
      id: 4,
      kind: "da.goal-round",
      model: [{ role: "user", content: "<goal_round>\nRound: 1/8", timestamp: 4 }],
    },
    assistantEntry(5, "round answer", usage(20, 6)),
  ];
  const view = viewOf(transcript);

  assert.equal(view.turns?.length, 2);
  assert.equal(view.requests?.length, 2);
  assert.equal(view.requests?.[0]?.turnIndex, 1);
  assert.equal(view.requests?.[1]?.turnIndex, 2);
  // The round is a user-role row the page draws, not an assistant message.
  assert.equal(view.entries[3]?.kind, "pi.user");
});

test("a session-reference snapshot projects its retained and omitted counts", () => {
  const transcript: PresenterEntry[] = [
    {
      id: 1,
      kind: "da.context",
      data: {
        source: "session-reference",
        producer: "host",
        timestamp: 5,
        references: [
          {
            sessionId: "session-alpha",
            label: "Alpha source",
            stats: {
              compacted: false,
              originalMessages: 4,
              retainedMessages: 3,
              omittedMessages: 1,
              omittedBytes: 42,
              truncated: true,
            },
          },
        ],
      },
      model: [{ role: "user", content: "## Referenced sessions", timestamp: 5 }],
    },
  ];
  const view = viewOf(transcript);

  assert.deepEqual(view.entries[0]?.context, {
    source: "session-reference",
    producer: "host",
    timestamp: 5,
    references: [
      {
        sessionId: "session-alpha",
        label: "Alpha source",
        stats: {
          compacted: false,
          originalMessages: 4,
          retainedMessages: 3,
          omittedMessages: 1,
          omittedBytes: 42,
          truncated: true,
        },
      },
    ],
  });
});

test("an unreadable reference record leaves the whole recall list absent", () => {
  const entry = (id: number, references: unknown): PresenterEntry => ({
    id,
    kind: "da.context",
    data: { source: "session-reference", producer: "host", timestamp: id, references },
    model: [{ role: "user", content: "snapshot", timestamp: id }],
  });
  const view = viewOf([
    entry(1, [
      {
        sessionId: "session-alpha",
        label: "Alpha",
        stats: {
          compacted: false,
          originalMessages: 1,
          retainedMessages: 1,
          omittedMessages: 0,
          omittedBytes: 0,
          truncated: false,
        },
      },
      { sessionId: "session-beta", label: "Beta", stats: { omittedBytes: "12" } },
    ]),
    entry(2, [{ sessionId: "session-gamma", label: "Gamma" }]),
  ]);

  // All-or-nothing: a partially read recall would understate what the turn saw.
  assert.equal(view.entries[0]?.context?.references, undefined);
  assert.equal(view.entries[1]?.context?.references, undefined);
});

test("the harness's run failure is projected with its reason and its own words", () => {
  // The debugged session's final `pi.live` value: a stopped run records no detail, and
  // no assistant entry was committed for it. The task/submission/entry ids are the
  // record's run-control plumbing and never reach the page.
  const stopped = viewOf([userEntry(1, "go")], {
    live: {
      runFailure: { taskId: 11510, inputs: [11211, 11267], reason: "aborted", first: 11210 },
    },
  });
  assert.deepEqual(stopped.runFailure, { reason: "aborted" });
  // A reason that records its own words carries them verbatim.
  const failed = viewOf([], {
    live: {
      runFailure: { taskId: 9, inputs: [3], reason: "model_error", detail: "provider said 500" },
    },
  });
  assert.deepEqual(failed.runFailure, { reason: "model_error", detail: "provider said 500" });
});

test("a malformed live run failure is dropped, not invented", () => {
  const malformed: unknown[] = [
    "aborted",
    { reason: "stopped" },
    { reason: 7 },
    { reason: "aborted", detail: 7 },
    { reason: "aborted", detail: "   " },
    { detail: "no reason" },
  ];
  for (const runFailure of malformed) {
    const view = viewOf([], { live: { runFailure } });
    assert.equal("runFailure" in view, false, JSON.stringify(runFailure));
  }
  // No live document, or one that recorded no failure, is the absent state.
  assert.equal("runFailure" in viewOf([], { live: {} }), false);
  assert.equal("runFailure" in viewOf([]), false);
});

/** The same committed data is delivered dedicated while idle, or as da.context while busy. */
function noticeContext(kind: string, source: string, data: Record<string, unknown>) {
  const entry: PresenterEntry = {
    id: 1,
    kind,
    data: {
      source,
      producer: "host",
      timestamp: 20,
      form: source === "agent" ? "relay" : "notice",
      ...data,
    },
    model: [{ role: "user", content: "Recorded model text stays unchanged.", timestamp: 20 }],
  };
  const view = viewOf([entry]);
  assert.equal(view.entries[0]?.text, "Recorded model text stays unchanged.");
  return view.entries[0]?.context;
}

test("every notice source projects the same recorded facts through both delivery shapes", () => {
  const cases: {
    source: string;
    entryKind: string;
    data: Record<string, unknown>;
    facts: SourcedContextFacts;
  }[] = [
    {
      source: "job",
      entryKind: "da.job-notice",
      data: {
        jobId: "job-1",
        kind: "shell",
        label: "build",
        status: "failed",
        exitCode: 2,
        detail: "Command failed",
      },
      facts: {
        kind: "job",
        jobId: "job-1",
        jobKind: "shell",
        label: "build",
        status: "failed",
        exitCode: 2,
        detail: "Command failed",
      },
    },
    {
      source: "subagent",
      entryKind: "da.subagent-settled",
      data: {
        senderSessionId: "child-1",
        senderLabel: "reviewer",
        summary: "Stopped",
        stopReason: "aborted",
        interruptReason: "Enough",
      },
      facts: {
        kind: "subagent",
        senderSessionId: "child-1",
        senderLabel: "reviewer",
        summary: "Stopped",
        stopReason: "aborted",
        interruptReason: "Enough",
      },
    },
    {
      source: "agent",
      entryKind: "da.agent-message",
      data: { senderSessionId: "child-1", senderLabel: "reviewer" },
      facts: { kind: "agent", senderSessionId: "child-1", senderLabel: "reviewer" },
    },
    {
      source: "schedule",
      entryKind: "da.schedule-delivery",
      data: { taskId: "task-1", occurrenceAt: "2026-11-16T19:00:00Z" },
      facts: { kind: "schedule", taskId: "task-1", occurrenceAt: "2026-11-16T19:00:00Z" },
    },
  ];
  for (const item of cases) {
    const dedicated = noticeContext(item.entryKind, item.source, item.data);
    const busy = noticeContext("da.context", item.source, item.data);
    assert.deepEqual(dedicated?.sourceFacts, item.facts);
    assert.deepEqual(busy, dedicated);
  }
});

test("old notices get their recorded facts, never invented new metadata", () => {
  assert.deepEqual(
    noticeContext("da.subagent-settled", "subagent", {
      senderSessionId: "old-child",
      summary: "Finished",
    })?.sourceFacts,
    { kind: "subagent", senderSessionId: "old-child", summary: "Finished" },
  );
  for (const source of ["job", "subagent", "agent", "schedule", "foreign"]) {
    const context = noticeContext("da.context", source, {});
    assert.equal(context?.source, source);
    assert.equal(Object.hasOwn(context ?? {}, "sourceFacts"), false);
  }
});

test("a job without an exit code keeps its other facts and full long label", () => {
  const label = "😀 long label ".repeat(100);
  const data = { jobId: "job-old", kind: "shell", label, status: "completed", exitCode: null };
  assert.deepEqual(noticeContext("da.job-notice", "job", data)?.sourceFacts, {
    kind: "job",
    jobId: "job-old",
    jobKind: "shell",
    label,
    status: "completed",
  });
  for (const exitCode of [undefined, "2", 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const facts = noticeContext("da.context", "job", { ...data, exitCode })?.sourceFacts;
    assert.ok(facts?.kind === "job");
    assert.equal(Object.hasOwn(facts, "exitCode"), false);
  }
});

test("malformed identity omits the facts object; malformed optional facts omit only themselves", () => {
  const job = { jobId: "job-1", kind: "shell", label: "build", status: "completed" };
  for (const key of ["jobId", "kind", "label", "status"]) {
    assert.equal(noticeContext("da.context", "job", { ...job, [key]: 7 })?.sourceFacts, undefined);
  }
  for (const status of ["running", "stopping", "unknown"]) {
    assert.equal(noticeContext("da.job-notice", "job", { ...job, status })?.sourceFacts, undefined);
  }
  assert.equal(
    noticeContext("da.context", "subagent", { senderSessionId: "c", summary: 7 })?.sourceFacts,
    undefined,
  );
  assert.equal(
    noticeContext("da.context", "subagent", { summary: "Finished" })?.sourceFacts,
    undefined,
  );
  assert.equal(
    noticeContext("da.context", "agent", { senderSessionId: 7 })?.sourceFacts,
    undefined,
  );
  for (const key of ["taskId", "occurrenceAt"]) {
    assert.equal(
      noticeContext("da.context", "schedule", { taskId: "t", occurrenceAt: "now", [key]: false })
        ?.sourceFacts,
      undefined,
    );
  }
  assert.deepEqual(
    noticeContext("da.context", "subagent", {
      senderSessionId: "c",
      summary: "Finished",
      senderLabel: 7,
      stopReason: "unknown",
      interruptReason: {},
    })?.sourceFacts,
    { kind: "subagent", senderSessionId: "c", summary: "Finished" },
  );
  assert.deepEqual(
    noticeContext("da.context", "agent", { senderSessionId: "c", senderLabel: 7 })?.sourceFacts,
    { kind: "agent", senderSessionId: "c" },
  );
  assert.equal(noticeContext("da.context", "foreign", job)?.sourceFacts, undefined);
});

test("a schedule delivery is a quiet sourced Turn and a history paging boundary", () => {
  const notice: PresenterEntry = {
    id: 2,
    kind: "da.schedule-delivery",
    data: {
      source: "schedule",
      producer: "host",
      form: "notice",
      timestamp: 20,
      taskId: "task-1",
      occurrenceAt: "2026-11-10T07:40:00.000Z",
    },
    model: [{ role: "user", content: "Stretch now", timestamp: 20 }],
  };
  const view = presentSessionView({
    sessionId: "session-1",
    entries: [userEntry(1, "Earlier"), notice, assistantEntry(3, "Done")],
    model: MODEL,
    ...THINKING,
  });
  const entry = view.entries.find((item) => item.id === "2");
  assert.equal(entry?.kind, "pi.user");
  assert.equal(entry?.context?.source, "schedule");
  assert.equal(entry?.context?.form, "notice");
  assert.equal(view.turns?.length, 2);
  const history = [
    userEntry(1, "start"),
    ...Array.from({ length: 55 }, (_, i) => ({ ...notice, id: i * 2 + 2 })),
    assistantEntry(113, "done"),
  ];
  const start = tailPageStartId(history);
  assert.ok(start !== undefined);
  assert.equal(history.find((item) => String(item.id) === start)?.kind, "da.schedule-delivery");
});
