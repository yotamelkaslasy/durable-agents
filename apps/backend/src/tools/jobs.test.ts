import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, test } from "node:test";
import { copyJson } from "@earendil-works/chord/json";
import { BACKGROUND_CONTEXT, withCancel } from "@earendil-works/chord/context";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolPark,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";
import {
  createJobList,
  createJobOutput,
  JOB_LIST_MAX_ROWS,
  jobViews,
  JobRegistry,
  withJobTracking,
} from "@durable-agents/host-jobs";
import { PlanModeProvider } from "@durable-agents/host-plan";
import { createPromptRegistry } from "@durable-agents/host-system-prompt";
import {
  createArtifactStore,
  createHostTools,
  TOOL_RESULT_INLINE_MAX_BYTES,
  withBoundedResults,
} from "@durable-agents/host-tools";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
  waitUntil,
} from "./test-harness.js";

after(cleanupTempDirs);

function details(result: ToolResultMessage | undefined): Record<string, unknown> {
  return (result?.details ?? {}) as Record<string, unknown>;
}

function rows(result: ToolResultMessage | undefined): Record<string, unknown>[] {
  const jobs = details(result)["jobs"];
  return Array.isArray(jobs) ? (jobs as Record<string, unknown>[]) : [];
}

function textOfResult(result: ToolExecutionResult | ToolPark): string {
  assert.ok(result.kind === undefined, "expected a terminal result");
  return (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

/** The api a tool only reads through when a test drives it directly, without a harness. */
function registryApi(sessionId: string, callId: string): ToolExecutionApi {
  return {
    conversationId: sessionId,
    callId,
    // A wrapped shell states its arm's cwd, so even a directly-driven call carries the
    // environment a real harness always supplies (see the no-environment guard in
    // `withJobTracking`).
    env: { cwd: "/workspace" },
    output() {},
    retainedOutput: () => ({ text: "", truncated: false }),
  } as unknown as ToolExecutionApi;
}

/** A job id names the process epoch first, so two processes cannot share a namespace. */
const JOB_ID_PATTERN = /^job-[0-9a-f]{8}-\d+$/;

/** The id a promotion handoff or a job_output result reports. */
function jobIdOf(result: ToolResultMessage | undefined): string {
  const value = details(result)["jobId"] ?? details(result)["id"];
  return typeof value === "string" ? value : "";
}

/** The id of one roster row a job_list result or the surface's own roster reports. */
function rowId(row: Record<string, unknown> | undefined): string {
  const value = row?.["id"];
  return typeof value === "string" ? value : "";
}

/** One command result the wrapper reads the job's settled facts from. */
function commandResult(exitCode: number | null): ToolExecutionResult {
  return {
    output: [{ type: "text", text: "done" }],
    structuredOutput: { output: "done", truncated: false, exitCode },
  } as ToolExecutionResult;
}

/** A tool whose execution the test settles by hand, for the live-row window. */
function controlledTool(): {
  readonly tool: ToolRegistration;
  settle: (result: ToolExecutionResult) => void;
} {
  let settle!: (result: ToolExecutionResult) => void;
  const pending = new Promise<ToolExecutionResult>((resolve) => {
    settle = resolve;
  });
  const tool = {
    name: "bash",
    description: "controlled command",
    parameters: Type.Object({ command: Type.String() }),
    async execute() {
      return pending;
    },
  } as unknown as ToolRegistration;
  return { tool, settle: (result) => settle(result) };
}

test("a foreground command's result is its record and its row is gone at settlement", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("bash", { command: "echo hello", description: "say hello" }, "bash-1"),
      "done",
      toolTurn("job_list", {}, "jobs-1"),
      "done",
    ]),
  });
  try {
    await harness.run("run it", "jobs-foreground");
    await harness.run("list jobs", "jobs-foreground-list");
    const results = await harness.toolResults();
    assert.equal(results.length, 2);
    const bash = results[0];
    assert.ok(bash);
    assert.equal(bash.isError, false);
    assert.equal(textOf(bash).includes("hello"), true);
    assert.equal(details(bash)["exitCode"], 0);
    // No job id was ever handed out: the awaited call's result is the record.
    assert.equal("jobId" in details(bash), false);
    // Nothing of it is retained: the page roster and the model-facing list are empty.
    assert.deepEqual(await harness.jobRows(), []);
    assert.equal(textOf(results[1] ?? ({} as ToolResultMessage)), "No jobs yet.");
  } finally {
    await harness.close();
  }
});

