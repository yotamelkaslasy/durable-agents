import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import type { ToolExecutionApi, ToolRegistration } from "@earendil-works/pi-durable";
import { hostSettingsDefaults, type HostSettings } from "@durable-agents/contracts";
import {
  JOB_MAX_CONCURRENT_PER_SESSION,
  JobRegistry,
  type JobSettlementEntry,
} from "@durable-agents/host-jobs";
import {
  TerminalSessionService,
  terminalSessionId,
  type TerminalBackend,
  type TerminalBackendSession,
  type TerminalBackendSpawnSpec,
  type TerminalReadRequest,
  type TerminalReadResult,
  type TerminalSendOperation,
  type TerminalSendRead,
  type TerminalSendRequest,
  type TerminalSendResult,
  type TerminalSessionStatus,
  type TerminalSignal,
  type TerminalSignalResult,
} from "@durable-agents/host-terminal";
import {
  TERMINAL_ABORTED,
  TERMINAL_INVALID_ARGUMENT,
  TERMINAL_WORKSPACE_REQUIRED,
  createTerminalTools,
} from "./terminal.js";
import type {
  TerminalBackgroundSendDetails,
  TerminalReadDetails,
  TerminalSendDetails,
  TerminalSignalDetails,
  TerminalSpawnDetails,
} from "./terminal-render.js";
import type { TerminalToolFailureDetails } from "./terminal.js";
import { approvalSummary, MUTATING_TOOL_NAMES } from "./permission.js";
import { Value } from "typebox/value";

const encoder = new TextEncoder();

const SETTLED: TerminalSendResult = {
  viewport: "out",
  waitReason: "stdin_read",
  sessionStatus: { kind: "running" },
  truncated: false,
};

/** A send the test settles by hand. */
class FakeSend implements TerminalSendOperation {
  readonly done: Promise<TerminalSendResult>;
  canceled = false;
  /** Reads the operation's consuming reader hands over; an empty queue reads an empty delta. */
  readonly reads: TerminalSendRead[] = [];
  private resolveDone!: (result: TerminalSendResult) => void;
  private rejectDone!: (error: unknown) => void;

  constructor() {
    this.done = new Promise<TerminalSendResult>((resolve, reject) => {
      this.resolveDone = resolve;
      this.rejectDone = reject;
    });
  }

  consumeOutput(): TerminalSendRead {
    return this.reads.shift() ?? { delta: "", truncated: false };
  }

  cancel(): boolean {
    if (this.canceled) return false;
    this.canceled = true;
    return true;
  }

  settle(result: TerminalSendResult = SETTLED): void {
    this.resolveDone(result);
  }

  fail(error: unknown): void {
    this.rejectDone(error);
  }
}

/** A backend session the test drives: no PTY, just the seam's contract. */
class FakeSession implements TerminalBackendSession {
  motd = "welcome to fake";
  pid = 4242;
  statusValue: TerminalSessionStatus = { kind: "running" };
  readResult: TerminalReadResult = {
    text: "retained",
    totalLines: 1,
    lineBegin: 0,
    lineEnd: 1,
    truncated: false,
  };
  signalResult: TerminalSignalResult = { delivered: true, targetPgid: 99 };
  readonly sends: FakeSend[] = [];
  readonly signals: TerminalSignal[] = [];
  readonly readRequests: TerminalReadRequest[] = [];
  closes = 0;
  closeGate: Promise<void> | undefined;
  closeFailure: Error | undefined;
  autoSettle: TerminalSendResult | undefined = SETTLED;

  startSend(request: TerminalSendRequest): TerminalSendOperation {
    const send = new FakeSend();
    this.sends.push(send);
    request.signal?.addEventListener("abort", () => send.cancel(), { once: true });
    if (this.autoSettle !== undefined) send.settle(this.autoSettle);
    return send;
  }

  read(request: TerminalReadRequest): TerminalReadResult {
    this.readRequests.push(request);
    return this.readResult;
  }

