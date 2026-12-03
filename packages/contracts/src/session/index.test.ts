/**
 * The sourced-context contract: the wire schema accepts the provenance fields a
 * newer writer records and keeps old journals valid. Every new field is optional
 * and absent on the original three-field entries, so a strict check of either
 * shape must pass and only a malformed recorded fact may fail.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import type { Reference } from "@earendil-works/chord";
import { CheckoutViewSchema, Session } from "../index.js";
import type {
  HostNoticeData,
  JobNoticeData,
  SubagentSettlementNoticeData,
  SubagentRelayNoticeData,
} from "../notices.js";
import type { SourcedContextFacts } from "./index.js";
import { COMMAND_NAMES } from "../tools.js";
import {
  SessionSummarySchema,
  SessionViewSchema,
  TURN_KINDS,
  type SessionSummary,
  type SessionView,
  type TurnView,
} from "./index.js";

type ContextView = NonNullable<SessionView["entries"][number]["context"]>;

test("stopped drafts appear only as a bounded paired page, never in transcript", () => {
  const base = viewWithTurns([]);
  const draft = { id: "1", text: "stopped input", source: "user", attachmentCount: 2 };
  assert.equal(Value.Check(SessionViewSchema, base), true);
  assert.equal(
    Value.Check(SessionViewSchema, { ...base, recoveredInputs: [draft], recoveredInputCount: 1 }),
    true,
  );
  assert.equal(
    Value.Check(SessionViewSchema, {
      ...base,
      recoveredInputs: [draft],
      recoveredInputCount: 21,
      recoveredInputsNextCursor: "next",
    }),
    true,
  );
  for (const malformed of [
    { recoveredInputs: [draft] },
    { recoveredInputCount: 0 },
    { recoveredInputsNextCursor: "next" },
    { recoveredInputs: [draft], recoveredInputCount: 1, recoveredInputsNextCursor: "" },
    { recoveredInputs: Array(21).fill(draft), recoveredInputCount: 21 },
    { recoveredInputs: [draft], recoveredInputCount: -1 },
    { recoveredInputs: [{ ...draft, item: { content: "private" } }], recoveredInputCount: 1 },
  ])
    assert.equal(
      Value.Check(SessionViewSchema, { ...base, ...malformed }),
      false,
      JSON.stringify(malformed),
    );
});

/** A minimal valid view carrying one sourced context entry. */
function viewWithContext(context: ContextView): SessionView {
  return {
    sessionId: "session-provenance",
    entries: [{ id: "entry-1", kind: "da.context", text: "context", context }],
    running: false,
    usage: { input: 0, output: 0, cost: 0, costFromProvider: false },
    model: null,
    thinkingLevel: "off",
    thinkingLevels: ["off"],
    blank: false,
  };
}

/** The same view with an untrusted context value, for the malformed cases. */
function viewWithRawContext(context: unknown): Record<string, unknown> {
  return {
    sessionId: "session-provenance",
    entries: [{ id: "entry-1", kind: "da.context", text: "context", context }],
    running: false,
    usage: { input: 0, output: 0, cost: 0, costFromProvider: false },
    model: null,
    thinkingLevel: "off",
    thinkingLevels: ["off"],
    blank: false,
  };
}

/** The three facts every sourced context entry carries, old writers included. */
const BASE = { source: "time", producer: "browser-submit", timestamp: 1_700_000_000_000 };

/** A minimal valid view carrying the given turns. */
function viewWithTurns(turns: readonly TurnView[]): SessionView {
  return {
    sessionId: "session-turns",
    entries: [],
    running: false,
    usage: { input: 0, output: 0, cost: 0, costFromProvider: false },
    model: null,
    thinkingLevel: "off",
    thinkingLevels: ["off"],
    blank: false,
    turns: [...turns],
  };
}

test("accepts the original three-field sourced context an old journal records", () => {
  assert.equal(Value.Check(SessionViewSchema, viewWithContext(BASE)), true);
});

test("checkout is optional and requires an observed path and branch", () => {
  const view = viewWithContext(BASE);
  assert.equal(Value.Check(SessionViewSchema, view), true);
  const checkout = { path: "/repo/.agents/worktrees/auth", branch: "observed-branch" };
  assert.equal(Value.Check(CheckoutViewSchema, checkout), true);
  assert.equal(Value.Check(SessionViewSchema, { ...view, checkout }), true);
  for (const checkout of [
    { path: "/repo/checkout" },
    { branch: "auth" },
    { path: 7, branch: "auth" },
  ]) {
    assert.equal(Value.Check(CheckoutViewSchema, checkout), false);
    assert.equal(Value.Check(SessionViewSchema, { ...view, checkout }), false);
  }
});