test(
  "a command that outlives its timeout is promoted to a background job, never killed",
  { timeout: 20_000 },
  async () => {
    const workspace = await tempDir();
    const harness = await openToolHarness({
      workspace,
      reply: scripted([
        toolTurn(
          "bash",
          { command: "sleep 5", timeout: 1, description: "sleep past its timeout" },
          "bash-1",
        ),
        "done",
      ]),
    });
    try {
      await harness.run("time it out", "jobs-timeout");
      const [result] = await harness.toolResults();
      assert.ok(result !== undefined);
      // J3: the call's effective timeout is its promotion point, not a kill deadline.
      // The call returns the hand-off (not an error) and the command keeps running.
      assert.equal(result.isError, false);
      const details = result.details as Record<string, unknown>;
      assert.equal(details["kind"], "bash");
      assert.equal(details["status"], "running");
      const jobId = String(details["jobId"]);
      assert.match(jobId, /^job-/);
      // The model channel states the deadline it waited and the job it can read or stop.
      const text = textOf(result);
      assert.equal(
        text.includes("[still running after 1000ms; moved to background job " + jobId + "]"),
        true,
      );
      assert.equal(text.includes("job_output"), true);
      // The promoted row is retained: the model's job list names the same id.
      const rows = await harness.jobRows();
      assert.equal(
        rows.some((row) => row["id"] === jobId),
        true,
      );
    } finally {
      // Host close tears the promoted command down; the wrapper's teardown path owns it.
      await harness.close();
    }
  },
);

test("a background command is retained with its origin, consuming read, terminal result once, idempotent kill", async () => {
  const workspace = await tempDir();
  let jobId = "";
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn(
        "bash",
        { command: "echo hello", run_in_background: true, description: "say hello in background" },
        "bash-1",
      ),
      "done",
      toolTurn("job_list", {}, "jobs-1"),
      "done",
      () => toolTurn("job_output", { id: jobId }, "out-1"),
      "done",
      () => toolTurn("job_output", { id: jobId }, "out-2"),
      "done",
      () => toolTurn("job_kill", { id: jobId, reason: "not needed" }, "kill-1"),
      "done",
    ]),
  });
  try {
    await harness.run("run it", "jobs-background");
    const first = (await harness.toolResults())[0] ?? ({} as ToolResultMessage);
    jobId = jobIdOf(first);
    assert.match(jobId, JOB_ID_PATTERN);
    const handoff = details(first);
    assert.equal(handoff["status"], "running");
    // The job's kind is the wrapped tool's own name, not the old hardcoded "shell".
    assert.equal(handoff["kind"], "bash");
    assert.equal(textOf(first).startsWith("Started background job " + jobId + "."), true);

    // The command settles on its own schedule; the retained row records how it started.
    await waitUntil(async () =>
      (await harness.jobRows()).some((row) => row["id"] === jobId && row["status"] === "completed"),
    );
    const retained = (await harness.jobViews()).find((row) => row["id"] === jobId);
    assert.equal(retained?.["origin"], "background");
    // The required description is the roster label: no call falls back to the raw command.
    assert.equal(retained?.["label"], "say hello in background");
    assert.equal(retained?.["exitCode"], 0);

    await harness.run("list jobs", "jobs-background-list");
    const listed = (await harness.toolResults())[1] ?? ({} as ToolResultMessage);
    const roster = rows(listed);
    assert.equal(roster.length, 1);
    assert.equal(roster[0]?.["status"], "completed");
    assert.equal(roster[0]?.["detail"], "Command exited with code 0");
    assert.equal(textOf(listed).startsWith("[job " + jobId + "] completed exit=0"), true);

    await harness.run("read job", "jobs-background-read");
    await harness.run("read job again", "jobs-background-read-again");
    await harness.run("kill job", "jobs-background-kill");
    const results = await harness.toolResults();
    assert.equal(results.length, 5);
    const read = details(results[2] ?? ({} as ToolResultMessage));
    assert.equal(read["id"], jobId);
    assert.equal(read["status"], "completed");
    assert.equal(String(read["text"]).includes("hello"), true);
    assert.equal(read["lossy"], false);
    assert.equal(read["result"], "Command exited with code 0");
    assert.equal(typeof read["offset"], "number");
    // The first line is the frame the model can act on, then the new output.
    assert.equal(
      textOf(results[2] ?? ({} as ToolResultMessage)).startsWith(
        "[job " +
          jobId +
          " completed exit=0 lossy=false bytes=6] Command exited with code 0\nhello",
      ),
      true,
    );

    // The read consumes: nothing new, and the terminal result is handed out once.
    const again = details(results[3] ?? ({} as ToolResultMessage));
    assert.equal(again["text"], "");
    assert.equal(again["result"], undefined);
    assert.equal(
      textOf(results[3] ?? ({} as ToolResultMessage)),
      "[job " + jobId + " completed exit=0 lossy=false bytes=6]",
    );

    const killed = details(results[4] ?? ({} as ToolResultMessage));
    assert.equal(killed["outcome"], "already-finished");
    assert.equal(killed["status"], "completed");
    assert.equal(String(killed["text"]).startsWith(jobId + " already finished"), true);
  } finally {
    await harness.close();
  }
});