  async signal(signal: TerminalSignal): Promise<TerminalSignalResult> {
    this.signals.push(signal);
    return this.signalResult;
  }

  status(): TerminalSessionStatus {
    return this.statusValue;
  }

  async close(): Promise<void> {
    this.closes += 1;
    if (this.closeGate !== undefined) await this.closeGate;
    if (this.closeFailure !== undefined) throw this.closeFailure;
  }
}

interface FakeBackendControl {
  readonly backend: TerminalBackend;
  readonly sessions: FakeSession[];
  readonly specs: TerminalBackendSpawnSpec[];
  /** Answer the next spawn with this session, or a fresh one when omitted. */
  queue(session?: FakeSession): void;
}

function fakeBackend(): FakeBackendControl {
  const sessions: FakeSession[] = [];
  const specs: TerminalBackendSpawnSpec[] = [];
  let next: FakeSession | undefined;
  const backend: TerminalBackend = {
    type: "shell",
    async spawn(spec) {
      specs.push(spec);
      const session = next ?? new FakeSession();
      next = undefined;
      sessions.push(session);
      return session;
    },
  };
  return {
    backend,
    sessions,
    specs,
    queue(session) {
      next = session ?? new FakeSession();
    },
  };
}

interface HarnessOptions {
  readonly jobs?: JobRegistry;
  readonly onJobsChanged?: (sessionId: string) => void;
  readonly hostSettings?: () => HostSettings;
}

interface Harness {
  readonly service: TerminalSessionService;
  readonly backend: FakeBackendControl;
  readonly tools: readonly ToolRegistration[];
  readonly jobs?: JobRegistry;
}

function harness(maxResultBytes?: number, extra: HarnessOptions = {}): Harness {
  const backend = fakeBackend();
  const service = new TerminalSessionService();
  service.registerBackend(backend.backend);
  const options = {
    terminals: service,
    ...(maxResultBytes === undefined ? {} : { maxResultBytes }),
    ...(extra.jobs === undefined ? {} : { jobs: extra.jobs }),
    ...(extra.onJobsChanged === undefined ? {} : { onJobsChanged: extra.onJobsChanged }),
    ...(extra.hostSettings === undefined ? {} : { hostSettings: extra.hostSettings }),
  };
  return {
    service,
    backend,
    tools: createTerminalTools(options),
    ...(extra.jobs === undefined ? {} : { jobs: extra.jobs }),
  };
}

/** Wait for a condition the background pump reaches on its own timer, or fail the test. */
async function waitFor(
  condition: () => boolean,
  timeoutMs = 1_000,
  intervalMs = 20,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("condition not reached before the test timeout");
    await new Promise((resolveWait) => setTimeout(resolveWait, intervalMs));
  }
}

