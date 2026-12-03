import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolPark,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { createBashTool, createPowerShellTool } from "@earendil-works/pi-durable/tools";
import { Type } from "typebox";
import { JobError } from "./definition.js";
import type {
  CopyJson,
  JobJournal,
  JobJournalEntry,
  JobSettlementEntry,
  SettledJobEvent,
} from "./definition.js";
import { JobRegistry } from "./registry.js";
import { withJobTracking, type JobTrackingOptions } from "./tracking.js";

/**
 * J6: the durable lifecycle records. Every owned job — foreground included — records a
 * `da.job-registered` before the roster announces it and exactly one `da.job-settled`
 * before the settlement is announced; a recording failure is contained, and the
 * registration carries the cause and whether the producer reported its own outcome.
 */

const testCopyJson: CopyJson = (value) => JSON.parse(JSON.stringify(value));
const NO_CALL_CONTEXT = { abortSignal: undefined } as never;

function toolApi(sessionId: string): ToolExecutionApi {
  return {
    conversationId: sessionId,
    callId: "call-1",
    env: { cwd: "/workspace" },
    output() {},
    retainedOutput: () => ({ text: "", truncated: false }),
    diagnostic() {},
  } as unknown as ToolExecutionApi;
}

/** A command tool the test owns, standing in for Pi's shell tool. */
function commandTool(
  execute: (args: unknown, api: ToolExecutionApi) => Promise<ToolExecutionResult | ToolPark>,
): ToolRegistration {
  return {
    name: "bash",
    description: "bash command",
    parameters: Type.Object({ command: Type.String() }),
    execute,
  } as unknown as ToolRegistration;
}

/** The wrapper options a test needs, without the app's Chord helpers. */
function trackingOptions(overrides: Partial<JobTrackingOptions> = {}): JobTrackingOptions {
  return {
    hold: () => ({ context: NO_CALL_CONTEXT, cancel() {} }),
    copyJson: testCopyJson,
    ...overrides,
  };
}

/** One successful shell result: the wrapper records it as the producer's own outcome. */
function commandResult(): ToolExecutionResult {
  return {
    output: [{ type: "text", text: "done" }],
    structuredOutput: { output: "done", truncated: false, exitCode: 0 },
  } as ToolExecutionResult;
}

/** Wait for a detached command's settlement; bounded, so a hang fails the test. */
async function waitUntil(predicate: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail("timed out waiting for " + what);
}

/** A journal that records what it was handed, pushing one marker per record. */
function recordingJournal(order: string[] = []): {
  readonly journal: JobJournal;
  readonly registrations: JobJournalEntry[];
  readonly settlements: JobSettlementEntry[];
} {
  const registrations: JobJournalEntry[] = [];
  const settlements: JobSettlementEntry[] = [];
  return {
    registrations,
    settlements,
    journal: {
      registered(entry) {
        registrations.push(entry);
        order.push("registered");
      },
      settled(entry) {
        settlements.push(entry);
        order.push("settled");
      },
    },
  };
}

/** One retained background job under a fixed clock; settlement is the caller's. */
function backgroundJob(registry: JobRegistry, label = "build"): string {
  return registry.register({ sessionId: "conv", kind: "bash", label, origin: "background" }).id;
}

test("every owned job records its registration before the roster announces it", async () => {
  const order: string[] = [];
  const journal = recordingJournal(order);
  const registry = new JobRegistry(() => 1_000, "test");
  registry.attachJournal(journal.journal);
  const tool = withJobTracking(
    commandTool(async () => commandResult()),
    registry,
    {
      ...trackingOptions(),
      onJobsChanged: () => order.push("announced"),
    },
  );

  const result = await tool.execute(
    { command: "echo hi" } as never,
    toolApi("conv"),
    NO_CALL_CONTEXT,
  );
  assert.equal((result.structuredOutput as Record<string, unknown>)["kind"], "foreground");

  // The committed registration precedes the first announce; the committed settlement
  // precedes the announce that follows it. A foreground job is recorded like any other.
  assert.deepEqual(order, ["registered", "announced", "settled", "announced"]);
  assert.equal(journal.registrations.length, 1);
  assert.equal(journal.settlements.length, 1);
  const [registered] = journal.registrations;
  const [settled] = journal.settlements;
  assert.deepEqual(registered, {
    jobId: settled?.jobId,
    sessionId: "conv",
    kind: "bash",
    label: "echo hi",
    startedAt: 1_000,
    origin: "foreground",
  });
  assert.deepEqual(settled, {
    jobId: registered?.jobId,
    sessionId: "conv",
    kind: "bash",
    label: "echo hi",
    startedAt: 1_000,
    origin: "foreground",
    finishedAt: 1_000,
    status: "completed",
    cause: "producer",
    producerReported: true,
    detail: "Command exited with code 0",
  });
});

