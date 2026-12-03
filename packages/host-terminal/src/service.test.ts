import assert from "node:assert/strict";
import { test } from "node:test";
import { TerminalSessionService } from "./service.js";
import {
  TerminalBackendCleanupError,
  TerminalError,
  terminalSessionId,
  type TerminalBackend,
  type TerminalBackendSession,
  type TerminalBackendSpawnSpec,
  type TerminalReadResult,
  type TerminalSendOperation,
  type TerminalSendRequest,
  type TerminalSendResult,
  type TerminalSessionStatus,
  type TerminalSignal,
  type TerminalSignalResult,
} from "./types.js";

/** A controllable send: nothing settles until the test says so. */
class FakeSend implements TerminalSendOperation {
  readonly done: Promise<TerminalSendResult>;
  canceled = false;
  private resolveDone!: (result: TerminalSendResult) => void;
  private rejectDone!: (error: unknown) => void;

  constructor() {
    this.done = new Promise<TerminalSendResult>((resolve, reject) => {
      this.resolveDone = resolve;
      this.rejectDone = reject;
    });
  }

  consumeOutput() {
    return { delta: "", truncated: false };
  }

  cancel(): boolean {
    if (this.canceled) return false;
    this.canceled = true;
    return true;
  }

  settle(waitReason: TerminalSendResult["waitReason"] = "stdin_read"): void {
    this.resolveDone({
      viewport: "out",
      waitReason,
      sessionStatus: { kind: "running" },
      truncated: false,
    });
  }

  fail(error: unknown): void {
    this.rejectDone(error);
  }
}

/** A session a test can settle, signal and close by hand. */
class FakeSession implements TerminalBackendSession {
  motd = "welcome";
  pid = 4321;
  statusValue: TerminalSessionStatus = { kind: "running" };
  readonly sends: FakeSend[] = [];
  readonly signals: TerminalSignal[] = [];
  readonly readRequests: unknown[] = [];
  closes = 0;
  closeFailures: Error[] = [];
  closeComplete: Promise<void> | undefined;

  startSend(request: TerminalSendRequest): TerminalSendOperation {
    const send = new FakeSend();
    this.sends.push(send);
    if (request.signal !== undefined) {
      request.signal.addEventListener("abort", () => send.cancel(), { once: true });
    }
    return send;
  }

  read(): TerminalReadResult {
    this.readRequests.push(arguments.length === 0 ? {} : undefined);
    return { text: "scroll", totalLines: 1, lineBegin: 0, lineEnd: 1, truncated: false };
  }

  async signal(signal: TerminalSignal): Promise<TerminalSignalResult> {
    this.signals.push(signal);
    return { delivered: true, targetPgid: 99 };
  }

  status(): TerminalSessionStatus {
    return this.statusValue;
  }

  async close(): Promise<void> {
    this.closes += 1;
    if (this.closeComplete !== undefined) await this.closeComplete;
    const failure = this.closeFailures.shift();
    if (failure !== undefined) throw failure;
  }
}

interface FakeBackendControl {
  readonly backend: TerminalBackend;
  readonly sessions: FakeSession[];
  readonly specs: TerminalBackendSpawnSpec[];
  /** Settle the next spawn with a session, or fail it. */
  resolveNext(session?: FakeSession): void;
  rejectNext(error: unknown): void;
  pending(): number;
  type: string;
}

/** A backend whose spawn waits for the test, so unpublished and in-flight states are reachable. */
function fakeBackend(type = "shell"): FakeBackendControl {
  const sessions: FakeSession[] = [];
  const specs: TerminalBackendSpawnSpec[] = [];
  const waiters: {
    resolve: (session: FakeSession) => void;
    reject: (error: unknown) => void;
    settle: (session?: FakeSession) => void;
  }[] = [];
  const backend: TerminalBackend = {
    type,
    spawn(spec) {
      specs.push(spec);
      return new Promise<FakeSession>((resolve, reject) => {
        const waiter = {
          resolve,
          reject,
          settle: (session?: FakeSession) => {
            if (session === undefined) reject(new Error("spawn failed"));
            else {
              sessions.push(session);
              resolve(session);
            }
          },
        };
        waiters.push(waiter);
        spec.signal?.addEventListener(
          "abort",
          () => {
            const index = waiters.indexOf(waiter);
            if (index < 0) return;
            waiters.splice(index, 1);
            reject(spec.signal?.reason);
          },
          { once: true },
        );
      });
    },
  };
  return {
    backend,
    sessions,
    specs,
    type,
    resolveNext(session = new FakeSession()) {
      const waiter = waiters.shift();
      if (waiter === undefined) throw new Error("no pending spawn");
      waiter.settle(session);
    },
    rejectNext(error) {
      const waiter = waiters.shift();
      if (waiter === undefined) throw new Error("no pending spawn");
      waiter.reject(error);
    },
    pending() {
      return waiters.length;
    },
  };
}

