import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import {
  ChordError,
  createHost,
  defineFacet,
  defineState,
  defineRegistry,
  hostKind,
  local,
  method,
  remote,
  webSocketLink,
  type FollowObserver,
  type HostError,
} from "@earendil-works/chord";
import { BACKGROUND_CONTEXT as context, type Context } from "@earendil-works/chord/context";
import type { NativeWatchable, Watchable } from "@earendil-works/chord/watch";
import { jsonSchema } from "@durable-agents/contracts";
import { Type } from "typebox";
import { WebSocket, WebSocketServer } from "ws";
import { boundPort, closeServer, listen, webSocketLike } from "./network.js";

// Isolated SDK evidence, NOT the proposed production controller or its contracts.
const address = hostKind("recovery-feasibility")();
const empty = jsonSchema(Type.Object({}, { additionalProperties: false }));
const number = jsonSchema(Type.Number());
const statusSchema = jsonSchema(Type.Object({ ready: Type.Boolean(), epoch: Type.Number() }));
const Health = remote("feasibility.health", {
  version: 1,
  params: {},
  hostAddress: () => address,
  state: { status: statusSchema },
  methods: { recover: method(empty, number), ping: method(empty, number) },
});
const Runtime = remote("feasibility.runtime", {
  version: 1,
  params: {},
  hostAddress: () => address,
  state: { epoch: number },
  methods: { mutate: method(empty, number) },
});
const HealthState = defineState("feasibility-health", {
  schema: statusSchema,
  version: 1,
  initial: () => ({ ready: true, epoch: 1 }),
});
const HealthOwner = local("feasibility.health-owner", {
  version: 1,
  params: {},
  members: { status: statusSchema, recover: method(empty, number) },
});
const Wake = defineRegistry<{ ready: boolean; epoch: number }, { ready: boolean; epoch: number }>(
  "feasibility.wake",
  { version: 1 },
);
const principal = { kind: "local" } as const;
const unavailable = () =>
  new ChordError({ code: "unavailable", message: "fixture runtime unavailable" });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

