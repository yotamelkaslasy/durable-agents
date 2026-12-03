import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  MemoryStorage,
  type Conversation,
  type ConversationId,
  type ConversationView,
  type Storage,
  type SubmissionRecord,
} from "@earendil-works/pi-durable";
import { DEFAULT_FILE_REFERENCE_SETTINGS, type SessionView } from "@durable-agents/contracts";
import { Decisions } from "@durable-agents/host-interaction";
import { JobRegistry } from "@durable-agents/host-jobs";
import type { SessionRuntime } from "@durable-agents/host-session";
import { RequestObservationRecorder } from "../request-timings.js";
import { createMockModels } from "../testing/mock-models.js";
import { createViewCache } from "./cache.js";
import { createSessionFeed } from "./feed.js";
import { createFeedMeasurements, type FeedMeasurements } from "./feed-measurement.js";
import type { Presentation } from "./presentation.js";
import { setImmediate } from "node:timers/promises";
import { createPresentation } from "./presentation.js";

const ID = 1 as ConversationId;
const RECEIPT = { requestId: "request-1", submissionId: "42" };

function record(
  id: number,
  type: "input" | "write" | "continue" = "input",
  requestId: string | null = RECEIPT.requestId,
  status: "queued" | "placed" | "done" | "unanswered" = "queued",
): SubmissionRecord {
  // Only the durable record's identity/type/status is consumed by this projection.
  return {
    id,
    conversationId: ID,
    type,
    status,
    ...(requestId === null ? {} : { requestId }),
  } as unknown as SubmissionRecord;
}

function fixture(t: TestContext, initial: readonly SubmissionRecord[]) {
  let records = initial;
  let beforeScan: (() => Promise<void>) | undefined;
  const scans: Parameters<Storage["scanSubmissions"]>[] = [];
  const storage = new MemoryStorage();
  const scanSubmissions: Storage["scanSubmissions"] = async (...args) => {
    scans.push(args);
    const captured = records.slice(0, args[1]);
    await beforeScan?.();
    return { items: captured };
  };
  const view = { conversation: { id: ID }, entries: [], docs: {} } as unknown as ConversationView;
  let onValue: ((call: { kind: "value"; value: ConversationView }) => Promise<void>) | undefined;
  let stops = 0;
  const conversation = {
    id: ID,
    entries: async () => ({ items: [] }),
    context: async () => ({ entries: [] }),
    watch: async () => ({
      value: view,
      start: (listener: typeof onValue) => {
        onValue = listener;
      },
      stop: async () => {
        stops += 1;
        onValue = undefined;
      },
    }),
  } as unknown as Conversation;
  const runtime = {
    conversation: async () => conversation,
    snapshot: async () => undefined,
  } as unknown as SessionRuntime;
  const cache = createViewCache({
    runtime,
    context: BACKGROUND_CONTEXT,
    storage,
    readCommandRows: async () => [],
    plan: { view: async () => ({ enabled: false }) },
    goal: { view: async () => undefined },
    defaultPermission: () => "auto",
    planWaitAlive: () => false,
    dataDir: "/unused-data",
    fileReferences: DEFAULT_FILE_REFERENCE_SETTINGS,
  });
  const presentation = createPresentation({
    runtime,
    context: BACKGROUND_CONTEXT,
    cache,
    models: createMockModels({ reply: () => "done" }).models,
    decisions: new Decisions(),
    jobs: new JobRegistry(),
    requestObservations: new RequestObservationRecorder(),
    sessionUuid: String,
    onFrame: () => {},
    onRunSettled: () => {},
    report: (error) => {
      throw error;
    },
  });
  const feed = createSessionFeed({
    runtime,
    context: BACKGROUND_CONTEXT,
    storage: { scanSubmissions },
    cache,
    presentation,
  });
  t.after(() => {
    presentation.dispose();
    cache.dispose();
  });
  return {
    feed,
    cache,
    conversation,
    scans,
    frames: [] as SessionView[],
    stops: () => stops,
    emit: async () => {
      await onValue?.({ kind: "value", value: view });
    },
    setRecords: (next: readonly SubmissionRecord[]) => {
      records = next;
    },
    setBeforeScan: (next: () => Promise<void>) => {
      beforeScan = next;
    },
  };
}

