import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  GitSummaryView,
  HostHealthView,
  ScheduleTaskView,
  ScheduleTimingView,
  SessionSummary,
  SourcedContextFacts,
  SourcedContextView,
} from "@durable-agents/contracts";
import {
  copyHostHealth,
  copyHostRecoveryResult,
  copyRecoveredInputPage,
  copyScheduleTask,
  copySummary,
  copyView,
  emptyView,
} from "./copy.js";

const instant = "2026-11-10T08:00:00.000Z";

test("health and settled recovery results copy only allowlisted public fields", () => {
  const failure = {
    code: "HOST_UNCLEAN_SHUTDOWN" as const,
    file: "/work/.lock",
    diagnostic: "The prior owner did not close cleanly.",
    privateCause: "do not send",
  };
  const health: HostHealthView = {
    kind: "unavailable",
    generation: "0198f9c7-1a2b-4c3d-8e9f-abcdef123456",
    recoveryAllowed: true,
    recoveryToken: "0198f9c7-1a2b-4c3d-8e9f-abcdef123457",
    failure,
  };
  const extendedHealth = { ...health, privateState: 42 };
  const copied = copyHostHealth(extendedHealth);
  assert.deepEqual(copied, {
    ...health,
    failure: { code: failure.code, file: failure.file, diagnostic: failure.diagnostic },
  });
  assert.notEqual(copied, health);
  assert.notEqual((copied as typeof health).failure, failure);
  const settled = copyHostRecoveryResult({
    kind: "settled",
    fromGeneration: health.generation,
    recoveryToken: health.recoveryToken,
    outcome: { kind: "failed", failure },
  });
  assert.deepEqual(settled, {
    kind: "settled",
    fromGeneration: health.generation,
    recoveryToken: health.recoveryToken,
    outcome: {
      kind: "failed",
      failure: { code: failure.code, file: failure.file, diagnostic: failure.diagnostic },
    },
  });
});

test("recovered previews are bounded copies and do not leak exact payloads", () => {
  const preview = {
    id: "draft-1",
    text: "Preview",
    attachmentCount: 2,
    source: "queue",
    secret: "exact prompt",
  };
  const page = { items: [preview], total: 1, nextCursor: "next", secret: "private" };
  assert.deepEqual(copyRecoveredInputPage(page), {
    items: [{ id: "draft-1", text: "Preview", attachmentCount: 2, source: "queue" }],
    total: 1,
    nextCursor: "next",
  });
  assert.notEqual(copyRecoveredInputPage(page).items[0], preview);
  const view = emptyView("session-1");
  assert.deepEqual(copyView({ ...view, recoveredInputs: [preview] }).recoveredInputs, [
    { id: "draft-1", text: "Preview", attachmentCount: 2, source: "queue" },
  ]);
});

test("the summary copy keeps a recorded usage total and omits an absent one", () => {
  const base: SessionSummary = { id: "session-1", role: "session", createdAt: 1 };
  // The copy enumerates fields, so a forgotten one silently drops off the wire.
  assert.deepEqual(copySummary({ ...base, usageTokens: 0 }), { ...base, usageTokens: 0 });
  assert.deepEqual(copySummary({ ...base, usageTokens: 6_100_000 }), {
    ...base,
    usageTokens: 6_100_000,
  });
  assert.deepEqual(copySummary(base), base);
});

test("the view copy carries an observed checkout and keeps an absent one absent", () => {
  const base = emptyView("session-1");
  const checkout = { path: "/srv/project/.agents/worktrees/manual", branch: "manual" };
  const copied = copyView({ ...base, checkout }).checkout;
  assert.deepEqual(copied, checkout);
  // The host view's object is not the page's: a mutated copy cannot move the host's state.
  assert.notEqual(copied, checkout);
  // The checkout is copied field by field: a key the wire does not carry is dropped.
  const extended = { ...base, checkout: { ...checkout, privateValue: "not on the wire" } };
  assert.deepEqual(copyView(extended).checkout, checkout);
  assert.equal("checkout" in copyView(base), false);
});

test("the view copy preserves every git fact and detaches the summary and changes", () => {
  const base = emptyView("session-1");
  const git: GitSummaryView = {
    branch: "main",
    repository: true,
    workspaceIsRoot: true,
    head: "attached",
    changes: [{ path: "file.ts", status: "modified", added: 1, binary: false, modeOnly: false }],
    total: 1,
    omitted: 0,
    truncated: false,
  };
  const copied = copyView({ ...base, git }).git;
  assert.deepEqual(copied, git);
  assertDeeplyDetached(copied, git);
  const extended = { ...base, git: { ...git, privateValue: "host only" } };
  assert.deepEqual(copyView(extended).git, git);
  for (const state of [
    { head: "detached", branch: "HEAD" },
    { head: "unborn", branch: "new-branch" },
  ] as const) {
    assert.deepEqual(copyView({ ...base, git: { ...git, ...state } }).git, { ...git, ...state });
  }
});

