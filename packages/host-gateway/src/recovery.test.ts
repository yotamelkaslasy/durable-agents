import assert from "node:assert/strict";
import { test } from "node:test";
import { createHost, ChordError, webSocketLink } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { NativeWatchable, Watchable } from "@earendil-works/chord/watch";
import { Directory, HostHealth, LOCAL_PRINCIPAL, Session } from "@durable-agents/contracts";
import type {
  HostHealthView,
  HostRecoveryRequest,
  HostRecoveryResult,
} from "@durable-agents/contracts";
import { WebSocket } from "ws";
import { emptyView } from "./copy.js";
import { observeHealthPublication, serveGateway } from "./gateway.js";
import { webSocketLike } from "./network.js";
import type { GatewayHost, GatewayRuntimeController } from "./port.js";
import { runtimeStale, runtimeUnavailable } from "./errors.js";

test("rejected health projection reports a fixed code without leaking cause or invoking Recover", async (t) => {
  const logged: unknown[][] = [];
  t.mock.method(console, "error", (...args: unknown[]) => {
    logged.push(args);
  });
  const raw = new Error("secret filesystem path and provider text");
  observeHealthPublication(Promise.reject(raw));
  await Promise.resolve();
  assert.deepEqual(logged, [["[durable-agents] HOST_HEALTH_PUBLICATION_FAILED health.status"]]);
});

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const token = "33333333-3333-4333-8333-333333333333";
const failure = {
  code: "HOST_UNCLEAN_SHUTDOWN" as const,
  file: "/data/owner",
  diagnostic: "The prior owner did not close cleanly.",
};