/** Let the settled operation's handlers run before reading the job's terminal record. */
async function settled(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

/** Capture the durable settlement facts one test's registry records (the J6 journal seam). */
function settlementsOf(jobs: JobRegistry): readonly JobSettlementEntry[] {
  const entries: JobSettlementEntry[] = [];
  jobs.attachJournal({ registered: () => {}, settled: (entry) => entries.push(entry) });
  return entries;
}

function tool(tools: readonly ToolRegistration[], name: string): ToolRegistration {
  const found = tools.find((candidate) => candidate.name === name);
  assert.ok(found, `the ${name} tool is registered`);
  return found;
}

/**
 * The call's environment: a session key, the effective cwd (`null` = no environment) and
 * cancellation. `null` rather than `undefined` so a test can omit the environment explicitly.
 */
function api(
  conversationId = 7,
  cwd: string | null = "/ws",
  abortSignal?: AbortSignal,
): ToolExecutionApi {
  return {
    conversationId,
    ...(cwd === null ? {} : { env: { cwd } }),
    ...(abortSignal === undefined ? {} : { abortSignal }),
  } as unknown as ToolExecutionApi;
}

function context(abortSignal?: AbortSignal): never {
  return (abortSignal === undefined ? {} : { abortSignal }) as never;
}

function outputText(result: { output?: readonly { type: string; text?: string }[] }): string {
  const block = result.output?.[0];
  assert.equal(block?.type, "text");
  return block?.text ?? "";
}

function bytes(text: string): number {
  return encoder.encode(text).byteLength;
}

function failureOf(result: { details?: unknown }): TerminalToolFailureDetails {
  return result.details as TerminalToolFailureDetails;
}

test("terminal_open spawns under the session key and the call's effective cwd", async () => {
  const { tools, backend } = harness();
  const result = await tool(tools, "terminal_open").execute(
    { type: "shell", name: "main" },
    api(7, "/ws"),
    context(),
  );
  assert.equal(result.isError, undefined);
  const spec = backend.specs[0];
  assert.ok(spec !== undefined);
  assert.equal(spec.type, "shell");
  assert.equal(spec.name, "main");
  assert.equal(spec.cwd, "/ws");
  assert.equal(spec.sessionId, terminalSessionId("pty-1"));
  assert.equal(spec.owner, "7");
  assert.ok(spec.signal instanceof AbortSignal);
  const details = result.details as TerminalSpawnDetails;
  assert.deepEqual(details, {
    sessionId: "pty-1",
    name: "main",
    type: "shell",
    pid: 4242,
    status: { kind: "running" },
    motd: "welcome to fake",
  });
  // details is the canonical value programs receive too.
  assert.deepEqual(result.structuredOutput, details);
  assert.equal(
    outputText(result),
    "started terminal session pty-1 (main) [type: shell]\nwelcome to fake",
  );
});

test("terminal_open resolves a relative cwd against the call's directory", async () => {
  const { tools, backend } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell", cwd: "sub" }, api(), context());
  assert.equal(backend.specs[0]?.cwd, resolve("/ws", "sub"));
});

test("terminal_open without a workspace cwd is a typed refusal naming env.cwd", async () => {
  const { tools, backend } = harness();
  const result = await tool(tools, "terminal_open").execute(
    { type: "shell" },
    api(7, null),
    context(),
  );
  assert.equal(result.isError, true);
  assert.deepEqual(failureOf(result), {
    code: TERMINAL_WORKSPACE_REQUIRED,
    error: "the terminal_open tool requires the call's workspace cwd (env.cwd)",
  });
  assert.equal(
    outputText(result),
    `${TERMINAL_WORKSPACE_REQUIRED}: the terminal_open tool requires the call's workspace cwd (env.cwd)`,
  );
  assert.deepEqual(backend.specs, []);
});

test("a foreign owner gets FOREIGN_SESSION from every operation", async () => {
  const { tools } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(7), context());
  const operations = [
    ["terminal_send", { sessionId: "pty-1", text: "hello" }],
    ["terminal_read", { sessionId: "pty-1" }],
    ["terminal_signal", { sessionId: "pty-1", signal: "SIGINT" }],
    ["terminal_close", { sessionId: "pty-1" }],
  ] as const;
  for (const [name, args] of operations) {
    const result = await tool(tools, name).execute(args as never, api(8), context());
    assert.equal(result.isError, true, name);
    assert.equal(failureOf(result).code, "FOREIGN_SESSION", name);
  }
  const listed = await tool(tools, "terminal_list").execute({}, api(8), context());
  assert.deepEqual(listed.details, []);
});

test("an unknown session id is a typed NO_SESSION refusal for every operation", async () => {
  const { tools } = harness();
  const operations = [
    ["terminal_send", { sessionId: "pty-404", text: "hello" }],
    ["terminal_read", { sessionId: "pty-404" }],
    ["terminal_signal", { sessionId: "pty-404", signal: "SIGKILL" }],
    ["terminal_close", { sessionId: "pty-404" }],
  ] as const;
  for (const [name, args] of operations) {
    const result = await tool(tools, name).execute(args as never, api(), context());
    assert.equal(result.isError, true, name);
    assert.equal(failureOf(result).code, "NO_SESSION", name);
  }
});