for (const status of ["queued", "placed", "done", "unanswered"] as const) {
  test(`open seeds the latest keyed ${status} input past newer write, continue and unkeyed records`, async (t) => {
    const f = fixture(t, [
      record(45, "write", "write-key", "done"),
      record(44, "continue", "continue-key", "done"),
      record(43, "input", null),
      record(42, "input", RECEIPT.requestId, status),
      record(41, "input", "older", "done"),
    ]);
    const view = await f.feed.snapshot(f.conversation);
    assert.deepEqual(view.submission, RECEIPT);
    assert.deepEqual(view.entries, []);
    assert.deepEqual(f.scans, [
      [{ conversationId: ID, order: "descending" }, 20, undefined, BACKGROUND_CONTEXT],
    ]);
    assert.equal(f.stops(), 1);
  });
}

for (const [name, records] of [
  ["write-only", [record(42, "write", "write-key", "done")]],
  ["no keyed input", [record(42, "input", null)]],
  ["empty", []],
  [
    "keyed input outside the twenty-record page",
    [
      ...Array.from({ length: 20 }, (_, index) => record(62 - index, "write", "write-key", "done")),
      record(42),
    ],
  ],
] as const) {
  test(`${name} seeds no receipt`, async (t) => {
    const f = fixture(t, records);
    f.cache.rememberSubmission(ID, RECEIPT);
    const view = await f.feed.snapshot(f.conversation);
    assert.equal("submission" in view, false);
    assert.equal(f.scans.length, 1);
  });
}

test("each open scans once, warm frames use the memo, and a closed feed removes its listener", async (t) => {
  const f = fixture(t, [record(42)]);
  const close = await f.feed.watchSession(String(ID), (view) => f.frames.push(view));
  t.after(close);
  assert.deepEqual(f.frames[0]?.submission, RECEIPT);
  assert.equal(f.scans.length, 1);
  const next = { requestId: "request-2", submissionId: "43" };
  f.cache.noteSubmitAdmission(ID, { phase: "admitting", requestId: next.requestId });
  f.cache.noteSubmitAdmission(ID, { phase: "queued", ...next });
  await f.emit();
  await f.emit();
  assert.deepEqual(f.frames.at(-1)?.submission, next);
  assert.equal(f.scans.length, 1);
  close();
  const count = f.frames.length;
  await f.emit();
  assert.equal(f.frames.length, count);
  assert.equal(await f.feed.loadEarlier(String(ID)), false);
  f.setRecords([record(44, "input", "request-3", "done")]);
  const reopened = await f.feed.watchSession(String(ID), (view) => f.frames.push(view));
  t.after(reopened);
  assert.equal(f.scans.length, 2);
  assert.deepEqual(f.frames.at(-1)?.submission, { requestId: "request-3", submissionId: "44" });
});

test("the submit finalizer snapshot preserves its admitted receipt without a cold seed scan", async (t) => {
  const f = fixture(t, [
    ...Array.from({ length: 20 }, (_, index) => record(62 - index, "write", "write-key", "done")),
    record(42),
  ]);
  f.cache.noteSubmitAdmission(ID, { phase: "admitting", requestId: RECEIPT.requestId });
  f.cache.noteSubmitAdmission(ID, { phase: "placed", ...RECEIPT });
  const options = { repairStatus: false, seedSubmission: false };
  const view = await f.feed.snapshot(f.conversation, options);
  assert.deepEqual(f.scans, []);
  assert.deepEqual(view.submission, RECEIPT);
  assert.deepEqual(f.cache.facts(ID).submission, RECEIPT);
  assert.equal(f.stops(), 1);
});

