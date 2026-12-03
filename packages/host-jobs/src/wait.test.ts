import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolExecutionApi, ToolExecutionResult, ToolPark } from "@earendil-works/pi-durable";
import { createJobOutput } from "./consumer.js";
import type { CopyJson, JobWaitResult, SettledJobEvent } from "./definition.js";
import { JobError } from "./definition.js";
import { JobRegistry } from "./registry.js";

/**
 * J1: the bounded `job_output` wait. A settlement releases a registered wait first and
 * reports it `awaited`; a timeout or a user-input release leaves the waiter set, so a
 * later settlement is not awaited. The display merges upstream's `user steered` detail only
 * while the job is still live.
 */

/** The app passes Chord's copyJson; the test copies the JSON clone it performs. */
const testCopyJson: CopyJson = (value) => JSON.parse(JSON.stringify(value));

/** The call context a tool call receives from the harness in these tests. */
const NO_CALL_CONTEXT = { abortSignal: undefined } as never;

/** The api a tool call reads through when no harness is installed. */
function toolApi(sessionId: string): ToolExecutionApi {
  return {
    conversationId: sessionId,
    callId: "call-1",
    output() {},
    retainedOutput: () => ({ text: "", truncated: false }),
    diagnostic() {},
  } as unknown as ToolExecutionApi;
}

/**
 * Keep the event loop open while a test awaits the wait's own timeout.
 *
 * `JobRegistry.wait` arms its bound timer unref'd on purpose: a pending wait must not keep
 * the host process alive. Under `node:test` on the declared Node floor nothing else holds the
 * loop, so the timer never fires and the runner cancels the pending test ("Promise resolution is
 * still pending but the event loop has already resolved"). A ref'd timer for the duration of the
 * wait stands in for the live server's socket; a wait released synchronously (settlement, user
 * input, abort, a settled job) needs no hold. The same pattern as `jobs.test.ts`'s
 * `holdEventLoop` and `host-workspace`'s deadline test.
 */
function holdEventLoop(): () => void {
  const timer = setTimeout(() => {}, 5_000);
  return () => clearTimeout(timer);
}

/** Await one wait that must resolve on its own bound timer, with the loop held meanwhile. */
function awaitBoundedWait<T>(run: () => Promise<T>): Promise<T> {
  const release = holdEventLoop();
  return run().finally(release);
}

/** One tool result's text blocks, joined. */
function resultText(result: ToolExecutionResult | ToolPark): string {
  assert.ok(result.kind === undefined, "expected a terminal result");
  return (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

function outputTool(
  registry: JobRegistry,
  limits?: { waitTimeoutMs: number; maxWaitTimeoutMs: number },
) {
  return createJobOutput(registry, testCopyJson, limits === undefined ? undefined : () => limits);
}

function backgroundJob(registry: JobRegistry, sessionId = "conv"): string {
  return registry.register({
    sessionId,
    kind: "bash",
    label: "build",
    origin: "background",
  }).id;
}

test("a settlement releases a live wait and the event reports it awaited", async () => {
  const registry = new JobRegistry();
  const events: SettledJobEvent[] = [];
  registry.watchSettled((event) => events.push(event));
  const id = backgroundJob(registry);

  const waiting: Promise<JobWaitResult> = registry.wait(id, "conv", 60_000);
  registry.settle(id, "completed", "Command exited with code 0", 0);
  const result = await waiting;
  assert.equal(result.job.status, "completed");
  assert.equal(result.releasedBy, undefined);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.awaited, true);
});

test("a timed-out wait leaves the job running and a later settlement is not awaited", async () => {
  const registry = new JobRegistry();
  const events: SettledJobEvent[] = [];
  registry.watchSettled((event) => events.push(event));
  const id = backgroundJob(registry);

  const result = await awaitBoundedWait(() => registry.wait(id, "conv", 5));
  assert.equal(result.job.status, "running");
  assert.equal(result.releasedBy, undefined);
  assert.equal(events.length, 0);

  registry.settle(id, "completed", undefined, 0);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.awaited, false);
});

test("user input releases the session's wait with the user-steered marker; a later settlement is not awaited", async () => {
  const registry = new JobRegistry();
  const events: SettledJobEvent[] = [];
  registry.watchSettled((event) => events.push(event));
  const id = backgroundJob(registry);

  const waiting = registry.wait(id, "conv", 60_000);
  registry.notifyUserInput("conv");
  const result = await waiting;
  assert.equal(result.job.status, "running");
  assert.equal(result.releasedBy, "user steered");
  assert.equal(events.length, 0);

  registry.settle(id, "completed", undefined, 0);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.awaited, false);
});

test("user input for one session never releases another session's wait", async () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry, "conv-a");
  const waiting = registry.wait(id, "conv-a", 60_000);
  registry.notifyUserInput("conv-b");
  // No release yet: settlement is what ends this wait.
  registry.settle(id, "completed", undefined, 0);
  const result = await waiting;
  assert.equal(result.job.status, "completed");
  assert.equal(result.releasedBy, undefined);
});

test("a wait on a settled job resolves at once, and aborting rejects with a typed code", async () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  registry.settle(id, "completed", undefined, 0);
  const settled = await registry.wait(id, "conv", 60_000);
  assert.equal(settled.job.status, "completed");

  const live = backgroundJob(registry);
  const controller = new AbortController();
  const waiting = registry.wait(live, "conv", 60_000, controller.signal);
  controller.abort();
  await assert.rejects(
    () => waiting,
    (error: unknown) =>
      error instanceof JobError &&
      error.code === "JOB_WAIT_ABORTED" &&
      /wait aborted/.test(error.message),
  );
});