test("a background command that fails is an error result whose retained job records the exit code", async () => {
  const workspace = await tempDir();
  let jobId = "";
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn(
        "bash",
        { command: "exit 3", run_in_background: true, description: "exit three in background" },
        "bash-1",
      ),
      "done",
      () => toolTurn("job_output", { id: jobId }, "out-1"),
      "done",
    ]),
  });
  try {
    await harness.run("fail", "jobs-fail");
    const first = (await harness.toolResults())[0] ?? ({} as ToolResultMessage);
    jobId = jobIdOf(first);
    assert.match(jobId, JOB_ID_PATTERN);
    await waitUntil(async () =>
      (await harness.jobRows()).some((row) => row["id"] === jobId && row["status"] === "failed"),
    );
    await harness.run("read", "jobs-fail-read");
    const results = await harness.toolResults();
    assert.equal(results.length, 2);
    const read = details(results[1] ?? ({} as ToolResultMessage));
    assert.equal(read["status"], "failed");
    assert.equal(read["result"], "Command exited with code 3");
    assert.equal(
      textOf(results[1] ?? ({} as ToolResultMessage)),
      "[job " + jobId + " failed exit=3 lossy=false bytes=0] Command exited with code 3",
    );
    const roster = await harness.jobRows();
    const retained = roster.find((row) => row["id"] === jobId);
    assert.equal(retained?.["status"], "failed");
    assert.equal(retained?.["detail"], "Command exited with code 3");
    // The model-facing row carries no exit code; the page's wire view does.
    const retainedView = (await harness.jobViews()).find((row) => row["id"] === jobId);
    assert.equal(retainedView?.["exitCode"], 3);
    assert.equal(retainedView?.["origin"], "background");
  } finally {
    await harness.close();
  }
});

test("an unknown job id is its own refusal, never `already-finished`", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("job_output", { id: "job-0123abcd-99" }, "out-1"),
      "done",
      toolTurn("job_kill", { id: "job-0123abcd-99" }, "kill-1"),
      "done",
    ]),
  });
  try {
    await harness.run("read nothing", "jobs-missing");
    await harness.run("kill nothing", "jobs-missing-kill");
    const results = await harness.toolResults();
    assert.equal(results[0]?.isError, true);
    assert.equal(textOf(results[0] ?? ({} as ToolResultMessage)), "No such job: job-0123abcd-99");
    assert.equal(details(results[0] ?? ({} as ToolResultMessage))["code"], "JOB_NOT_FOUND");

    // `already-finished` means the job settled; an id this session never owned is a
    // different answer with a different word.
    const kill = results[1];
    assert.ok(kill);
    assert.equal(kill.isError, true);
    assert.equal(details(kill)["outcome"], "unknown");
    assert.equal(details(kill)["code"], "JOB_NOT_FOUND");
    assert.notEqual(details(kill)["outcome"], "already-finished");
  } finally {
    await harness.close();
  }
});