test("a delayed open scan cannot overwrite a live admission in its first frame", async (t) => {
  const f = fixture(t, [record(41, "input", "old", "done")]);
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.setBeforeScan(async () => {
    enter();
    await delayed;
  });
  const opening = f.feed.snapshot(f.conversation);
  await entered;
  f.cache.noteSubmitAdmission(ID, { phase: "admitting", requestId: RECEIPT.requestId });
  f.cache.noteSubmitAdmission(ID, { phase: "queued", ...RECEIPT });
  release();
  assert.deepEqual((await opening).submission, RECEIPT);
  assert.equal(f.scans.length, 1);
});

const OPEN_REMEMBER = [
  "rememberGitFacts",
  "rememberTitle",
  "rememberCommands",
  "rememberTodos",
  "rememberPresented",
  "rememberStatus",
  "rememberPermission",
  "rememberPlanMode",
  "rememberGoal",
  "rememberPlanReview",
  "rememberMessageTimes",
  "rememberTurnTimes",
  "rememberRequestTimings",
  "rememberRequestOptions",
  "rememberRequestRetries",
] as const;
const FRAME_REMEMBER = [
  "rememberCommands",
  "rememberTodos",
  "rememberPresented",
  "rememberStatus",
  "rememberPlanReview",
  "rememberGoal",
  "rememberMessageTimes",
  "rememberTurnTimes",
  "rememberRequestTimings",
  "rememberRequestRetries",
] as const;

/** Plain ports expose every original feed call rather than collector wrapper calls. */
function measuredFixture(measurements?: FeedMeasurements) {
  const calls: string[] = [];
  let now = 0;
  let failure: string | undefined;
  let beforeTranscript: (() => Promise<void>) | undefined;
  let refresh: (() => void) | undefined;
  let onValue: ((call: { kind: "value"; value: ConversationView }) => Promise<void>) | undefined;
  const error = new Error("original failure");
  const call = (name: string) => {
    calls.push(name);
    now += 1;
    if (failure === name) throw error;
  };
  const structural = {
    conversation: { id: ID },
    entries: [],
    docs: {},
  } as unknown as ConversationView;
  const returned = {
    sessionId: String(ID),
    entries: [],
    turns: [{ id: "turn" }],
  } as unknown as SessionView;
  const entries = [{ id: 42 }] as unknown as Awaited<ReturnType<Presentation["readTranscript"]>>;
  const presentation = {
    ...Object.fromEntries(
      OPEN_REMEMBER.map((name) => [
        name,
        async () => {
          call(name);
        },
      ]),
    ),
    retainFeed: () => {
      call("retain");
      return () => {
        call("release");
      };
    },
    readTranscript: async () => {
      call("transcript");
      await beforeTranscript?.();
      return entries;
    },
    persistRequestObservations: async () => {
      call("observations");
    },
    observe: () => {
      call("observe");
    },
    refreshGit: async (_id: ConversationId, _cwd: string | undefined, force?: boolean) => {
      call(force ? "git-refresh-force" : "git-refresh");
    },
    repairStatus: async () => {
      call("status-repair");
      return false;
    },
    present: () => {
      call("presenter");
      return returned;
    },
    registerRefresh: (_id: ConversationId, listener: () => void) => {
      call("register-refresh");
      refresh = listener;
      return () => {
        call("unregister-refresh");
        refresh = undefined;
      };
    },
  } as unknown as Presentation;
  const conversation = {
    id: ID,
    context: async () => {
      call("active-context");
      return { entries: [] };
    },
    watch: async () => {
      call("watch");
      return {
        value: structural,
        start: (listener: typeof onValue) => {
          call("start-watch");
          onValue = listener;
        },
        stop: async () => {
          call("stop-watch");
          onValue = undefined;
        },
      };
    },
  } as unknown as Conversation;
  const runtime = {
    conversation: async () => {
      call("require");
      return conversation;
    },
    snapshot: async () => {
      call("bound-root");
      return undefined;
    },
  } as unknown as SessionRuntime;
  const feed = createSessionFeed({
    runtime,
    context: BACKGROUND_CONTEXT,
    storage: {
      scanSubmissions: async () => {
        call("scan");
        return { items: [] };
      },
    },
    cache: {
      submissionWrites: () => {
        call("submission-writes");
        return 0;
      },
      rememberSubmission: () => {
        call("remember-submission");
      },
    },
    presentation,
    ...(measurements === undefined ? {} : { feedMeasurements: measurements }),
  });
  return {
    feed,
    calls,
    conversation,
    error,
    returned,
    clock: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    fail: (name?: string) => {
      failure = name;
    },
    beforeTranscript: (run?: () => Promise<void>) => {
      beforeTranscript = run;
    },
    listener: () => {
      call("listener");
    },
    emit: async () => {
      await onValue?.({ kind: "value", value: structural });
    },
    refresh: () => {
      refresh?.();
    },
  };
}