test("one exclusive send: a second send while the first is pending is SEND_ACTIVE", async () => {
  const { tools, backend } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  session.autoSettle = undefined;
  const send = tool(tools, "terminal_send");
  const first = send.execute({ sessionId: "pty-1", text: "one" }, api(), context());
  // The first call registered its operation synchronously before awaiting it.
  const second = await send.execute({ sessionId: "pty-1", text: "two" }, api(), context());
  assert.equal(second.isError, true);
  assert.equal(failureOf(second).code, "SEND_ACTIVE");
  session.sends[0]?.settle(SETTLED);
  const settled = await first;
  assert.deepEqual(settled.details, { kind: "foreground", ...SETTLED });
});

test("terminal_close removes the session; the next operation is NO_SESSION", async () => {
  const { tools } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const closed = await tool(tools, "terminal_close").execute(
    { sessionId: "pty-1" },
    api(),
    context(),
  );
  assert.deepEqual(closed.details, { sessionId: "pty-1", outcome: "closed" });
  assert.equal(outputText(closed), "closed terminal session pty-1");
  const listed = await tool(tools, "terminal_list").execute({}, api(), context());
  assert.deepEqual(listed.details, []);
  const sent = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "hello" },
    api(),
    context(),
  );
  assert.equal(failureOf(sent).code, "NO_SESSION");
});

test("terminal_close reports already-closing for a concurrent close of the same session", async () => {
  const { tools, backend } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  let release!: () => void;
  session.closeGate = new Promise<void>((resolveGate) => {
    release = resolveGate;
  });
  const close = tool(tools, "terminal_close");
  const first = close.execute({ sessionId: "pty-1" }, api(), context());
  const second = close.execute({ sessionId: "pty-1" }, api(), context());
  release();
  const [closed, already] = await Promise.all([first, second]);
  assert.deepEqual(closed.details, { sessionId: "pty-1", outcome: "closed" });
  assert.deepEqual(already.details, { sessionId: "pty-1", outcome: "already-closing" });
  assert.equal(outputText(already), "terminal session pty-1 was already closing");
});

test("terminal_send passes the timeout wait reason and an exited status through", async () => {
  const { tools, backend } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  session.autoSettle = {
    viewport: "",
    waitReason: "timeout",
    sessionStatus: { kind: "exited", exitCode: null, signal: "SIGINT" },
    truncated: false,
  };
  const result = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "sleep 30" },
    api(),
    context(),
  );
  const details = result.details as TerminalSendDetails;
  assert.deepEqual(details, {
    kind: "foreground",
    viewport: "",
    waitReason: "timeout",
    sessionStatus: { kind: "exited", exitCode: null, signal: "SIGINT" },
    truncated: false,
  });
  assert.equal(
    outputText(result),
    "(no new output)\n[wait: timeout]\n[session: exited code=null signal=SIGINT]",
  );
});

test("terminal_send keeps the canonical viewport uncapped and bounds only the model text", async () => {
  const { tools, backend } = harness(128);
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  session.autoSettle = {
    viewport: "v".repeat(1_000),
    waitReason: "inferred_idle",
    sessionStatus: { kind: "running" },
    truncated: true,
  };
  const result = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "sleep 1" },
    api(),
    context(),
  );
  const details = result.details as TerminalSendDetails;
  assert.equal(details.viewport.length, 1_000);
  assert.equal(details.truncated, true);
  assert.ok(bytes(outputText(result)) <= 128);
  assert.ok(outputText(result).endsWith("[output truncated]"));
});

test("a forced undeclared run_in_background is refused, never started", async () => {
  const { tools, backend } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  const result = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "hello", run_in_background: true } as never,
    api(),
    context(),
  );
  assert.equal(result.isError, true);
  assert.equal(failureOf(result).code, TERMINAL_INVALID_ARGUMENT);
  assert.match(failureOf(result).error, /background terminal sends are disabled/);
  assert.deepEqual(session.sends, []);
});