test("a foreground command that outlives its wait is promoted, never killed", async () => {
  const workspace = await tempDir();
  let jobId = "";
  const harness = await openToolHarness({
    workspace,
    foregroundWaitMs: 60,
    reply: scripted([
      toolTurn("bash", { command: "sleep 0.5; echo landed", description: "land later" }, "bash-1"),
      "done",
      () => toolTurn("job_output", { id: jobId }, "out-1"),
      "done",
      () => toolTurn("job_output", { id: jobId }, "out-2"),
      "done",
      toolTurn("job_list", {}, "jobs-1"),
      "done",
    ]),
  });
  try {
    const started = Date.now();
    await harness.run("start it", "jobs-promote");
    const promotedMs = Date.now() - started;
    const first = (await harness.toolResults())[0];
    assert.ok(first);
    assert.equal(first.isError, false);
    const promoted = details(first);
    jobId = jobIdOf(first);
    assert.match(jobId, JOB_ID_PATTERN);
    const text = textOf(first);
    assert.equal(
      text.startsWith("[still running after 60ms; moved to background job " + jobId + "]"),
      true,
    );
    assert.equal(text.includes("Read newer output with job_output (id " + jobId + ")"), true);
    assert.equal(promoted["status"], "running");
    assert.equal(promoted["exitCode"], null);
    assert.equal(promoted["label"], "land later");
    // The caller was not made to wait for the command, and the command is still alive.
    assert.equal(promotedMs < 450, true, "promoted after " + promotedMs + "ms");

    // The handoff rewrote the origin: the row outlived its call and is retained.
    const liveRow = (await harness.jobViews()).find((row) => row["id"] === jobId);
    assert.equal(liveRow?.["origin"], "promoted");

    // A live read while it runs: the ring is host-owned and readable, with a frame.
    await harness.run("read live", "jobs-promote-live");
    const liveRead = (await harness.toolResults())[1] ?? ({} as ToolResultMessage);
    const live = details(liveRead);
    assert.equal(live["status"], "running");
    assert.equal(
      textOf(liveRead).startsWith("[job " + jobId + " running exit=- lossy=false"),
      true,
    );

    // Wait on the surface's own roster instead of a fixed sleep: the detached command
    // settles on its own schedule, and the read below wants its terminal result.
    await waitUntil(async () =>
      (await harness.jobRows()).some((row) => row["id"] === jobId && row["status"] === "completed"),
    );
    await harness.run("read settled", "jobs-promote-settled");
    const settledRead = (await harness.toolResults())[2] ?? ({} as ToolResultMessage);
    const settled = details(settledRead);
    assert.equal(settled["status"], "completed", JSON.stringify(settled));
    assert.equal(String(settled["text"]).includes("landed"), true);
    assert.equal(settled["result"], "Command exited with code 0");
    assert.equal(
      textOf(settledRead).startsWith("[job " + jobId + " completed exit=0 lossy=false"),
      true,
    );

    await harness.run("list", "jobs-promote-list");
    const roster = rows((await harness.toolResults())[3]);
    assert.equal(roster[0]?.["status"], "completed");
    assert.equal(roster[0]?.["label"], "land later");
    const settledRow = (await harness.jobViews()).find((row) => row["id"] === jobId);
    assert.equal(settledRow?.["origin"], "promoted");
  } finally {
    await harness.close();
  }
});

test("a promoted command over the harness window keeps its hint, job id and cap", async () => {
  const workspace = await tempDir();
  // Prints well past the harness's 50 KB tail window before the promotion wait
  // expires, so without the boundary the hint would sit in the dropped head.
  const harness = await openToolHarness({
    workspace,
    foregroundWaitMs: 80,
    reply: scripted([
      toolTurn(
        "bash",
        {
          command: "head -c 200000 /dev/zero | tr '\\0' z; sleep 0.5",
          description: "noisy",
        },
        "bash-1",
      ),
      "done",
    ]),
  });
  try {
    await harness.run("start it", "jobs-promote-noisy");
    const first = (await harness.toolResults())[0];
    assert.ok(first);
    assert.equal(first.isError, false);
    const promoted = details(first);
    const jobId = jobIdOf(first);
    assert.match(jobId, JOB_ID_PATTERN);
    const text = textOf(first);
    // The boundary bounded the handoff before the harness's tail retention ran, so
    // the promotion sentence and the id it names survive at the head of the result.
    assert.equal(
      text.startsWith("[still running after 80ms; moved to background job " + jobId + "]"),
      true,
    );
    assert.equal(text.includes("job_output (id " + jobId + ")"), true);
    assert.equal(text.includes("bytes omitted"), true);
    assert.equal(Buffer.byteLength(text, "utf8") <= TOOL_RESULT_INLINE_MAX_BYTES, true);
    // Both channels are capped, not only the model-facing one.
    assert.equal(
      Buffer.byteLength(JSON.stringify(first.details), "utf8") <= TOOL_RESULT_INLINE_MAX_BYTES,
      true,
    );
    assert.equal(promoted["status"], "running");
    assert.equal(promoted["exitCode"], null);

    // Wait for the detached command to settle before the surface closes, so the test
    // observes a quiet registry rather than a timer's guess.
    await waitUntil(async () =>
      (await harness.jobRows()).some((row) => row["id"] === jobId && row["status"] === "completed"),
    );
  } finally {
    await harness.close();
  }
});

