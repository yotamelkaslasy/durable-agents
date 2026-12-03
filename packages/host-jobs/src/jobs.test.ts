import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolPark,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { Type, type TObject } from "typebox";
import { Value } from "typebox/value";
import { JOB_OUTPUT_RETAIN_BYTES, JOB_SETTLED_KEEP_PER_CONVERSATION } from "./constants.js";
import { createJobKill, createJobList, createJobOutput } from "./consumer.js";
import type { CopyJson, JobRecord } from "./definition.js";
import { JobRegistry } from "./registry.js";
import { withJobTracking, type JobHold, type JobTrackingOptions } from "./tracking.js";
import { jobViews } from "./view.js";

/** A job id names the process epoch first, so two processes cannot share a namespace. */
const JOB_ID_PATTERN = /^job-[0-9a-f]{8}-\d+$/;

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

test("origin decides retention: foreground rows are removed, background and promoted rows kept", () => {
  const registry = new JobRegistry();
  const foreground = registry.register({
    sessionId: "conv",
    kind: "shell",
    label: "foreground",
    origin: "foreground",
  });
  assert.equal(jobViews(registry, "conv")[0]?.origin, "foreground");
  registry.settle(foreground.id, "completed", "Command exited with code 0", 0);
  assert.deepEqual(jobViews(registry, "conv"), []);

  const background = registry.register({
    sessionId: "conv",
    kind: "shell",
    label: "background",
    origin: "background",
  });
  registry.settle(background.id, "completed", "Command exited with code 0", 0);
  const promoted = registry.register({
    sessionId: "conv",
    kind: "shell",
    label: "promoted",
    origin: "foreground",
  });
  assert.equal(registry.promote(promoted.id)?.origin, "promoted");
  registry.settle(promoted.id, "completed", "Command exited with code 0", 0);
  assert.deepEqual(
    jobViews(registry, "conv").map((job) => [job.label, job.origin]),
    [
      ["background", "background"],
      ["promoted", "promoted"],
    ],
  );
});

test("the registry kills a live job once, is owner-fenced, and reports a dropped prefix as lossy", () => {
  const registry = new JobRegistry();
  let cancelled = 0;
  const job = registry.register({
    sessionId: "1",
    kind: "shell",
    label: "sleep 60",
    origin: "background",
  });
  job.onKill(() => {
    cancelled += 1;
  });
  assert.match(job.id, JOB_ID_PATTERN);

  assert.throws(() => registry.get(job.id, "2"), new RegExp("No such job: " + job.id));
  assert.equal(registry.kill(job.id, "1", "stop it"), "requested");
  assert.equal(cancelled, 1);
  assert.equal(job.status, "stopping");
  // A repeated kill is safe: no second cancel, and still a request.
  assert.equal(registry.kill(job.id, "1", undefined), "requested");
  assert.equal(cancelled, 1);

  registry.appendOutput(job.id, "first 200 KB");
  // The model already consumed the first chunk, so a later head loss is observable.
  registry.read(job.id, "1");
  registry.appendOutput(job.id, "x".repeat(200_000));
  registry.appendOutput(job.id, "y".repeat(200_000));
  // A killed settlement merges the recorded reason into the producer's detail.
  registry.settle(job.id, "killed", "Command aborted");
  assert.equal(job.status, "killed");
  assert.equal(job.detail, "Command aborted; stop it");

  // A retained background row keeps the settled ring and the one-shot terminal result.
  const read = registry.read(job.id, "1");
  assert.equal(read.lossy, true);
  assert.equal(read.text.length > 0, true);
  assert.equal(read.text.includes("first 200 KB"), false);
  assert.equal(read.result, "Command aborted; stop it");
  assert.equal(registry.read(job.id, "1").result, undefined);
  assert.equal(registry.kill(job.id, "1", undefined), "already-finished");
});

test("the browser's retained read never consumes the model's job_output cursor and is owner-fenced", () => {
  const registry = new JobRegistry();
  const job = registry.register({
    sessionId: "1",
    kind: "shell",
    label: "noisy build",
    origin: "background",
  });
  registry.appendOutput(job.id, "first line\n");
  registry.appendOutput(job.id, "second line\n");

  const first = retainedWindow(registry, job.id, "1");
  assert.deepEqual(first, { text: "first line\nsecond line\n", lossy: false });
  // A second page read returns the same window: the browser read owns no cursor.
  assert.deepEqual(retainedWindow(registry, job.id, "1"), first);

  // The model's consuming read still gets everything since its own last read; the
  // page reads in between did not advance it.
  const modelRead = registry.read(job.id, "1");
  assert.equal(modelRead.text, "first line\nsecond line\n");
  assert.equal(modelRead.lossy, false);
  assert.equal(retainedWindow(registry, job.id, "1").text, "first line\nsecond line\n");

  // Once the ring trims, the page's read states the loss instead of pretending the
  // dropped bytes existed, and it still returns the retained window.
  registry.appendOutput(job.id, "x".repeat(300_000));
  const lossy = retainedWindow(registry, job.id, "1");
  assert.equal(lossy.lossy, true);
  assert.equal(lossy.text.length > 0, true);
  assert.equal(lossy.text.startsWith("first line"), false);

  // The same owner fence as every other registry read.
  assert.throws(() => retainedWindow(registry, job.id, "2"), new RegExp("No such job: " + job.id));
});

