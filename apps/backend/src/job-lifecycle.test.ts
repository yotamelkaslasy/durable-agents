import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import {
  JOB_REGISTERED_ENTRY_KIND,
  JOB_SETTLED_ENTRY_KIND,
  type DurableJobRegistered,
} from "@durable-agents/contracts";
import { durableJobFacts, JobRegistry, type JobJournalEntry } from "@durable-agents/host-jobs";
import type { SessionRuntime as Runtime } from "@durable-agents/host-session";
import { createJobJournal } from "./job-lifecycle.js";
import { firstWorkspaceId, openTestHost } from "./testing/test-host.js";
import { journalText } from "./testing/host-suite.js";

/**
 * J6: the durable job-lifecycle writer. The unit cases drive the writer through the one
 * registry that calls it (order, failure containment, close-time flush); the last case
 * opens a real host, lets a real shell call register and settle a job, then reads the
 * committed records back out of the session journal and projects them with
 * `durableJobFacts`.
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix = "da-job-lifecycle-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function waitFor(check: () => boolean | Promise<boolean>, deadlineMs = 8_000): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`condition not met within ${deadlineMs}ms`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One committed entry this writer owns, in commit order, as the store recorded it. */
interface RecordedRecord {
  readonly kind: string;
  readonly data: unknown;
  /** The committed entry's model array; absent for a log-only record. */
  readonly model: unknown;
}

/** A fake runtime: one conversation object per owner key, and an ordered commit log. */
function fakeRuntime(options: { readonly delayMs?: number; readonly failFirst?: boolean } = {}): {
  readonly runtime: Runtime;
  readonly records: RecordedRecord[];
} {
  const records: RecordedRecord[] = [];
  let failed = false;
  const runtime = {
    conversation: async (id: number) => ({ id }),
    commit: async (
      run: (tx: {
        appendEntry: (id: number, entry: { kind: string; data?: unknown }) => Promise<void>;
      }) => Promise<void>,
      _context: unknown,
    ) => {
      if (options.failFirst === true && !failed) {
        failed = true;
        throw new Error("commit failed");
      }
      if (options.delayMs !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      }
      await run({
        appendEntry: async (_id, entry) => {
          records.push({ kind: entry.kind, data: entry.data, model: undefined });
        },
      });
    },
  } as unknown as Runtime;
  return { runtime, records };
}

function storageFor(ids: Readonly<Record<string, string>>) {
  return {
    sessionIdFor: (conversationId: string | number) => ids[String(conversationId)],
  };
}

function entry(jobId: string, sessionId: string): JobJournalEntry {
  return { jobId, sessionId, kind: "bash", label: jobId, startedAt: 1, origin: "background" };
}

test("a registration and its settlement commit as one complete durable pair", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  const { runtime, records } = fakeRuntime();
  const journal = createJobJournal({
    runtime,
    context: BACKGROUND_CONTEXT,
    storage: storageFor({ "42": "session-42" }),
  });
  jobs.attachJournal(journal);

  const job = jobs.register({
    sessionId: "42",
    kind: "bash",
    label: "build",
    origin: "background",
  });
  jobs.settle(job.id, "completed", undefined, 0);
  await journal.dispose();

  assert.deepEqual(
    records.map((record) => record.kind),
    [JOB_REGISTERED_ENTRY_KIND, JOB_SETTLED_ENTRY_KIND],
  );
  const [registered, settled] = records;
  assert.deepEqual(registered?.data, {
    jobId: job.id,
    owner: "session-42",
    kind: "bash",
    label: "build",
    startedAt: 10,
    origin: "background",
  } satisfies DurableJobRegistered);
  assert.deepEqual(settled?.data, {
    jobId: job.id,
    owner: "session-42",
    kind: "bash",
    label: "build",
    startedAt: 10,
    origin: "background",
    finishedAt: 10,
    status: "completed",
    cause: "producer",
    producerReported: true,
  });

  const [fact] = durableJobFacts(records.map(({ kind, data }) => ({ kind, data })));
  assert.equal(fact?.jobId, job.id);
  assert.equal(fact?.owner, "session-42");
  assert.equal(fact?.complete, true);
  assert.equal(fact?.status, "completed");
  assert.equal(fact?.cause, "producer");
});