/** Watch acquisition closes the check/watch race; deadlines are test-runner guards, not sleeps. */
async function until<T>(
  source: Watchable<T> | NativeWatchable<T>,
  predicate: (value: T) => boolean,
) {
  const watch = await source.watch(context);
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

async function fixture(t: TestContext, delayedOpening = false, invalidRetrySource = false) {
  const errors: HostError[] = [];
  const opened: number[] = [];
  const closed: number[] = [];
  const registrations = new Set<FollowObserver<unknown>>();
  const detached: FollowObserver<unknown>[] = [];
  const attached = deferred<FollowObserver<unknown>>();
  const releaseOpening = deferred<void>();
  const oldDetached = deferred<void>();
  const unavailableOpen = deferred<void>();
  const mutationStarted = deferred<void>();
  const releaseMutation = deferred<void>();
  let mutations = 0;
  let recoveries = 0;
  let connections = 0;
  let revocations = 0;
  let publishStatus!: (ready: boolean, epoch: number, ctx: Context) => Promise<void>;
  const server = createHost({
    address,
    principal,
    onError: (error) => errors.push(error),
    revokedBy: () => {
      revocations += 1;
      return [];
    },
  });
  const facet = defineFacet<typeof principal>((host) => {
    host.serve(Wake, { compose: (table) => table[0]?.value ?? { ready: false, epoch: 0 } });
    // retryOn only accepts registry values/constants, not a reference member. This
    // host-lifetime local owner is isolated fixture plumbing, not a production controller.
    host.serve(HealthOwner, (_params, self) => {
      const state = self.state(HealthState);
      self.contribute(Wake, state);
      publishStatus = (ready, epoch, ctx) =>
        state.change((draft) => {
          draft.ready = ready;
          draft.epoch = epoch;
        }, ctx);
      return {
        status: state,
        recover: async (_args, ctx) => {
          recoveries += 1;
          const epoch = state.value.epoch + 1;
          await publishStatus(true, epoch, ctx);
          return epoch;
        },
      };
    });
    host.serve(Health, (_params, who, self) => {
      assert.deepEqual(who, principal);
      const owner = self.get(HealthOwner, {});
      return {
        status: owner.status,
        ping: async () => owner.status.value.epoch,
        recover: (args, ctx) => owner.recover(args, ctx),
      };
    });
    host.serve(Runtime, (_params, who, self) => {
      assert.deepEqual(who, principal);
      const health = self.get(Health, {});
      self.retryOn(invalidRetrySource ? health.status : self.registry(Wake));
      const generation = self.open(
        async () => {
          const status = health.status.value;
          if (!status.ready) {
            unavailableOpen.resolve();
            throw unavailable(); // Transient, never broken unknown-session refusal.
          }
          opened.push(status.epoch);
          return status.epoch;
        },
        (epoch) => {
          closed.push(epoch);
        },
      );
      const epoch = self.follow(async (observer) => {
        const value = generation.value;
        registrations.add(observer);
        attached.resolve(observer);
        if (delayedOpening && value === 1) await releaseOpening.promise;
        return {
          value,
          detach() {
            assert.ok(
              registrations.delete(observer),
              "every registration is disposed exactly once",
            );
            detached.push(observer);
            if (value === 1) oldDetached.resolve();
          },
        };
      });
      return {
        epoch,
        mutate: async () => {
          const value = generation.value;
          mutations += 1;
          mutationStarted.resolve();
          await releaseMutation.promise;
          return value;
        },
      };
    });
  });
  await server.load([{ name: "feasibility", facet }], context);
  const http = createServer();
  const sockets = new WebSocketServer({ server: http });
  sockets.on("connection", (socket) => {
    connections += 1;
    server.accept(webSocketLink(webSocketLike(socket)), { principal }, context);
  });
  await listen(http, 0);
  const socket = new WebSocket(`ws://127.0.0.1:${boundPort(http)}`);
  const link = webSocketLink(webSocketLike(socket)); // Before open, as in the existing gateway fixture.
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  const client = createHost({ onError: (error) => errors.push(error) });
  client.connect(link, { principal }, context);
  await client.load([], context);
  t.after(async () => {
    releaseMutation.resolve();
    releaseOpening.resolve();
    await client.close(context);
    await closeServer(http, sockets);
    await server.close(context);
    t.mock.timers.reset();
    assert.equal(registrations.size, 0, "host close removes all external follow registrations");
    assert.deepEqual(
      closed.toSorted((a, b) => a - b),
      opened.toSorted((a, b) => a - b),
      "every opened native is closed",
    );
    assert.equal(revocations, 0, "no principal revocation participates in recovery");
    for (const error of errors) {
      assert.ok(
        error.kind === "activation_failed" || error.kind === "object_failed",
        `unexpected Chord error: ${error.kind}`,
      );
      assert.equal(error.object, "feasibility.runtime");
      assert.equal(error.failure.kind, invalidRetrySource ? "broken" : "transient");
      assert.match(
        error.failure.error.message,
        invalidRetrySource
          ? /self.retryOn takes registry values and constants/
          : /fixture runtime unavailable/,
      );
    }
  });
  return {
    client,
    socket,
    attached,
    releaseOpening,
    oldDetached,
    unavailableOpen,
    mutationStarted,
    releaseMutation,
    opened,
    closed,
    registrations,
    detached,
    counters: () => ({ mutations, recoveries, connections, revocations }),
    fail: () => publishStatus(false, 1, context),
  };
}

test(
  "real Chord keeps health on the same socket, invalidates old attempts and retries unavailable activation without RPC replay",
  { timeout: 10_000 },
  async (t) => {
    // Freeze timers before creating peers so SDK deadlines/backoff share one clock;
    // recovery must be a state wake, never automatic backoff. No clock is advanced.
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const f = await fixture(t);
    // Health is acquired before any runtime handle, including in the unavailable bootstrap below.
    const health = await f.client.get(Health, {}, context);
    const runtime = await f.client.get(Runtime, {}, context);
    const oldObserver = await f.attached.promise;
    assert.equal(runtime.epoch.value, 1);
    const watch = await runtime.epoch.watch(context);
    const seen = [watch.value];
    watch.start(async (call) => {
      if (call.kind === "value") seen.push(call.value);
    });
    const oldResult = f.client.root((ctx) => runtime.mutate({}, ctx), context);
    // Attach rejection observation before invalidation, avoiding an unhandled rejected RPC.
    const refused = assert.rejects(
      oldResult,
      (error: unknown) => error instanceof ChordError && error.code === "unavailable",
    );
    await f.mutationStarted.promise;
    await f.fail();
    const failed = until(
      runtime.state,
      (state) => state.kind === "failed" && state.cause.kind === "transient",
    );
    oldObserver.end({ kind: "failed", error: unavailable() });
    await failed;
    await refused;
    assert.equal(await f.client.root((ctx) => health.ping({}, ctx), context), 1);
    assert.equal(health.state.value.kind, "live");
    assert.equal(health.status.value.ready, false);
    assert.equal(f.counters().recoveries, 0, "failure never invokes Recover");
    const unavailableBootstrap = await f.client.get(Health, {}, context);
    assert.equal(
      unavailableBootstrap.status.value.ready,
      false,
      "health grants do not wait for a runtime grant",
    );
    unavailableBootstrap.release();
    await assert.rejects(
      f.client.root((ctx) => runtime.mutate({}, ctx), context),
      ChordError,
    );
    assert.equal(f.counters().mutations, 1, "unavailable RPC never reaches a runtime");

    // Release the old handler to prove its late result is discarded and let SDK teardown drain.
    f.releaseMutation.resolve();
    await f.oldDetached.promise;
    // Explicitly probe an activation while unavailable, not just the old feed's failure.
    // Retrying a capability activation is NOT invoking Recover or replaying its methods.
    runtime.retry();
    await f.unavailableOpen.promise;
    await until(
      runtime.state,
      (state) => state.kind === "failed" && state.cause.kind === "transient",
    );
    assert.deepEqual(f.opened, [1], "unavailable activation opens no replacement runtime");
    // A fresh runtime hold during outage is transient, while the already-held health stays usable.
    const duringOutage = f.client.hold(Runtime, {}, context);
    await until(
      duringOutage.state,
      (state) => state.kind === "failed" && state.cause.kind === "transient",
    );
    assert.equal(await f.client.root((ctx) => health.ping({}, ctx), context), 1);
    const live = until(runtime.epoch, (epoch) => epoch === 2);
    assert.equal(await f.client.root((ctx) => health.recover({}, ctx), context), 2);
    await live;
    await until(duringOutage.state, (state) => state.kind === "live");
    assert.ok(f.detached.includes(oldObserver));
    assert.ok(f.closed.includes(1));
    assert.equal(f.registrations.size, 1, "only replacement external feed remains registered");
    assert.equal(runtime.epoch.value, 2);
    // Deliberately violate the old producer's unsubscribe contract: Chord's detached fence still wins.
    oldObserver.advance({ kind: "value", value: 999, ops: [["r", 999]], retired: false }, context);
    oldObserver.end({ kind: "failed", error: unavailable() });
    assert.equal(await f.client.root((ctx) => health.ping({}, ctx), context), 2); // Wire-order barrier.
    assert.equal(runtime.epoch.value, 2);
    assert.equal(seen.includes(999), false);
    assert.deepEqual(f.counters(), { mutations: 1, recoveries: 1, connections: 1, revocations: 0 });
    assert.equal(f.socket.readyState, WebSocket.OPEN);
    await watch.stop();
    assert.equal((await watch.closed).kind, "stopped");
    duringOutage.release();
    runtime.release();
    health.release();
    assert.equal(runtime.state.value.kind, "ended");
  },
);

test(
  "real Chord detaches a delayed old follow attachment without publishing it to its replacement",
  { timeout: 10_000 },
  async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const f = await fixture(t, true);
    const health = await f.client.get(Health, {}, context);
    const runtime = f.client.hold(Runtime, {}, context);
    const oldObserver = await f.attached.promise;
    await f.fail();
    const failed = until(
      runtime.state,
      (state) => state.kind === "failed" && state.cause.kind === "transient",
    );
    oldObserver.end({ kind: "failed", error: unavailable() });
    await failed;
    assert.equal(await f.client.root((ctx) => health.ping({}, ctx), context), 1);
    assert.equal(f.counters().recoveries, 0);
    assert.equal(await f.client.root((ctx) => health.recover({}, ctx), context), 2);
    await until(runtime.state, (state) => state.kind === "live");
    assert.equal(runtime.epoch.value, 2);
    f.releaseOpening.resolve();
    await f.oldDetached.promise;
    assert.ok(f.detached.includes(oldObserver), "late attachment's disposer was actually called");
    assert.equal(f.registrations.size, 1);
    oldObserver.advance({ kind: "value", value: 999, ops: [["r", 999]], retired: false }, context);
    assert.equal(await f.client.root((ctx) => health.ping({}, ctx), context), 2);
    assert.equal(runtime.epoch.value, 2);
    assert.deepEqual(f.counters(), { mutations: 0, recoveries: 1, connections: 1, revocations: 0 });
    runtime.release();
    health.release();
  },
);

test(
  "pinned Chord rejects a reference member as retryOn source instead of silently promising arbitrary state wakes",
  { timeout: 10_000 },
  async (t) => {
    const f = await fixture(t, false, true);
    const health = await f.client.get(Health, {}, context);
    await assert.rejects(
      f.client.get(Runtime, {}, context),
      /self.retryOn takes registry values and constants/,
    );
    assert.equal(await f.client.root((ctx) => health.ping({}, ctx), context), 1);
    assert.deepEqual(
      f.opened,
      [],
      "the unsupported declaration fails before opening a runtime native",
    );
    assert.deepEqual(f.counters(), { mutations: 0, recoveries: 0, connections: 1, revocations: 0 });
    health.release();
  },
);