test("a settlement is recorded exactly once with its terminal facts", () => {
  const journal = recordingJournal();
  const registry = new JobRegistry(() => 1_000, "test");
  registry.attachJournal(journal.journal);
  const jobId = backgroundJob(registry);

  registry.settle(jobId, "failed", "Command exited with code 1", 1);
  assert.deepEqual(journal.settlements, [
    {
      jobId,
      sessionId: "conv",
      kind: "bash",
      label: "build",
      startedAt: 1_000,
      origin: "background",
      finishedAt: 1_000,
      status: "failed",
      cause: "producer",
      producerReported: true,
      detail: "Command exited with code 1",
    },
  ]);

  // The first settlement wins: a repeated settle neither changes nor records again.
  registry.settle(jobId, "completed", "late");
  assert.equal(journal.settlements.length, 1);
});

test("the recorded cause maps producer, kill and teardown", async () => {
  const journal = recordingJournal();
  const registry = new JobRegistry(() => 1_000, "test");
  registry.attachJournal(journal.journal);

  const produced = backgroundJob(registry, "produced");
  registry.settle(produced, "completed", undefined, 0);
  const killed = backgroundJob(registry, "killed");
  registry.kill(killed, "conv", "not needed", "model");
  registry.settle(killed, "killed", "Command aborted");
  const torn = backgroundJob(registry, "torn");
  await registry.close();

  const factOf = (jobId: string) => journal.settlements.find((entry) => entry.jobId === jobId);
  assert.equal(factOf(produced)?.cause, "producer");
  assert.equal(factOf(produced)?.producerReported, true);
  // A kill request is recorded as the cause, and a stopped producer never reported.
  assert.equal(factOf(killed)?.cause, "kill");
  assert.equal(factOf(killed)?.producerReported, false);
  assert.equal(factOf(killed)?.detail, "Command aborted; not needed");
  // Host teardown is its own cause, even though the terminal status is `killed`.
  assert.equal(factOf(torn)?.cause, "teardown");
  assert.equal(factOf(torn)?.producerReported, false);
  assert.equal(factOf(torn)?.status, "killed");
});

test("a thrown producer is recorded as not having reported an outcome", async () => {
  const journal = recordingJournal();
  const registry = new JobRegistry(() => 1_000, "test");
  registry.attachJournal(journal.journal);
  const tool = withJobTracking(
    commandTool(async () => {
      throw new Error("spawn failed");
    }),
    registry,
    trackingOptions(),
  );

  await tool.execute(
    { command: "boom", run_in_background: true } as never,
    toolApi("conv"),
    NO_CALL_CONTEXT,
  );
  await waitUntil(() => journal.settlements.length === 1, "the settlement record");
  const [entry] = journal.settlements;
  assert.equal(entry?.status, "failed");
  assert.equal(entry?.cause, "producer");
  assert.equal(entry?.producerReported, false);
  assert.equal(entry?.detail, "spawn failed");
});

test("a throwing journal is contained and reported, never failing the job", () => {
  const reported: unknown[] = [];
  const registry = new JobRegistry(() => 1_000, "test");
  registry.attachJournal(
    {
      registered() {
        throw new Error("registration write failed");
      },
      settled() {
        throw new Error("settlement write failed");
      },
    },
    (error) => reported.push(error),
  );

  assert.doesNotThrow(() =>
    registry.register({ sessionId: "conv", kind: "bash", label: "build", origin: "background" }),
  );
  const [job] = registry.list("conv");
  assert.ok(job);
  const events: SettledJobEvent[] = [];
  registry.watchSettled((event) => events.push(event));
  // The failed record is reported, and the settlement still reaches its subscribers.
  assert.doesNotThrow(() => registry.settle(job.id, "completed", undefined, 0));
  assert.equal(events.length, 1);
  assert.equal(reported.length, 2);
  assert.match(String(reported[0]), /registration write failed/);
  assert.match(String(reported[1]), /settlement write failed/);

  // A reporter that throws does not turn a recording failure into a job failure either.
  registry.attachJournal(
    {
      registered() {
        throw new Error("again");
      },
      settled() {},
    },
    () => {
      throw new Error("reporter failed");
    },
  );
  assert.doesNotThrow(() =>
    registry.register({ sessionId: "conv", kind: "bash", label: "next", origin: "background" }),
  );
});