const OPEN_CALLS = [
  "require",
  "retain",
  "bound-root",
  "submission-writes",
  "scan",
  "remember-submission",
  ...OPEN_REMEMBER,
  "watch",
  "active-context",
  "observations",
  "transcript",
  "observe",
  "git-refresh-force",
  "status-repair",
  "presenter",
  "listener",
  "start-watch",
  "register-refresh",
];
const FRAME_CALLS = [
  "transcript",
  "active-context",
  ...FRAME_REMEMBER,
  "observations",
  "observe",
  "rememberGitFacts",
  "git-refresh",
  "status-repair",
  "presenter",
  "listener",
];
const REFRESH_CALLS = [
  "observe",
  "rememberGitFacts",
  "git-refresh",
  "active-context",
  "transcript",
  "presenter",
  "listener",
];

for (const mode of ["absent", "enabled", "overflow", "sealed"] as const) {
  test("actual open/frame/refresh preserve call order and callback-once with " + mode, async () => {
    let f: ReturnType<typeof measuredFixture>;
    const measurements =
      mode === "absent"
        ? undefined
        : createFeedMeasurements({ limit: mode === "overflow" ? 0 : 4096, clock: () => f.clock() });
    f = measuredFixture(measurements);
    if (mode === "sealed") measurements!.seal();
    const close = await f.feed.watchSession(String(ID), f.listener);
    assert.deepEqual(f.calls, OPEN_CALLS);
    f.calls.length = 0;
    await f.emit();
    assert.deepEqual(f.calls, FRAME_CALLS);
    f.calls.length = 0;
    f.refresh();
    await setImmediate();
    assert.deepEqual(f.calls, REFRESH_CALLS);
    f.calls.length = 0;
    close();
    assert.deepEqual(f.calls, ["unregister-refresh", "stop-watch", "release"]);
    f.calls.length = 0;
    f.refresh();
    await f.emit();
    assert.deepEqual(f.calls, []);
    if (mode === "enabled") {
      const snapshot = measurements!.seal();
      assert.deepEqual(snapshot.invalidReasons, []);
      assert.deepEqual(
        snapshot.records.map((record) => [
          record.kind,
          record.outcome,
          record.rememberCompleted,
          record.highestEntryId,
          record.entries,
          record.windowTurns,
        ]),
        [
          ["open", "published", 15, 42, 1, 1],
          ["frame", "published", 10, 42, 1, 1],
          ["refresh", "published", 0, 42, 1, 1],
        ],
      );
      assert.deepEqual(
        snapshot.records.map((record) => Object.keys(record.stages)),
        [
          [
            "bound-root",
            "submission",
            "remember",
            "watch",
            "active-context",
            "observations",
            "transcript",
            "git-refresh",
            "status-repair",
            "presenter",
          ],
          [
            "transcript",
            "active-context",
            "remember",
            "observations",
            "git-facts",
            "git-refresh",
            "status-repair",
            "presenter",
          ],
          ["git-facts", "git-refresh", "active-context", "transcript", "presenter"],
        ],
      );
    } else if (measurements !== undefined) {
      assert.equal(measurements.snapshot().records.length, 0);
      assert.equal(measurements.snapshot().unrecorded, 3);
    }
  });
}

test("cold snapshot stays unmeasured even when the collector is supplied", async () => {
  const measurements = createFeedMeasurements();
  const f = measuredFixture(measurements);
  assert.equal(await f.feed.snapshot(f.conversation), f.returned);
  assert.equal(measurements.snapshot().started, 0);
});

