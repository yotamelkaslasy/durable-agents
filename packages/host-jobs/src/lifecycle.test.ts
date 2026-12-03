import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolPark,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import {
  JOB_MAX_CONCURRENT_PER_SESSION,
  JOB_OUTPUT_RETAIN_BYTES,
  JOB_SETTLED_RETAIN_BYTES,
} from "./constants.js";
import { createJobOutput } from "./consumer.js";
import type { CopyJson, SettledJobEvent } from "./definition.js";
import { JobError } from "./definition.js";
import { JobRegistry } from "./registry.js";
import { withJobTracking } from "./tracking.js";

/**
 * J4: the non-durable lifecycle gaps. Admission is a per-session cap with the
 * reference's refusal; settlement keeps every byte the model cursor has not consumed;
 * an oversized chunk keeps its UTF-8-safe tail; a killed settlement merges the recorded
 * reason; session disposal cancels as teardown, awaits settlement and drops the records.
 */

const testCopyJson: CopyJson = (value) => JSON.parse(JSON.stringify(value));
const NO_CALL_CONTEXT = { abortSignal: undefined } as never;

/**
 * The retained window these tests assert: the coordinate read from 0, joined back
 * into text, plus the dropped-head flag the page renders. Offsets are not part of
 * the assertion here; the coordinates suite owns them.
 */
function retainedWindow(
  registry: JobRegistry,
  id: string,
  sessionId?: string,
): { readonly text: string; readonly lossy: boolean } {
  const read = registry.readAt(id, 0, sessionId);
  return { text: read.chunks.map((chunk) => chunk.text).join(""), lossy: read.lossy };
}

function resultText(result: ToolExecutionResult | ToolPark): string {
  assert.ok(result.kind === undefined, "expected a terminal result");
  return (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

function registryApi(sessionId: string): ToolExecutionApi {
  return {
    conversationId: sessionId,
    callId: "call-1",
    env: { cwd: "/workspace" },
    output() {},
    retainedOutput: () => ({ text: "", truncated: false }),
    diagnostic() {},
  } as unknown as ToolExecutionApi;
}

function commandTool(execute: () => Promise<ToolExecutionResult>): ToolRegistration {
  return {
    name: "bash",
    description: "bash command",
    parameters: { type: "object", properties: {} },
    execute,
  } as unknown as ToolRegistration;
}

function backgroundJob(registry: JobRegistry, sessionId = "conv"): string {
  return registry.register({
    sessionId,
    kind: "bash",
    label: "build",
    origin: "background",
  }).id;
}

test("a session admits ten running+stopping jobs and refuses the eleventh with the reference's message", () => {
  const registry = new JobRegistry();
  const ids: string[] = [];
  for (let index = 0; index < JOB_MAX_CONCURRENT_PER_SESSION; index += 1) {
    ids.push(backgroundJob(registry));
  }
  for (const id of ids.slice(0, 2)) registry.kill(id, "conv", "stop");
  assert.throws(
    () =>
      registry.register({ sessionId: "conv", kind: "bash", label: "late", origin: "background" }),
    (error: unknown) =>
      error instanceof JobError &&
      error.code === "JOB_LIMIT_REACHED" &&
      error.message ===
        `background job limit reached for this session (limit: ${JOB_MAX_CONCURRENT_PER_SESSION}); use job_kill to stop an unneeded job, wait for it to finish, then retry`,
  );

  // A settlement releases capacity; another session has its own bucket.
  registry.settle(ids[2] ?? "", "completed", undefined, 0);
  assert.doesNotThrow(() =>
    registry.register({ sessionId: "conv", kind: "bash", label: "next", origin: "background" }),
  );
  assert.doesNotThrow(() =>
    registry.register({ sessionId: "other", kind: "bash", label: "own", origin: "background" }),
  );
});

test("the command wrapper surfaces the admission refusal as a tool error, not a throw", async () => {
  const registry = new JobRegistry();
  for (let index = 0; index < JOB_MAX_CONCURRENT_PER_SESSION; index += 1) backgroundJob(registry);
  const tool = withJobTracking(
    commandTool(
      async () =>
        ({
          output: [{ type: "text", text: "ok" }],
          structuredOutput: { output: "ok", truncated: false, exitCode: 0 },
        }) as ToolExecutionResult,
    ),
    registry,
    { hold: () => ({ context: NO_CALL_CONTEXT, cancel() {} }), copyJson: testCopyJson },
  );
  const result = await tool.execute(
    { command: "echo hi" } as never,
    registryApi("conv"),
    NO_CALL_CONTEXT,
  );
  assert.equal(result.isError, true);
  assert.match(resultText(result), /background job limit reached for this session \(limit: 10\)/);
  const details = result.details as Record<string, unknown>;
  assert.equal(details["code"], "JOB_LIMIT_REACHED");
  // Nothing was registered: the refusal is not a partial admission.
  assert.equal(registry.list("conv").length, JOB_MAX_CONCURRENT_PER_SESSION);
});

test("settlement keeps the model-unread window and the terminal read trims to the settled cap", () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  registry.appendOutput(id, "x".repeat(100_000));
  registry.settle(id, "completed", "Command exited with code 0", 0);

  // The model never read: settlement keeps every byte, not just the settled cap.
  assert.equal(Buffer.byteLength(retainedWindow(registry, id, "conv").text, "utf8"), 100_000);
  const read = registry.read(id, "conv");
  assert.equal(Buffer.byteLength(read.text, "utf8"), 100_000);
  assert.equal(read.lossy, false);
  assert.equal(read.result, "Command exited with code 0");

  // The terminal read is the point the settled stream drops to the settled cap.
  const after = retainedWindow(registry, id, "conv");
  assert.equal(Buffer.byteLength(after.text, "utf8"), JOB_SETTLED_RETAIN_BYTES);
  assert.equal(after.lossy, true);
});

test("a settled trim never drops the bytes the model cursor has not consumed", () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  registry.appendOutput(id, "head\n");
  registry.read(id, "conv");
  registry.appendOutput(id, "x".repeat(200_000));
  registry.settle(id, "completed", undefined, 0);

  const read = registry.read(id, "conv");
  assert.equal(read.text, "x".repeat(200_000));
  assert.equal(read.lossy, false);
});

