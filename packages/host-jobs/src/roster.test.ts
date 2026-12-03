import assert from "node:assert/strict";
import { test } from "node:test";
import { JOB_REGISTERED_ENTRY_KIND, JOB_SETTLED_ENTRY_KIND } from "@durable-agents/contracts";
import type { DurableJobEntry } from "./lifecycle.js";
import { JobRegistry } from "./registry.js";
import { jobRoster } from "./roster.js";

/**
 * The session header's roster projection: the live background/promoted registry rows plus
 * the complete durable background/promoted facts the process no longer holds. A foreground
 * command is not background work and is never painted; a restart states its settled
 * background history from the log without inventing an output ring.
 */

const SESSION = "42";
const OWNER = "session-42";

/** One committed registration entry, unless a test overrides a field. */
function registered(jobId: string, overrides: Record<string, unknown> = {}): DurableJobEntry {
  return {
    kind: JOB_REGISTERED_ENTRY_KIND,
    data: {
      jobId,
      owner: OWNER,
      kind: "bash",
      label: `run ${jobId}`,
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
      owner: OWNER,
      kind: "bash",
      label: `run ${jobId}`,
      startedAt: 100,
      origin: "background",
      finishedAt: 200,
      status: "completed",
      cause: "producer",
      producerReported: true,
      ...overrides,
    },
  };
}

/** The roster options for this session, with an optional test cap. */
function options(committed: readonly DurableJobEntry[], keep?: number) {
  return { sessionId: SESSION, owner: OWNER, committed, ...(keep === undefined ? {} : { keep }) };
}

/** One live background job's id. */
function backgroundJob(registry: JobRegistry, label = "build"): string {
  return registry.register({ sessionId: SESSION, kind: "bash", label, origin: "background" }).id;
}

test("a session with no background work paints nothing", () => {
  assert.deepEqual(jobRoster(new JobRegistry(), options([])), []);
});

test("foreground commands are not background work, live or durable", () => {
  const registry = new JobRegistry();
  const id = registry.register({
    sessionId: SESSION,
    kind: "bash",
    label: "pnpm build",
    origin: "foreground",
  }).id;
  // A live foreground call is the awaited command behind the turn, not background work.
  assert.deepEqual(jobRoster(registry, options([])), []);
  registry.settle(id, "completed", undefined, 0);
  assert.deepEqual(
    jobRoster(
      registry,
      options([registered(id, { origin: "foreground" }), settled(id, { origin: "foreground" })]),
    ),
    [],
  );
});

test("a live background row keeps the registry's coordinates", () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  registry.appendOutput(id, "hello");
  const [row] = jobRoster(registry, options([]));
  assert.equal(row?.id, id);
  assert.equal(row?.status, "running");
  assert.equal(row?.output.total, 5);
});

test("the live row wins over its own durable settlement", () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  registry.appendOutput(id, "done");
  registry.settle(id, "completed", "exit code: 0", 0);
  const rows = jobRoster(
    registry,
    options([registered(id), settled(id, { detail: "exit code: 0" })]),
  );
  assert.equal(rows.length, 1);
  // The ring still exists in this process, so the live row (with output) is the one painted.
  assert.equal(rows[0]?.output.total, 4);
  assert.equal(rows[0]?.detail, "exit code: 0");
});

test("a restarted host paints a settled background fact from the log", () => {
  const rows = jobRoster(
    new JobRegistry(),
    options([registered("job-1"), settled("job-1", { detail: "exit code: 0" })]),
  );
  assert.deepEqual(rows, [
    {
      id: "job-1",
      kind: "bash",
      label: "run job-1",
      origin: "background",
      status: "completed",
      startedAt: 100,
      finishedAt: 200,
      detail: "exit code: 0",
      // The ring died with the process: no bytes and no spill coordinate to disclose.
      output: { total: 0, earliest: 0 },
    },
  ]);
});

test("a promoted settlement is painted although its registration said foreground", () => {
  const rows = jobRoster(
    new JobRegistry(),
    options([
      registered("job-1", { origin: "foreground" }),
      settled("job-1", { origin: "promoted" }),
    ]),
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.origin, "promoted");
});

test("an incomplete registration is never painted as a job", () => {
  assert.deepEqual(jobRoster(new JobRegistry(), options([registered("job-1")])), []);
});

test("another session's facts are not painted", () => {
  assert.deepEqual(
    jobRoster(
      new JobRegistry(),
      options([registered("job-1", { owner: "other" }), settled("job-1", { owner: "other" })]),
    ),
    [],
  );
});

test("a fact written before the origin existed is not painted", () => {
  assert.deepEqual(
    jobRoster(
      new JobRegistry(),
      options([
        registered("job-1", { origin: undefined }),
        settled("job-1", { origin: undefined }),
      ]),
    ),
    [],
  );
});

test("the settled cap is shared by live and durable rows", () => {
  const registry = new JobRegistry();
  const liveA = backgroundJob(registry, "live-a");
  const liveB = backgroundJob(registry, "live-b");
  registry.settle(liveA, "completed", undefined, 0);
  registry.settle(liveB, "completed", undefined, 0);
  const rows = jobRoster(
    registry,
    options(
      [
        registered("old-1"),
        settled("old-1", { finishedAt: 200 }),
        registered("old-2"),
        settled("old-2", { finishedAt: 300 }),
      ],
      3,
    ),
  );
  // Two live settled rows leave one slot; the newest durable row fills it.
  assert.deepEqual(
    rows.map((row) => row.id),
    [liveA, liveB, "old-2"],
  );
});

test("durable rows are newest-first", () => {
  const rows = jobRoster(
    new JobRegistry(),
    options([
      registered("older"),
      settled("older", { finishedAt: 200 }),
      registered("newer"),
      settled("newer", { finishedAt: 300 }),
    ]),
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ["newer", "older"],
  );
});

test("a fact missing a recorded field states no row", () => {
  // Both halves repeat the registration fields, so a fact without a label/kind/start
  // anywhere has nothing to draw; the roster skips it instead of inventing one.
  assert.deepEqual(
    jobRoster(
      new JobRegistry(),
      options([
        registered("job-1", { kind: undefined, label: undefined, startedAt: undefined }),
        settled("job-1", { kind: undefined, label: undefined, startedAt: undefined }),
      ]),
    ),
    [],
  );
});