async function until<T>(
  source: Watchable<T> | NativeWatchable<T>,
  predicate: (value: T) => boolean,
) {
  const watch = await source.watch(BACKGROUND_CONTEXT);
  if (predicate(watch.value)) {
    await watch.stop();
    return;
  }
  const reached = deferred<void>();
  watch.start(async (call) => {
    if (call.kind === "value" && predicate(call.value)) reached.resolve();
  });
  try {
    await reached.promise;
  } finally {
    await watch.stop();
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

/** A structural controller exercises the real gateway and Chord link, not a second fake wire. */
function controllerFixture(delayedWatch = false, failWatchDisposal = false) {
  let state: HostHealthView = { kind: "ready", generation: first };
  const listeners = new Set<(health: HostHealthView) => void>();
  const pending = new Set<Promise<unknown>>();
  const entered = deferred<void>();
  const drained = deferred<void>();
  const recovered = deferred<void>();
  const resume = deferred<void>();
  const contexts = new Map<string, unknown>();
  const watchStarted = deferred<void>();
  const releaseWatch = deferred<void>();
  const watchStopped = deferred<void>();
  let watchers = 0;
  let sessionWatchers = 0;
  const calls: string[] = [];
  let recoveries = 0;
  const host = (generation: string) =>
    ({
      listSessions: async () => [],
      watchSessionsChanged: async () => {
        watchStarted.resolve();
        if (delayedWatch) await releaseWatch.promise;
        watchers += 1;
        let stopped = false;
        return () => {
          if (stopped) return;
          stopped = true;
          watchers -= 1;
          watchStopped.resolve();
          if (failWatchDisposal) throw new Error("watcher refused disposal");
        };
      },
      createSession: async () => {
        entered.resolve();
        await resume.promise;
        calls.push(generation);
        return generation;
      },
      listModels: () => [],
      watchSession: async (id: string, listener: (view: ReturnType<typeof emptyView>) => void) => {
        sessionWatchers += 1;
        listener(emptyView(id));
        let stopped = false;
        return () => {
          if (stopped) return;
          stopped = true;
          sessionWatchers -= 1;
        };
      },
    }) as unknown as GatewayHost;
  const publish = (next: HostHealthView) => {
    state = next;
    for (const listener of listeners) listener(state);
  };
  const controller: GatewayRuntimeController = {
    health: () => state,
    watchHealth(listener) {
      listeners.add(listener);
      listener(state);
      return () => {
        listeners.delete(listener);
      };
    },
    async invoke(expected, operation, body, context) {
      if (expected !== state.generation) throw runtimeStale();
      if (state.kind !== "ready") throw runtimeUnavailable();
      contexts.set(operation, context);
      const work = body({
        id: `${operation}-${pending.size}`,
        generation: expected,
        host: host(expected),
        context,
      });
      pending.add(work);
      try {
        const value = await work;
        if (state.generation !== expected || state.kind !== "ready") throw runtimeUnavailable();
        return value;
      } finally {
        pending.delete(work);
        if (operation === "createSession") drained.resolve();
      }
    },
    recover(request: HostRecoveryRequest): HostRecoveryResult {
      if (
        state.kind !== "unavailable" ||
        !state.recoveryAllowed ||
        request.expectedGeneration !== first ||
        request.recoveryToken !== token
      ) {
        return {
          kind: "refused",
          code: "HOST_RUNTIME_STALE",
          field: "recoveryToken",
          diagnostic: "The recovery token is stale.",
        };
      }
      recoveries += 1;
      const admittedCalls = [...pending];
      void Promise.allSettled(admittedCalls).then(() => {
        publish({ kind: "ready", generation: second });
        recovered.resolve();
      });
      return { kind: "accepted", fromGeneration: first, recoveryToken: token };
    },
  };
  return {
    controller,
    entered,
    drained,
    recovered,
    resume,
    contexts,
    watchStarted,
    releaseWatch,
    watchStopped,
    watchers: () => watchers,
    sessionWatchers: () => sessionWatchers,
    calls,
    pending,
    listeners,
    recoveries: () => recoveries,
    fail: () =>
      publish({
        kind: "unavailable",
        generation: first,
        failure,
        recoveryAllowed: true,
        recoveryToken: token,
      }),
  };
}

test(
  "generation drain stops active Session view follows before replacement",
  { timeout: 10_000 },
  async (t) => {
    const f = controllerFixture();
    const gateway = await serveGateway(f.controller, 0);
    const socket = new WebSocket(`ws://127.0.0.1:${gateway.port}`);
    const link = webSocketLink(webSocketLike(socket));
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    const client = createHost({ onError: () => {} });
    client.connect(link, { principal: LOCAL_PRINCIPAL }, BACKGROUND_CONTEXT);
    await client.load([], BACKGROUND_CONTEXT);
    t.after(async () => {
      await client.close(BACKGROUND_CONTEXT);
      await gateway.close();
      assert.equal(f.sessionWatchers(), 0);
      assert.equal(f.listeners.size, 0);
    });
    const health = await client.get(HostHealth, {}, BACKGROUND_CONTEXT);
    const session = await client.get(Session, { id: "session-1" }, BACKGROUND_CONTEXT);
    assert.equal(f.sessionWatchers(), 1);
    f.fail();
    await gateway.drainGeneration(first);
    assert.equal(f.sessionWatchers(), 0, "direct external view watcher stopped before Host close");
    assert.equal(f.recoveries(), 0);
    session.release();
    health.release();
  },
);

test(
  "generation drain waits for delayed registration and refuses an unproved watcher disposal",
  { timeout: 10_000 },
  async (t) => {
    const f = controllerFixture(true, true);
    const gateway = await serveGateway(f.controller, 0);
    const socket = new WebSocket(`ws://127.0.0.1:${gateway.port}`);
    const link = webSocketLink(webSocketLike(socket));
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    const client = createHost({ onError: () => {} });
    client.connect(link, { principal: LOCAL_PRINCIPAL }, BACKGROUND_CONTEXT);
    await client.load([], BACKGROUND_CONTEXT);
    t.after(async () => {
      f.releaseWatch.resolve();
      await client.close(BACKGROUND_CONTEXT);
      await gateway.close();
      assert.equal(f.watchers(), 0);
      assert.equal(f.listeners.size, 0);
    });
    const health = await client.get(HostHealth, {}, BACKGROUND_CONTEXT);
    const directory = client.hold(Directory, {}, BACKGROUND_CONTEXT);
    await f.watchStarted.promise;
    f.fail();
    let settled = false;
    const drain = gateway.drainGeneration(first);
    void drain.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    assert.equal(settled, false, "drain cannot complete before the delayed Host watch registers");
    f.releaseWatch.resolve();
    await f.watchStopped.promise;
    await assert.rejects(drain, /gateway feeds did not close/);
    assert.equal(f.watchers(), 0);
    assert.equal(f.recoveries(), 0, "the gateway never starts a replacement after failed drain");
    assert.equal(f.controller.health().kind, "unavailable");
    directory.release();
    health.release();
  },
);

test(
  "a late old-generation watcher is released before the replacement activation",
  { timeout: 10_000 },
  async (t) => {
    const f = controllerFixture(true);
    const gateway = await serveGateway(f.controller, 0);
    const socket = new WebSocket(`ws://127.0.0.1:${gateway.port}`);
    const link = webSocketLink(webSocketLike(socket));
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    const client = createHost({ onError: () => {} });
    client.connect(link, { principal: LOCAL_PRINCIPAL }, BACKGROUND_CONTEXT);
    await client.load([], BACKGROUND_CONTEXT);
    t.after(async () => {
      f.releaseWatch.resolve();
      await client.close(BACKGROUND_CONTEXT);
      await gateway.close();
      assert.equal(f.listeners.size, 0);
      assert.equal(f.watchers(), 0);
    });
    const health = await client.get(HostHealth, {}, BACKGROUND_CONTEXT);
    const directory = client.hold(Directory, {}, BACKGROUND_CONTEXT);
    await f.watchStarted.promise;
    f.fail();
    assert.equal(f.recoveries(), 0);
    f.releaseWatch.resolve();
    await f.watchStopped.promise;
    await gateway.drainGeneration(first);
    assert.equal(
      f.watchers(),
      0,
      "late old attachment disposed before the replacement generation opens",
    );
    const accepted = await client.root(
      (ctx) => health.recover({ expectedGeneration: first, recoveryToken: token }, ctx),
      BACKGROUND_CONTEXT,
    );
    assert.equal(accepted.kind, "accepted");
    await until(directory.state, (state) => state.kind === "live");
    assert.equal(f.watchers(), 1, "only replacement watcher remains");
    directory.release();
    health.release();
  },
);

test(
  "unavailable bootstrap serves health before transient runtime activation and wakes on explicit Recover",
  { timeout: 10_000 },
  async (t) => {
    const f = controllerFixture();
    f.fail();
    const gateway = await serveGateway(f.controller, 0);
    const socket = new WebSocket(`ws://127.0.0.1:${gateway.port}`);
    const link = webSocketLink(webSocketLike(socket));
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    const client = createHost({ onError: () => {} });
    client.connect(link, { principal: LOCAL_PRINCIPAL }, BACKGROUND_CONTEXT);
    await client.load([], BACKGROUND_CONTEXT);
    t.after(async () => {
      await client.close(BACKGROUND_CONTEXT);
      await gateway.close();
      assert.equal(f.listeners.size, 0);
    });
    const health = await client.get(HostHealth, {}, BACKGROUND_CONTEXT);
    assert.equal(health.status.value.kind, "unavailable");
    const directory = client.hold(Directory, {}, BACKGROUND_CONTEXT);
    await until(
      directory.state,
      (state) => state.kind === "failed" && state.cause.kind === "transient",
    );
    assert.equal(f.recoveries(), 0);
    const result = await client.root(
      (ctx) => health.recover({ expectedGeneration: first, recoveryToken: token }, ctx),
      BACKGROUND_CONTEXT,
    );
    assert.equal(result.kind, "accepted");
    await until(directory.state, (state) => state.kind === "live");
    assert.equal(f.recoveries(), 1);
    directory.release();
    health.release();
  },
);

test(
  "production gateway keeps health on the same socket and fences a suspended old mutation",
  { timeout: 10_000 },
  async (t) => {
    const f = controllerFixture();
    const gateway = await serveGateway(f.controller, 0);
    const socket = new WebSocket(`ws://127.0.0.1:${gateway.port}`);
    const link = webSocketLink(webSocketLike(socket));
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    const client = createHost({ onError: () => {} });
    client.connect(link, { principal: LOCAL_PRINCIPAL }, BACKGROUND_CONTEXT);
    await client.load([], BACKGROUND_CONTEXT);
    t.after(async () => {
      f.resume.resolve();
      await client.close(BACKGROUND_CONTEXT);
      await gateway.close();
      assert.equal(f.listeners.size, 0, "all health subscriptions dispose at close");
    });
    const health = await client.get(HostHealth, {}, BACKGROUND_CONTEXT);
    const directory = await client.get(Directory, {}, BACKGROUND_CONTEXT);
    assert.equal(health.status.value.kind, "ready");
    const old = client.root(
      (ctx) => directory.create({ workspaceId: "workspace" }, ctx),
      BACKGROUND_CONTEXT,
    );
    const rejected = assert.rejects(
      old,
      (error: unknown) => error instanceof ChordError && error.code === "unavailable",
    );
    await f.entered.promise;
    assert.notEqual(
      f.contexts.get("createSession"),
      BACKGROUND_CONTEXT,
      "the real RPC caller Context reaches controller admission",
    );
    f.fail();
    assert.equal(f.recoveries(), 0, "sealing never invokes Recover");
    await until(health.status, (value) => value.kind === "unavailable");
    const refused = await client.root(
      (ctx) => health.recover({ expectedGeneration: first, recoveryToken: token }, ctx),
      BACKGROUND_CONTEXT,
    );
    assert.equal(refused.kind, "accepted");
    assert.equal(f.recoveries(), 1);
    assert.equal(f.pending.size, 1, "a suppressed response does not release its Host invocation");
    assert.equal(
      f.controller.health().kind,
      "unavailable",
      "replacement waits for Host body settlement",
    );
    f.resume.resolve();
    await rejected;
    await f.drained.promise;
    await f.recovered.promise;
    assert.deepEqual(f.calls, [first], "old mutation was never redirected to the new Host");
    assert.equal(f.pending.size, 0);
    await until(directory.state, (state) => state.kind === "live");
    const replacement = await client.root(
      (ctx) => directory.create({ workspaceId: "workspace" }, ctx),
      BACKGROUND_CONTEXT,
    );
    assert.equal(replacement.id, second);
    assert.deepEqual(
      f.calls,
      [first, second],
      "only the explicit second mutation reaches the replacement",
    );
    health.release();
    directory.release();
  },
);