test("a foreground call promoted after registration records the promoted origin at settlement", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  const { runtime, records } = fakeRuntime();
  const journal = createJobJournal({
    runtime,
    context: BACKGROUND_CONTEXT,
    storage: storageFor({ "42": "session-42" }),
  });
  jobs.attachJournal(journal);

  const job = jobs.register({
    sessionId: "42",
    kind: "bash",
    label: "long build",
    origin: "foreground",
  });
  // The call's wait expired: it is handed off to the background before it ends.
  jobs.promote(job.id);
  jobs.settle(job.id, "completed", undefined, 0);
  await journal.dispose();

  const [registered, settled] = records;
  assert.equal(isRecord(registered?.data) ? registered.data["origin"] : undefined, "foreground");
  assert.equal(isRecord(settled?.data) ? settled.data["origin"] : undefined, "promoted");

  // The paired fact carries the post-promotion origin, which is what a restart roster needs
  // to paint the row as background work.
  const [fact] = durableJobFacts(records.map(({ kind, data }) => ({ kind, data })));
  assert.equal(fact?.origin, "promoted");
  assert.equal(fact?.complete, true);
});

test("records are serialized per session, so no settlement commits before its registration", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  // Each commit takes a tick or two; without the per-session chain the two calls the
  // registry makes back to back would race and could reorder.
  const { runtime, records } = fakeRuntime({ delayMs: 5 });
  const journal = createJobJournal({
    runtime,
    context: BACKGROUND_CONTEXT,
    storage: storageFor({ "42": "session-42" }),
  });
  jobs.attachJournal(journal);

  const first = jobs.register({ sessionId: "42", kind: "bash", label: "a", origin: "background" });
  const second = jobs.register({ sessionId: "42", kind: "bash", label: "b", origin: "background" });
  jobs.settle(first.id, "completed", undefined, 0);
  jobs.settle(second.id, "completed", undefined, 0);
  await journal.dispose();

  const jobIds = records.map((record) => (record.data as Record<string, unknown>)["jobId"]);
  for (const id of [first.id, second.id]) {
    assert.equal(jobIds.indexOf(id) < jobIds.lastIndexOf(id), true);
    assert.equal(records[jobIds.indexOf(id)]?.kind, JOB_REGISTERED_ENTRY_KIND);
    assert.equal(records[jobIds.lastIndexOf(id)]?.kind, JOB_SETTLED_ENTRY_KIND);
  }
  const facts = durableJobFacts(records.map(({ kind, data }) => ({ kind, data })));
  assert.equal(facts.length, 2);
  assert.equal(
    facts.every((fact) => fact.complete),
    true,
  );
});

test("a failed commit is reported and never blocks the session's next record", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  const { runtime, records } = fakeRuntime({ failFirst: true });
  const reported: unknown[] = [];
  const journal = createJobJournal({
    runtime,
    context: BACKGROUND_CONTEXT,
    storage: storageFor({ "42": "session-42" }),
    onReport: (error) => reported.push(error),
  });
  jobs.attachJournal(journal);

  const job = jobs.register({ sessionId: "42", kind: "bash", label: "slow", origin: "background" });
  jobs.settle(job.id, "completed", undefined, 0);
  await journal.dispose();

  // The registration commit failed and was reported; the chain recovered and the
  // settlement committed, so the record pair is incomplete instead of lost entirely.
  assert.equal(reported.length, 1);
  assert.match(String(reported[0]), /commit failed/);
  assert.deepEqual(
    records.map((record) => record.kind),
    [JOB_SETTLED_ENTRY_KIND],
  );
  const [fact] = durableJobFacts(records.map(({ kind, data }) => ({ kind, data })));
  assert.equal(fact?.complete, false);
  assert.equal(fact?.status, "completed");
});

test("an owner the store cannot map is reported, not thrown into the registry", async () => {
  const reported: unknown[] = [];
  const journal = createJobJournal({
    runtime: fakeRuntime().runtime,
    context: BACKGROUND_CONTEXT,
    storage: storageFor({}),
    onReport: (error) => reported.push(error),
  });
  assert.doesNotThrow(() => journal.registered(entry("job-a", "8")));
  await journal.dispose();
  assert.equal(reported.length, 1);
  assert.match(String(reported[0]), /no public session id for the owner conversation 8/);
});

test("dispose flushes queued commits and stops accepting new records", async () => {
  const { runtime, records } = fakeRuntime({ delayMs: 10 });
  const journal = createJobJournal({
    runtime,
    context: BACKGROUND_CONTEXT,
    storage: storageFor({ "7": "session-7" }),
  });
  journal.registered(entry("job-a", "7"));
  // The queued commit is still running when dispose is called: it must be awaited.
  await journal.dispose();
  assert.equal(records.length, 1);
  journal.registered(entry("job-b", "7"));
  await journal.dispose();
  assert.equal(records.length, 1);
});

