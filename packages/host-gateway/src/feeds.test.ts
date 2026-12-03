import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { applyImmutable, type Op } from "@earendil-works/chord/delta";
import { followFeed, openFeed, type Feed } from "./feeds.js";

type View = {
  readonly entries: readonly { readonly id: string; readonly text: string }[];
  readonly running: boolean;
};

const OPENING: View = { entries: [{ id: "1", text: "hello" }], running: false };

/** A followed source: the initial value and each later change, as the host publishes them. */
function fakeFeed() {
  const listeners = new Set<(value: View) => void>();
  const feed: Feed<View> = {
    subscribe(listener) {
      listeners.add(listener);
      listener(OPENING);
      return () => listeners.delete(listener);
    },
    stop() {
      listeners.clear();
    },
  };
  return {
    feed,
    emit(value: View) {
      for (const listener of listeners) listener(value);
    },
    listenerCount: () => listeners.size,
  };
}

type Frame = { readonly value: View; readonly ops: readonly Op[] };

function follow(feed: Feed<View>) {
  const frames: Frame[] = [];
  const ends: unknown[] = [];
  const attach = followFeed({
    label: "view",
    open: async () => feed,
    copy: (value) => ({
      entries: value.entries.map((entry) => ({ id: entry.id, text: entry.text })),
      running: value.running,
    }),
  });
  return {
    frames,
    ends,
    attach,
    observer: {
      advance(call: {
        readonly kind: string;
        readonly value?: unknown;
        readonly ops?: readonly Op[];
      }) {
        if (call.kind !== "value") return;
        frames.push({ value: call.value as View, ops: call.ops ?? [] });
      },
      end(end: unknown) {
        ends.push(end);
      },
    },
  };
}

test("a followed view's opening value is the attachment and no call", async () => {
  const source = fakeFeed();
  const followed = follow(source.feed);
  const attachment = await followed.attach(followed.observer as never, BACKGROUND_CONTEXT);
  assert.ok(attachment !== undefined);

  assert.deepEqual(attachment.value, OPENING);
  assert.deepEqual(followed.frames, []);
});

test("a later frame carries delta ops, not a whole-view replacement", async () => {
  const source = fakeFeed();
  const followed = follow(source.feed);
  const attachment = await followed.attach(followed.observer as never, BACKGROUND_CONTEXT);
  assert.ok(attachment !== undefined);
  const next: View = {
    entries: [...OPENING.entries, { id: "2", text: "world" }],
    running: true,
  };

  source.emit(next);

  const frame = followed.frames[0];
  assert.ok(frame !== undefined);
  // The v2 wire carries the same Op tuples v1's cell diff produced: an array splice and
  // the changed flag, never the root replacement ("r") a reset view would send.
  assert.ok(frame.ops.length > 0);
  assert.equal(
    frame.ops.some((op) => op[0] === "r"),
    false,
  );
  assert.deepEqual(applyImmutable(attachment.value, frame.ops), next);
});

test("detaching ends the source's subscription and drops later frames", async () => {
  const source = fakeFeed();
  const followed = follow(source.feed);
  const attachment = await followed.attach(followed.observer as never, BACKGROUND_CONTEXT);
  assert.ok(attachment !== undefined);
  assert.equal(source.listenerCount(), 1);

  attachment.detach();
  assert.equal(source.listenerCount(), 0);
  source.emit({ entries: [], running: true });
  assert.deepEqual(followed.frames, []);
});

test("sealing a followed source ends the attempt as failed and disposes its registration", async () => {
  const source = fakeFeed();
  let fail!: (error: Error) => void;
  let releases = 0;
  const frames: View[] = [];
  const endings: unknown[] = [];
  const attach = followFeed({
    label: "runtime view",
    open: async () => source.feed,
    copy: (view) => ({ entries: view.entries.map((row) => ({ ...row })), running: view.running }),
    onFailure: (listener) => {
      fail = listener;
      return () => {
        releases += 1;
      };
    },
  });
  const observer = {
    advance(call: { value: View }) {
      frames.push(call.value);
    },
    end(end: unknown) {
      endings.push(end);
    },
  };
  const held = await attach(observer as never, BACKGROUND_CONTEXT);
  assert.ok(held);
  fail(new Error("sealed"));
  assert.deepEqual(endings, [{ kind: "failed", error: new Error("sealed") }]);
  source.emit({ entries: [], running: true });
  held.detach();
  fail(new Error("late"));
  assert.deepEqual(frames, []);
  assert.equal(releases, 1);
  assert.equal(source.listenerCount(), 0);
});

