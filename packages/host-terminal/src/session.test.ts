import assert from "node:assert/strict";
import { test } from "node:test";
import { resolvePtyConfig, type PtyConfig, type PtyConfigInput } from "./config.js";
import type { PtyProcessHandle, TerminalForeground } from "./process.js";
import { CONTROLLED_PROMPT, PROMPT_MARKER_PREFIX } from "./sanitize.js";
import { LocalPtySession } from "./session.js";
import type { TerminalOutcome, TerminalSendOperation, TerminalSignal } from "./types.js";

/** Fast bounds for tests; the composition's defaults are upstream's. */
function testConfig(overrides: PtyConfigInput = {}): PtyConfig {
  return resolvePtyConfig({
    pollIntervalMs: 5,
    exactProbeAfterMs: 20,
    idleSilenceMs: 80,
    handoffGraceMs: 5,
    promptTailGraceMs: 0,
    timeoutMs: 400,
    disposeGraceMs: 20,
    ...overrides,
  });
}

/** A fake PTY process: the test decides data, foreground facts and exit. */
class FakeProcess implements PtyProcessHandle {
  readonly pid = 700;
  readonly done: Promise<TerminalOutcome>;
  foreground: TerminalForeground | undefined;
  readonly writes: string[] = [];
  readonly signals: TerminalSignal[] = [];
  terminateCalls = 0;
  terminateFailure: Error | undefined;
  private resolveDone!: (outcome: TerminalOutcome) => void;
  private exited = false;
  private readonly dataListeners = new Set<(data: string) => void>();
  private readonly exitListeners = new Set<(outcome: TerminalOutcome) => void>();

  constructor() {
    this.done = new Promise<TerminalOutcome>((resolve) => {
      this.resolveDone = resolve;
    });
  }

  emit(data: string): void {
    for (const listener of this.dataListeners) listener(data);
  }

  /** Emit the controlled prompt exactly as the backend's bash would. */
  emitPrompt(preamble = ""): void {
    this.emit(`${preamble}\u001b]${PROMPT_MARKER_PREFIX}0\u0007${CONTROLLED_PROMPT}`);
  }

  exit(outcome: TerminalOutcome = { exitCode: 0, signal: null }): void {
    if (this.exited) return;
    this.exited = true;
    this.resolveDone(outcome);
    for (const listener of this.exitListeners) listener(outcome);
  }

  onData(listener: (data: string) => void): () => void {
    this.dataListeners.add(listener);
    return () => {
      this.dataListeners.delete(listener);
    };
  }

  onExit(listener: (outcome: TerminalOutcome) => void): () => void {
    this.exitListeners.add(listener);
    return () => {
      this.exitListeners.delete(listener);
    };
  }

  write(data: string): void {
    if (this.exited) throw new Error("terminal process has exited");
    this.writes.push(data);
  }

  inspectForeground(): TerminalForeground | undefined {
    return this.foreground;
  }

  signalForeground(signal: TerminalSignal): Promise<number> {
    this.signals.push(signal);
    return Promise.resolve(this.foreground?.processGroupId ?? 0);
  }

  terminate(): Promise<void> {
    this.terminateCalls += 1;
    if (this.terminateFailure !== undefined) {
      const failure = this.terminateFailure;
      this.terminateFailure = undefined;
      return Promise.reject(failure);
    }
    if (!this.exited) this.exit();
    return Promise.resolve();
  }
}

/** Wait for a send to settle, failing the test rather than hanging it. */
async function settled(operation: TerminalSendOperation): Promise<Awaited<typeof operation.done>> {
  return await Promise.race([
    operation.done,
    new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error("send did not settle")), 3_000);
    }),
  ]);
}

function liveSession(process: FakeProcess, config: PtyConfig = testConfig()): LocalPtySession {
  process.foreground = { processGroupId: process.pid, inputWaiting: false };
  return new LocalPtySession(process, config);
}

/** Reach the first prompt: the startup send settles only on the prompt tier. */
async function ready(session: LocalPtySession, process: FakeProcess): Promise<void> {
  const initialized = session.initialize();
  process.emitPrompt();
  await initialized;
}