test("run_in_background returns the job id at once and the command keeps running", async () => {
  const workspace = await tempDir();
  let jobId = "";
  const harness = await openToolHarness({
    workspace,
    // Deliberately longer than the test: the background switch must bypass the wait.
    foregroundWaitMs: 30_000,
    reply: scripted([
      toolTurn(
        "bash",
        {
          command: "sleep 0.4; echo background-landed",
          run_in_background: true,
          description: "land in the background",
        },
        "bash-1",
      ),
      "done",
      () => toolTurn("job_output", { id: jobId }, "out-1"),
      "done",
    ]),
  });
  try {
    const started = Date.now();
    await harness.run("background it", "jobs-background");
    const elapsed = Date.now() - started;
    const first = (await harness.toolResults())[0];
    assert.ok(first);
    const handoff = details(first);
    jobId = jobIdOf(first);
    assert.match(jobId, JOB_ID_PATTERN);
    assert.equal(
      textOf(first).startsWith("Started background job " + jobId + ". No tool deadline applies."),
      true,
    );
    assert.equal(handoff["status"], "running");
    assert.equal(elapsed < 400, true, "returned after " + elapsed + "ms");

    const liveRow = (await harness.jobViews()).find((row) => row["id"] === jobId);
    assert.equal(liveRow?.["origin"], "background");

    await waitUntil(async () =>
      (await harness.jobRows()).some((row) => row["id"] === jobId && row["status"] === "completed"),
    );
    await harness.run("read it", "jobs-background-read");
    const read = (await harness.toolResults())[1] ?? ({} as ToolResultMessage);
    assert.equal(details(read)["status"], "completed");
    assert.equal(String(details(read)["text"]).includes("background-landed"), true);
    assert.equal(textOf(read).startsWith("[job " + jobId + " completed exit=0 lossy=false"), true);
  } finally {
    await harness.close();
  }
});

test("job_kill actually stops a promoted command", async () => {
  const workspace = await tempDir();
  let jobId = "";
  const harness = await openToolHarness({
    workspace,
    foregroundWaitMs: 50,
    reply: scripted([
      toolTurn("bash", { command: "sleep 5", description: "sleeper" }, "bash-1"),
      "done",
      () => toolTurn("job_kill", { id: jobId, reason: "not needed" }, "kill-1"),
      "done",
      toolTurn("job_list", {}, "jobs-1"),
      "done",
    ]),
  });
  try {
    await harness.run("start it", "jobs-kill-start");
    const firstResult = (await harness.toolResults())[0];
    jobId = jobIdOf(firstResult);
    assert.match(jobId, JOB_ID_PATTERN);
    assert.equal(details(firstResult)["status"], "running");

    await harness.run("kill it", "jobs-kill-kill");
    const kill = details((await harness.toolResults())[1] ?? ({} as ToolResultMessage));
    assert.equal(kill["outcome"], "requested");
    assert.equal(kill["status"], "stopping");

    await waitUntil(async () =>
      (await harness.jobRows()).some((row) => row["id"] === jobId && row["status"] === "killed"),
    );
    await harness.run("list", "jobs-kill-list");
    const roster = rows((await harness.toolResults())[2] ?? ({} as ToolResultMessage));
    assert.equal(roster[0]?.["status"], "killed");
    // A promoted row is retained at settlement, so the kill state stays readable.
    const killedRow = (await harness.jobViews()).find((row) => row["id"] === jobId);
    assert.equal(killedRow?.["origin"], "promoted");
  } finally {
    await harness.close();
  }
});