test("a feed without an opening value releases its source and health registration", async () => {
  let stopped = 0;
  let healthRemoved = 0;
  const silent: Feed<View> = {
    subscribe: () => () => {},
    stop: () => {
      stopped += 1;
    },
  };
  const followed = followFeed({
    label: "view",
    open: async () => silent,
    copy: (value) => value,
    onFailure: () => () => {
      healthRemoved += 1;
    },
  });
  await assert.rejects(
    () => followed({ advance() {}, end() {} } as never, BACKGROUND_CONTEXT),
    /view feed produced no opening value/,
  );
  assert.equal(stopped, 1);
  assert.equal(healthRemoved, 1);
});

interface ReadCall {
  resolve(value: number): void;
  reject(error: unknown): void;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, resolve, reject };
}

/**
 * A followed source whose reads stay pending until the test settles them. Every watch
 * registration, read and release is recorded in call order, and `maxActive` proves reads
 * never overlap.
 */
function manualFeed() {
  const calls: ReadCall[] = [];
  const events: string[] = [];
  let changed: (() => void) | undefined;
  let released = 0;
  let active = 0;
  let maxActive = 0;

  const read = (): Promise<number> => {
    events.push("read");
    active += 1;
    maxActive = Math.max(maxActive, active);
    const step = deferred<number>();
    calls.push({
      resolve(value) {
        active -= 1;
        step.resolve(value);
      },
      reject(error) {
        active -= 1;
        step.reject(error);
      },
    });
    return step.promise;
  };
  const watch = (listener: () => void): (() => void) => {
    events.push("watch");
    changed = listener;
    return () => {
      events.push("release");
      released += 1;
    };
  };
  return {
    read,
    watch,
    calls,
    events,
    hint() {
      const listener = changed;
      assert.ok(listener !== undefined, "the feed registered no watcher");
      listener();
    },
    released: () => released,
    maxActive: () => maxActive,
  };
}

function callAt(calls: readonly ReadCall[], index: number): ReadCall {
  const call = calls[index];
  assert.ok(call !== undefined, `read #${index + 1} has not started`);
  return call;
}

/** Let every queued microtask (the feed's pump) run before the next assertion. */
function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test("openFeed registers the watcher before the opening read", async () => {
  const source = manualFeed();
  const opening = openFeed("test list", source.read, source.watch);

  assert.deepEqual(source.events, ["watch", "read"]);

  callAt(source.calls, 0).resolve(1);
  const feed = await opening;
  feed.stop();
  assert.equal(source.released(), 1);
});

test("a hint during the opening read forces one follow-up before openFeed resolves", async () => {
  const source = manualFeed();
  const opening = openFeed("test list", source.read, source.watch);
  assert.equal(source.calls.length, 1);

  // The host changed while read #1 was in flight: the follow-up has to wait for it.
  source.hint();
  assert.equal(source.calls.length, 1, "the hint waits for the opening read");

  callAt(source.calls, 0).resolve(1);
  await flush();
  assert.equal(source.calls.length, 2, "the hint became exactly one follow-up read");
  assert.equal(source.maxActive(), 1);

  let resolved = false;
  void opening.then(() => {
    resolved = true;
  });
  await flush();
  assert.equal(resolved, false, "openFeed waits for the follow-up read");

  callAt(source.calls, 1).resolve(2);
  const feed = await opening;
  const seen: number[] = [];
  const unsubscribe = feed.subscribe((value) => seen.push(value));
  // Read #1's older value was never visible: the feed opens on the follow-up's value.
  assert.deepEqual(seen, [2]);
  unsubscribe();
  feed.stop();
});