/** The host settings a live-cap test reads, with one terminal field overridden. */
function settingsWithCap(maxResultBytes: number): HostSettings {
  const defaults = hostSettingsDefaults("openrouter/test-model");
  return { ...defaults, terminal: { ...defaults.terminal, maxResultBytes } };
}

test("the live settings reader caps each call's model text in place of a fixed cap", async () => {
  let cap = 1_000;
  const { tools, backend } = harness(undefined, { hostSettings: () => settingsWithCap(cap) });
  // A settings reader supersedes the fixed value, including one the constructor would refuse.
  const service = new TerminalSessionService();
  assert.doesNotThrow(() =>
    createTerminalTools({
      terminals: service,
      maxResultBytes: 1,
      hostSettings: () => settingsWithCap(1_000),
    }),
  );
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  session.autoSettle = {
    viewport: "v".repeat(500),
    waitReason: "inferred_idle",
    sessionStatus: { kind: "running" },
    truncated: false,
  };
  const wide = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "echo" },
    api(),
    context(),
  );
  assert.equal((wide.details as TerminalSendDetails).viewport.length, 500);
  assert.ok(bytes(outputText(wide)) <= 1_000);

  // The next call reads the saved value: the cap is per call, not per factory.
  cap = 64;
  const narrow = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "echo" },
    api(),
    context(),
  );
  assert.ok(bytes(outputText(narrow)) <= 64);
  assert.ok(outputText(narrow).endsWith("[output truncated]"));

  // The boundary keeps upstream's fixed minimum even if a reader returns an impossible cap.
  cap = 1;
  const floored = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "echo" },
    api(),
    context(),
  );
  assert.ok(bytes(outputText(floored)) <= 64);
  assert.ok(outputText(floored).endsWith("[output truncated]"));
});

test("a background send registers a pty-send job and returns its id at once", async () => {
  const jobs = new JobRegistry(() => 0, "t");
  const changes: string[] = [];
  const { tools, backend } = harness(undefined, {
    jobs,
    onJobsChanged: (sessionId) => changes.push(sessionId),
  });
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  session.autoSettle = undefined;
  const result = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "make", run_in_background: true } as never,
    api(),
    context(),
  );
  const details = result.details as TerminalBackgroundSendDetails;
  assert.deepEqual(details, { kind: "background", jobId: "job-t-1" });
  // details and structuredOutput are the same canonical value a program reads.
  assert.deepEqual(result.structuredOutput, details);
  assert.equal(outputText(result), "started background job job-t-1");
  const schema = tool(tools, "terminal_send").structuredOutputSchema;
  assert.ok(schema !== undefined);
  assert.equal(Value.Check(schema, details), true);
  const [record] = jobs.list("7");
  assert.ok(record !== undefined);
  assert.equal(record.kind, "pty-send");
  assert.equal(record.label, "pty-1: make");
  assert.equal(record.origin, "background");
  assert.equal(record.status, "running");
  assert.deepEqual(changes, ["7"], "the roster is told when the job registers");

  // Enter alone is upstream's "(input)" placeholder in the job label.
  session.sends[0]?.settle();
  await settled();
  const second = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "", run_in_background: true } as never,
    api(),
    context(),
  );
  assert.equal((second.details as TerminalBackgroundSendDetails).jobId, "job-t-2");
  assert.equal(jobs.list("7")[1]?.label, "pty-1: (input)");
  session.sends[1]?.settle();
  await settled();
});