test("the git copy preserves false facts and independently absent facts without inventing defaults", () => {
  const base = emptyView("session-1");
  const empty: GitSummaryView = { changes: [], total: 0, omitted: 0, truncated: false };
  const summaries: GitSummaryView[] = [
    empty,
    { ...empty, repository: false },
    { ...empty, repository: true, workspaceIsRoot: false },
    { ...empty, repository: true, head: "attached", branch: "main" },
    { ...empty, workspaceIsRoot: true },
    { ...empty, head: "unborn" },
  ];
  for (const git of summaries) assert.deepEqual(copyView({ ...base, git }).git, git);
  assert.equal("git" in copyView(base), false);
});

test("the view copy detaches the whole admission receipt and drops unknown fields", () => {
  const base = emptyView("session-1");
  const submission = { requestId: "request-1", submissionId: "submission-1" };
  const copied = copyView({ ...base, submission }).submission;
  assert.deepEqual(copied, submission);
  assert.notEqual(copied, submission);
  const extended = { ...base, submission: { ...submission, privateValue: "host only" } };
  assert.deepEqual(copyView(extended).submission, submission);
  Object.assign(copied ?? {}, { requestId: "changed" });
  assert.equal(submission.requestId, "request-1");
  assert.equal("submission" in base, false);
  assert.equal("submission" in copyView(base), false);
});

const maximalSourceFacts: SourcedContextFacts[] = [
  {
    kind: "job",
    jobId: "job-1",
    jobKind: "shell",
    label: "Run checks",
    status: "failed",
    exitCode: 0,
    detail: "Recorded job detail",
  },
  {
    kind: "subagent",
    senderSessionId: "child-1",
    senderLabel: "wire",
    summary: "Recorded settlement summary",
    stopReason: "aborted",
    interruptReason: "Reader stopped the run",
  },
  { kind: "agent", senderSessionId: "peer-1", senderLabel: "reviewer" },
  { kind: "schedule", taskId: "task-1", occurrenceAt: instant },
];

function maximalContext(sourceFacts: SourcedContextFacts): SourcedContextView {
  return {
    source: sourceFacts.kind,
    producer: "host",
    timestamp: 123,
    form: "notice",
    baseline: false,
    changes: [{ action: "set", path: "AGENTS.md", scope: "workspace" }],
    sections: [{ name: "runtime" }],
    references: [
      {
        sessionId: "session-1",
        label: "Referenced session",
        stats: {
          compacted: true,
          originalMessages: 9,
          retainedMessages: 5,
          omittedMessages: 4,
          omittedBytes: 256,
          truncated: true,
        },
      },
    ],
    skills: ["session-audit", "durable-agents-elephant"],
    sourceFacts,
  };
}

function copiedContext(context: SourcedContextView): SourcedContextView {
  const copied = copyView({
    ...emptyView("session-1"),
    entries: [{ id: "context-1", kind: "context", text: "Recorded model text", context }],
  }).entries[0]?.context;
  assert.ok(copied);
  return copied;
}

/** Check every mutable container, not only the outer provenance object. */
function assertDeeplyDetached(copied: unknown, original: unknown): void {
  if (typeof original !== "object" || original === null) return;
  assert.notEqual(copied, original);
  assert.ok(typeof copied === "object" && copied !== null);
  for (const [key, value] of Object.entries(original)) {
    assertDeeplyDetached((copied as Record<string, unknown>)[key], value);
  }
}

/** Simulate a future producer adding a private field at each object level. */
function withUnknownKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withUnknownKeys);
  if (typeof value !== "object" || value === null) return value;
  return {
    ...Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withUnknownKeys(item)])),
    privateValue: "not on the wire",
  };
}

for (const facts of maximalSourceFacts) {
  test(`a maximal ${facts.kind} context preserves every field and detaches every nested object`, () => {
    const original = maximalContext(facts);
    const copied = copiedContext(original);
    assert.deepEqual(copied, original);
    assertDeeplyDetached(copied, original);
  });

  test(`a ${facts.kind} context drops unknown keys at every nested level`, () => {
    const expected = maximalContext(facts);
    const extended = withUnknownKeys(expected) as SourcedContextView;
    assert.deepEqual(copiedContext(extended), expected);
  });
}

test("copying old contexts does not invent any optional provenance field", () => {
  const original: SourcedContextView = { source: "legacy", producer: "host", timestamp: 123 };
  assert.deepEqual(copiedContext(original), original);
});

test("copying minimal source facts leaves every absent optional field absent", () => {
  const variants: SourcedContextFacts[] = [
    { kind: "job", jobId: "job-1", jobKind: "shell", label: "Run checks", status: "completed" },
    { kind: "subagent", senderSessionId: "child-1", summary: "Recorded summary" },
    { kind: "agent", senderSessionId: "peer-1" },
    { kind: "schedule", taskId: "task-1", occurrenceAt: instant },
  ];
  for (const sourceFacts of variants) {
    const original: SourcedContextView = {
      source: sourceFacts.kind,
      producer: "host",
      timestamp: 123,
      changes: [{ action: "remove", path: "old.md" }],
      sourceFacts,
    };
    assert.deepEqual(copiedContext(original), original);
  }
});

