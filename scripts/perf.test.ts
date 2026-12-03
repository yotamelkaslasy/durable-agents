import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionView } from "../packages/contracts/src/index.js";
import { createFeedMeasurements } from "../apps/backend/src/view/feed-measurement.js";
import {
  loadJsonOperations,
  measureCollectorOverhead,
  prepareNodeOperation,
  samplePreparedOperation,
  observeRetention,
  guardPerf,
  retainHostOnce,
  retainReplayOnce,
  createNodeCleanupGuard,
  prepareReplayJournal,
  readRetention,
  type RetentionReading,
} from "./perf.ts";
import { PerfError } from "./perf-report.ts";
import { sessionStorageConfig } from "../packages/host-storage/src/session-config.js";

test("import-safe perf module exposes helpers without running the CLI", () => {
  assert.equal(typeof samplePreparedOperation, "function");
});

test("new endpoints construct independent inputs before timing: exactly two warmups and thirty samples", () => {
  const events: string[] = [];
  let now = 0;
  let constructed = 0;
  let called = 0;
  const samples = samplePreparedOperation(
    () => {
      events.push("prepare");
      constructed += 1;
      now += 1000;
      let used = false;
      return () => {
        assert.equal(used, false);
        used = true;
        events.push("run");
        called += 1;
        now += 3;
      };
    },
    () => {
      events.push("clock");
      return now;
    },
  );
  assert.equal(constructed, 32);
  assert.equal(called, 32);
  assert.deepEqual(samples, Array(30).fill(3));
  assert.deepEqual(events.slice(0, 8), [
    "prepare",
    "run",
    "prepare",
    "run",
    "prepare",
    "clock",
    "run",
    "clock",
  ]);
});

test("collector overhead has exactly 32 paired batches, 1000 calls each, with seal outside timer", () => {
  let now = 0;
  let noops = 0;
  let collectors = 0;
  let attempts = 0;
  let seals = 0;
  const result = measureCollectorOverhead({
    clock: () => now,
    noop: () => {
      noops += 1;
      now += 1;
    },
    collector: () => {
      collectors += 1;
      now += 10000;
      const collector = createFeedMeasurements({ clock: () => now });
      return {
        start: (kind, sessionId) => {
          attempts += 1;
          return collector.start(kind, sessionId);
        },
        snapshot: () => collector.snapshot(),
        seal: () => {
          seals += 1;
          now += 10000;
          const snapshot = collector.seal();
          assert.equal(snapshot.records.length, 1000);
          assert.equal(snapshot.active, 0);
          assert.deepEqual(snapshot.invalidReasons, []);
          assert.ok(
            snapshot.records.every(
              (record) =>
                record.entries === 0 &&
                record.highestEntryId === null &&
                record.windowTurns === null,
            ),
          );
          return snapshot;
        },
      };
    },
  });
  assert.equal(collectors, 32);
  assert.equal(seals, 32);
  assert.equal(attempts, 32000);
  assert.equal(noops, 64000);
  assert.deepEqual(result, { baseline: Array(30).fill(1), instrumented: Array(30).fill(1) });
});

test("actual Chord ESM operations resolve from gateway dependency and diff is nonempty", async () => {
  const operations = await loadJsonOperations();
  const delta = prepareNodeOperation("entries-1k", "diffRevisions", operations)();
  assert.ok(Array.isArray(delta));
  assert.ok(delta.length > 0);
  const text = prepareNodeOperation("entries-1k", "stringify", operations)();
  assert.equal(typeof text, "string");
  assert.ok(String(text).includes("answer 499"));
});