for (const [kind, failing, completed] of [
  ["open", "rememberPlanMode", 7],
  ["frame", "rememberGoal", 5],
] as const) {
  test(
    kind + " middle remember failure preserves exact operation progress and existing catch",
    async () => {
      const measurements = createFeedMeasurements();
      const f = measuredFixture(measurements);
      let close: (() => void) | undefined;
      if (kind === "frame") close = await f.feed.watchSession(String(ID), f.listener);
      f.fail(failing);
      if (kind === "open") {
        await assert.rejects(
          f.feed.watchSession(String(ID), f.listener),
          (error) => error === f.error,
        );
        assert.equal(f.calls.at(-1), "release");
      } else await f.emit();
      const record = measurements.snapshot().records.at(-1)!;
      assert.deepEqual(
        [
          record.outcome,
          record.failedStage,
          record.failedOperation,
          record.rememberCompleted,
          record.readyMs,
        ],
        ["aborted", "remember", failing, completed, null],
      );
      assert.equal(record.highestEntryId, kind === "open" ? null : 42);
      assert.equal(record.entries, kind === "open" ? null : 1);
      close?.();
    },
  );
}

for (const kind of ["open", "frame", "refresh"] as const) {
  for (const throws of [false, true]) {
    test(kind + " listener duration is excluded and failure is aborted: " + throws, async () => {
      let f: ReturnType<typeof measuredFixture>;
      const measurements = createFeedMeasurements({ clock: () => f.clock() });
      f = measuredFixture(measurements);
      let fail = false;
      const listener = () => {
        f.listener();
        f.advance(100);
        if (fail) throw f.error;
      };
      let close: (() => void) | undefined;
      if (kind !== "open") close = await f.feed.watchSession(String(ID), listener);
      fail = throws;
      if (kind === "open") {
        if (throws)
          await assert.rejects(
            f.feed.watchSession(String(ID), listener),
            (error) => error === f.error,
          );
        else close = await f.feed.watchSession(String(ID), listener);
      } else if (kind === "frame") await f.emit();
      else {
        f.refresh();
        await setImmediate();
      }
      const record = measurements.snapshot().records.at(-1)!;
      assert.equal(record.kind, kind);
      assert.equal(record.outcome, throws ? "aborted" : "published");
      assert.equal(record.endedMs - record.readyMs!, 101);
      assert.equal(record.elapsedMs, record.readyMs! - record.startedMs);
      assert.equal(record.unattributedMs, kind === "open" ? 2 : 1);
      assert.equal(record.windowTurns, 1);
      close?.();
    });
  }
}

for (const kind of ["open", "frame", "refresh"] as const) {
  test(kind + " failed transcript retains null unread metadata and presenter time", async () => {
    const measurements = createFeedMeasurements();
    const f = measuredFixture(measurements);
    let close: (() => void) | undefined;
    if (kind !== "open") close = await f.feed.watchSession(String(ID), f.listener);
    f.fail("transcript");
    if (kind === "open")
      await assert.rejects(
        f.feed.watchSession(String(ID), f.listener),
        (error) => error === f.error,
      );
    else if (kind === "frame") await f.emit();
    else {
      f.refresh();
      await setImmediate();
    }
    const record = measurements.snapshot().records.at(-1)!;
    assert.deepEqual(
      [
        record.outcome,
        record.failedStage,
        record.highestEntryId,
        record.entries,
        record.windowTurns,
        record.readyMs,
        record.elapsedMs,
      ],
      ["aborted", "transcript", null, null, null, null, null],
    );
    close?.();
  });
}

test("overlapping frames account for the superseded attempt without presenting it", async () => {
  const measurements = createFeedMeasurements();
  const f = measuredFixture(measurements);
  const close = await f.feed.watchSession(String(ID), f.listener);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.beforeTranscript(() => held);
  const earlier = f.emit();
  f.beforeTranscript();
  await f.emit();
  release();
  await earlier;
  const snapshot = measurements.snapshot();
  assert.deepEqual(
    snapshot.records.map((record) => record.outcome),
    ["published", "published", "superseded"],
  );
  assert.equal(snapshot.records.at(-1)?.readyMs, null);
  assert.equal(snapshot.records.at(-1)?.rememberCompleted, 10);
  assert.equal(snapshot.maxActive, 2);
  assert.equal(f.calls.filter((name) => name === "presenter").length, 2);
  close();
});