test("empty provenance lists stay present and detached", () => {
  const original: SourcedContextView = {
    source: "skill-catalog",
    producer: "host",
    timestamp: 123,
    changes: [],
    sections: [],
    references: [],
    skills: [],
  };
  const copied = copiedContext(original);
  assert.deepEqual(copied, original);
  assertDeeplyDetached(copied, original);
});

test("mutating copied provenance does not change any host-owned container", () => {
  const original = maximalContext(maximalSourceFacts[0]!);
  const before = structuredClone(original);
  const copied = copiedContext(original);
  Object.assign(copied, { producer: "changed" });
  Object.assign(copied.changes?.[0] ?? {}, { path: "changed.md" });
  copied.changes?.push({ action: "remove", path: "other.md" });
  Object.assign(copied.sections?.[0] ?? {}, { name: "changed" });
  copied.sections?.push({ name: "other" });
  Object.assign(copied.references?.[0] ?? {}, { label: "changed" });
  Object.assign(copied.references?.[0]?.stats ?? {}, { retainedMessages: 0 });
  copied.references?.push({
    sessionId: "other",
    label: "other",
    stats: before.references![0]!.stats,
  });
  copied.skills?.push("other-skill");
  Object.assign(copied.sourceFacts ?? {}, { label: "changed" });
  assert.deepEqual(original, before);
});

function task(record: ScheduleTimingView): ScheduleTaskView {
  const receipt = {
    occurrenceAt: instant,
    deliveredAt: instant,
    messageId: "message-1",
    sessionId: "session-1",
    admitted: "already-admitted" as const,
  };
  return {
    id: "task-1",
    title: "Stretch",
    prompt: "Stand up and stretch.",
    record,
    target: { kind: "new_once", workspaceId: "workspace-1", sessionId: "session-1" },
    status: "active",
    nextScheduledAt: instant,
    lastDelivery: receipt,
    deliveries: [receipt],
    createdAt: 1,
    updatedAt: 2,
  };
}

test("a copied schedule task detaches its timing, target and both receipt locations", () => {
  const original = task({
    kind: "weekly",
    time: "09:00",
    timeZone: "UTC",
    weekdays: [1, 5],
    scheduledAt: instant,
  });
  const copied = copyScheduleTask(original);
  assert.deepEqual(copied, original);
  assert.notEqual(copied, original);
  assert.notEqual(copied.record, original.record);
  assert.notEqual(copied.target, original.target);
  assert.notEqual(copied.deliveries, original.deliveries);
  assert.notEqual(copied.deliveries[0], original.deliveries[0]);
  assert.notEqual(copied.lastDelivery, original.lastDelivery);
  if (copied.record.kind !== "weekly" || original.record.kind !== "weekly")
    throw new Error("expected weekly timing");
  copied.record.weekdays.push(7);
  Object.assign(copied.target, { workspaceId: "other" });
  Object.assign(copied.lastDelivery ?? {}, { admitted: "queued" });
  Object.assign(copied.deliveries[0] ?? {}, { sessionId: "other" });
  assert.deepEqual(original.record.weekdays, [1, 5]);
  assert.equal(original.target.kind === "new_once" && original.target.workspaceId, "workspace-1");
  assert.equal(original.lastDelivery?.admitted, "already-admitted");
  assert.equal(original.deliveries[0]?.sessionId, "session-1");
});

test("every timing kind copies only its declared fields", () => {
  const records: ScheduleTimingView[] = [
    { kind: "at", scheduledAt: instant },
    { kind: "after", afterSeconds: 10, scheduledAt: instant },
    { kind: "every", everySeconds: 60, scheduledAt: instant },
    { kind: "daily", time: "09:00", timeZone: "UTC", scheduledAt: instant },
    { kind: "weekly", time: "09:00", timeZone: "UTC", weekdays: [1], scheduledAt: instant },
    { kind: "cron", expression: "0 9 * * *", timeZone: "UTC", scheduledAt: instant },
    { kind: "rrule", rrule: "DTSTART:20261110T080000Z\nRRULE:FREQ=DAILY", scheduledAt: instant },
  ];
  for (const record of records) {
    const extendedRecord = { ...record, privateValue: "not on the wire" };
    const original = { ...task(extendedRecord), privateValue: "not on the wire" };
    assert.deepEqual(copyScheduleTask(original), task(record));
  }
});

test("absent next run, last delivery and new_once reservation stay absent", () => {
  const {
    nextScheduledAt: _next,
    lastDelivery: _last,
    ...original
  } = task({ kind: "at", scheduledAt: instant });
  const copied = copyScheduleTask({
    ...original,
    status: "paused",
    target: { kind: "new_once", workspaceId: "workspace-1" },
    deliveries: [],
  });
  assert.equal("nextScheduledAt" in copied, false);
  assert.equal("lastDelivery" in copied, false);
  assert.equal("sessionId" in copied.target, false);
  for (const target of [
    { kind: "session", sessionId: "session-1" } as const,
    { kind: "new", workspaceId: "workspace-1" } as const,
  ]) {
    assert.deepEqual(copyScheduleTask({ ...original, target }).target, target);
  }
});
