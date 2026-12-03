import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import {
  createHost,
  defineFacet,
  hostKind,
  memoryLinkPair,
  method,
  remote,
  str,
  type FollowObserver,
  type HostError,
} from "@earendil-works/chord";
import {
  awaitWithContext,
  BACKGROUND_CONTEXT as context,
  withCancel,
  type Context,
} from "@earendil-works/chord/context";
import { jsonSchema } from "@durable-agents/contracts";
import { Type } from "typebox";

const address = hostKind("pi-1-6-compatibility")();
const principal = { kind: "local" } as const;
const number = jsonSchema(Type.Number());
const empty = jsonSchema(Type.Object({}, { additionalProperties: false }));
const argsSchema = jsonSchema(Type.Object({ id: Type.Number() }, { additionalProperties: false }));
const Counter = remote("pi-1-6-compatibility.counter", {
  version: 1,
  params: { id: str() },
  hostAddress: () => address,
  state: { count: number, scaled: number },
  methods: { ping: method(empty, number), wait: method(argsSchema, number) },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

async function fixture(t: TestContext, callWindow?: number) {
  const errors: HostError[] = [];
  const registrations = new Set<FollowObserver<number>>();
  const detached = deferred<void>();
  const started = new Map<number, ReturnType<typeof deferred<void>>>();
  const gates = new Map<number, ReturnType<typeof deferred<void>>>();
  const calls: number[] = [];
  const active = new Set<number>();
  let write!: (value: number) => void;
  let read!: () => readonly number[];
  const server = createHost({
    address,
    principal,
    ...(callWindow === undefined ? {} : { callWindow }),
    onError: (error) => errors.push(error),
  });
  const client = createHost({ onError: (error) => errors.push(error) });
  const [serverLink, clientLink] = memoryLinkPair();
  t.after(async () => {
    for (const gate of gates.values()) gate.resolve();
    await client.close(context);
    serverLink.close();
    clientLink.close();
    await server.close(context);
    assert.equal(registrations.size, 0, "closing hosts removes every external follow registration");
    assert.equal(active.size, 0, "closing hosts drains every entered method");
    assert.deepEqual(errors, [], "no duplicate-member, protocol or background lifecycle error");
  });
  const facet = defineFacet<typeof principal>((host) => {
    host.serve(Counter, (_params, _who, self) => {
      const source = self.follow<number>(async (observer) => {
        registrations.add(observer);
        write = (value) =>
          observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, context);
        return {
          value: 0,
          detach() {
            assert.ok(registrations.delete(observer), "each registration is disposed exactly once");
            detached.resolve();
          },
        };
      });
      const count = self.derive([source], ([value]) => value);
      const scaled = self.derive([count], ([value]) => value * 10);
      read = () => [count.value, scaled.value];
      return {
        count,
        scaled,
        ping: async () => count.value,
        wait: async ({ id }, ctx) => {
          calls.push(id);
          active.add(id);
          started.get(id)?.resolve();
          try {
            await awaitWithContext(gates.get(id)!.promise, ctx);
            return id;
          } finally {
            active.delete(id);
          }
        },
      };
    });
  });
  assert.deepEqual((await server.load([{ name: "compatibility", facet }], context)).failed, []);
  await client.load([], context);
  server.accept(serverLink, { principal }, context);
  client.connect(clientLink, { principal }, context);
  return {
    client,
    server,
    calls,
    active,
    registrations,
    detached,
    write: (value: number) => write(value),
    read: () => read(),
    prepare(id: number) {
      const entered = deferred<void>();
      const gate = deferred<void>();
      started.set(id, entered);
      gates.set(id, gate);
      return { entered: entered.promise, release: () => gate.resolve() };
    },
  };
}

test(
  "matching Chord coalesces two derive writes with an intervening read into final wire state",
  { timeout: 5_000 },
  async (t) => {
    const f = await fixture(t);
    const counter = await f.client.get(Counter, { id: "derive" }, context);
    t.after(() => counter.release());
    assert.deepEqual([counter.count.value, counter.scaled.value], [0, 0]);

    // Host intentionally hides its commit seam. This test-only cast enters the real SDK batch,
    // not a replacement batch or internal-module import, to reproduce multiple writes in ONE commit.
    const batched = f.server as unknown as {
      batch: { commit(adopt: () => void, ctx: Context): void };
    };
    assert.equal(typeof batched.batch?.commit, "function", "SDK batch seam drift must fail loudly");
    batched.batch.commit(() => {
      f.write(1);
      assert.deepEqual(f.read(), [1, 10], "the first write is really read before the second");
      f.write(2);
    }, context);

    assert.equal(await f.client.root((ctx) => counter.ping({}, ctx), context), 2);
    assert.deepEqual([counter.count.value, counter.scaled.value], [2, 20]);
    assert.equal(counter.state.value.kind, "live", "final state does not close the link");
    assert.equal(await f.client.root((ctx) => counter.ping({}, ctx), context), 2);
  },
);

test(
  "matching Chord shared holds keep another handle and its subscription alive until final release",
  { timeout: 5_000 },
  async (t) => {
    const f = await fixture(t);
    const first = await f.client.get(Counter, { id: "shared" }, context);
    const second = await f.client.get(Counter, { id: "shared" }, context);
    t.after(() => {
      first.release();
      second.release();
    });
    assert.equal(f.registrations.size, 1, "both client handles share one served follow");
    const firstWatch = await first.count.watch(context);
    const secondWatch = await second.count.watch(context);
    const changed = deferred<void>();
    secondWatch.start(async (call) => {
      if (call.kind === "value" && call.value === 3) changed.resolve();
    });
    t.after(async () => {
      await firstWatch.stop();
      await secondWatch.stop();
    });

    first.release();
    assert.equal(first.state.value.kind, "ended");
    assert.equal((await firstWatch.closed).kind, "ended");
    assert.equal(second.state.value.kind, "live");
    assert.equal(f.registrations.size, 1);
    f.write(3);
    await changed.promise;
    assert.equal(await f.client.root((ctx) => second.ping({}, ctx), context), 3);
    assert.equal(secondWatch.value, 3);
    await secondWatch.stop();
    assert.equal((await secondWatch.closed).kind, "stopped");
    second.release();
    await f.detached.promise;
    assert.equal(f.registrations.size, 0, "last release removes the served subscription");
  },
);

test(
  "matching Chord small call window queues work and cancels queued calls without invoking them",
  { timeout: 5_000 },
  async (t) => {
    const f = await fixture(t, 1);
    const counter = await f.client.get(Counter, { id: "window" }, context);
    t.after(() => counter.release());
    const first = f.prepare(1);
    f.prepare(2);
    const third = f.prepare(3);
    const running = f.client.root((ctx) => counter.wait({ id: 1 }, ctx), context);
    const runningSettled = Promise.allSettled([running]);
    t.after(() => runningSettled);
    await first.entered;
    const cancelled = withCancel(context);
    const cancellation = new Error("queued caller cancelled");
    t.after(() => cancelled.cancel(cancellation));
    const queued = f.client.root((ctx) => counter.wait({ id: 2 }, ctx), cancelled.context);
    const refused = assert.rejects(queued, (error: unknown) => error === cancellation);
    const following = f.client.root((ctx) => counter.wait({ id: 3 }, ctx), context);
    const followingSettled = Promise.allSettled([following]);
    t.after(() => followingSettled);
    // A memory link delivers in microtasks; this event-loop barrier drains those deliveries, not a timed sleep.
    await setImmediate();
    assert.deepEqual(f.calls, [1], "window=1 prevents a second handler from entering");
    cancelled.cancel(cancellation);
    await refused;
    first.release();
    assert.equal(await running, 1);
    await third.entered;
    assert.deepEqual(f.calls, [1, 3], "cancelled queued work never reaches the provider");
    third.release();
    assert.equal(await following, 3);
    assert.equal(f.active.size, 0);
    assert.equal(await f.client.root((ctx) => counter.ping({}, ctx), context), 0);
  },
);