test("the attachJournal disposer detaches exactly its journal", () => {
  const registry = new JobRegistry(() => 1_000, "test");
  const first = recordingJournal();
  const second = recordingJournal();
  const detachFirst = registry.attachJournal(first.journal);
  const detachSecond = registry.attachJournal(second.journal);

  // The first disposer is stale: the second journal is the attached one.
  detachFirst();
  detachFirst();
  const jobId = backgroundJob(registry);
  assert.equal(first.registrations.length, 0);
  assert.equal(second.registrations.length, 1);
  registry.settle(jobId, "completed", undefined, 0);
  assert.equal(second.settlements.length, 1);

  // Detaching the current journal stops recording; a repeated detach is a no-op.
  detachSecond();
  detachSecond();
  backgroundJob(registry, "after detach");
  assert.equal(second.registrations.length, 1);

  // A fresh attach records again.
  const third = recordingJournal();
  registry.attachJournal(third.journal);
  backgroundJob(registry, "reattached");
  assert.equal(third.registrations.length, 1);
});

test("the settlement record precedes the settlement announcement", () => {
  const order: string[] = [];
  const registry = new JobRegistry(() => 1_000, "test");
  registry.attachJournal(recordingJournal(order).journal);
  registry.watchSettled(() => order.push("announced"));
  const jobId = backgroundJob(registry);

  registry.settle(jobId, "completed", undefined, 0);
  // A subscriber never observes a settlement the session log cannot account for.
  assert.deepEqual(order, ["registered", "settled", "announced"]);
});

for (const createTool of [createBashTool, createPowerShellTool]) {
  for (const exitCode of [0, 1]) {
    test(`stock ${createTool().name} exits ${exitCode} without parking`, async () => {
      const registry = new JobRegistry();
      const journal = recordingJournal();
      const detach = registry.attachJournal(journal.journal);
      const api = {
        ...toolApi("conv"),
        env: {
          cwd: "/workspace",
          exec: async () => ({ ok: true, value: { exitCode } }),
        },
      } as unknown as ToolExecutionApi;
      try {
        const tool = withJobTracking(createTool(), registry, trackingOptions());
        const result = await tool.execute({ command: "exit" } as never, api, NO_CALL_CONTEXT);
        assert.equal("sleep" in result, false);
        assert.equal("wait" in result, false);
        assert.equal(result.isError === true, exitCode !== 0);
        assert.equal(journal.settlements[0]?.status, exitCode === 0 ? "completed" : "failed");
        assert.equal(journal.settlements[0]?.producerReported, true);
      } finally {
        detach();
        await registry.close();
      }
    });
  }
}