test("aborting a run stops a foreground command and removes its live row at settlement", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    // Long enough that the call is still executing when the abort lands.
    foregroundWaitMs: 30_000,
    reply: scripted([
      toolTurn("bash", { command: "sleep 5; echo too late", description: "sleeper" }, "bash-1"),
      "done",
    ]),
  });
  try {
    const conversation = await harness.harness.conversation(
      harness.conversationId,
      BACKGROUND_CONTEXT,
    );
    assert.ok(conversation);
    const submission = await conversation.submit(
      { type: "input", content: "start it", requestId: "jobs-abort" },
      BACKGROUND_CONTEXT,
    );
    await waitUntil(async () =>
      (await harness.jobRows()).some((row) => row["status"] === "running"),
    );
    const running = (await harness.jobRows()).find((row) => row["status"] === "running");
    const jobId = rowId(running);
    assert.match(jobId, JOB_ID_PATTERN);
    // The live row states how it started; this is the page's visible foreground row.
    const runningView = (await harness.jobViews()).find((row) => row["id"] === jobId);
    assert.equal(runningView?.["origin"], "foreground");

    const started = Date.now();
    await conversation.abort(BACKGROUND_CONTEXT);
    const abortedMs = Date.now() - started;
    await submission.wait(BACKGROUND_CONTEXT);
    // The call's own context aborts, so the wrapper cancels the command's host-owned
    // context: a Stop does not wait out the foreground wait, let alone the command.
    assert.equal(abortedMs < 2_000, true, "abort took " + abortedMs + "ms");
    const aborted = (await harness.toolResults())[0];
    assert.ok(aborted);
    assert.equal(aborted.isError, true);
    assert.equal(textOf(aborted).includes("aborted"), true);
    // The settlement removes the foreground record: the call's result is its record.
    await waitUntil(async () => !(await harness.jobRows()).some((row) => row["id"] === jobId));
  } finally {
    await harness.close();
  }
});

test("a live foreground job resolves in job_list and job_output and is gone at settlement", async () => {
  const registry = new JobRegistry();
  const changed: string[] = [];
  const controlled = controlledTool();
  const tool = withJobTracking(controlled.tool, registry, {
    hold: () => withCancel(BACKGROUND_CONTEXT),
    copyJson,
    onJobsChanged: (sessionId) => changed.push(sessionId),
  });
  let finished = false;
  const call = tool.execute(
    { command: "sleep 60" } as never,
    registryApi("conv", "call-1"),
    BACKGROUND_CONTEXT,
  );
  try {
    await waitUntil(() => registry.list("conv").length === 1);
    const [live] = jobViews(registry, "conv");
    assert.ok(live);
    assert.equal(live.origin, "foreground");
    assert.equal(live.status, "running");

    // The model-facing roster can resolve the live id: a nested call can stop it.
    const listed = await createJobList(registry, copyJson).execute(
      {},
      registryApi("conv", "call-2"),
      BACKGROUND_CONTEXT,
    );
    const listedRows = (listed.details as Record<string, unknown>)["jobs"] as Record<
      string,
      unknown
    >[];
    assert.deepEqual(listedRows.map(rowId), [live.id]);
    const read = await createJobOutput(registry, copyJson).execute(
      { id: live.id },
      registryApi("conv", "call-3"),
      BACKGROUND_CONTEXT,
    );
    assert.equal(
      textOfResult(read).startsWith("[job " + live.id + " running exit=- lossy=false bytes=0]"),
      true,
    );

    controlled.settle(commandResult(0));
    finished = true;
    await call;
    // A settled foreground row is removed from the registry: the live row the page
    // showed and the model id both stop resolving.
    assert.deepEqual(jobViews(registry, "conv"), []);
    const after = await createJobList(registry, copyJson).execute(
      {},
      registryApi("conv", "call-4"),
      BACKGROUND_CONTEXT,
    );
    assert.equal(textOfResult(after), "No jobs yet.");
    const gone = await createJobOutput(registry, copyJson).execute(
      { id: live.id },
      registryApi("conv", "call-5"),
      BACKGROUND_CONTEXT,
    );
    assert.equal(gone.isError, true);
    const goneDetails = gone.details as Record<string, unknown>;
    assert.equal(goneDetails["code"], "JOB_NOT_FOUND");
    // Both transitions asked the host to re-present: register and settlement are the
    // two watched frames the page's live-then-gone row comes from.
    assert.deepEqual(changed, ["conv", "conv"]);
  } finally {
    if (!finished) {
      controlled.settle(commandResult(0));
      await call.catch(() => {});
    }
  }
});