/** No unhandled rejection from a send nobody awaits. */
function ignoreRejection(operation: TerminalSendOperation): void {
  operation.done.catch(() => {});
}

function serviceWith(options: ConstructorParameters<typeof TerminalSessionService>[0] = {}): {
  service: TerminalSessionService;
  control: FakeBackendControl;
} {
  const service = new TerminalSessionService(options);
  const control = fakeBackend();
  service.registerBackend(control.backend);
  return { service, control };
}

async function spawnOne(
  service: TerminalSessionService,
  control: FakeBackendControl,
  owner = "session-a",
  request: { type?: string; name?: string; cwd?: string } = {},
): Promise<{ id: ReturnType<typeof terminalSessionId>; session: FakeSession }> {
  const spawning = service.spawn(owner, {
    type: request.type ?? "shell",
    ...(request.name === undefined ? {} : { name: request.name }),
    ...(request.cwd === undefined ? {} : { cwd: request.cwd }),
  });
  const session = new FakeSession();
  control.resolveNext(session);
  const result = await spawning;
  return { id: result.sessionId, session };
}

test("registerBackend: duplicate, empty and disposer behaviour", () => {
  const service = new TerminalSessionService();
  const first = fakeBackend("shell");
  const second = fakeBackend("other");
  const disposeFirst = service.registerBackend(first.backend);
  assert.deepEqual(service.listBackends(), ["shell"]);
  assert.throws(
    () => service.registerBackend(first.backend),
    (error: unknown) => error instanceof TerminalError && error.code === "DUPLICATE_BACKEND",
  );
  assert.throws(
    () => service.registerBackend(fakeBackend("").backend),
    (error: unknown) => error instanceof TerminalError && error.code === "DUPLICATE_BACKEND",
  );
  service.registerBackend(second.backend);
  assert.deepEqual(service.listBackends(), ["shell", "other"]);
  disposeFirst();
  disposeFirst();
  assert.deepEqual(service.listBackends(), ["other"]);
});

test("spawn publishes identity, metadata, status and motd and passes the request through", async () => {
  const { service, control } = serviceWith();
  const spawning = service.spawn("session-a", { type: "shell", name: "build", cwd: "/tmp" });
  assert.equal(control.pending(), 1);
  const session = new FakeSession();
  control.resolveNext(session);
  const result = await spawning;
  assert.equal(result.sessionId, "pty-1");
  assert.equal(result.name, "build");
  assert.equal(result.type, "shell");
  assert.equal(result.pid, 4321);
  assert.deepEqual(result.status, { kind: "running" });
  assert.equal(result.motd, "welcome");
  const spec = control.specs[0];
  assert.equal(spec?.owner, "session-a");
  assert.equal(spec?.sessionId, "pty-1");
  assert.equal(spec?.cwd, "/tmp");
  assert.equal(spec?.type, "shell");
  assert.equal(service.hasOwnerActivity("session-a"), true);
  assert.equal(service.hasActivity(), true);
  const { motd: _motd, ...snapshot } = result;
  assert.deepEqual(service.list("session-a"), [snapshot]);
  assert.deepEqual(service.list("session-b"), []);
});