for (const parkKind of ["sleep", "wait"] as const) {
  for (const source of ["model", "teardown"] as const) {
    test(`a ${source} kill preceding ${parkKind} retains kill settlement precedence`, async () => {
      const registry = new JobRegistry();
      const journal = recordingJournal();
      const detach = registry.attachJournal(journal.journal);
      const held = new AbortController();
      let cancelCount = 0;
      let finish!: () => void;
      const ready = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const tool = withJobTracking(
        commandTool(async () => {
          await ready;
          return parkKind === "sleep"
            ? { kind: "sleep" }
            : { kind: "wait", on: [], policy: "allSettled" };
        }),
        registry,
        trackingOptions({
          hold: () => ({
            context: { abortSignal: held.signal } as never,
            cancel(reason) {
              cancelCount += 1;
              held.abort(reason);
            },
          }),
        }),
      );
      try {
        await tool.execute(
          { command: "park after kill", run_in_background: true } as never,
          toolApi("conv"),
          NO_CALL_CONTEXT,
        );
        const [job] = registry.list("conv");
        assert.ok(job);
        const disposal = source === "teardown" ? registry.disposeSession("conv") : undefined;
        if (source === "model") registry.kill(job.id, "conv", "stop it", source);
        finish();
        await waitUntil(() => journal.settlements.length === 1, "killed unsupported park");
        await disposal;
        assert.equal(journal.settlements[0]?.status, "killed");
        assert.equal(journal.settlements[0]?.cause, source === "teardown" ? "teardown" : "kill");
        assert.equal(journal.settlements[0]?.producerReported, false);
        assert.match(
          journal.settlements[0]?.detail ?? "",
          /parked shell producers are unsupported/,
        );
        assert.equal(held.signal.aborted, true);
        assert.equal(cancelCount, 2);
      } finally {
        finish();
        detach();
        await registry.close();
      }
    });
  }

  for (const origin of ["foreground", "background", "promoted"] as const) {
    test(`unexpected ${parkKind} fails a ${origin} producer without a terminal success`, async () => {
      const journal = recordingJournal();
      const registry = new JobRegistry();
      const detach = registry.attachJournal(journal.journal);
      const call = new AbortController();
      const held = new AbortController();
      const cancellations: unknown[] = [];
      let producerCancels = 0;
      let finish!: () => void;
      const ready = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const producer = commandTool(async () => {
        assert.equal(getEventListeners(call.signal, "abort").length, 1);
        if (origin === "promoted") await ready;
        return parkKind === "sleep"
          ? { kind: "sleep" }
          : { kind: "wait", on: [], policy: "allSettled" };
      });
      producer.cancel = async () => {
        producerCancels += 1;
      };
      const tool = withJobTracking(
        producer,
        registry,
        trackingOptions({
          foregroundWaitMs: 1,
          hold: () => ({
            context: { abortSignal: held.signal } as never,
            cancel(reason) {
              cancellations.push(reason);
              held.abort(reason);
            },
          }),
        }),
      );
      const keepAlive = setTimeout(() => {}, 5_000);
      try {
        const execution = tool.execute(
          { command: "unsupported park", run_in_background: origin === "background" } as never,
          toolApi("conv"),
          { abortSignal: call.signal } as never,
        );
        if (origin === "foreground") {
          await assert.rejects(execution, (error: unknown) => {
            assert.ok(error instanceof JobError);
            assert.equal(error.code, "JOB_TOOL_PARK_UNSUPPORTED");
            assert.match(error.message, /bash\/execute/);
            return true;
          });
        } else {
          const handoff = await execution;
          assert.equal((handoff.structuredOutput as Record<string, unknown>)["kind"], origin);
          finish();
        }
        await waitUntil(() => journal.settlements.length === 1, "unsupported park settlement");
        const [entry] = journal.settlements;
        assert.equal(entry?.origin, origin);
        assert.equal(entry?.status, "failed");
        assert.equal(entry?.cause, "producer");
        assert.equal(entry?.producerReported, false);
        assert.match(entry?.detail ?? "", /bash\/execute: parked shell producers are unsupported/);
        assert.equal(held.signal.aborted, true);
        assert.ok(held.signal.reason instanceof JobError);
        assert.equal(held.signal.reason.code, "JOB_TOOL_PARK_UNSUPPORTED");
        assert.equal(cancellations.length, 1);
        assert.equal(producerCancels, 0);
        assert.equal(getEventListeners(call.signal, "abort").length, 0);
        call.abort(new Error("late call abort"));
        assert.equal(cancellations.length, 1);
        if (origin === "foreground") {
          assert.deepEqual(registry.list("conv"), []);
        } else {
          assert.ok(entry);
          const read = registry.read(entry.jobId, "conv");
          assert.equal(read.job.status, "failed");
          assert.match(read.result ?? "", /parked shell producers are unsupported/);
          assert.equal(registry.read(entry.jobId, "conv").result, undefined);
          assert.equal(registry.kill(entry.jobId, "conv", undefined), "already-finished");
          assert.equal(cancellations.length, 1);
        }
      } finally {
        clearTimeout(keepAlive);
        finish();
        detach();
        await registry.close();
      }
    });
  }
}