test("an oversized single chunk keeps its UTF-8-safe tail", () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  // One byte over the cap, and the byte cut lands inside the first two-byte code point.
  registry.appendOutput(id, "é".repeat(131_072) + "x");

  const retained = retainedWindow(registry, id, "conv");
  assert.equal(Buffer.byteLength(retained.text, "utf8"), JOB_OUTPUT_RETAIN_BYTES - 1);
  assert.equal(retained.text.includes("\uFFFD"), false);
  assert.equal(retained.text.endsWith("x"), true);
  assert.equal(retained.lossy, true);

  const read = registry.read(id, "conv");
  assert.equal(read.lossy, true);
  assert.equal(read.text, retained.text);
});

test("a killed settlement merges the recorded reason after the producer's detail", () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  registry.kill(id, "conv", "not needed any more");
  registry.settle(id, "killed", "Command aborted");
  assert.equal(registry.get(id, "conv").detail, "Command aborted; not needed any more");
  assert.equal(registry.read(id, "conv").result, "Command aborted; not needed any more");
});

test("a killed settlement with no producer detail reports the reason alone", () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  registry.kill(id, "conv", "user stopped it");
  registry.settle(id, "killed", undefined);
  assert.equal(registry.get(id, "conv").detail, "user stopped it");
  assert.equal(registry.read(id, "conv").result, "user stopped it");
});

test("a job that outran its kill keeps the producer's detail alone", () => {
  const registry = new JobRegistry();
  const id = backgroundJob(registry);
  registry.kill(id, "conv", "too late");
  registry.settle(id, "completed", "Command exited with code 0");
  assert.equal(registry.get(id, "conv").detail, "Command exited with code 0");
});