test("the admission receipt is optional and requires both request and submission identities", () => {
  const view = viewWithTurns([]);
  assert.equal("submission" in view, false);
  assert.equal(Value.Check(SessionViewSchema, view), true);
  const submission = { requestId: "request-1", submissionId: "submission-1" };
  assert.equal(Value.Check(SessionViewSchema, { ...view, submission }), true);
  for (const malformed of [
    null,
    {},
    { requestId: "request-1" },
    { submissionId: "submission-1" },
    { requestId: 1, submissionId: "submission-1" },
    { requestId: "request-1", submissionId: 1 },
  ]) {
    assert.equal(Value.Check(SessionViewSchema, { ...view, submission: malformed }), false);
  }
});

test("the submit contract accepts an omitted, false or true checkout intent", () => {
  // Chord keeps its schemas private. The public reference type pins the argument shape at
  // compile time, without adding a second submit schema or exercising gateway forwarding.
  type SubmitArgs = Parameters<Reference<typeof Session>["submit"]>[0];
  const base = { text: "first prompt", requestId: "request-1" };
  const requests = [
    base,
    { ...base, checkout: false },
    { ...base, checkout: true },
  ] satisfies SubmitArgs[];
  assert.deepEqual(
    requests.map((request: SubmitArgs) => request.checkout),
    [undefined, false, true],
  );
  // The optional intent is a boolean, not a string or a new method argument object.
  const booleanIntent: Exclude<SubmitArgs["checkout"], undefined> = true;
  // @ts-expect-error The wire argument refuses a string intent.
  const invalidIntent: SubmitArgs["checkout"] = "true";
  assert.equal(booleanIntent, true);
  assert.equal(invalidIntent, "true");
});

type FactsFor<K extends SourcedContextFacts["kind"]> = Extract<SourcedContextFacts, { kind: K }>;

// Every writer member is pinned to its view arm; the job's committed kind is renamed
// and a null exit code becomes absence. Each input is also a HostNoticeData member.
const payloadProjection = {
  job: (data: JobNoticeData) => {
    const payload = data satisfies HostNoticeData;
    const { kind: jobKind, exitCode, ...rest } = payload;
    return { ...rest, kind: "job", jobKind, ...(exitCode === null ? {} : { exitCode }) };
  },
  subagent: (data: SubagentSettlementNoticeData) => ({
    ...(data satisfies HostNoticeData),
    kind: "subagent",
  }),
  agent: (data: SubagentRelayNoticeData) => ({ ...(data satisfies HostNoticeData), kind: "agent" }),
} satisfies {
  job: (data: JobNoticeData) => FactsFor<"job">;
  subagent: (data: SubagentSettlementNoticeData) => FactsFor<"subagent">;
  agent: (data: SubagentRelayNoticeData) => FactsFor<"agent">;
};

test("accepts every source facts variant without changing the base view", () => {
  const variants: SourcedContextFacts[] = [
    payloadProjection.job({
      jobId: "job-1",
      kind: "shell",
      label: "build",
      status: "failed",
      exitCode: 1,
      detail: "failed build",
    }),
    payloadProjection.subagent({
      senderSessionId: "child-1",
      senderLabel: "reviewer",
      summary: "Stopped",
      stopReason: "aborted",
      interruptReason: "asked to stop",
    }),
    payloadProjection.agent({ senderSessionId: "child-1", senderLabel: "reviewer" }),
    { kind: "schedule", taskId: "task-1", occurrenceAt: "2026-11-16T19:00:00Z" },
  ];
  for (const sourceFacts of variants) {
    const context = { ...BASE, source: sourceFacts.kind, sourceFacts };
    assert.equal(Value.Check(SessionViewSchema, viewWithContext(context)), true);
    const { sourceFacts: facts, ...base } = context;
    assert.deepEqual(base, { ...BASE, source: facts.kind });
  }
});

test("rejects an unknown source facts kind", () => {
  assert.equal(
    Value.Check(
      SessionViewSchema,
      viewWithRawContext({ ...BASE, sourceFacts: { kind: "foreign" } }),
    ),
    false,
  );
});

test("accepts instructions provenance: form, baseline and change list", () => {
  const view = viewWithContext({
    source: "agent-instructions",
    producer: "workspace",
    timestamp: 1_700_000_000_000,
    form: "instructions",
    baseline: true,
    changes: [
      { action: "set", path: "AGENTS.md", scope: "workspace\u0000AGENTS.md" },
      { action: "replace", path: "docs/AGENTS.md" },
      { action: "remove", path: "CLAUDE.md" },
    ],
  });

  assert.equal(Value.Check(SessionViewSchema, view), true);
});

test("accepts runtime-snapshot provenance: form and section names", () => {
  const view = viewWithContext({
    source: "runtime-context",
    producer: "host",
    timestamp: 1_700_000_000_000,
    form: "snapshot",
    sections: [{ name: "working-directory" }, { name: "time" }],
  });

  assert.equal(Value.Check(SessionViewSchema, view), true);
});