test("an invalid timeout and an unknown or foreign id are typed refusals", async () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  for (const timeoutMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assert.rejects(
      () => registry.wait(id, "conv", timeoutMs),
      (error: unknown) =>
        error instanceof JobError &&
        error.code === "JOB_INVALID_TIMEOUT" &&
        error.message.includes("invalid wait timeout"),
      String(timeoutMs),
    );
  }
  await assert.rejects(
    () => registry.wait("job-missing", "conv", 5),
    (error: unknown) => error instanceof JobError && error.code === "JOB_NOT_FOUND",
  );
  await assert.rejects(
    () => registry.wait(id, "other", 5),
    (error: unknown) => error instanceof JobError && error.code === "JOB_NOT_FOUND",
  );
});

test("job_output wait:true resolves at settlement and carries the terminal result", async () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  registry.appendOutput(id, "hello\n");
  const tool = outputTool(registry, { waitTimeoutMs: 60_000, maxWaitTimeoutMs: 600_000 });
  const call = tool.execute({ id, wait: true }, toolApi("conv"), NO_CALL_CONTEXT);
  // The wait is registered synchronously before execute yields to the timer; settle next.
  await new Promise((resolve) => setImmediate(resolve));
  registry.settle(id, "completed", "Command exited with code 0", 0);
  const result = await call;
  const text = resultText(result);
  assert.equal(
    text,
    "[job " + id + " completed exit=0 lossy=false bytes=6] Command exited with code 0\nhello\n",
  );
  // The page's job card reads the same terminal result from the committed details;
  // there is no root `exitCode` field in this producer's shape.
  const details = result.details as Record<string, unknown>;
  assert.equal(details["result"], "Command exited with code 0");
  assert.equal(details["detail"], "Command exited with code 0");
  assert.equal("exitCode" in details, false);
});

test("job_output wait:true without timeout_ms uses the configured default", async () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  const tool = outputTool(registry, { waitTimeoutMs: 5, maxWaitTimeoutMs: 600_000 });
  const started = Date.now();
  const result = await awaitBoundedWait(() =>
    tool.execute({ id, wait: true }, toolApi("conv"), NO_CALL_CONTEXT),
  );
  const elapsed = Date.now() - started;
  assert.equal(
    resultText(result).startsWith("[job " + id + " running exit=- lossy=false bytes=0]"),
    true,
  );
  assert.equal(elapsed < 2_000, true, "the configured default bounds the wait: " + elapsed + "ms");
});

test("job_output clamps a larger timeout_ms to the configured cap", async () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  const tool = outputTool(registry, { waitTimeoutMs: 600_000, maxWaitTimeoutMs: 5 });
  const started = Date.now();
  const result = await awaitBoundedWait(() =>
    tool.execute({ id, wait: true, timeout_ms: 600_000 }, toolApi("conv"), NO_CALL_CONTEXT),
  );
  const elapsed = Date.now() - started;
  assert.equal(
    resultText(result).startsWith("[job " + id + " running exit=- lossy=false bytes=0]"),
    true,
  );
  assert.equal(elapsed < 2_000, true, "the cap bounds the wait: " + elapsed + "ms");
});

test("job_output reports user input as the user-steered detail beside the unchanged status", async () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  const tool = outputTool(registry, { waitTimeoutMs: 60_000, maxWaitTimeoutMs: 600_000 });
  const call = tool.execute({ id, wait: true }, toolApi("conv"), NO_CALL_CONTEXT);
  await new Promise((resolve) => setImmediate(resolve));
  registry.notifyUserInput("conv");
  const result = await call;
  assert.equal(
    resultText(result),
    "[job " + id + " running exit=- lossy=false bytes=0] user steered",
  );
  const details = result.details as Record<string, unknown>;
  assert.equal(details["detail"], "user steered");
  assert.equal(details["status"], "running");
});

test("job_output keeps an existing live detail and appends the marker", async () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  // A stop request records the live detail before the wait is released.
  registry.kill(id, "conv", "not needed any more");
  const tool = outputTool(registry, { waitTimeoutMs: 60_000, maxWaitTimeoutMs: 600_000 });
  const call = tool.execute({ id, wait: true }, toolApi("conv"), NO_CALL_CONTEXT);
  await new Promise((resolve) => setImmediate(resolve));
  registry.notifyUserInput("conv");
  const details = (await call).details as Record<string, unknown>;
  assert.equal(details["detail"], "stop requested: not needed any more; user steered");
});

test("job_output reports an invalid timeout as a typed error result", async () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  const tool = outputTool(registry);
  const result = await tool.execute(
    { id, wait: true, timeout_ms: -5 },
    toolApi("conv"),
    NO_CALL_CONTEXT,
  );
  assert.equal(result.isError, true);
  assert.match(resultText(result), /invalid wait timeout/);
  assert.equal((result.details as Record<string, unknown>)["code"], "JOB_INVALID_TIMEOUT");
  // The refused call consumed nothing: the job is still readable.
  assert.equal(registry.read(id, "conv").offset, 0);
});

test("job_output without wait returns at once and reports an unknown id as JOB_NOT_FOUND", async () => {
  const registry = new JobRegistry();
  const tool = outputTool(registry);
  backgroundJob(registry);
  const started = Date.now();
  const result = await tool.execute({ id: "job-missing" }, toolApi("conv"), NO_CALL_CONTEXT);
  assert.equal(result.isError, true);
  assert.equal((result.details as Record<string, unknown>)["code"], "JOB_NOT_FOUND");
  assert.equal(Date.now() - started < 1_000, true);
});