/** Every committed job-lifecycle entry in a store's journals, oldest first. */
async function committedJobRecords(dataDir: string): Promise<RecordedRecord[]> {
  const records: RecordedRecord[] = [];
  for (const line of (await journalText(dataDir)).split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    let record: unknown;
    try {
      record = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(record) || record["type"] !== "commit" || !Array.isArray(record["writes"])) {
      continue;
    }
    for (const write of record["writes"] as readonly unknown[]) {
      if (!isRecord(write) || write["type"] !== "entry") continue;
      const value = write["value"];
      if (!isRecord(value)) continue;
      const kind = value["kind"];
      if (kind !== JOB_REGISTERED_ENTRY_KIND && kind !== JOB_SETTLED_ENTRY_KIND) continue;
      records.push({ kind, data: value["data"], model: value["model"] });
    }
  }
  return records;
}

test("host close flushes a live job's teardown settlement before the harness closes", async () => {
  const dir = await tempDir();
  const host = await openTestHost({
    dataDir: dir,
    reply: (() => {
      let replies = 0;
      return () => {
        replies += 1;
        if (replies === 1) {
          return fauxAssistantMessage(
            [
              fauxToolCall(
                "bash",
                { command: "sleep 20", description: "sleep", timeout: 1 },
                { id: "call-1" },
              ),
            ],
            { stopReason: "toolUse" },
          );
        }
        return "done";
      };
    })(),
  });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    await host.submitSession(id, "start a long job", "j6-close-1");
    // The run ended with the command promoted to the background roster; the job is
    // still live, so its settlement is exactly the teardown the registry records when
    // the host drains. Closing must flush that record before the harness closes.
  } finally {
    await host.close();
  }
  const records = await committedJobRecords(dir);
  assert.deepEqual(
    records.map((record) => record.kind),
    [JOB_REGISTERED_ENTRY_KIND, JOB_SETTLED_ENTRY_KIND],
  );
  const settled = records[1]?.data as Record<string, unknown>;
  assert.equal(settled["cause"], "teardown");
  assert.equal(settled["status"], "killed");
});

test("a real host commits a job's lifecycle into its session journal as log-only entries", async () => {
  const dir = await tempDir();
  const host = await openTestHost({
    dataDir: dir,
    reply: (() => {
      let replies = 0;
      return () => {
        replies += 1;
        if (replies === 1) {
          return fauxAssistantMessage(
            [
              fauxToolCall(
                "bash",
                // An explicit timeout is optional (it is the promotion deadline now, not a
                // kill deadline); this quick command settles normally well inside it.
                { command: "echo durable", description: "echo durable", timeout: 10 },
                { id: "call-1" },
              ),
            ],
            { stopReason: "toolUse" },
          );
        }
        return "done";
      };
    })(),
  });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    await host.submitSession(id, "start a job", "j6-1");

    // The writer commits asynchronously, so poll the journal for the pair.
    let records: RecordedRecord[] = [];
    await waitFor(async () => {
      records = await committedJobRecords(dir);
      const kinds = new Set(records.map((record) => record.kind));
      return kinds.has(JOB_REGISTERED_ENTRY_KIND) && kinds.has(JOB_SETTLED_ENTRY_KIND);
    });

    // Log-only: neither record carries a model message (no sourced notice, no turn text).
    for (const record of records) assert.equal(record.model, undefined);

    const facts = durableJobFacts(records.map(({ kind, data }) => ({ kind, data })));
    assert.equal(facts.length, 1);
    const [fact] = facts;
    assert.equal(fact?.complete, true);
    assert.equal(fact?.owner, id);
    assert.equal(fact?.kind, "bash");
    assert.equal(fact?.label, "echo durable");
    assert.equal(fact?.status, "completed");
    assert.equal(fact?.cause, "producer");
    assert.equal(fact?.producerReported, true);
    assert.equal(typeof fact?.startedAt, "number");
    assert.equal(typeof fact?.finishedAt, "number");
    // The record carries the public owner id; the numeric registry key never leaks.
    const registered = records.find((record) => record.kind === JOB_REGISTERED_ENTRY_KIND);
    assert.ok(registered !== undefined);
    assert.equal((registered.data as Record<string, unknown>)["owner"], id);
  } finally {
    await host.close();
  }
});