test("refuses a change action outside the recorded vocabulary", () => {
  for (const action of ["delete", "SET", "", null]) {
    const view = viewWithRawContext({ ...BASE, changes: [{ action, path: "AGENTS.md" }] });
    assert.equal(Value.Check(SessionViewSchema, view), false, `action ${String(action)}`);
  }
});

test("refuses a malformed provenance field instead of reading it as absent", () => {
  const malformed: Record<string, unknown>[] = [
    { form: 7 },
    { form: null },
    { baseline: "yes" },
    { baseline: 1 },
    { changes: "AGENTS.md" },
    { changes: {} },
    { changes: [{ action: "set" }] },
    { changes: [{ action: "set", path: 7 }] },
    { changes: [{ action: "set", path: "AGENTS.md", scope: 7 }] },
    { sections: "working-directory" },
    { sections: [{}] },
    { sections: [{ name: 7 }] },
  ];

  for (const extra of malformed) {
    const view = viewWithRawContext({ ...BASE, ...extra });
    assert.equal(Value.Check(SessionViewSchema, view), false, JSON.stringify(extra));
  }
});

test("accepts a turn's optional cache counters, a recorded zero included", () => {
  // An old writer projected neither counter; the turn stays valid and both stay absent.
  assert.equal(Value.Check(SessionViewSchema, viewWithTurns([{ index: 1, kind: "human" }])), true);
  // A recorded zero is a measurement, so it is a valid counter, not an absent one.
  assert.equal(
    Value.Check(
      SessionViewSchema,
      viewWithTurns([{ index: 1, kind: "human", inputTokens: 10, cacheRead: 0, cacheWrite: 5 }]),
    ),
    true,
  );
});

test("refuses a negative turn cache counter rather than reading it as recorded", () => {
  const negativeRead: TurnView = { index: 1, kind: "human", cacheRead: -1 };
  const negativeWrite: TurnView = { index: 1, kind: "human", cacheWrite: -1 };

  assert.equal(Value.Check(SessionViewSchema, viewWithTurns([negativeRead])), false);
  assert.equal(Value.Check(SessionViewSchema, viewWithTurns([negativeWrite])), false);
});

/** A minimal valid view carrying a run-failure record, as a wire frame receives it. */
function viewWithRawRunFailure(runFailure: unknown): Record<string, unknown> {
  return { ...viewWithTurns([]), runFailure };
}

test("accepts the harness's run failure with its reason and its own words", () => {
  // The debugged session's record: a stopped run, which records no detail.
  assert.equal(Value.Check(SessionViewSchema, viewWithRawRunFailure({ reason: "aborted" })), true);
  assert.equal(
    Value.Check(
      SessionViewSchema,
      viewWithRawRunFailure({ reason: "model_error", detail: "provider said 500" }),
    ),
    true,
  );
});

test("refuses a run failure outside the harness's reason vocabulary", () => {
  const malformed: unknown[] = [
    "aborted",
    { reason: "stopped" },
    { reason: 7 },
    { reason: "aborted", detail: 7 },
    { detail: "no reason" },
  ];
  for (const runFailure of malformed) {
    assert.equal(
      Value.Check(SessionViewSchema, viewWithRawRunFailure(runFailure)),
      false,
      JSON.stringify(runFailure),
    );
  }
});

test("the summary's usage total is optional and never negative", () => {
  const summary: SessionSummary = { id: "session-1", role: "session", createdAt: 1 };
  // Absent is a conversation whose ledger holds no parsable model row.
  assert.equal(Value.Check(SessionSummarySchema, summary), true);
  // A recorded zero and a large value are both recorded facts.
  assert.equal(Value.Check(SessionSummarySchema, { ...summary, usageTokens: 0 }), true);
  assert.equal(Value.Check(SessionSummarySchema, { ...summary, usageTokens: 12_345_678 }), true);
  // The field is a counter sum: a negative number is not a recorded total.
  assert.equal(Value.Check(SessionSummarySchema, { ...summary, usageTokens: -1 }), false);
});

test("the goal is absent from COMMAND_NAMES and TURN_KINDS", () => {
  const commandNames: readonly string[] = COMMAND_NAMES;
  const turnKinds: readonly string[] = TURN_KINDS;
  // `/goal` and `da.goal` are their own producers. A goal round commits as a
  // `da.goal-round` entry and projects as the human Turn it opened, so neither
  // vocabulary grows a `goal` member; a command row stays `compact` only.
  assert.equal(commandNames.includes("compact"), true);
  assert.equal(commandNames.includes("goal"), false);
  assert.equal(turnKinds.includes("human"), true);
  assert.equal(turnKinds.includes("goal"), false);
});