test("two registries never share their first id and the id names the process epoch", () => {
  const first = new JobRegistry();
  const second = new JobRegistry();
  const one = first.register({
    sessionId: "1",
    kind: "shell",
    label: "first",
    origin: "foreground",
  });
  const two = second.register({
    sessionId: "1",
    kind: "shell",
    label: "second",
    origin: "foreground",
  });
  assert.match(one.id, /^job-[0-9a-f]{8}-1$/);
  assert.match(two.id, /^job-[0-9a-f]{8}-1$/);
  // A fresh process starts its counter at 1 again, so the epoch is what keeps a
  // durable transcript from naming this process's job with the last one's id.
  assert.notEqual(one.id, two.id);
  assert.equal(
    first.register({ sessionId: "1", kind: "shell", label: "third", origin: "foreground" }).id,
    one.id.replace(/-1$/, "-2"),
  );
});

test("the registry keeps the newest settled background/promoted jobs and never drops a running one", () => {
  const registry = new JobRegistry();
  const ids: string[] = [];
  for (let index = 0; index < JOB_SETTLED_KEEP_PER_CONVERSATION + 5; index += 1) {
    const job = registry.register({
      sessionId: "conv",
      kind: "shell",
      label: "command " + index,
      origin: "background",
    });
    ids.push(job.id);
    registry.settle(job.id, "completed", "Command exited with code 0", 0);
  }
  const kept = registry.list("conv");
  assert.equal(kept.length, JOB_SETTLED_KEEP_PER_CONVERSATION);
  assert.equal(kept[0]?.id, ids[5]);
  assert.equal(kept.at(-1)?.id, ids.at(-1));

  // A live job is not settled state, so the cap never evicts it.
  const live = registry.register({
    sessionId: "conv",
    kind: "shell",
    label: "still running",
    origin: "background",
  });
  const newest = registry.register({
    sessionId: "conv",
    kind: "shell",
    label: "one more",
    origin: "background",
  });
  registry.settle(newest.id, "completed", "Command exited with code 0", 0);
  const after = registry.list("conv");
  assert.equal(after.length, JOB_SETTLED_KEEP_PER_CONVERSATION + 1);
  assert.equal(
    after.some((job) => job.id === live.id),
    true,
  );
  assert.equal(
    after.some((job) => job.id === ids[5]),
    false,
  );

  // A settled foreground row leaves no record at all and consumes none of the cap.
  const foreground = registry.register({
    sessionId: "conv",
    kind: "shell",
    label: "collected",
    origin: "foreground",
  });
  registry.settle(foreground.id, "completed", "Command exited with code 0", 0);
  assert.equal(
    registry.list("conv").some((job) => job.id === foreground.id),
    false,
  );
});

test("the registry close cancels live jobs, is idempotent, and refuses new work", async () => {
  const registry = new JobRegistry();
  let cancelled = 0;
  const live = registry.register({
    sessionId: "1",
    kind: "shell",
    label: "sleep 60",
    origin: "foreground",
  });
  live.onKill(() => {
    cancelled += 1;
  });
  const done = registry.register({
    sessionId: "1",
    kind: "shell",
    label: "already done",
    origin: "background",
  });
  registry.settle(done.id, "completed", "Command exited with code 0", 0);

  await registry.close();
  // The same cancel handle job_kill uses is what close invokes, so the command's
  // host-owned context aborts and its process tree stops.
  assert.equal(cancelled, 1);
  assert.equal(live.status, "killed");
  assert.equal(registry.list("1").length, 0);

  // Idempotent: a second close does not cancel again and never throws.
  await registry.close();
  assert.equal(cancelled, 1);

  // The surface refuses new work once closed.
  assert.throws(
    () => registry.register({ sessionId: "1", kind: "shell", label: "late", origin: "foreground" }),
    /job registry is closed/,
  );
});

/**
 * The app passes Chord's `copyJson`; this package does not depend on Chord, so the
 * test copies the two behaviors the consumers rely on: a JSON clone and the
 * omit-undefined option (`JSON.stringify` drops undefined-valued fields).
 */
const testCopyJson: CopyJson = (value) => JSON.parse(JSON.stringify(value));

/** The call context a test hands the wrapper: a live call with no abort signal. */
const NO_CALL_CONTEXT = { abortSignal: undefined } as never;

/** The working directory the wrapper reads from the call's execution environment. */
const TEST_CWD = "/workspace";

/** The api a tool reads through when a test drives the wrapper directly, with no harness. */
function toolApi(sessionId: string, overrides: Partial<ToolExecutionApi> = {}): ToolExecutionApi {
  return {
    conversationId: sessionId,
    callId: "call-1",
    env: { cwd: TEST_CWD },
    output() {},
    retainedOutput: () => ({ text: "", truncated: false }),
    diagnostic() {},
    ...overrides,
  } as unknown as ToolExecutionApi;
}

/** The canonical value the wrapped shell returned, as the record its fields are read from. */
function structuredOf(result: ToolExecutionResult | ToolPark): Record<string, unknown> {
  assert.ok(result.kind === undefined, "expected a terminal result");
  const value = result.structuredOutput;
  assert.equal(typeof value, "object");
  assert.notEqual(value, null);
  return value as Record<string, unknown>;
}