test("disposeSession cancels as teardown, awaits settlement, and drops only that session", async () => {
  const registry = new JobRegistry();
  const events: SettledJobEvent[] = [];
  registry.watchSettled((event) => events.push(event));
  const id = backgroundJob(registry);
  const job = registry.get(id, "conv");
  let settleNow: (() => void) | undefined;
  job.onKill(() => {
    settleNow = () => registry.settle(id, "killed", "Command aborted");
  });
  backgroundJob(registry, "other");

  let disposed = false;
  const disposal = registry.disposeSession("conv").then(() => {
    disposed = true;
  });
  // Cancel requested as teardown, and the live row states the request.
  assert.equal(job.killSource, "teardown");
  assert.equal(job.status, "stopping");
  assert.equal(job.detail, "stop requested: session disposed");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(disposed, false, "disposal awaits settlement");

  assert.ok(settleNow !== undefined);
  settleNow();
  await disposal;
  assert.deepEqual(registry.list("conv"), []);
  assert.equal(registry.list("other").length, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.killSource, "teardown");
  assert.equal(events[0]?.awaited, false);
  assert.equal(events[0]?.job.detail, "Command aborted; session disposed");

  // Idempotent and a no-op for a session with nothing to dispose.
  await registry.disposeSession("conv");
  await registry.disposeSession("unknown");
});

test("a throwing cancel force-fails only that record and still resolves disposal", async () => {
  const registry = new JobRegistry();
  const events: SettledJobEvent[] = [];
  registry.watchSettled((event) => events.push(event));
  const id = backgroundJob(registry);
  registry.get(id, "conv").onKill(() => {
    throw new Error("cancel exploded");
  });
  await registry.disposeSession("conv");
  // The record is gone: a forced settlement was still recorded and announced.
  assert.deepEqual(registry.list("conv"), []);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.killSource, "teardown");
  assert.match(
    events[0]?.job.detail ?? "",
    /cancel threw during session disposal: cancel exploded/,
  );
});

test("a released wait still delivers the terminal result and merged detail afterwards", async () => {
  const registry = new JobRegistry(() => 1_000, "t");
  const events: SettledJobEvent[] = [];
  registry.watchSettled((event) => events.push(event));
  const id = backgroundJob(registry);
  registry.appendOutput(id, "output-1\n");

  const waiting = registry.wait(id, "conv", 60_000);
  registry.notifyUserInput("conv");
  const waited = await waiting;
  assert.equal(waited.releasedBy, "user steered");

  // The input ended the wait, so the kill settlement is not awaited.
  registry.kill(id, "conv", "stop it", "model");
  registry.settle(id, "killed", "Command aborted");
  assert.equal(events.length, 1);
  assert.equal(events[0]?.awaited, false);

  // The released read consumed nothing: the terminal read still gets the output and the
  // merged result exactly once.
  const read = registry.read(id, "conv");
  assert.equal(read.text, "output-1\n");
  assert.equal(read.result, "Command aborted; stop it");
  assert.equal(registry.read(id, "conv").result, undefined);
});

test("job_output after a released wait reads the merged result against the trimmed ring", async () => {
  const registry = new JobRegistry(() => 1_000, "t");
  const id = backgroundJob(registry);
  registry.appendOutput(id, "x".repeat(100_000));
  const tool = createJobOutput(registry, testCopyJson, () => ({
    waitTimeoutMs: 60_000,
    maxWaitTimeoutMs: 600_000,
  }));

  const first = tool.execute({ id, wait: true }, registryApi("conv"), NO_CALL_CONTEXT);
  await new Promise((resolve) => setImmediate(resolve));
  registry.notifyUserInput("conv");
  const firstResult = await first;
  // The released detail rides the frame's tail; the output follows on its own line.
  assert.equal(
    resultText(firstResult).startsWith(
      `[job ${id} running exit=- lossy=false bytes=100000] user steered\n`,
    ),
    true,
  );
  assert.equal((firstResult.details as Record<string, unknown>)["offset"], 100_000);

  registry.kill(id, "conv", "stop it", "model");
  registry.settle(id, "killed", "Command aborted");
  const second = await tool.execute({ id }, registryApi("conv"), NO_CALL_CONTEXT);
  // Nothing new was written, but the terminal result is handed out exactly once and the
  // merged detail rides the frame and the structured value.
  assert.equal(
    resultText(second),
    `[job ${id} killed exit=- lossy=false bytes=100000] Command aborted; stop it`,
  );
  assert.equal((second.details as Record<string, unknown>)["detail"], "Command aborted; stop it");
});