test("retention prepares before readings, work returns void before final reading, and roots remove last", async () => {
  const events: string[] = [];
  let reads = 0;
  const values: RetentionReading[] = [
    { heap: 100, heapReason: null, descriptors: 5, descriptorReason: null },
    { heap: 108, heapReason: null, descriptors: 4, descriptorReason: null },
  ];
  const configuration = { entries: 3001, collector: false, gc: true };
  const result = await observeRetention("host", configuration, {
    prepare: async () => {
      events.push("prepare");
    },
    work: async () => {
      events.push(
        "open-host",
        "watch-opening",
        "known-final-idle",
        "dispose-feed",
        "close-host",
        "release-references",
      );
    },
    read: async () => {
      events.push("gc/heap/fd");
      return values[reads++]!;
    },
    remove: async () => {
      events.push("remove");
    },
  });
  assert.deepEqual(events, [
    "prepare",
    "gc/heap/fd",
    "open-host",
    "watch-opening",
    "known-final-idle",
    "dispose-feed",
    "close-host",
    "release-references",
    "gc/heap/fd",
    "remove",
  ]);
  assert.deepEqual(result, {
    arm: "host",
    heap: { available: true, before: 100, after: 108, delta: 8, configuration },
    descriptors: { available: true, before: 5, after: 4, delta: -1, configuration },
  });
});

test("retention prints unavailable, never zero; failed owners retain roots and skip final readings", async () => {
  const unavailable = {
    heap: null,
    heapReason: "requires --expose-gc",
    descriptors: null,
    descriptorReason: "not Linux",
  };
  let removed = 0;
  const result = await observeRetention(
    "replay",
    { entries: 10000 },
    {
      prepare: async () => {},
      work: async () => {},
      read: async () => unavailable,
      remove: async () => {
        removed++;
      },
    },
  );
  assert.deepEqual(result.heap, {
    available: false,
    reason: "requires --expose-gc",
    configuration: { entries: 10000 },
  });
  assert.deepEqual(result.descriptors, {
    available: false,
    reason: "not Linux",
    configuration: { entries: 10000 },
  });
  assert.equal(removed, 1);
  let reads = 0;
  const failure = new Error("close failed");
  await assert.rejects(
    observeRetention(
      "host",
      {},
      {
        prepare: async () => {},
        work: async () => {
          throw failure;
        },
        read: async () => {
          reads++;
          return unavailable;
        },
        remove: async () => {
          removed++;
        },
      },
    ),
    (error) => error === failure,
  );
  assert.equal(reads, 1);
  assert.equal(removed, 1);
});

test("deadline rejection clears timer and does not claim unfinished owner cleanup", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let called = 0;
  const result = guardPerf(
    "retention-host-close",
    async () => {
      called++;
      await new Promise(() => {});
    },
    30000,
  );
  const rejected = assert.rejects(
    result,
    (error) =>
      error instanceof PerfError &&
      error.code === "PERF_TIMEOUT" &&
      error.operation === "retention-host-close",
  );
  await Promise.resolve();
  t.mock.timers.tick(30000);
  await rejected;
  assert.equal(called, 1);
});

test("diff presentation and JSON preparation happen before timing, not inside the operation", () => {
  const events: string[] = [];
  let original = "";
  let changed = "";
  const run = prepareNodeOperation("entries-1k", "diffRevisions", {
    copyJson: (value) => {
      events.push("copy");
      return JSON.parse(JSON.stringify(value));
    },
    diffRevisions: (before, after) => {
      events.push("diff");
      original = JSON.stringify(before);
      changed = JSON.stringify(after);
      return [];
    },
  });
  assert.deepEqual(events, ["copy", "copy"]);
  run();
  assert.deepEqual(events, ["copy", "copy", "diff"]);
  assert.notEqual(original, changed);
  assert.ok(changed.includes("answer 499 [frame-v1 diff]"));
  assert.ok(!original.includes("[frame-v1 diff]"));
});