test("spawn refuses an unknown backend, an empty name and a duplicate name", async () => {
  const { service, control } = serviceWith();
  await assert.rejects(
    service.spawn("a", { type: "missing" }),
    (error: unknown) => error instanceof TerminalError && error.code === "NO_BACKEND",
  );
  await assert.rejects(service.spawn("a", { type: "shell", name: "" }), /name must be non-empty/);
  await spawnOne(service, control, "a", { name: "dup" });
  await assert.rejects(
    service.spawn("a", { type: "shell", name: "dup" }),
    (error: unknown) => error instanceof TerminalError && error.code === "DUPLICATE_NAME",
  );
  // A name held by an in-flight spawn is reserved too.
  const publishing = service.spawn("a", { type: "shell", name: "racing" });
  await assert.rejects(
    service.spawn("a", { type: "shell", name: "racing" }),
    (error: unknown) => error instanceof TerminalError && error.code === "DUPLICATE_NAME",
  );
  control.resolveNext();
  await publishing;
  // Another owner may reuse the name.
  const other = service.spawn("b", { type: "shell", name: "dup" });
  control.resolveNext();
  await other;
});

test("spawn keeps the caller's cancellation reason and rolls back a session that arrives after it", async () => {
  // An abort-honoring backend settles nothing: the caller's reason wins and no
  // session was created.
  {
    const { service, control } = serviceWith();
    const controller = new AbortController();
    const reason = new Error("reader went away");
    const spawning = service.spawn("a", { type: "shell" }, controller.signal);
    controller.abort(reason);
    await assert.rejects(spawning, (error: unknown) => error === reason);
    assert.equal(control.pending(), 0);
    assert.equal(service.hasActivity(), false);
  }
  // A backend that ignores the abort and returns a session anyway: the service rolls
  // it back and still throws the caller's exact reason.
  {
    const service = new TerminalSessionService();
    const late = new FakeSession();
    let resolveLate!: (session: FakeSession) => void;
    service.registerBackend({
      type: "late",
      spawn: () =>
        new Promise<FakeSession>((resolve) => {
          resolveLate = resolve;
        }),
    });
    const controller = new AbortController();
    const reason = new Error("reader went away");
    const spawning = service.spawn("a", { type: "late" }, controller.signal);
    controller.abort(reason);
    resolveLate(late);
    await assert.rejects(spawning, (error: unknown) => error === reason);
    assert.equal(late.closes, 1);
    assert.deepEqual(service.list("a"), []);
    assert.equal(service.hasActivity(), false);
  }
});

test("spawn rollback keeps a failed cleanup tracked until owner disposal reports it", async () => {
  const { service, control } = serviceWith();
  const spawning = service.spawn("a", { type: "shell" });
  control.rejectNext(new Error("backend refused"));
  await assert.rejects(spawning, /backend refused/);
  // A backend cleanup failure is a TerminalBackendCleanupError carrying both halves.
  const control2 = fakeBackend("other");
  service.registerBackend(control2.backend);
  const spawning2 = service.spawn("b", { type: "other" });
  control2.rejectNext(new TerminalBackendCleanupError(new Error("setup"), new Error("cleanup")));
  await assert.rejects(spawning2, (error: unknown) => error instanceof TerminalBackendCleanupError);
  assert.equal(service.hasOwnerActivity("b"), true);
  await assert.rejects(
    service.disposeOwner("b"),
    (error: unknown) => error instanceof AggregateError,
  );
  assert.equal(service.hasOwnerActivity("b"), false);
});

test("one owner cannot touch another owner's session", async () => {
  const { service, control } = serviceWith();
  const { id, session } = await spawnOne(service, control, "owner-a");
  const foreign = (error: unknown) =>
    error instanceof TerminalError && error.code === "FOREIGN_SESSION";
  assert.throws(() => service.read("owner-b", id), foreign);
  assert.throws(() => service.startSend("owner-b", id, { text: "", submit: false }), foreign);
  assert.throws(() => service.signal("owner-b", id, "SIGINT"), foreign);
  await assert.rejects(service.kill("owner-b", id), foreign);
  assert.equal(session.closes, 0);
  const unknownId = terminalSessionId("pty-does-not-exist");
  assert.throws(
    () => service.read("owner-a", unknownId),
    (error: unknown) => error instanceof TerminalError && error.code === "NO_SESSION",
  );
});