test("a background send pumps output into the job ring and flushes the tail at settlement", async () => {
  const jobs = new JobRegistry(() => 0, "t");
  const settlements = settlementsOf(jobs);
  const changes: string[] = [];
  const { tools, backend } = harness(undefined, {
    jobs,
    onJobsChanged: (sessionId) => changes.push(sessionId),
  });
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  session.autoSettle = undefined;
  const result = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "long command", run_in_background: true } as never,
    api(),
    context(),
  );
  const jobId = (result.details as TerminalBackgroundSendDetails).jobId;
  const live = session.sends[0];
  assert.ok(live !== undefined);
  const ring = (): string =>
    jobs
      .readAt(jobId, 0)
      .chunks.map((chunk) => chunk.text)
      .join("");

  // The pump delivers live output before the operation settles.
  live.reads.push({ delta: "first\n", truncated: false });
  await waitFor(() => ring() === "first\n");
  assert.equal(ring(), "first\n");

  // The final consume at settlement is the tail the pump may not have reached yet; upstream's
  // renderSendRead marks the operation's own truncation in the ring.
  live.reads.push({ delta: "tail\n", truncated: true });
  live.settle();
  await settled();
  assert.equal(ring(), "first\ntail\n[output truncated]");
  const [record] = jobs.list("7");
  assert.equal(record?.status, "completed");
  assert.equal(record?.detail, "wait: stdin_read");
  assert.deepEqual(changes, ["7", "7"], "the roster is told at registration and settlement");
  // A fulfilled operation reported its own terminal outcome.
  assert.deepEqual(
    settlements.map((entry) => ({
      status: entry.status,
      cause: entry.cause,
      producerReported: entry.producerReported,
    })),
    [{ status: "completed", cause: "producer", producerReported: true }],
  );

  // The timer is cleared at settlement: a late delta never reaches the ring.
  live.reads.push({ delta: "late\n", truncated: false });
  await new Promise((resolveWait) => setTimeout(resolveWait, 150));
  assert.equal(ring(), "first\ntail\n[output truncated]");
});

test("job_kill reaches the live background send and settles the job killed", async () => {
  const jobs = new JobRegistry(() => 0, "t");
  const settlements = settlementsOf(jobs);
  const { tools, backend } = harness(undefined, { jobs });
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  session.autoSettle = undefined;
  const result = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "tail -f log", run_in_background: true } as never,
    api(),
    context(),
  );
  const jobId = (result.details as TerminalBackgroundSendDetails).jobId;
  const live = session.sends[0];
  assert.ok(live !== undefined);
  assert.equal(jobs.kill(jobId, "7", "not needed"), "requested");
  // The registry's kill hook reaches the backend operation, whose cancel sends SIGINT.
  assert.equal(live.canceled, true);
  live.settle();
  await settled();
  const [record] = jobs.list("7");
  assert.equal(record?.status, "killed");
  assert.equal(record?.detail, "wait: stdin_read; not needed");
  // The stopped operation still fulfilled with a terminal result: the producer reported it,
  // and the cause names the recorded kill rather than the producer.
  assert.deepEqual(
    settlements.map((entry) => ({
      status: entry.status,
      cause: entry.cause,
      producerReported: entry.producerReported,
    })),
    [{ status: "killed", cause: "kill", producerReported: true }],
  );
});

test("a rejected background operation settles its job failed with the message", async () => {
  const jobs = new JobRegistry(() => 0, "t");
  const settlements = settlementsOf(jobs);
  const { tools, backend } = harness(undefined, { jobs });
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  session.autoSettle = undefined;
  const result = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "cat", run_in_background: true } as never,
    api(),
    context(),
  );
  assert.equal((result.details as TerminalBackgroundSendDetails).jobId, "job-t-1");
  session.sends[0]?.fail(new Error("the pty vanished"));
  await settled();
  const [record] = jobs.list("7");
  assert.equal(record?.status, "failed");
  assert.equal(record?.detail, "the pty vanished");
  // A rejection is no terminal outcome: the durable record says so.
  assert.deepEqual(
    settlements.map((entry) => ({
      status: entry.status,
      cause: entry.cause,
      producerReported: entry.producerReported,
    })),
    [{ status: "failed", cause: "producer", producerReported: false }],
  );
});