const HOST_FIXTURE = {
  fixtureId: "entries-3k" as const,
  runRoot: "/owned",
  dataDir: "/owned/data",
  workspace: "/owned/workspace",
  documentsDirectory: "/owned/documents",
  agentsDirectory: "/owned/agents",
  sessionId: "session",
  conversationId: "conversation",
  workspaceId: "workspace",
  initialEntries: 3001,
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function microtasks() {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}
const IDLE_VIEW = { running: false, entries: [{ text: "answer 1499" }] } as unknown as SessionView;

test("actual host-retention helper waits for exact idle witness, disposes once, closes, then returns void", async () => {
  const events: string[] = [];
  const witness = deferred<void>();
  let deliver!: (view: typeof IDLE_VIEW) => void;
  const run = retainHostOnce(HOST_FIXTURE, {
    open: async (fixture) => {
      assert.equal(fixture, HOST_FIXTURE);
      events.push("open");
      return {
        watchSession: async (id, listener) => {
          assert.equal(id, "session");
          events.push("watch");
          deliver = listener;
          witness.resolve();
          return () => {
            events.push("dispose");
          };
        },
        close: async () => {
          events.push("close");
        },
      };
    },
    beginCleanup: () => {
      events.push("cleanup-start");
      return () => {
        events.push("cleanup-finish");
      };
    },
  });
  await witness.promise;
  deliver({ ...IDLE_VIEW, running: true });
  deliver({ ...IDLE_VIEW, entries: [{ ...IDLE_VIEW.entries[0]!, text: "wrong session" }] });
  await microtasks();
  assert.deepEqual(events, ["open", "watch"]);
  deliver(IDLE_VIEW);
  assert.equal(await run, undefined);
  assert.deepEqual(events, [
    "open",
    "watch",
    "cleanup-start",
    "dispose",
    "close",
    "cleanup-finish",
  ]);
});

test("host-retention's single opening deadline includes time spent opening the host", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const opened = deferred<{
    watchSession: (id: string, listener: (view: typeof IDLE_VIEW) => void) => Promise<() => void>;
    close: () => Promise<void>;
  }>();
  let closed = 0;
  let disposed = 0;
  const run = retainHostOnce(HOST_FIXTURE, { open: () => opened.promise });
  const rejected = assert.rejects(
    run,
    (error) =>
      error instanceof PerfError &&
      error.code === "PERF_TIMEOUT" &&
      error.operation === "retention-open-host-feed",
  );
  await microtasks();
  t.mock.timers.tick(20000);
  opened.resolve({
    watchSession: async () => () => {
      disposed++;
    },
    close: async () => {
      closed++;
    },
  });
  await microtasks();
  t.mock.timers.tick(10000);
  await rejected;
  assert.equal(closed, 1);
  assert.equal(disposed, 1);
});

test("late host acquisition is closed without starting a feed after the opening deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let feeds = 0;
  let closes = 0;
  const opened = deferred<{
    watchSession: () => Promise<() => void>;
    close: () => Promise<void>;
  }>();
  const run = retainHostOnce(HOST_FIXTURE, { open: () => opened.promise });
  const rejected = assert.rejects(
    run,
    (error) => error instanceof PerfError && error.operation === "retention-open-host-feed",
  );
  await microtasks();
  t.mock.timers.tick(30000);
  await microtasks();
  opened.resolve({
    watchSession: async () => {
      feeds++;
      return () => {};
    },
    close: async () => {
      closes++;
    },
  });
  await rejected;
  assert.equal(feeds, 0);
  assert.equal(closes, 1);
});

test("late feed acquisition still disposes after timeout while host close is independently attempted", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const feed = deferred<() => void>();
  const events: string[] = [];
  const run = retainHostOnce(HOST_FIXTURE, {
    open: async () => ({
      watchSession: async () => {
        events.push("watch");
        return feed.promise;
      },
      close: async () => {
        events.push("close");
      },
    }),
  });
  const rejected = assert.rejects(
    run,
    (error) => error instanceof PerfError && error.code === "PERF_TIMEOUT",
  );
  await microtasks();
  t.mock.timers.tick(30000);
  await microtasks();
  assert.deepEqual(events, ["watch", "close"]);
  feed.resolve(() => {
    events.push("dispose-late");
  });
  await rejected;
  assert.deepEqual(events, ["watch", "close", "dispose-late"]);
});