for (const [kind, failures] of [
  [
    "open",
    [
      ["bound-root", "bound-root"],
      ["scan", "submission"],
      ["watch", "watch"],
      ["active-context", "active-context"],
      ["observations", "observations"],
      ["git-refresh-force", "git-refresh"],
      ["status-repair", "status-repair"],
      ["presenter", "presenter"],
    ],
  ],
  [
    "frame",
    [
      ["active-context", "active-context"],
      ["observations", "observations"],
      ["rememberGitFacts", "git-facts"],
      ["git-refresh", "git-refresh"],
      ["status-repair", "status-repair"],
      ["presenter", "presenter"],
    ],
  ],
  [
    "refresh",
    [
      ["rememberGitFacts", "git-facts"],
      ["git-refresh", "git-refresh"],
      ["active-context", "active-context"],
      ["presenter", "presenter"],
    ],
  ],
] as const) {
  test(
    kind + " stage failures preserve absent/enabled results and invoke the failing callback once",
    async () => {
      for (const [failing, expectedStage] of failures) {
        const traces: string[][] = [];
        for (const enabled of [false, true]) {
          const measurements = createFeedMeasurements();
          const f = measuredFixture(enabled ? measurements : undefined);
          let close: (() => void) | undefined;
          if (kind !== "open") close = await f.feed.watchSession(String(ID), f.listener);
          f.calls.length = 0;
          f.fail(failing);
          if (kind === "open")
            await assert.rejects(
              f.feed.watchSession(String(ID), f.listener),
              (error) => error === f.error,
            );
          else if (kind === "frame") await f.emit();
          else {
            f.refresh();
            await setImmediate();
          }
          assert.equal(f.calls.filter((name) => name === failing).length, 1);
          traces.push([...f.calls]);
          if (enabled) {
            const record = measurements.snapshot().records.at(-1)!;
            assert.equal(record.outcome, "aborted");
            assert.equal(record.failedStage, expectedStage);
            assert.equal(record.readyMs, null);
            assert.equal(record.windowTurns, null);
            assert.equal(measurements.snapshot().active, 0);
          }
          close?.();
        }
        assert.deepEqual(traces[0], traces[1]);
      }
    },
  );
}

test("requireConversation failures start no attempt, and synchronous untimed refresh failure aborts", async () => {
  const measurements = createFeedMeasurements();
  const f = measuredFixture(measurements);
  f.fail("require");
  await assert.rejects(f.feed.watchSession(String(ID), f.listener), (error) => error === f.error);
  assert.equal(measurements.snapshot().started, 0);
  f.fail();
  const close = await f.feed.watchSession(String(ID), f.listener);
  f.fail("observe");
  assert.throws(f.refresh, (error) => error === f.error);
  assert.equal(measurements.snapshot().records.at(-1)?.outcome, "aborted");
  assert.equal(measurements.snapshot().active, 0);
  close();
});

test("disposing a feed does not cancel its already-in-flight refresh or transfer collector ownership", async () => {
  const measurements = createFeedMeasurements();
  const f = measuredFixture(measurements);
  const close = await f.feed.watchSession(String(ID), f.listener);
  let entered!: () => void;
  const entering = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.beforeTranscript(async () => {
    entered();
    await held;
  });
  f.refresh();
  await entering;
  close();
  assert.equal(measurements.snapshot().sealed, false);
  assert.deepEqual(measurements.seal().invalidReasons, ["active-at-seal"]);
  release();
  await setImmediate();
  assert.equal(measurements.snapshot().records.at(-1)?.outcome, "published");
  assert.equal(measurements.snapshot().active, 0);
  assert.deepEqual(measurements.snapshot().invalidReasons, ["active-at-seal", "late-finish"]);
});