test("a background send the job cap refuses is a structured error result, never a started send", async () => {
  const jobs = new JobRegistry(() => 0, "t");
  for (let index = 0; index < JOB_MAX_CONCURRENT_PER_SESSION; index += 1) {
    jobs.register({
      sessionId: "7",
      kind: "pty-send",
      label: `job ${index}`,
      origin: "background",
    });
  }
  const { tools, backend } = harness(undefined, { jobs });
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  session.autoSettle = undefined;
  const result = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "make", run_in_background: true } as never,
    api(),
    context(),
  );
  assert.equal(result.isError, true);
  const failure = failureOf(result);
  assert.equal(failure.code, "JOB_LIMIT_REACHED");
  assert.match(failure.error, /background job limit reached/);
  assert.deepEqual(session.sends, []);
  assert.equal(jobs.list("7").length, JOB_MAX_CONCURRENT_PER_SESSION);
});

test("a background send to an unknown session settles its failed job and reports NO_SESSION", async () => {
  const jobs = new JobRegistry(() => 0, "t");
  const settlements = settlementsOf(jobs);
  const { tools } = harness(undefined, { jobs });
  const result = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-404", text: "x", run_in_background: true } as never,
    api(),
    context(),
  );
  assert.equal(failureOf(result).code, "NO_SESSION");
  const [record] = jobs.list("7");
  assert.equal(record?.status, "failed");
  assert.match(record?.detail ?? "", /unknown PTY session pty-404/);
  // A start the producer never began reports no terminal outcome either.
  assert.deepEqual(
    settlements.map((entry) => ({
      status: entry.status,
      cause: entry.cause,
      producerReported: entry.producerReported,
    })),
    [{ status: "failed", cause: "producer", producerReported: false }],
  );
});

test("terminal_read validates its bounds before the seam", async () => {
  const { tools, backend } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  for (const args of [
    { sessionId: "pty-1", offset: -1 },
    { sessionId: "pty-1", offset: 1.5 },
    { sessionId: "pty-1", count: 0 },
    { sessionId: "pty-1", count: 2.5 },
  ]) {
    const result = await tool(tools, "terminal_read").execute(args as never, api(), context());
    assert.equal(result.isError, true);
    assert.equal(failureOf(result).code, TERMINAL_INVALID_ARGUMENT);
  }
  assert.deepEqual(session.readRequests, []);
});

test("terminal_read commits the canonical page and renders its pagination", async () => {
  const { tools, backend } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  session.readResult = { text: "a\nb", totalLines: 2, lineBegin: 0, lineEnd: 2, truncated: true };
  const result = await tool(tools, "terminal_read").execute(
    { sessionId: "pty-1", offset: 0, count: 2 },
    api(),
    context(),
  );
  assert.deepEqual(result.details, session.readResult);
  assert.deepEqual(session.readRequests, [{ offset: 0, count: 2 }]);
  assert.equal(outputText(result), "a\nb\n[lines: 0-2 of 2]\n[output truncated]");
  const details = result.details as TerminalReadDetails;
  assert.equal(details.lineBegin, 0);
});

test("terminal_signal delivers upstream's acknowledgement", async () => {
  const { tools, backend } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  const result = await tool(tools, "terminal_signal").execute(
    { sessionId: "pty-1", signal: "SIGINT" },
    api(),
    context(),
  );
  assert.deepEqual(result.details, { delivered: true, targetPgid: 99 });
  assert.deepEqual(result.details as TerminalSignalDetails, { delivered: true, targetPgid: 99 });
  assert.equal(outputText(result), "delivered SIGINT to foreground process group 99");
  assert.deepEqual(session.signals, ["SIGINT"]);
});

test("terminal_list lists only the caller's sessions", async () => {
  const { tools } = harness();
  const open = tool(tools, "terminal_open");
  await open.execute({ type: "shell", name: "one" }, api(7), context());
  await open.execute({ type: "shell", name: "two" }, api(7), context());
  await open.execute({ type: "shell" }, api(8), context());
  const listed = await tool(tools, "terminal_list").execute({}, api(7), context());
  assert.deepEqual(listed.details, [
    {
      sessionId: "pty-1",
      name: "one",
      type: "shell",
      pid: 4242,
      status: { kind: "running" },
    },
    {
      sessionId: "pty-2",
      name: "two",
      type: "shell",
      pid: 4242,
      status: { kind: "running" },
    },
  ]);
  assert.equal(
    outputText(listed),
    "pty-1 (one) [shell] running pid=4242\npty-2 (two) [shell] running pid=4242",
  );
});