/** The wrapped shell's declared schema must accept the value it returned. */
function assertShellValue(tool: ToolRegistration, result: ToolExecutionResult | ToolPark): void {
  assert.ok(result.kind === undefined, "expected a terminal result");
  const schema = tool.structuredOutputSchema;
  assert.ok(schema !== undefined, "the wrapped shell declares its value schema");
  assert.equal(
    Value.Check(schema, result.structuredOutput),
    true,
    "the returned value matches the declared union: " + JSON.stringify(result.structuredOutput),
  );
}

/** One wrapped call, the way the harness would drive it. */
async function runTool(
  tool: ToolRegistration,
  api: ToolExecutionApi,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const result = await tool.execute(args as never, api, NO_CALL_CONTEXT);
  assert.ok(result.kind === undefined, "expected a terminal result");
  return result;
}

/**
 * Keep the event loop open while one call awaits the foreground-wait hand-off.
 *
 * `withJobTracking` arms that timer unref'd on purpose: a pending foreground wait must not
 * keep the host process alive. Under `node:test` on the supported Node floor nothing else holds the loop,
 * so the timer never fires and the runner cancels the pending test ("Promise resolution is
 * still pending but the event loop has already resolved"). A ref'd timer for the duration of
 * the call stands in for the live server's socket; the product's timer stays unref'd.
 */
function holdEventLoop(): () => void {
  const timer = setTimeout(() => {}, 5_000);
  return () => clearTimeout(timer);
}