test("job_output over the boundary keeps a readable frame and an intact details envelope", async () => {
  const registry = new JobRegistry();
  const job = registry.register({
    sessionId: "conv",
    kind: "shell",
    label: "noisy build",
    origin: "background",
  });
  registry.appendOutput(job.id, "x".repeat(120_000));
  const tool = withBoundedResults(
    createJobOutput(registry, copyJson),
    createArtifactStore({ root: await tempDir() }),
  );

  const result = await tool.execute(
    { id: job.id },
    registryApi("conv", "call-1"),
    BACKGROUND_CONTEXT,
  );
  const text = textOfResult(result);
  // The frame is the first line, so head retention keeps it; the rest bounds normally.
  assert.equal(
    text.startsWith("[job " + job.id + " running exit=- lossy=false bytes=120000]"),
    true,
  );
  assert.equal(text.includes("bytes omitted"), true);
  assert.equal(Buffer.byteLength(text, "utf8") <= TOOL_RESULT_INLINE_MAX_BYTES, true);
  const frame = result.details as Record<string, unknown>;
  assert.equal(frame["id"], job.id);
  assert.equal(frame["status"], "running");
  assert.equal(frame["lossy"], false);
  assert.equal(frame["offset"], 120_000);
  assert.equal(String(frame["text"]).includes("bytes omitted"), true);

  // A retained settled read reports the exit code and the terminal result in the same frame.
  const settled = registry.register({
    sessionId: "conv",
    kind: "shell",
    label: "boom",
    origin: "background",
  });
  registry.appendOutput(settled.id, "boom\n");
  registry.settle(settled.id, "failed", "Command exited with code 7", 7);
  const settledResult = await tool.execute(
    { id: settled.id },
    registryApi("conv", "call-2"),
    BACKGROUND_CONTEXT,
  );
  assert.equal(
    textOfResult(settledResult),
    "[job " + settled.id + " failed exit=7 lossy=false bytes=5] Command exited with code 7\nboom\n",
  );
});

test("job_output writes the consumed window through api.output before returning", async () => {
  const registry = new JobRegistry();
  const job = registry.register({
    sessionId: "conv",
    kind: "shell",
    label: "producer",
    origin: "foreground",
  });
  registry.appendOutput(job.id, "line one\nline two\n");
  registry.appendOutput(job.id, "line three\n");
  const written: string[] = [];
  const api = {
    conversationId: "conv",
    callId: "call-1",
    output(chunk: string | Uint8Array) {
      written.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    },
    retainedOutput: () => ({ text: "", truncated: false }),
  } as unknown as ToolExecutionApi;

  const result = await createJobOutput(registry, copyJson).execute(
    { id: job.id },
    api,
    BACKGROUND_CONTEXT,
  );
  const text = textOfResult(result);
  assert.equal(text.startsWith("[job " + job.id + " running exit=- lossy=false bytes=29]"), true);
  assert.equal(text.includes("line one\nline two\nline three"), true);

  // The run's progress slot received exactly the model-facing text, so an interruption
  // between execute returning and the terminal commit settles from the slot and still
  // delivers the window the cursor already consumed.
  assert.equal(written.join(""), text);
  // The returned result supplies its own output, so the slot copy is not doubled.
  assert.equal(result.output?.length, 1);
});

test("job_list caps the roster and says how many older jobs it left out", async () => {
  const registry = new JobRegistry();
  const ids: string[] = [];
  for (let index = 0; index < JOB_LIST_MAX_ROWS + 10; index += 1) {
    const job = registry.register({
      sessionId: "conv",
      kind: "shell",
      label: "command " + index,
      origin: "background",
    });
    ids.push(job.id);
    registry.settle(job.id, "completed", "Command exited with code 0", 0);
  }
  const tool = createJobList(registry, copyJson);
  const result = await tool.execute({}, registryApi("conv", "call-1"), BACKGROUND_CONTEXT);
  const lines = textOfResult(result).split("\n");
  // The newest rows are kept, one line each, and the cap is stated in the text.
  assert.equal(lines.length, JOB_LIST_MAX_ROWS + 1);
  assert.equal(lines[0]?.startsWith("[job " + String(ids[10]) + "] completed exit=0"), true);
  assert.equal(lines.at(-1), "… 10 older jobs omitted");

  // Both channels report the truncation: lines in the output, counts in details.
  const frame = result.details as Record<string, unknown>;
  const frameRows = frame["jobs"] as readonly Record<string, unknown>[];
  assert.equal(frameRows.length, JOB_LIST_MAX_ROWS);
  assert.equal(frameRows[0]?.["id"], ids[10]);
  assert.equal(frame["omitted"], 10);
  assert.equal(frame["total"], JOB_LIST_MAX_ROWS + 10);
  assert.equal(
    Buffer.byteLength(JSON.stringify(frame), "utf8") <= TOOL_RESULT_INLINE_MAX_BYTES,
    true,
  );

  const empty = await createJobList(new JobRegistry(), copyJson).execute(
    {},
    registryApi("conv", "call-2"),
    BACKGROUND_CONTEXT,
  );
  assert.equal(textOfResult(empty), "No jobs yet.");
});