test("startup readiness captures the motd through the prompt tier", async () => {
  const process = new FakeProcess();
  const session = liveSession(process);
  const initialized = session.initialize();
  process.emitPrompt("welcome\r\n");
  await initialized;
  assert.match(session.motd, /welcome/);
  assert.match(session.motd, /da> /);
  assert.deepEqual(session.status(), { kind: "running" });
  assert.deepEqual(process.writes, []);
});

test("startup rejects on the timeout tier when the shell never reaches a prompt", async () => {
  const process = new FakeProcess();
  const session = new LocalPtySession(process, testConfig({ timeoutMs: 120 }));
  await assert.rejects(session.initialize(), /did not reach readiness before the startup timeout/);
});

test("the prompt tier settles stdin_read when the shell owns the foreground", async () => {
  const process = new FakeProcess();
  const session = liveSession(process);
  await ready(session, process);
  process.emitPrompt();
  const operation = session.startSend({ text: "echo hi", submit: true });
  process.emit("hi\r\n");
  process.emitPrompt();
  const result = await settled(operation);
  assert.equal(result.waitReason, "stdin_read");
  assert.deepEqual(process.writes, ["echo hi\r"]);
  assert.match(result.viewport, /hi/);
});

test("the Linux syscall tier settles stdin_read for a changed foreground group that waits on stdin", async () => {
  const process = new FakeProcess();
  const session = liveSession(process);
  await ready(session, process);
  // The write starts while the shell owns the foreground; a child then takes its own
  // process group and blocks reading the tty. The changed group is the new evidence.
  process.foreground = { processGroupId: process.pid, inputWaiting: false };
  const operation = session.startSend({ text: "cat", submit: true });
  setTimeout(() => {
    process.foreground = { processGroupId: 900, inputWaiting: true };
  }, 10);
  const result = await settled(operation);
  assert.equal(result.waitReason, "stdin_read");
});

test("a wait that existed before the write is not post-write evidence until the group leaves and returns", async () => {
  const process = new FakeProcess();
  const session = liveSession(process);
  await ready(session, process);
  // The group is already waiting before the write: that is the pre-write wait.
  process.foreground = { processGroupId: 900, inputWaiting: true };
  const operation = session.startSend({ text: "echo hi", submit: true });
  // It leaves the wait, then returns: now it is evidence.
  setTimeout(() => {
    process.foreground = { processGroupId: 900, inputWaiting: false };
  }, 10);
  setTimeout(() => {
    process.foreground = { processGroupId: 900, inputWaiting: true };
  }, 30);
  const result = await settled(operation);
  assert.equal(result.waitReason, "stdin_read");
});

test("silence settles inferred_idle", async () => {
  const process = new FakeProcess();
  const session = new LocalPtySession(process, testConfig({ exactProbeAfterMs: 60_000 }));
  process.emit("working...\r\n");
  const operation = session.startSend({ text: "make", submit: true });
  const result = await settled(operation);
  assert.equal(result.waitReason, "inferred_idle");
  assert.equal(result.sessionStatus.kind, "running");
});

test("the deadline settles timeout and leaves the session running", async () => {
  const process = new FakeProcess();
  const session = new LocalPtySession(
    process,
    testConfig({ idleSilenceMs: 60_000, exactProbeAfterMs: 60_000, timeoutMs: 150 }),
  );
  process.emit("long output\r\n");
  const operation = session.startSend({ text: "sleep 5", submit: true });
  const result = await settled(operation);
  assert.equal(result.waitReason, "timeout");
  assert.equal(result.sessionStatus.kind, "running");
});

test("a top-level exit settles session_exit and records the outcome", async () => {
  const process = new FakeProcess();
  const session = new LocalPtySession(
    process,
    testConfig({ idleSilenceMs: 60_000, timeoutMs: 60_000 }),
  );
  const operation = session.startSend({ text: "exit", submit: true });
  process.emit("bye");
  process.exit({ exitCode: 3, signal: null });
  const result = await settled(operation);
  assert.equal(result.waitReason, "session_exit");
  assert.deepEqual(result.sessionStatus, { kind: "exited", exitCode: 3, signal: null });
  assert.match(result.viewport, /bye/);
  assert.deepEqual(session.status(), { kind: "exited", exitCode: 3, signal: null });
});

