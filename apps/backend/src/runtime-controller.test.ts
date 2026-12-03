import assert from "node:assert/strict";
import test from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { HostFailure, HostHealthView } from "@durable-agents/contracts";
import type { GatewayHost } from "@durable-agents/host-gateway";
import type { GenerationTeardownReport, TeardownResource } from "./host-contract.js";
import {
  createRuntimeController,
  RuntimeInvocationError,
  type Generation,
  type RecoveryOpenResult,
} from "./runtime-controller.js";

const resources: readonly TeardownResource[] = [
  "gateway-feeds",
  "invocations",
  "goal-driver",
  "goal-watch",
  "job-notices",
  "job-roster",
  "title-requests",
  "schedule",
  "subagents",
  "terminals",
  "tools",
  "job-journal",
  "lsp",
  "presentation",
  "view",
  "harness",
  "temporary-paths",
  "telemetry",
];
const appendFailure: HostFailure = {
  code: "SESSION_JOURNAL_APPEND_FAILED",
  attempts: 3,
  file: "/store/sessions/journal",
  diagnostic: "Append exhaustion or non-retryable append. Attempts: 3.",
};
const openFailure: HostFailure = {
  code: "HOST_RECOVERY_OPEN_FAILED",
  phase: "open",
  field: "runtime.open",
  diagnostic: "Replacement runtime could not open.",
};
function report(generation: string, failed?: TeardownResource): GenerationTeardownReport {
  return {
    generation,
    kind: failed === undefined ? "complete" : "incomplete",
    resources: resources.map((resource) =>
      resource === failed
        ? {
            resource,
            kind: "failed",
            failure: {
              code: "HOST_RECOVERY_CLEANUP_INCOMPLETE",
              phase: "cleanup",
              field: resource,
              diagnostic: "Resource teardown did not complete.",
            },
          }
        : { resource, kind: "closed" },
    ),
    pendingInvocationIds: [],
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function fixture() {
  const ended = deferred<HostFailure | undefined>();
  const events: string[] = [];
  const close = deferred<GenerationTeardownReport>();
  const generation = "11111111-1111-4111-8111-111111111111";
  const handle: Generation = {
    generation,
    host: {} as GatewayHost,
    ended: ended.promise,
    seal: () => {
      events.push("seal");
    },
    close: () => {
      events.push("close");
      return close.promise;
    },
  };
  const releases: string[] = [];
  const opened: string[] = [];
  const candidate = deferred<RecoveryOpenResult>();
  const controller = createRuntimeController({
    claim: {
      release: async (outcome) => {
        releases.push(outcome);
      },
    },
    initial: { kind: "ready", handle },
    openRecovery: async (next) => {
      opened.push(next);
      return candidate.promise;
    },
    cleanupDeadlineMs: 100,
  });
  return { controller, handle, generation, ended, close, candidate, events, releases, opened };
}
async function tick(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}
async function unavailable(f: ReturnType<typeof fixture>) {
  f.controller.fail(appendFailure);
  await tick();
  f.close.resolve(report(f.generation));
  await tick();
  const health = f.controller.health();
  assert.equal(health.kind, "unavailable");
  assert.equal(health.recoveryAllowed, true);
  return health;
}

test("health emits initial state, seals once, and disposes watchers", async () => {
  const f = fixture();
  const seen: HostHealthView[] = [];
  const unsubscribe = f.controller.watchHealth((state) => seen.push(state));
  assert.deepEqual(seen, [{ kind: "ready", generation: f.generation }]);
  f.controller.fail(appendFailure);
  f.controller.fail(appendFailure);
  await tick();
  assert.deepEqual(f.events, ["seal", "close"]);
  f.close.resolve(report(f.generation));
  await tick();
  assert.deepEqual(
    seen.map((state) => state.kind),
    ["ready", "unavailable", "unavailable"],
  );
  unsubscribe();
  unsubscribe();
  await f.controller.shutdown();
  assert.equal(seen.length, 3);
  assert.deepEqual(f.releases, ["preserve-unclean"]);
});

test("admitted invocation outlives caller cancellation and blocks teardown", async () => {
  const f = fixture();
  const work = deferred<string>();
  const invocation = f.controller.invoke(
    f.generation,
    "deleteSession",
    async (lease) => {
      assert.equal(lease.host, f.handle.host);
      assert.equal(lease.generation, f.generation);
      return work.promise;
    },
    BACKGROUND_CONTEXT,
  );
  f.controller.fail(appendFailure);
  await tick();
  assert.deepEqual(f.events, ["seal"]);
  await assert.rejects(
    f.controller.invoke(f.generation, "deleteSession", async () => "no", BACKGROUND_CONTEXT),
    (error: unknown) =>
      error instanceof RuntimeInvocationError && error.code === "HOST_RUNTIME_UNAVAILABLE",
  );
  work.resolve("old result");
  await assert.rejects(
    invocation,
    (error: unknown) =>
      error instanceof RuntimeInvocationError && error.code === "HOST_RUNTIME_STALE",
  );
  await tick();
  assert.deepEqual(f.events, ["seal", "close"]);
  f.close.resolve(report(f.generation));
  await tick();
  await f.controller.shutdown();
});

test("recovery token is single-use CAS, duplicate active and settled calls retain outcome", async () => {
  const f = fixture();
  const health = await unavailable(f);
  assert.equal(health.kind, "unavailable");
  if (!health.recoveryAllowed) throw new Error("expected recoverable health");
  const request = { expectedGeneration: f.generation, recoveryToken: health.recoveryToken };
  assert.deepEqual(f.controller.recover({ ...request, expectedGeneration: crypto.randomUUID() }), {
    kind: "refused",
    code: "HOST_RUNTIME_STALE",
    field: "expectedGeneration",
    diagnostic: "Recovery request does not match the current runtime.",
  });
  assert.equal(
    f.controller.recover({ ...request, recoveryToken: crypto.randomUUID() }).kind,
    "refused",
  );
  const first = f.controller.recover(request);
  assert.equal(first.kind, "accepted");
  assert.deepEqual(f.controller.recover(request), first);
  await tick();
  assert.equal(f.opened.length, 1);
  f.candidate.resolve({ kind: "failed", failure: openFailure, teardown: report(f.opened[0]!) });
  await tick();
  const failed = f.controller.recover(request);
  assert.equal(failed.kind, "settled");
  assert.deepEqual(failed.kind === "settled" && failed.outcome, {
    kind: "failed",
    failure: openFailure,
  });
  const next = f.controller.health();
  assert.equal(next.kind, "unavailable");
  assert.equal(next.recoveryAllowed, true);
  if (!next.recoveryAllowed) throw new Error("expected fresh token");
  assert.notEqual(next.recoveryToken, request.recoveryToken);
  assert.equal(f.opened.length, 1);
  await f.controller.shutdown();
});

test("pre-drain persistence may retry only with explicit proof; drain failures require restart", async () => {
  const drainFailure: HostFailure = {
    code: "HOST_RECOVERY_DRAIN_FAILED",
    phase: "stopping",
    field: "task.abort",
    diagnostic: "Cancellation persistence or abort-handler drain failed.",
  };
  for (const caseName of ["pre-drain", "drain", "unproved-pre-drain"] as const) {
    const f = fixture();
    const health = await unavailable(f);
    if (health.kind !== "unavailable" || !health.recoveryAllowed) throw new Error("expected token");
    const request = { expectedGeneration: f.generation, recoveryToken: health.recoveryToken };
    assert.equal(f.controller.recover(request).kind, "accepted");
    await tick();
    const generation = f.opened[0]!;
    f.candidate.resolve({
      kind: "failed",
      failure: drainFailure,
      teardown: report(generation, caseName === "unproved-pre-drain" ? "harness" : undefined),
      ...(caseName === "drain" ? {} : { restartRequired: false }),
    });
    await tick();
    const next = f.controller.health();
    assert.equal(next.kind, "unavailable");
    if (next.kind !== "unavailable") throw new Error("expected failed health");
    assert.equal(next.recoveryAllowed, caseName === "pre-drain", caseName);
    if (next.recoveryAllowed) assert.notEqual(next.recoveryToken, request.recoveryToken);
    const settled = f.controller.recover(request);
    assert.equal(settled.kind, "settled");
    if (settled.kind !== "settled" || settled.outcome.kind !== "failed") {
      throw new Error("expected failed attempt outcome");
    }
    assert.equal(
      settled.outcome.failure.code,
      caseName === "unproved-pre-drain"
        ? "HOST_RECOVERY_CLEANUP_INCOMPLETE"
        : "HOST_RECOVERY_DRAIN_FAILED",
    );
    await f.controller.shutdown();
    assert.deepEqual(f.releases, ["preserve-unclean"]);
  }
});

test("candidate becomes ready only after completed factory, old token settles ready", async () => {
  const f = fixture();
  const health = await unavailable(f);
  if (health.kind !== "unavailable" || !health.recoveryAllowed) throw new Error("expected token");
  const request = { expectedGeneration: f.generation, recoveryToken: health.recoveryToken };
  f.controller.recover(request);
  await tick();
  assert.equal(f.controller.health().kind, "recovering");
  const generation = f.opened[0]!;
  f.candidate.resolve({
    kind: "opened",
    handle: {
      generation,
      host: {} as GatewayHost,
      ended: new Promise<HostFailure | undefined>(() => {}),
      close: async () => report(generation),
    },
  });
  await tick();
  assert.deepEqual(f.controller.health(), { kind: "ready", generation });
  assert.deepEqual(f.controller.recover(request), {
    kind: "settled",
    fromGeneration: f.generation,
    recoveryToken: request.recoveryToken,
    outcome: { kind: "ready", generation },
  });
  await assert.rejects(
    f.controller.invoke(f.generation, "listSessions", async () => [], BACKGROUND_CONTEXT),
    (error: unknown) =>
      error instanceof RuntimeInvocationError && error.code === "HOST_RUNTIME_STALE",
  );
  await f.controller.shutdown();
  assert.deepEqual(f.releases, ["clean"]);
});

test("unproved cleanup blocks recovery and timeout never abandons live invocation", async () => {
  const f = fixture();
  const work = deferred<void>();
  const invocation = f.controller.invoke(
    f.generation,
    "removeSchedule",
    async () => work.promise,
    BACKGROUND_CONTEXT,
  );
  f.controller.fail(appendFailure);
  await new Promise<void>((resolve) => setTimeout(resolve, 120));
  const state = f.controller.health();
  assert.equal(state.kind, "unavailable");
  assert.equal(state.recoveryAllowed, false);
  assert.equal(state.failure.code, "HOST_RECOVERY_CLEANUP_INCOMPLETE");
  assert.equal(
    f.controller.recover({ expectedGeneration: f.generation, recoveryToken: crypto.randomUUID() })
      .kind,
    "refused",
  );
  assert.deepEqual(f.opened, []);
  work.resolve();
  await assert.rejects(invocation);
  f.close.resolve(report(f.generation));
  await f.controller.shutdown();
  assert.deepEqual(f.releases, ["preserve-unclean"]);
});

test("failed close and incomplete report are restart-required", async () => {
  const f = fixture();
  f.controller.fail(appendFailure);
  await tick();
  f.close.resolve(report(f.generation, "tools"));
  await tick();
  const state = f.controller.health();
  assert.equal(state.kind, "unavailable");
  assert.equal(state.recoveryAllowed, false);
  assert.equal(state.failure.code, "HOST_RECOVERY_CLEANUP_INCOMPLETE");
  await f.controller.shutdown();
  assert.deepEqual(f.releases, ["preserve-unclean"]);
});

test("never-settling candidate close fences retry and shutdown retains the claim", async () => {
  const f = fixture();
  const health = await unavailable(f);
  if (health.kind !== "unavailable" || !health.recoveryAllowed) throw new Error("expected token");
  const request = { expectedGeneration: f.generation, recoveryToken: health.recoveryToken };
  assert.equal(f.controller.recover(request).kind, "accepted");
  await tick();
  const generation = f.opened[0]!;
  const close = deferred<GenerationTeardownReport>();
  f.candidate.resolve({
    kind: "failed",
    failure: openFailure,
    teardown: report(generation, "harness"),
    pendingCleanup: close.promise,
    restartRequired: false,
  });
  await tick();
  const state = f.controller.health();
  assert.equal(state.kind, "unavailable");
  if (state.kind !== "unavailable") throw new Error("expected unavailable state");
  assert.equal(state.recoveryAllowed, false);
  assert.equal(state.failure.code, "HOST_RECOVERY_CLEANUP_INCOMPLETE");
  assert.equal(f.controller.recover(request).kind, "settled");
  assert.equal(
    f.controller.recover({ expectedGeneration: generation, recoveryToken: crypto.randomUUID() })
      .kind,
    "refused",
  );
  assert.equal(f.opened.length, 1);
  const stopping = f.controller.shutdown();
  let stopped = false;
  void stopping.then(() => {
    stopped = true;
  });
  await tick();
  assert.equal(stopped, false);
  assert.deepEqual(f.releases, []);
  // Late complete cleanup cannot re-enable recovery; it only permits final release.
  close.resolve(report(generation));
  await stopping;
  assert.deepEqual(f.releases, ["preserve-unclean"]);
  assert.deepEqual(f.controller.health(), { kind: "closing", generation });
});

test("rejected candidate close is observed without an unhandled rejection", async () => {
  const f = fixture();
  const health = await unavailable(f);
  if (health.kind !== "unavailable" || !health.recoveryAllowed) throw new Error("expected token");
  f.controller.recover({ expectedGeneration: f.generation, recoveryToken: health.recoveryToken });
  await tick();
  const generation = f.opened[0]!;
  const close = deferred<GenerationTeardownReport>();
  f.candidate.resolve({
    kind: "failed",
    failure: openFailure,
    teardown: report(generation, "harness"),
    pendingCleanup: close.promise,
  });
  await tick();
  const stopping = f.controller.shutdown();
  close.reject(new Error("candidate close rejected"));
  await stopping;
  assert.deepEqual(f.releases, ["preserve-unclean"]);
});

test("quarantined startup requires complete teardown proof and retains the claim", async () => {
  const released: string[] = [];
  const generation = crypto.randomUUID();
  const controller = createRuntimeController({
    claim: {
      release: async (outcome) => {
        released.push(outcome);
      },
    },
    initial: {
      kind: "unavailable",
      generation,
      failure: appendFailure,
      teardown: report(generation),
    },
    openRecovery: async () => {
      throw new Error("unproved partial open");
    },
  });
  const health = controller.health();
  assert.equal(health.kind, "unavailable");
  assert.equal(health.recoveryAllowed, true);
  if (!health.recoveryAllowed) throw new Error("expected token");
  const request = { expectedGeneration: generation, recoveryToken: health.recoveryToken };
  assert.equal(controller.recover(request).kind, "accepted");
  await tick();
  const failedHealth = controller.health();
  assert.equal(failedHealth.kind, "unavailable");
  if (failedHealth.kind !== "unavailable") throw new Error("expected failed health");
  assert.equal(failedHealth.recoveryAllowed, false);
  assert.equal(controller.recover(request).kind, "settled");
  await controller.shutdown();
  assert.deepEqual(released, ["preserve-unclean"]);
});

test("synchronous health watcher shutdown joins already admitted recovery", async () => {
  const f = fixture();
  const health = await unavailable(f);
  if (health.kind !== "unavailable" || !health.recoveryAllowed) throw new Error("expected token");
  let stopping: Promise<void> | undefined;
  const unwatch = f.controller.watchHealth((state) => {
    if (state.kind === "recovering") stopping = f.controller.shutdown();
  });
  const request = { expectedGeneration: f.generation, recoveryToken: health.recoveryToken };
  assert.equal(f.controller.recover(request).kind, "accepted");
  await tick();
  assert.equal(f.controller.health().kind, "closing");
  const generation = f.opened[0]!;
  f.candidate.resolve({ kind: "failed", failure: openFailure, teardown: report(generation) });
  await stopping;
  assert.deepEqual(f.releases, ["preserve-unclean"]);
  unwatch();
});

test("shutdown wins pending attempt and never publishes late candidate ready", async () => {
  const f = fixture();
  const health = await unavailable(f);
  if (health.kind !== "unavailable" || !health.recoveryAllowed) throw new Error("expected token");
  const request = { expectedGeneration: f.generation, recoveryToken: health.recoveryToken };
  f.controller.recover(request);
  await tick();
  const stopping = f.controller.shutdown();
  assert.equal(f.controller.recover(request).kind, "refused");
  const generation = f.opened[0]!;
  let closes = 0;
  f.candidate.resolve({
    kind: "opened",
    handle: {
      generation,
      host: {} as GatewayHost,
      ended: new Promise<HostFailure | undefined>(() => {}),
      close: async () => {
        closes++;
        return report(generation);
      },
    },
  });
  await stopping;
  assert.equal(closes, 1);
  assert.deepEqual(f.releases, ["preserve-unclean"]);
  assert.deepEqual(f.controller.health(), { kind: "closing", generation: f.generation });
});