test("a second send is refused until the first settles", async () => {
  const { service, control } = serviceWith();
  const { id } = await spawnOne(service, control);
  const first = service.startSend("session-a", id, { text: "echo hi", submit: true });
  ignoreRejection(first);
  assert.throws(
    () => service.startSend("session-a", id, { text: "", submit: false }),
    (error: unknown) => error instanceof TerminalError && error.code === "SEND_ACTIVE",
  );
  const fake = control.sessions[0]?.sends[0];
  assert.ok(fake !== undefined);
  fake.settle();
  await first.done;
  // The slot is released on settlement.
  await new Promise((resolve) => setImmediate(resolve));
  const second = service.startSend("session-a", id, { text: "", submit: false });
  ignoreRejection(second);
  assert.equal(control.sessions[0]?.sends.length, 2);
});

test("kill is idempotent while closing and a failed close can be retried", async () => {
  const { service, control } = serviceWith();
  const { id, session } = await spawnOne(service, control);
  let releaseClose!: () => void;
  session.closeComplete = new Promise<void>((resolve) => {
    releaseClose = resolve;
  });
  const first = service.kill("session-a", id);
  const second = service.kill("session-a", id);
  releaseClose();
  assert.equal(await second, false);
  assert.equal(await first, true);
  assert.equal(session.closes, 1);
  // A closed session is unknown, not closeable again.
  await assert.rejects(
    service.kill("session-a", id),
    (error: unknown) => error instanceof TerminalError && error.code === "NO_SESSION",
  );

  // A failed close clears the fence so a later close retries.
  const { service: retryService, control: retryControl } = serviceWith();
  const retried = await spawnOne(retryService, retryControl);
  const failure = new Error("cleanup failed");
  retried.session.closeFailures.push(failure);
  await assert.rejects(
    retryService.kill("session-a", retried.id),
    (error: unknown) => error === failure,
  );
  assert.equal(await retryService.kill("session-a", retried.id), true);
  assert.equal(retried.session.closes, 2);
});

test("owner disposal aborts unpublished setup and closes exactly that owner's sessions", async () => {
  const { service, control } = serviceWith();
  const { id } = await spawnOne(service, control, "a");
  const { id: otherId } = await spawnOne(service, control, "b");
  const pending = service.spawn("a", { type: "shell", name: "starting" });
  const pendingRejection = assert.rejects(
    pending,
    (error: unknown) => error instanceof TerminalError && error.code === "OWNER_NOT_LIVE",
  );
  await service.disposeOwner("a");
  assert.equal(control.pending(), 0);
  await pendingRejection;
  assert.equal(service.list("a").length, 0);
  assert.equal(service.list("b").length, 1);
  // The disposed owner's name reservation is gone and its sessions cannot be reached.
  assert.throws(
    () => service.read("a", id),
    (error: unknown) => error instanceof TerminalError && error.code === "NO_SESSION",
  );
  await assert.rejects(
    service.spawn("a", { type: "shell" }),
    (error: unknown) => error instanceof TerminalError && error.code === "OWNER_NOT_LIVE",
  );
  // Idempotent.
  await service.disposeOwner("a");
  assert.equal(service.list("b")[0]?.sessionId, otherId);
});

test("service close aborts setup, closes every session, clears backends and is idempotent", async () => {
  const { service, control } = serviceWith();
  await spawnOne(service, control, "a");
  await spawnOne(service, control, "b");
  const pending = service.spawn("c", { type: "shell" });
  const pendingRejection = assert.rejects(
    pending,
    (error: unknown) => error instanceof TerminalError && error.code === "SERVICE_DISPOSING",
  );
  const closing = service.close();
  await pendingRejection;
  await closing;
  assert.equal(service.hasActivity(), false);
  assert.deepEqual(service.listBackends(), []);
  assert.equal(service.close(), closing);
  await assert.rejects(
    service.spawn("a", { type: "shell" }),
    (error: unknown) => error instanceof TerminalError && error.code === "SERVICE_DISPOSING",
  );
});

test("service close aggregates failures but still clears every registry", async () => {
  const { service, control } = serviceWith();
  const { session } = await spawnOne(service, control);
  session.closeFailures.push(new Error("stuck"));
  await assert.rejects(service.close(), (error: unknown) => error instanceof AggregateError);
  // The registry is cleared even on failure; a session whose cleanup failed stays
  // observable (and retryable) rather than being forgotten.
  assert.deepEqual(service.listBackends(), []);
  assert.equal(service.hasActivity(), true);
  assert.equal(service.list("session-a").length, 1);
});