test("disposer failure cannot skip host close; primary error precedes all cleanup causes", async () => {
  const events: string[] = [];
  const primary = new Error("opening failed");
  const closeError = new Error("close failed");
  await assert.rejects(
    retainHostOnce(HOST_FIXTURE, {
      open: async () => ({
        watchSession: async () => {
          throw primary;
        },
        close: async () => {
          events.push("close-after-open-error");
          throw closeError;
        },
      }),
    }),
    (error) => {
      assert.ok(error instanceof PerfError);
      assert.equal(error.code, "PERF_CLEANUP_FAILED");
      assert.equal(error.causes[0]?.message, "opening failed");
      assert.equal(error.causes[1]?.causes[0]?.message, "close failed");
      return true;
    },
  );
  await assert.rejects(
    retainHostOnce(HOST_FIXTURE, {
      open: async () => ({
        watchSession: async (_id, listener) => {
          listener(IDLE_VIEW);
          return () => {
            events.push("dispose-throws");
            throw new Error("dispose failed");
          };
        },
        close: async () => {
          events.push("close-after-dispose-error");
        },
      }),
    }),
    (error) => error instanceof PerfError && error.code === "PERF_CLEANUP_FAILED",
  );
  assert.deepEqual(events, [
    "close-after-open-error",
    "dispose-throws",
    "close-after-dispose-error",
  ]);
});

test("failed host owner retains overall guard; 30-second cleanup bound does not claim release", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events: string[] = [];
  const beginCleanup = createNodeCleanupGuard(() => {
    events.push("overall-60s");
  });
  const run = retainHostOnce(HOST_FIXTURE, {
    open: async () => ({
      watchSession: async (_id, listener) => {
        listener(IDLE_VIEW);
        return () => {};
      },
      close: async () => {
        events.push("close");
        await new Promise(() => {});
      },
    }),
    beginCleanup,
  });
  const rejected = assert.rejects(
    run,
    (error) =>
      error instanceof PerfError &&
      error.code === "PERF_CLEANUP_FAILED" &&
      error.causes[0]?.code === "PERF_TIMEOUT",
  );
  await microtasks();
  t.mock.timers.tick(30000);
  await rejected;
  assert.deepEqual(events, ["close"]);
  t.mock.timers.tick(30000);
  assert.deepEqual(events, ["close", "overall-60s"]);
});

test("actual replay helper opens/closes exactly once and handles a late owner under the same guards", async (t) => {
  const events: string[] = [];
  assert.equal(
    await retainReplayOnce("/owned/replay", {
      open: async (dir) => {
        assert.equal(dir, "/owned/replay");
        events.push("open");
        return {
          close: async () => {
            events.push("close");
          },
        };
      },
      beginCleanup: () => {
        events.push("cleanup-start");
        return () => {
          events.push("cleanup-finish");
        };
      },
    }),
    undefined,
  );
  assert.deepEqual(events, ["open", "cleanup-start", "close", "cleanup-finish"]);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const opened = deferred<{ close: () => Promise<void> }>();
  const run = retainReplayOnce("/owned/replay", { open: () => opened.promise });
  const rejected = assert.rejects(
    run,
    (error) => error instanceof PerfError && error.operation === "retention-replay-open",
  );
  await microtasks();
  t.mock.timers.tick(30000);
  await microtasks();
  opened.resolve({
    close: async () => {
      events.push("late-close");
    },
  });
  await rejected;
  assert.equal(events.at(-1), "late-close");
});