test("cancellation signals SIGINT and still settles the send", async () => {
  const process = new FakeProcess();
  const session = liveSession(
    process,
    testConfig({ exactProbeAfterMs: 60_000, timeoutMs: 60_000 }),
  );
  await ready(session, process);
  const controller = new AbortController();
  const operation = session.startSend({
    text: "sleep 30",
    submit: true,
    signal: controller.signal,
  });
  controller.abort();
  const result = await settled(operation);
  assert.deepEqual(process.signals, ["SIGINT"]);
  assert.equal(result.sessionStatus.kind, "running");
});

test("an aborted signal refuses the send before any write", async () => {
  const process = new FakeProcess();
  const session = liveSession(process);
  await ready(session, process);
  const controller = new AbortController();
  controller.abort();
  assert.throws(
    () => session.startSend({ text: "echo hi", submit: false, signal: controller.signal }),
    /aborted before the write/,
  );
  assert.deepEqual(process.writes, []);
});

test("scrollback reads page backward from the newest line and bound the payload", async () => {
  const process = new FakeProcess();
  const session = new LocalPtySession(process, testConfig({ maxReadBytes: 40 }));
  for (let index = 0; index < 60; index += 1) process.emit(`line ${index}\r\n`);
  const page = session.read({ count: 5 });
  // 60 emitted lines plus the empty trailing line the final newline creates.
  assert.equal(page.totalLines, 61);
  assert.equal(page.lineBegin, 0);
  assert.equal(page.lineEnd, 5);
  assert.match(page.text, /line 59/);
  assert.doesNotMatch(page.text, /line 50\n/);
  const older = session.read({ offset: 5, count: 5 });
  assert.match(older.text, /line 55/);
  const bounded = session.read({ count: 60 });
  assert.equal(bounded.truncated, true);
  assert.ok(Buffer.byteLength(bounded.text, "utf8") <= 40);
});

test("scrollback never splits a UTF-8 code point at the byte cap", async () => {
  const process = new FakeProcess();
  const session = new LocalPtySession(process, testConfig({ maxReadBytes: 7 }));
  process.emit("aa\r\n\u00e9\u00e9\u00e9\r\nbb\r\n");
  const page = session.read({ count: 10 });
  assert.equal(page.truncated, true);
  assert.doesNotMatch(page.text, /\uFFFD/);
});

test("close is idempotent, settles an active send as session_exit and retries a failed cleanup", async () => {
  const process = new FakeProcess();
  const session = new LocalPtySession(
    process,
    testConfig({ idleSilenceMs: 60_000, timeoutMs: 60_000 }),
  );
  const operation = session.startSend({ text: "sleep 30", submit: true });
  const first = session.close("test");
  const second = session.close("test");
  assert.equal(first, second);
  const result = await settled(operation);
  assert.equal(result.waitReason, "session_exit");
  await first;
  assert.equal(process.terminateCalls, 1);
  // A failure lets a later close retry.
  const failing = new FakeProcess();
  const retried = new LocalPtySession(failing, testConfig());
  failing.terminateFailure = new Error("stuck descendants");
  await assert.rejects(retried.close("test"), /PTY cleanup failed/);
  await retried.close("test");
  assert.equal(failing.terminateCalls, 2);
});

test("a closed or exited session refuses a new send", async () => {
  const process = new FakeProcess();
  const session = liveSession(process);
  await ready(session, process);
  process.exit();
  assert.throws(() => session.startSend({ text: "", submit: false }), /has exited/);
  const closingProcess = new FakeProcess();
  const closing = liveSession(closingProcess);
  await ready(closing, closingProcess);
  const close = closing.close("test");
  assert.throws(() => closing.startSend({ text: "", submit: false }), /is closing/);
  await close;
});