test("reads stay serialized, two hints coalesce and emissions never regress", async () => {
  const source = manualFeed();
  const opening = openFeed("test list", source.read, source.watch);
  source.hint();
  source.hint();
  assert.equal(source.calls.length, 1, "no read starts while the opening read is pending");

  callAt(source.calls, 0).resolve(1);
  await flush();
  assert.equal(source.calls.length, 2, "two hints produce one follow-up read");

  callAt(source.calls, 1).resolve(2);
  const feed = await opening;
  const seen: number[] = [];
  feed.subscribe((value) => seen.push(value));
  assert.deepEqual(seen, [2]);

  source.hint();
  source.hint();
  assert.equal(source.calls.length, 3, "the first hint starts one read, the second waits");
  callAt(source.calls, 2).resolve(3);
  await flush();
  assert.equal(source.calls.length, 4);
  callAt(source.calls, 3).resolve(4);
  await flush();

  assert.deepEqual(seen, [2, 3, 4], "no older completion publishes after a newer one");
  assert.equal(source.maxActive(), 1, "at most one read is ever in flight");
  feed.stop();
});

test("stopping while a read is in flight releases the watcher and drops the completion", async () => {
  const source = manualFeed();
  const opening = openFeed("test list", source.read, source.watch);
  callAt(source.calls, 0).resolve(1);
  const feed = await opening;
  const seen: number[] = [];
  feed.subscribe((value) => seen.push(value));
  assert.deepEqual(seen, [1]);

  source.hint();
  assert.equal(source.calls.length, 2);
  feed.stop();
  callAt(source.calls, 1).resolve(2);
  await flush();
  assert.deepEqual(seen, [1], "no listener runs for a read that completes after stop");
  assert.equal(source.released(), 1);

  source.hint();
  await flush();
  assert.equal(source.calls.length, 2, "a hint after stop starts no read");
  feed.subscribe((value) => seen.push(value));
  assert.deepEqual(seen, [1], "a subscriber added after stop is not called");
});

test("a failed opening read rejects openFeed and releases the watcher", async () => {
  const source = manualFeed();
  const opening = openFeed("test list", source.read, source.watch);
  const failure = new Error("storage exploded");
  callAt(source.calls, 0).reject(failure);

  await assert.rejects(opening, (error: unknown) => error === failure);
  assert.equal(source.released(), 1);

  source.hint();
  await flush();
  assert.equal(source.calls.length, 1, "the released watcher has no feed left to refresh");
});

test("a failed re-read is reported once, keeps the last value and re-arms on success", async () => {
  const source = manualFeed();
  const errors: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    errors.push(args);
  };
  try {
    const opening = openFeed("test list", source.read, source.watch);
    callAt(source.calls, 0).resolve(1);
    const feed = await opening;
    const seen: number[] = [];
    feed.subscribe((value) => seen.push(value));
    assert.deepEqual(seen, [1]);

    source.hint();
    callAt(source.calls, 1).reject(new Error("storage exploded"));
    await flush();
    assert.deepEqual(seen, [1], "the last value stays after a failed re-read");
    assert.equal(errors.length, 1);
    assert.match(String(errors[0]?.[0]), /test list read failed/);

    // A later failure is still the same reported failure.
    source.hint();
    callAt(source.calls, 2).reject(new Error("storage exploded"));
    await flush();
    assert.deepEqual(seen, [1]);
    assert.equal(errors.length, 1);

    // A success publishes and re-arms reporting.
    source.hint();
    callAt(source.calls, 3).resolve(4);
    await flush();
    assert.deepEqual(seen, [1, 4]);
    assert.equal(errors.length, 1);

    source.hint();
    callAt(source.calls, 4).reject(new Error("storage exploded"));
    await flush();
    assert.deepEqual(seen, [1, 4]);
    assert.equal(errors.length, 2, "a success reset the reported state");
    feed.stop();
  } finally {
    console.error = original;
  }
});