test("the owner-liveness predicate gates spawn and publication", async () => {
  let live = true;
  const service = new TerminalSessionService({ isOwnerLive: () => live });
  const control = fakeBackend();
  service.registerBackend(control.backend);
  const spawning = service.spawn("a", { type: "shell" });
  live = false;
  control.resolveNext(new FakeSession());
  await assert.rejects(
    spawning,
    (error: unknown) => error instanceof TerminalError && error.code === "OWNER_NOT_LIVE",
  );
  await assert.rejects(
    service.spawn("a", { type: "shell" }),
    (error: unknown) => error instanceof TerminalError && error.code === "OWNER_NOT_LIVE",
  );
});

test("the sandbox-mode fence refuses a change while any owner has activity", async () => {
  const { service, control } = serviceWith();
  let ran = 0;
  const change = async (): Promise<string> => {
    ran += 1;
    return "changed";
  };
  assert.equal(await service.applyModeChange(change), "changed");
  const { id } = await spawnOne(service, control);
  await assert.rejects(
    service.applyModeChange(change),
    (error: unknown) => error instanceof TerminalError && error.code === "MODE_CHANGE_REFUSED",
  );
  assert.equal(ran, 1);
  await service.kill("session-a", id);
  assert.equal(await service.applyModeChange(change), "changed");
  // An in-flight spawn holds the fence too, across publication.
  const spawning = service.spawn("session-a", { type: "shell" });
  await assert.rejects(
    service.applyModeChange(change),
    (error: unknown) => error instanceof TerminalError && error.code === "MODE_CHANGE_REFUSED",
  );
  control.resolveNext();
  await spawning;
});

test("a spawn attempted during a mode change is refused, so no terminal races the new mode", async () => {
  const { service, control } = serviceWith();
  let releaseChange!: () => void;
  const change = service.applyModeChange(async () => {
    await new Promise<void>((resolve) => {
      releaseChange = resolve;
    });
    return "changed";
  });
  await assert.rejects(
    service.spawn("a", { type: "shell" }),
    (error: unknown) => error instanceof TerminalError && error.code === "SERVICE_BUSY",
  );
  // A second mode change is refused too; the write window is exclusive.
  await assert.rejects(
    service.applyModeChange(async () => "second"),
    (error: unknown) => error instanceof TerminalError && error.code === "SERVICE_BUSY",
  );
  releaseChange();
  assert.equal(await change, "changed");
  // The window is closed again: a spawn proceeds.
  const spawning = service.spawn("a", { type: "shell" });
  control.resolveNext();
  await spawning;
});

test("a no-change mode write is admitted while a terminal exists, but an actual change still refuses", async () => {
  const { service, control } = serviceWith();
  const { id } = await spawnOne(service, control);
  const writes: string[] = [];
  const write = async (value: string): Promise<string> => {
    writes.push(value);
    return value;
  };
  // Same-effective-mode writes stay valid (upstream's rule), decided under the fence.
  assert.equal(
    await service.applyModeChange(() => write("workspace-write"), { isNoChange: () => true }),
    "workspace-write",
  );
  await assert.rejects(
    service.applyModeChange(() => write("danger-full-access"), { isNoChange: () => false }),
    (error: unknown) => error instanceof TerminalError && error.code === "MODE_CHANGE_REFUSED",
  );
  await service.kill("session-a", id);
  assert.equal(
    await service.applyModeChange(() => write("danger-full-access"), { isNoChange: () => false }),
    "danger-full-access",
  );
  assert.deepEqual(writes, ["workspace-write", "danger-full-access"]);
});

test("service close reports a dirty pending-spawn cleanup", async () => {
  const service = new TerminalSessionService();
  const control = fakeBackend("shell");
  service.registerBackend(control.backend);
  const spawning = service.spawn("a", { type: "shell" });
  const rejection = assert.rejects(
    spawning,
    (error: unknown) => error instanceof TerminalBackendCleanupError,
  );
  control.rejectNext(new TerminalBackendCleanupError(new Error("setup"), new Error("cleanup")));
  await rejection;
  // The failed cleanup stays tracked as activity until service disposal reports it.
  assert.equal(service.hasActivity(), true);
  await assert.rejects(service.close(), (error: unknown) => error instanceof AggregateError);
  assert.equal(service.hasActivity(), false);
});