test("overall cleanup guard starts at cleanup entry, clears on success and never arms on module import", () => {
  const events: string[] = [];
  let timeout!: () => void;
  const begin = createNodeCleanupGuard(
    () => {
      events.push("exit-only-lane");
    },
    (run, ms) => {
      assert.equal(ms, 60000);
      timeout = run;
      events.push("arm");
      return () => {
        events.push("clear");
      };
    },
  );
  assert.deepEqual(events, []);
  const finish = begin();
  assert.deepEqual(events, ["arm"]);
  finish();
  assert.deepEqual(events, ["arm", "clear"]);
  begin();
  timeout();
  assert.equal(events.at(-1), "exit-only-lane");
});

test("actual replay preparation preserves all 10000 legacy payloads/configuration and releases writer before return", async () => {
  const events: string[] = [];
  const result = await prepareReplayJournal("/owned/replay", 10000, async (config) => {
    assert.deepEqual(config, sessionStorageConfig("/owned/replay"));
    events.push("open");
    return {
      registerConversation: (id, metadata) => {
        assert.equal(id, 1);
        assert.deepEqual(metadata, { cwd: "/perf/workspace" });
        events.push("register");
        return "synthetic-session";
      },
      commit: async (batches) => {
        events.push("commit");
        assert.deepEqual(batches[0], [{ type: "conversation", value: { id: 1 } }]);
        assert.equal(batches[1]?.length, 10000);
        for (const [index, write] of batches[1]!.entries())
          assert.deepEqual(write, {
            type: "entry",
            value: {
              id: index + 1,
              conversationId: 1,
              kind: "message",
              data: { text: "entry " + String(index) },
            },
          });
        return { kind: "stored", stored: 2 };
      },
      close: async () => {
        events.push("close");
      },
    };
  });
  assert.equal(result, undefined);
  assert.deepEqual(events, ["open", "register", "commit", "close"]);
});

test("actual retention readings force GC before heap, then count descriptors; unavailable is never zero", async () => {
  const events: string[] = [];
  assert.deepEqual(
    await readRetention({
      gc: () => {
        events.push("gc");
      },
      heapUsed: () => {
        events.push("heap");
        return 123;
      },
      platform: "linux",
      descriptorCount: async () => {
        events.push("fd");
        return 7;
      },
    }),
    { heap: 123, heapReason: null, descriptors: 7, descriptorReason: null },
  );
  assert.deepEqual(events, ["gc", "heap", "fd"]);
  const unavailable = await readRetention({
    gc: undefined,
    heapUsed: () => {
      throw new Error("must not read");
    },
    platform: "darwin",
    descriptorCount: async () => {
      throw new Error("must not count");
    },
  });
  assert.equal(unavailable.heap, null);
  assert.equal(unavailable.heapReason, "requires --expose-gc");
  assert.equal(unavailable.descriptors, null);
  assert.equal(unavailable.descriptorReason, "requires Linux /proc/self/fd");
  const denied = await readRetention({
    gc: undefined,
    heapUsed: () => 0,
    platform: "linux",
    descriptorCount: async () => {
      throw new Error("fd denied");
    },
  });
  assert.equal(denied.descriptors, null);
  assert.equal(denied.descriptorReason, "fd denied");
});

test("replay preparation attempts writer close on commit failure and retains primary before cleanup failure", async () => {
  const primary = new Error("commit failed");
  let closes = 0;
  const open = async () => ({
    registerConversation: () => "synthetic-session",
    commit: async () => {
      throw primary;
    },
    close: async () => {
      closes++;
    },
  });
  await assert.rejects(
    prepareReplayJournal("/owned/replay", 10000, open),
    (error) => error === primary,
  );
  assert.equal(closes, 1);
  await assert.rejects(
    prepareReplayJournal("/owned/replay", 10000, async () => ({
      ...(await open()),
      close: async () => {
        throw new Error("close failed");
      },
    })),
    (error) => {
      assert.ok(error instanceof PerfError);
      assert.equal(error.code, "PERF_CLEANUP_FAILED");
      assert.deepEqual(
        error.causes.map((cause) => cause.message),
        ["commit failed", "close failed"],
      );
      return true;
    },
  );
});