/** A command tool the test owns, standing in for Pi's shell tool. */
function commandTool(
  name: string,
  execute: (args: unknown, api: ToolExecutionApi, context: unknown) => Promise<ToolExecutionResult>,
): ToolRegistration {
  return {
    name,
    description: name + " command",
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

/** One command result the wrapper reads a job's settled facts from. */
function commandResult(fullOutputPath?: string): ToolExecutionResult {
  return {
    output: [{ type: "text", text: "done" }],
    structuredOutput: {
      output: "done",
      truncated: false,
      ...(fullOutputPath === undefined ? {} : { fullOutputPath }),
      exitCode: 0,
    },
  } as ToolExecutionResult;
}

/**
 * A command that runs until its host-owned context aborts and then throws the abort, as
 * Pi's shell does after a kill: the wrapper's stop path must reach it after a promotion.
 */
function abortableCommandTool(): ToolRegistration {
  return commandTool("bash", async (_args, _api, context) => {
    await new Promise<never>((_resolve, reject) => {
      const signal = (context as { abortSignal?: AbortSignal }).abortSignal;
      signal?.addEventListener("abort", () => reject(new Error("Command aborted")), { once: true });
    });
    return commandResult();
  });
}

/** The app's host-owned detach, recording every cancel the registry sends it. */
function abortingHold(): { readonly hold: () => JobHold; readonly cancels: string[] } {
  const controller = new AbortController();
  const cancels: string[] = [];
  return {
    cancels,
    hold: () => ({
      context: { abortSignal: controller.signal } as never,
      cancel(reason) {
        cancels.push(reason instanceof Error ? reason.message : String(reason));
        controller.abort(reason);
      },
    }),
  };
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

/** The one retained job of a session, once it has settled. */
async function settledRecord(registry: JobRegistry, sessionId: string): Promise<JobRecord> {
  await waitUntil(() => {
    const [job] = registry.list(sessionId);
    return job !== undefined && job.terminal;
  }, "the job to settle");
  const [job] = registry.list(sessionId);
  assert.ok(job);
  return job;
}

/** The text blocks of a tool result, joined. */
function resultText(result: ToolExecutionResult | ToolPark): string {
  assert.ok(result.kind === undefined, "expected a terminal result");
  return (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

/** One chunk over half the ring, so two appends fill it and a third crosses it. */
const RING_CHUNK = "x".repeat(Math.ceil(JOB_OUTPUT_RETAIN_BYTES / 2) + 1);

/** A background job whose ring dropped its head before it settled with a spill file. */
function spilledJob(registry: JobRegistry, fullOutputPath?: string): JobRecord {
  const job = registry.register({
    sessionId: "conv",
    kind: "bash",
    label: "noisy build",
    origin: "background",
  });
  for (const chunk of ["head line\n", RING_CHUNK, RING_CHUNK, RING_CHUNK, "tail line\n"]) {
    registry.appendOutput(job.id, chunk);
  }
  registry.settle(job.id, "completed", "Command exited with code 0", 0, fullOutputPath);
  return job;
}

test("description is the command's first required parameter and the wrapper is sequential", () => {
  const tool = withJobTracking(
    commandTool("bash", async () => commandResult()),
    new JobRegistry(),
    trackingOptions(),
  );
  const schema = tool.parameters as TObject;
  // Property order is the model's presentation order: upstream's description comes first,
  // before the command, timeout and the host's background switch.
  assert.deepEqual(Object.keys(schema.properties), ["description", "command", "run_in_background"]);
  assert.deepEqual(schema.required, ["description", "command"]);
  // A command may change the workspace a later call in the same round reads.
  assert.equal(tool.executionMode, "sequential");
});

test("the timeout field states upstream's promotion copy, in this host's seconds", () => {
  const parameters = Type.Object({
    command: Type.String(),
    timeout: Type.Optional(
      Type.Number({ description: "Timeout in seconds (optional, no default timeout)" }),
    ),
  });
  const tool = withJobTracking(
    {
      name: "bash",
      description: "bash command",
      parameters,
      execute: async () => commandResult(),
    } as unknown as ToolRegistration,
    new JobRegistry(),
    trackingOptions(),
  );
  const schema = tool.parameters as TObject;
  // The field keeps Pi's position and shape; only its wording changes to this host's
  // promotion semantics (upstream's copy, adapted from milliseconds to Pi's seconds).
  assert.deepEqual(Object.keys(schema.properties), [
    "description",
    "command",
    "timeout",
    "run_in_background",
  ]);
  const timeout = (schema.properties as Record<string, Record<string, unknown>>)["timeout"];
  assert.equal(
    timeout?.["description"],
    "Timeout in seconds. The executor applies its configured default and cap; on expiry the command moves to the background as a job instead of being killed.",
  );
  // The field stays optional: a call may omit it and take the fallback wait instead.
  assert.deepEqual(schema.required, ["description", "command"]);
  assert.equal(Value.Check(schema, { description: "list files", command: "ls" }), true);
});

test("a plain JSON-Schema command tool keeps one flat schema with required fields", () => {
  // Pi 1.5.0 builds its built-in shell tools with pi-schema: a plain JSON Schema object
  // with no TypeBox marker. The wrapper must still compose one flat object — an
  // intersection hides the top-level properties/required the model reads.
  const tool = withJobTracking(
    {
      name: "bash",
      description: "bash command",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Bash command to execute" },
          timeout: {
            type: "number",
            description: "Timeout in seconds (optional, no default timeout)",
          },
        },
        required: ["command"],
      },
      execute: async () => commandResult(),
    } as unknown as ToolRegistration,
    new JobRegistry(),
    trackingOptions(),
  );
  const schema = tool.parameters as Record<string, unknown>;

  assert.equal("allOf" in schema, false);
  assert.equal(schema["type"], "object");
  const properties = schema["properties"] as Record<string, Record<string, unknown>>;
  assert.deepEqual(Object.keys(properties), [
    "description",
    "command",
    "timeout",
    "run_in_background",
  ]);
  assert.deepEqual(schema["required"], ["description", "command"]);
  // Pi's own timeout is the promotion deadline here; only its wording changes.
  assert.match(
    String(properties["timeout"]?.["description"]),
    /on expiry the command moves to the background as a job instead of being killed/,
  );
  assert.equal(Value.Check(schema, { description: "list files", command: "ls" }), true);
  assert.equal(Value.Check(schema, { command: "ls" }), false);
});

test("kind is the wrapped tool's own name, so two command tools register differently", async () => {
  const registry = new JobRegistry();
  for (const name of ["bash", "powershell"]) {
    const tool = withJobTracking(
      commandTool(name, async () => commandResult()),
      registry,
      trackingOptions(),
    );
    const handoff = await runTool(tool, toolApi("conv"), {
      command: "echo hi",
      run_in_background: true,
    });
    // The hand-off states the same kind the registration owns.
    assert.equal((handoff.details as { kind?: unknown } | undefined)?.kind, name);
  }
  await waitUntil(
    () => registry.list("conv").length === 2 && registry.list("conv").every((job) => job.terminal),
    "both jobs to settle",
  );
  assert.deepEqual(
    registry.list("conv").map((job) => job.kind),
    ["bash", "powershell"],
  );
  // The wire view carries the registration's kind, and the page's roster badge follows.
  assert.deepEqual(
    jobViews(registry, "conv").map((job) => job.kind),
    ["bash", "powershell"],
  );
});

test("the settled structured output's spill file is recorded and survives the settled trim", async () => {
  const registry = new JobRegistry();
  const tool = withJobTracking(
    commandTool("bash", async (_args, api) => {
      // Past the ring, so the ring drops a prefix before settlement trims it further.
      for (let index = 0; index < 3; index += 1) api.output(RING_CHUNK);
      return commandResult("/tmp/pi-spill/settled.txt");
    }),
    registry,
    trackingOptions(),
  );
  await runTool(tool, toolApi("conv"), { command: "noisy", run_in_background: true });
  const job = await settledRecord(registry, "conv");
  assert.equal(job.status, "completed");
  assert.equal(job.fullOutputPath, "/tmp/pi-spill/settled.txt");
  // A field on the record, not ring text: the settled trim dropped the ring's head and
  // the coordinate is still there, on the record and on a fresh read of it.
  assert.equal(retainedWindow(registry, job.id, "conv").lossy, true);
  assert.equal(registry.get(job.id, "conv").fullOutputPath, "/tmp/pi-spill/settled.txt");
});

test("a thrown execution error's spill file is recorded on the job", async () => {
  const registry = new JobRegistry();
  // Pi rethrows its `ExecutionError` for an aborted command, keeping `spillPath`.
  const aborted = Object.assign(new Error("Command aborted"), {
    code: "aborted",
    spillPath: "/tmp/pi-spill/aborted.txt",
  });
  const tool = withJobTracking(
    commandTool("bash", async () => {
      throw aborted;
    }),
    registry,
    trackingOptions(),
  );
  await runTool(tool, toolApi("conv"), { command: "sleep 60", run_in_background: true });
  const job = await settledRecord(registry, "conv");
  assert.equal(job.status, "failed");
  assert.equal(job.detail, "Command aborted");
  assert.equal(job.fullOutputPath, "/tmp/pi-spill/aborted.txt");
});

test("the full_output diagnostic records the coordinate even when the thrown error drops it", async () => {
  const registry = new JobRegistry();
  const forwarded: string[] = [];
  const tool = withJobTracking(
    commandTool("bash", async (_args, api) => {
      // Pi emits this before it throws; the timeout branch then replaces the error with
      // a plain one that carries no `spillPath`, so the diagnostic is the only channel.
      api.diagnostic({
        severity: "info",
        code: "full_output",
        message: "Full output: /tmp/pi-spill/timeout.txt",
      });
      throw new Error("Command timed out after 1 seconds");
    }),
    registry,
    trackingOptions(),
  );
  await runTool(
    tool,
    toolApi("conv", { diagnostic: (diagnostic) => forwarded.push(diagnostic.message) }),
    { command: "noisy; sleep 1", run_in_background: true },
  );
  const job = await settledRecord(registry, "conv");
  assert.equal(job.status, "failed");
  assert.equal(job.detail, "Command timed out after 1 seconds");
  assert.equal(job.fullOutputPath, "/tmp/pi-spill/timeout.txt");
  // The diagnostic is still forwarded to the call unchanged while the call is live.
  assert.deepEqual(forwarded, ["Full output: /tmp/pi-spill/timeout.txt"]);
});

test("a diagnostic after the call settled still records the coordinate and is not forwarded", async () => {
  const registry = new JobRegistry();
  let captured: ToolExecutionApi | undefined;
  let finish!: () => void;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const forwarded: string[] = [];
  const tool = withJobTracking(
    commandTool("bash", async (_args, api) => {
      captured = api;
      await held;
      return commandResult();
    }),
    registry,
    trackingOptions(),
  );
  const handoff = await runTool(
    tool,
    toolApi("conv", { diagnostic: (diagnostic) => forwarded.push(diagnostic.message) }),
    { command: "long", run_in_background: true },
  );
  assert.ok(captured);
  const handedOff = (handoff.details as { jobId?: unknown } | undefined)?.jobId;
  assert.equal(typeof handedOff, "string");
  const jobId = typeof handedOff === "string" ? handedOff : "";
  assert.match(jobId, JOB_ID_PATTERN);

  // The hand-off settled the call, so the wrapper stops forwarding; the coordinate is
  // still recorded, because capture is independent of the liveness forwarding.
  captured.diagnostic({
    severity: "info",
    code: "full_output",
    message: "Full output: /tmp/pi-spill/late.txt",
  });
  assert.deepEqual(forwarded, []);
  assert.equal(registry.get(jobId, "conv").fullOutputPath, "/tmp/pi-spill/late.txt");

  finish();
  await waitUntil(() => registry.get(jobId, "conv").terminal, "the held command to settle");
});

test("a job whose tool reported no spill keeps no coordinate", async () => {
  const registry = new JobRegistry();
  const tool = withJobTracking(
    commandTool("bash", async () => commandResult()),
    registry,
    trackingOptions(),
  );
  await runTool(tool, toolApi("conv"), { command: "echo hi", run_in_background: true });
  const job = await settledRecord(registry, "conv");
  assert.equal(job.fullOutputPath, undefined);
});

test("job_output appends upstream's dropped-output notice to a lossy read only", async () => {
  const registry = new JobRegistry();
  const job = spilledJob(registry, "/tmp/pi-spill/complete.txt");
  const result = await createJobOutput(registry, testCopyJson).execute(
    { id: job.id },
    toolApi("conv"),
    NO_CALL_CONTEXT,
  );
  const text = resultText(result);
  // The notice ends the read, word for word from the reference, naming the spill file.
  assert.equal(
    text.endsWith(
      "tail line\n[some output was dropped from memory; full output: /tmp/pi-spill/complete.txt]",
    ),
    true,
  );
  // The retained window already ended in a newline, so upstream's rule adds no second one.
  assert.equal(text.includes("\n\n[some output was dropped"), false);
  const frame = result.details as Record<string, unknown>;
  assert.equal(frame["lossy"], true);
  assert.equal(frame["fullOutputPath"], "/tmp/pi-spill/complete.txt");
  // The details text is the read itself; the notice lives only in the model-facing text.
  // Settlement kept the unread window (J4), so the frame ends with the newest line.
  assert.equal(String(frame["text"]).endsWith("tail line\n"), true);
});

test("a lossy read with no recorded coordinate names the notice's unavailable word", async () => {
  const registry = new JobRegistry();
  const job = spilledJob(registry);
  const result = await createJobOutput(registry, testCopyJson).execute(
    { id: job.id },
    toolApi("conv"),
    NO_CALL_CONTEXT,
  );
  assert.equal(
    resultText(result).endsWith(
      "[some output was dropped from memory; full output: (unavailable)]",
    ),
    true,
  );
  assert.equal((result.details as Record<string, unknown>)["fullOutputPath"], undefined);
});

test("a lossless read's text is unchanged by the notice port", async () => {
  const registry = new JobRegistry();
  const job = registry.register({
    sessionId: "conv",
    kind: "bash",
    label: "quiet",
    origin: "background",
  });
  registry.appendOutput(job.id, "hello\n");
  registry.settle(job.id, "completed", "Command exited with code 0", 0, "/tmp/pi-spill/unread.txt");
  const result = await createJobOutput(registry, testCopyJson).execute(
    { id: job.id },
    toolApi("conv"),
    NO_CALL_CONTEXT,
  );
  assert.equal(
    resultText(result),
    "[job " + job.id + " completed exit=0 lossy=false bytes=6] Command exited with code 0\nhello\n",
  );
  // The coordinate still rides the structured frame, for the transcript and inspector.
  assert.equal(
    (result.details as Record<string, unknown>)["fullOutputPath"],
    "/tmp/pi-spill/unread.txt",
  );
});

test("job_list's structured row carries the coordinate and its one-line text does not", async () => {
  const registry = new JobRegistry();
  const job = registry.register({
    sessionId: "conv",
    kind: "bash",
    label: "spilled build",
    origin: "background",
  });
  registry.settle(job.id, "completed", "Command exited with code 0", 0, "/tmp/pi-spill/list.txt");
  const result = await createJobList(registry, testCopyJson).execute(
    {},
    toolApi("conv"),
    NO_CALL_CONTEXT,
  );
  const frame = (result.details ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(frame["jobs"]) ? (frame["jobs"] as Record<string, unknown>[]) : [];
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.["kind"], "bash");
  assert.equal(rows[0]?.["fullOutputPath"], "/tmp/pi-spill/list.txt");
  // The roster line keeps its one-line shape: the coordinate rides the structured row.
  const text = resultText(result);
  assert.equal(text.split("\n").length, 1);
  assert.equal(text.includes("fullOutputPath"), false);
  assert.equal(text.startsWith("[job " + job.id + "] completed exit=0 "), true);
  assert.equal(text.endsWith(" spilled build — Command exited with code 0"), true);
});

test("a settled foreground result is the canonical foreground arm, validated", async () => {
  const tool = withJobTracking(
    commandTool("bash", async () => commandResult("/tmp/pi-spill/settled.txt")),
    new JobRegistry(),
    trackingOptions(),
  );
  const settled = await runTool(tool, toolApi("conv"), { command: "echo hi", timeout: 5 });
  // Pi's own fields stay on the arm: output, truncated, exitCode and the spill coordinate.
  assert.deepEqual(structuredOf(settled), {
    kind: "foreground",
    cwd: TEST_CWD,
    exitCode: 0,
    output: "done",
    truncated: false,
    fullOutputPath: "/tmp/pi-spill/settled.txt",
    timeoutMs: 5_000,
    timedOut: false,
  });
  assertShellValue(tool, settled);

  // With no timeout argument there is no effective value to state, and the field is absent.
  const untimed = await runTool(tool, toolApi("conv"), { command: "echo hi" });
  assert.equal("timeoutMs" in structuredOf(untimed), false);
  assert.equal(structuredOf(untimed)["timedOut"], false);
  assertShellValue(tool, untimed);
});

test("run_in_background returns the canonical background arm: kind, cwd and jobId only", async () => {
  const registry = new JobRegistry();
  let finish!: () => void;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const tool = withJobTracking(
    commandTool("bash", async () => {
      await held;
      return commandResult();
    }),
    registry,
    trackingOptions(),
  );
  const handoff = await runTool(tool, toolApi("conv"), {
    command: "sleep 60",
    run_in_background: true,
  });
  const value = structuredOf(handoff);
  // Upstream's background arm is the handle: the output so far is not a fact of this arm.
  assert.deepEqual(Object.keys(value).sort(), ["cwd", "jobId", "kind"]);
  assert.equal(value["kind"], "background");
  assert.equal(value["cwd"], TEST_CWD);
  assert.match(String(value["jobId"]), JOB_ID_PATTERN);
  assertShellValue(tool, handoff);
  // The details keep the hand-off shape the roster reads.
  assert.equal((handoff.details as Record<string, unknown>)["jobId"], value["jobId"]);

  finish();
  await waitUntil(
    () => registry.list("conv").some((job) => job.terminal),
    "the background job to settle",
  );
});

test("a foreground call is promoted at its effective timeout, never killed, and settles afterwards", async () => {
  const registry = new JobRegistry();
  let finish!: () => void;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let received: Record<string, unknown> | undefined;
  const tool = withJobTracking(
    commandTool("bash", async (args, api) => {
      received = args as Record<string, unknown>;
      api.output("partial\n");
      await held;
      return commandResult();
    }),
    registry,
    trackingOptions(),
  );
  const releaseLoop = holdEventLoop();
  // The call's effective deadline is 20 ms; the command outlives it.
  const handoff = await runTool(tool, toolApi("conv"), { command: "slow", timeout: 0.02 }).finally(
    releaseLoop,
  );
  const value = structuredOf(handoff);
  assert.equal(value["kind"], "promoted");
  assert.equal(value["cwd"], TEST_CWD);
  assert.match(String(value["jobId"]), JOB_ID_PATTERN);
  assert.equal(value["output"], "partial\n");
  assert.equal(value["truncated"], false);
  // The arm states the deadline the call waited, not a fixed foreground wait.
  assert.equal(value["timeoutMs"], 20);
  // The hand-off hint states the same effective deadline.
  assert.equal(
    resultText(handoff).includes(
      "[still running after 20ms; moved to background job " + String(value["jobId"]) + "]",
    ),
    true,
  );
  assertShellValue(tool, handoff);
  // The deadline is this wrapper's promotion point, never Pi's command deadline: the
  // shell tool receives no `timeout`, so the command runs without a kill deadline.
  assert.deepEqual(Object.keys(received ?? {}), ["command"]);

  // The deadline did not kill the command: it is still running after the call returned.
  const jobId = String(value["jobId"]);
  const live = registry.list("conv").find((job) => job.id === jobId);
  assert.equal(live?.status, "running");
  assert.equal(live?.origin, "promoted");
  assert.equal(live?.killRequested, false);

  // It settles on its own afterwards, and the promoted row is kept at settlement.
  finish();
  await waitUntil(
    () => registry.list("conv").some((job) => job.id === jobId && job.terminal),
    "the promoted job to settle",
  );
  const settled = registry.list("conv").find((job) => job.id === jobId);
  assert.equal(settled?.status, "completed");
  assert.equal(settled?.origin, "promoted");
});

test("a foreground call with no timeout is promoted after the configured fallback wait", async () => {
  const registry = new JobRegistry();
  let finish!: () => void;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const tool = withJobTracking(
    commandTool("bash", async () => {
      await held;
      return commandResult();
    }),
    registry,
    trackingOptions({ foregroundWaitMs: 20 }),
  );
  const releaseLoop = holdEventLoop();
  const handoff = await runTool(tool, toolApi("conv"), { command: "slow" }).finally(releaseLoop);
  const value = structuredOf(handoff);
  assert.equal(value["kind"], "promoted");
  // The call had no effective timeout, so the arm states none and the hint names the
  // fallback the call actually waited.
  assert.equal("timeoutMs" in value, false);
  assert.equal(
    resultText(handoff).includes("[still running after 20ms; moved to background job "),
    true,
  );

  finish();
  await waitUntil(
    () => registry.list("conv").every((job) => job.terminal),
    "the promoted job to settle",
  );
});

test("job_kill still stops a promoted command", async () => {
  const registry = new JobRegistry();
  const { hold, cancels } = abortingHold();
  const tool = withJobTracking(abortableCommandTool(), registry, trackingOptions({ hold }));
  const releaseLoop = holdEventLoop();
  const handoff = await runTool(tool, toolApi("conv"), {
    command: "sleep 60",
    timeout: 0.02,
  }).finally(releaseLoop);
  const jobId = String(structuredOf(handoff)["jobId"]);
  assert.equal(cancels.length, 0);
  assert.equal(registry.kill(jobId, "conv", "not needed", "model"), "requested");
  // The registry's kill reaches the same host-owned cancel a background kill uses.
  assert.deepEqual(cancels, ["not needed"]);
  await waitUntil(
    () => registry.list("conv").some((job) => job.id === jobId && job.terminal),
    "the killed promoted job to settle",
  );
  const killed = registry.list("conv").find((job) => job.id === jobId);
  assert.equal(killed?.status, "killed");
  // The model saw the id, so the terminal row is retained.
  assert.equal(killed?.origin, "promoted");
});

test("teardown still stops a promoted command", async () => {
  const registry = new JobRegistry();
  const { hold, cancels } = abortingHold();
  const tool = withJobTracking(abortableCommandTool(), registry, trackingOptions({ hold }));
  const releaseLoop = holdEventLoop();
  const handoff = await runTool(tool, toolApi("conv"), {
    command: "sleep 60",
    timeout: 0.02,
  }).finally(releaseLoop);
  assert.match(String(structuredOf(handoff)["jobId"]), JOB_ID_PATTERN);
  await registry.disposeSession("conv");
  assert.deepEqual(cancels, ["session disposed"]);
  // Disposal awaited the settlement and dropped the record afterwards.
  assert.deepEqual(registry.list("conv"), []);
});

test("a timed-out call is a declared error result carrying the timeout fact and Pi's text once", async () => {
  const registry = new JobRegistry();
  const tool = withJobTracking(
    commandTool("bash", async (_args, api) => {
      api.output("partial\n");
      // Pi emits the spill coordinate before it throws, then replaces the typed error with
      // a plain one, so the diagnostic is the only channel that keeps it.
      api.diagnostic({
        severity: "info",
        code: "full_output",
        message: "Full output: /tmp/pi-spill/timeout.txt",
      });
      throw new Error("Command timed out after 1 seconds");
    }),
    registry,
    trackingOptions(),
  );
  const result = await runTool(
    tool,
    toolApi("conv", { retainedOutput: () => ({ text: "partial\n", truncated: true }) }),
    { command: "noisy; sleep 1", timeout: 1 },
  );
  assert.equal(result.isError, true);
  // The result states no output, so the harness fills the model channel from the retained
  // window and renders the declared diagnostic below it: exactly what Pi's own throw did,
  // with Pi's message reaching the model once and the timeout code on the diagnostic.
  assert.equal(result.output, undefined);
  assert.equal(resultText(result), "");
  assert.deepEqual(result.diagnostics, [
    { severity: "error", code: "timeout", message: "Command timed out after 1 seconds" },
  ]);
  assert.deepEqual(structuredOf(result), {
    kind: "foreground",
    cwd: TEST_CWD,
    exitCode: null,
    output: "partial\n",
    truncated: true,
    fullOutputPath: "/tmp/pi-spill/timeout.txt",
    timeoutMs: 1_000,
    timedOut: true,
  });
  assertShellValue(tool, result);
  // The foreground row is removed at settlement: the call's result is its record.
  assert.deepEqual(registry.list("conv"), []);
});

test("a throw that is not Pi's timeout still rethrows instead of becoming a result", async () => {
  const tool = withJobTracking(
    commandTool("bash", async () => {
      // Pi's aborted branch throws this after a Stop; it is not a timeout.
      throw new Error("Command aborted");
    }),
    new JobRegistry(),
    trackingOptions(),
  );
  await assert.rejects(runTool(tool, toolApi("conv"), { command: "sleep 60" }), /Command aborted/);
});

test("a call with no execution environment fails loud after settling the job", async () => {
  const registry = new JobRegistry();
  const tool = withJobTracking(
    commandTool("bash", async () => commandResult()),
    registry,
    trackingOptions(),
  );
  const message = "bash: the call has no execution environment, so the shell value has no cwd";
  // The declared value needs a cwd, and returning Pi's flat value (or none) would fail the
  // schema pi-durable validates after execute. This path is unreachable through the host —
  // a shell tool cannot run without an environment — so it states the fault and settles the
  // recorded job instead of producing an unvalidated result.
  await assert.rejects(
    runTool(tool, toolApi("conv", { env: undefined }), {
      command: "echo hi",
      run_in_background: true,
    }),
    (error: unknown) => error instanceof Error && error.message === message,
  );
  const [job] = registry.list("conv");
  assert.equal(job?.status, "failed");
  assert.equal(job?.detail, message);
});

test("the job tools' canonical structured values validate against their schemas", async () => {
  const registry = new JobRegistry();
  const job = registry.register({
    sessionId: "conv",
    kind: "bash",
    label: "noisy build",
    origin: "background",
  });
  registry.appendOutput(job.id, "line\n");
  job.updateProgress("3/10 files");
  const validate = (tool: ToolRegistration, result: ToolExecutionResult | ToolPark): void => {
    assert.ok(result.kind === undefined, "expected a terminal result");
    const schema = tool.structuredOutputSchema;
    assert.ok(schema !== undefined, tool.name + " declares a schema");
    assert.equal(Value.Check(schema, result.structuredOutput), true, tool.name);
  };
  const list = createJobList(registry, testCopyJson);
  const output = createJobOutput(registry, testCopyJson);
  const kill = createJobKill(registry, testCopyJson);
  validate(list, await list.execute({}, toolApi("conv"), NO_CALL_CONTEXT));
  validate(output, await output.execute({ id: job.id }, toolApi("conv"), NO_CALL_CONTEXT));
  validate(kill, await kill.execute({ id: job.id }, toolApi("conv"), NO_CALL_CONTEXT));
});

test("a producer's progress line is live on the view and cleared at settlement", () => {
  const registry = new JobRegistry(() => 1_000, "test");
  const job = registry.register({
    sessionId: "conv",
    kind: "bash",
    label: "index",
    origin: "background",
  });
  assert.equal(jobViews(registry, "conv")[0]?.progress, undefined);
  job.updateProgress("3/10 files");
  assert.equal(job.progress, "3/10 files");
  assert.equal(jobViews(registry, "conv")[0]?.progress, "3/10 files");

  registry.settle(job.id, "completed", "Command exited with code 0", 0);
  // The field is live-only: settlement clears it on the record and on the wire view.
  assert.equal(job.progress, undefined);
  assert.equal(jobViews(registry, "conv")[0]?.progress, undefined);
  assert.equal("progress" in (jobViews(registry, "conv")[0] ?? {}), false);
  // A late producer report after settlement is dropped instead of reopening it.
  job.updateProgress("late");
  assert.equal(job.progress, undefined);
});

test("job_list and job_output carry the live progress line to the model", async () => {
  const registry = new JobRegistry();
  const job = registry.register({
    sessionId: "conv",
    kind: "bash",
    label: "index",
    origin: "background",
  });
  job.updateProgress("3/10 files");

  const listed = await runTool(createJobList(registry, testCopyJson), toolApi("conv"), {});
  const rows = (listed.details as { jobs: Record<string, unknown>[] }).jobs;
  // The structured row is what the page's job card reads back.
  assert.equal(rows[0]?.["progress"], "3/10 files");
  // The one-line roster states the same qualifier the reference renders.
  assert.equal(resultText(listed).endsWith(" index — 3/10 files"), true);

  const output = createJobOutput(registry, testCopyJson);
  const read = await runTool(output, toolApi("conv"), { id: job.id });
  assert.equal((read.details as Record<string, unknown>)["progress"], "3/10 files");
  // A running job's frame states its phase beside the unchanged status.
  assert.equal(
    resultText(read).startsWith(
      "[job " + job.id + " running exit=- lossy=false bytes=0] 3/10 files",
    ),
    true,
  );

  // A settled read states the terminal reason; the cleared progress is absent.
  registry.settle(job.id, "completed", "Command exited with code 0", 0);
  const settledRead = await runTool(output, toolApi("conv"), { id: job.id });
  assert.equal("progress" in (settledRead.details as Record<string, unknown>), false);
});