test("createHostTools returns its extensions plus a teardown, with the boundary last", async () => {
  const surface = createHostTools({
    artifactDir: await tempDir(),
    jobs: new JobRegistry(),
    plan: new PlanModeProvider(),
    prompt: createPromptRegistry(),
    copyJson,
    hold: () => withCancel(BACKGROUND_CONTEXT),
    // No decision broker on this surface, so no waiting tool can call this.
    waitForDecision: (pending) => pending,
  });
  assert.equal(surface.extensions.at(-1)?.name, "tool-result-boundary");
  assert.equal(
    surface.extensions.some((extension) => extension.name === "job-controls"),
    true,
  );
  // Safe before any job ever started (host shutdown may close an idle surface), and
  // idempotent because the host calls it once and a failed run may call it again.
  await surface.close();
  await surface.close();
});

test(
  "a real bash job's kind is its tool name and its spilled output is reachable from the job facts",
  { timeout: 20_000 },
  async () => {
    const workspace = await tempDir();
    let jobId = "";
    const harness = await openToolHarness({
      workspace,
      reply: scripted([
        toolTurn(
          "bash",
          {
            command: "head -c 400000 /dev/zero | tr '\\0' z",
            description: "noisy output",
            run_in_background: true,
          },
          "bash-1",
        ),
        "done",
        () => toolTurn("job_list", {}, "jobs-1"),
        "done",
        () => toolTurn("job_output", { id: jobId }, "out-1"),
        "done",
      ]),
    });
    try {
      await harness.run("spill a lot", "jobs-spill");
      const first = (await harness.toolResults())[0] ?? ({} as ToolResultMessage);
      jobId = jobIdOf(first);
      assert.match(jobId, JOB_ID_PATTERN);
      // The hand-off result has no coordinate yet: the command is still running.
      assert.equal(details(first)["fullOutputPath"], undefined);

      await waitUntil(async () =>
        (await harness.jobRows()).some(
          (row) => row["id"] === jobId && row["status"] === "completed",
        ),
      );
      const rosterRow = (await harness.jobRows()).find((row) => row["id"] === jobId);
      // The hardcoded "shell" kind is gone: the row names the real tool.
      assert.equal(rosterRow?.["kind"], "bash");
      const spillPath = rosterRow?.["fullOutputPath"];
      assert.equal(typeof spillPath, "string");
      assert.ok(typeof spillPath === "string");
      // Pi spills the complete output; the job ring kept only its settled tail.
      assert.equal(await readFile(spillPath, "utf8"), "z".repeat(400_000));

      await harness.run("list it", "jobs-spill-list");
      await harness.run("read it", "jobs-spill-read");
      const results = await harness.toolResults();
      const listed = rows(results[1] ?? ({} as ToolResultMessage));
      assert.equal(listed[0]?.["kind"], "bash");
      assert.equal(listed[0]?.["fullOutputPath"], spillPath);
      const read = details(results[2] ?? ({} as ToolResultMessage));
      assert.equal(read["lossy"], true);
      assert.equal(read["fullOutputPath"], spillPath);
      // The model-facing read ends with the notice naming the file with the full output.
      assert.equal(
        textOf(results[2] ?? ({} as ToolResultMessage)).endsWith(
          "[some output was dropped from memory; full output: " + spillPath + "]",
        ),
        true,
      );
    } finally {
      await harness.close();
    }
  },
);

test("a bash call without the required description is rejected before it runs", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    // The model omits the first required parameter: Pi's argument validation refuses
    // the call and reports the retry text, so no command ever starts.
    reply: scripted([toolTurn("bash", { command: "echo hi" }, "bash-no-description"), "done"]),
  });
  try {
    await harness.run("run it without a description", "jobs-no-description");
    const [result] = await harness.toolResults();
    assert.ok(result !== undefined);
    assert.equal(result.isError, true);
    const text = textOf(result);
    assert.equal(text.includes('Validation failed for tool "bash"'), true);
    // Pi 1.5.0 validates on pi-schema: `<path>: <message>` ("missing") replaces TypeBox's
    // "must have required properties description" sentence.
    assert.equal(text.includes("- description: missing"), true);
  } finally {
    await harness.close();
  }
});
