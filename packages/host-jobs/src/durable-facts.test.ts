import assert from "node:assert/strict";
import { test } from "node:test";
import { JOB_REGISTERED_ENTRY_KIND, JOB_SETTLED_ENTRY_KIND } from "@durable-agents/contracts";
import type { DurableJobEntry } from "./lifecycle.js";
import { durableJobFacts } from "./lifecycle.js";

/**
 * J6: the reader projection over committed job lifecycle entries. The registry is
 * process-local; these records are the durable account, paired by jobId and stating only
 * facts that were actually committed.
 */

/** One committed registration entry, unless a test overrides a field. */
function registered(jobId: string, overrides: Record<string, unknown> = {}): DurableJobEntry {
  return {
    kind: JOB_REGISTERED_ENTRY_KIND,
    data: {
      jobId,
      owner: "session-1",
      kind: "bash",
      label: "build",
      startedAt: 100,
      origin: "background",
      ...overrides,
    },
  };
}

/** One committed settlement entry, unless a test overrides a field. */
function settled(jobId: string, overrides: Record<string, unknown> = {}): DurableJobEntry {
  return {
    kind: JOB_SETTLED_ENTRY_KIND,
    data: {
      jobId,
      finishedAt: 200,
      status: "completed",
      cause: "producer",
      producerReported: true,
      origin: "background",
      ...overrides,
    },
  };
}

test("a registration and its settlement pair into one complete fact by jobId", () => {
  const facts = durableJobFacts([
    registered("job-1"),
    // A foreign entry between the two halves is not part of the job's record.
    { kind: "da.message", data: { jobId: "job-1", text: "hello" } },
    settled("job-1", { detail: "Command exited with code 0" }),
  ]);
  assert.deepEqual(facts, [
    {
      jobId: "job-1",
      owner: "session-1",
      kind: "bash",
      label: "build",
      startedAt: 100,
      origin: "background",
      finishedAt: 200,
      status: "completed",
      cause: "producer",
      producerReported: true,
      detail: "Command exited with code 0",
      complete: true,
    },
  ]);
});

test("an unpaired registration is incomplete and invents no finish", () => {
  const [fact] = durableJobFacts([registered("job-1")]);
  assert.deepEqual(fact, {
    jobId: "job-1",
    owner: "session-1",
    kind: "bash",
    label: "build",
    startedAt: 100,
    origin: "background",
    complete: false,
  });
  // The projection never invents the half the history does not carry.
  assert.equal(fact !== undefined && "finishedAt" in fact, false);
  assert.equal(fact !== undefined && "status" in fact, false);
  assert.equal(fact !== undefined && "cause" in fact, false);
});

test("a settlement without its registration is a partial history, not a complete fact", () => {
  // The settlement record repeats the registration facts, so a partial history still
  // names the owner, kind and start it committed.
  const [fact] = durableJobFacts([
    settled("job-2", {
      owner: "session-2",
      kind: "powershell",
      label: "deploy",
      startedAt: 99,
      producerReported: false,
    }),
  ]);
  assert.deepEqual(fact, {
    jobId: "job-2",
    owner: "session-2",
    kind: "powershell",
    label: "deploy",
    startedAt: 99,
    finishedAt: 200,
    status: "completed",
    origin: "background",
    cause: "producer",
    producerReported: false,
    complete: false,
  });
});

test("a repeated registration record adds nothing", () => {
  const [fact] = durableJobFacts([
    registered("job-1", { label: "first" }),
    registered("job-1", { label: "second", startedAt: 999, owner: "other", origin: "foreground" }),
    settled("job-1"),
  ]);
  assert.equal(fact?.label, "first");
  assert.equal(fact?.owner, "session-1");
  assert.equal(fact?.startedAt, 100);
  assert.equal(fact?.origin, "background");
  assert.equal(fact?.complete, true);
});

test("malformed and foreign entries are skipped", () => {
  const facts = durableJobFacts([
    { kind: "da.message" },
    { kind: JOB_REGISTERED_ENTRY_KIND },
    { kind: JOB_REGISTERED_ENTRY_KIND, data: "not a record" },
    { kind: JOB_REGISTERED_ENTRY_KIND, data: null },
    { kind: JOB_REGISTERED_ENTRY_KIND, data: [] },
    { kind: JOB_SETTLED_ENTRY_KIND, data: {} },
    { kind: JOB_SETTLED_ENTRY_KIND, data: { jobId: "" } },
    { kind: JOB_SETTLED_ENTRY_KIND, data: { jobId: 7 } },
  ]);
  assert.deepEqual(facts, []);
});

test("a malformed field is omitted instead of invented", () => {
  const facts = durableJobFacts([
    {
      kind: JOB_SETTLED_ENTRY_KIND,
      data: {
        jobId: "job-1",
        finishedAt: "later",
        startedAt: Number.NaN,
        status: "running",
        origin: "sideways",
        cause: "exploded",
        producerReported: "yes",
        detail: 42,
      },
    },
    {
      kind: JOB_SETTLED_ENTRY_KIND,
      data: { jobId: "job-2", status: "stopping", origin: 7 },
    },
  ]);
  assert.deepEqual(facts, [
    { jobId: "job-1", complete: false },
    { jobId: "job-2", complete: false },
  ]);
});

test("facts keep registration order even when settlements interleave", () => {
  const facts = durableJobFacts([
    registered("job-b"),
    registered("job-a"),
    settled("job-a"),
    settled("job-b"),
  ]);
  assert.deepEqual(
    facts.map((fact) => fact.jobId),
    ["job-b", "job-a"],
  );
  assert.equal(
    facts.every((fact) => fact.complete),
    true,
  );
});

test("the settlement's origin wins, because a foreground call can be promoted", () => {
  const [fact] = durableJobFacts([
    registered("job-1", { origin: "foreground" }),
    settled("job-1", { origin: "promoted" }),
  ]);
  assert.equal(fact?.origin, "promoted");
  assert.equal(fact?.complete, true);
});

test("a record written before the origin existed states no origin", () => {
  // The field is new. An old log must read as unknown, not as background work: the
  // roster can then decide not to paint a row it cannot classify.
  const [fact] = durableJobFacts([
    registered("job-1", { origin: undefined }),
    settled("job-1", { origin: undefined }),
  ]);
  assert.equal(fact?.complete, true);
  assert.equal(fact !== undefined && "origin" in fact, false);
});

test("a settlement read before its registration keeps the settlement's origin", () => {
  // A log is normally registration first; the guard matters when a reader is handed a
  // copied or out-of-order window and must not downgrade a promoted settlement.
  const [fact] = durableJobFacts([
    settled("job-1", { owner: "session-1", kind: "bash", label: "build", origin: "promoted" }),
    registered("job-1", { origin: "foreground" }),
  ]);
  assert.equal(fact?.origin, "promoted");
  assert.equal(fact?.complete, true);
});