test("an unexpected seam failure is reported by its message, not a bare throw", async () => {
  const { tools, backend } = harness();
  backend.backend.spawn = async () => {
    throw new Error("the backend crashed");
  };
  const result = await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  assert.equal(result.isError, true);
  assert.deepEqual(result.details, { error: "the backend crashed" });
  assert.equal(outputText(result), "the backend crashed");
});

test("caller cancellation maps to TERMINAL_ABORTED", async () => {
  const { tools, backend } = harness();
  const controller = new AbortController();
  controller.abort();
  const openResult = await tool(tools, "terminal_open").execute(
    { type: "shell" },
    api(7, "/ws", controller.signal),
    context(controller.signal),
  );
  assert.equal(openResult.isError, true);
  assert.equal(failureOf(openResult).code, TERMINAL_ABORTED);
  assert.deepEqual(backend.specs, []);
});

test("an aborted send settles as TERMINAL_ABORTED", async () => {
  const { tools, backend } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  session.autoSettle = undefined;
  const controller = new AbortController();
  const pending = tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "cat" },
    api(7, "/ws", controller.signal),
    context(controller.signal),
  );
  session.sends[0]?.fail(new DOMException("This operation was aborted", "AbortError"));
  const result = await pending;
  assert.equal(result.isError, true);
  assert.equal(failureOf(result).code, TERMINAL_ABORTED);
});

test("a send the caller cancelled after settlement reports TERMINAL_ABORTED", async () => {
  const { tools, backend } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  const session = backend.sessions[0];
  assert.ok(session !== undefined);
  session.autoSettle = SETTLED;
  const controller = new AbortController();
  controller.abort();
  const result = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "hello" },
    api(7, "/ws", controller.signal),
    context(controller.signal),
  );
  assert.equal(result.isError, true);
  assert.equal(failureOf(result).code, TERMINAL_ABORTED);
  assert.deepEqual(failureOf(result), { code: TERMINAL_ABORTED, error: "terminal send aborted" });
});

test("the service disposes cleanly after these tool calls", async () => {
  // Guards the fake harness itself: a service with one live session closes cleanly.
  const { service, tools } = harness();
  await tool(tools, "terminal_open").execute({ type: "shell" }, api(), context());
  await service.close();
  assert.deepEqual(service.list("7"), []);
});

test("createTerminalTools rejects an invalid maxResultBytes at construction", () => {
  const service = new TerminalSessionService();
  assert.throws(
    () => createTerminalTools({ terminals: service, maxResultBytes: 63 }),
    /maxResultBytes must be a safe integer of at least 64/,
  );
  assert.throws(
    () => createTerminalTools({ terminals: service, maxResultBytes: 1.5 }),
    /maxResultBytes must be a safe integer of at least 64/,
  );
  assert.equal(createTerminalTools({ terminals: service, maxResultBytes: 64 }).length, 6);
});

test("the four terminal tools that execute or control a process are mutating and summarised", () => {
  const mutating = ["terminal_open", "terminal_send", "terminal_signal", "terminal_close"];
  for (const name of mutating) assert.equal(MUTATING_TOOL_NAMES.has(name), true, name);
  assert.equal(MUTATING_TOOL_NAMES.has("terminal_read"), false);
  assert.equal(MUTATING_TOOL_NAMES.has("terminal_list"), false);
  assert.equal(approvalSummary("terminal_open", { type: "shell" }), "Open a shell terminal");
  assert.equal(approvalSummary("terminal_open", {}), "Open a terminal");
  assert.equal(
    approvalSummary("terminal_send", { sessionId: "pty-1" }),
    "Send input to a terminal",
  );
  assert.equal(approvalSummary("terminal_signal", {}), "Signal a terminal process group");
  assert.equal(approvalSummary("terminal_close", {}), "Close a terminal session");
});
