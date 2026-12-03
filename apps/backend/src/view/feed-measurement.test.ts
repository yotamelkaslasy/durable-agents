import assert from "node:assert/strict";
import { test } from "node:test";
import { createFeedMeasurements } from "./feed-measurement.js";

const metadata = { highestEntryId: 42, entries: 3, windowTurns: 1 };

test("fake-clock accounting stops elapsed at synchronous presenter return, not listener finish", async () => {
  let now = 10;
  const measurements = createFeedMeasurements({ clock: () => now });
  const attempt = measurements.start("open", "session")!;
  let calls = 0;
  await attempt.stage("remember", async () => {
    await attempt.operation("rememberTitle", async () => {
      calls += 1;
      now += 2;
    });
    await attempt.operation("rememberCommands", async () => {
      calls += 1;
      now += 3;
    });
  });
  now += 4;
  assert.equal(
    attempt.stageSync("presenter", () => {
      calls += 1;
      now += 1;
      return 7;
    }),
    7,
  );
  now += 100;
  attempt.finish("published", metadata);
  attempt.finish("aborted", metadata);
  const [record] = measurements.seal().records;
  assert.deepEqual(record, {
    attemptId: 1,
    kind: "open",
    sessionId: "session",
    startedMs: 10,
    endedMs: 120,
    readyMs: 20,
    elapsedMs: 10,
    unattributedMs: 4,
    outcome: "published",
    stages: { remember: 5, presenter: 1 },
    failedStage: null,
    failedOperation: null,
    rememberCompleted: 2,
    ...metadata,
  });
  assert.equal(calls, 3);
  assert.deepEqual(measurements.seal().invalidReasons, []);
  attempt.finish("published", metadata);
  assert.deepEqual(measurements.snapshot().invalidReasons, []);
});

for (const sync of [false, true]) {
  test(`${sync ? "sync" : "async"} stage failure rethrows the identical error once`, async () => {
    let now = 0;
    let calls = 0;
    const measurements = createFeedMeasurements({ clock: () => now });
    const attempt = measurements.start("frame", "session")!;
    const error = new Error("not retained");
    const fail = () => {
      calls += 1;
      now += 2;
      throw error;
    };
    if (sync)
      assert.throws(
        () => attempt.stageSync("presenter", fail),
        (caught) => caught === error,
      );
    else await assert.rejects(attempt.stage("transcript", fail), (caught) => caught === error);
    attempt.finish("aborted", { highestEntryId: null, entries: null, windowTurns: null });
    const [record] = measurements.snapshot().records;
    assert.equal(record?.failedStage, sync ? "presenter" : "transcript");
    assert.equal(record?.readyMs, null);
    assert.equal(record?.elapsedMs, null);
    assert.equal(record?.endedMs, 2);
    assert.equal(calls, 1);
    assert.equal(JSON.stringify(record).includes("not retained"), false);
  });
}

test("untimed operation failure counts only completed constituents and identifies its stage", async () => {
  const measurements = createFeedMeasurements({ clock: () => 0 });
  const attempt = measurements.start("open", "session")!;
  const error = {};
  await assert.rejects(
    attempt.stage("remember", async () => {
      await attempt.operation("rememberGitFacts", async () => {});
      await attempt.operation("rememberTitle", async () => {
        throw error;
      });
    }),
    (caught) => caught === error,
  );
  attempt.finish("aborted", metadata);
  const [record] = measurements.snapshot().records;
  assert.equal(record?.failedStage, "remember");
  assert.equal(record?.failedOperation, "rememberTitle");
  assert.equal(record?.rememberCompleted, 1);
  assert.deepEqual(record?.stages, { remember: 0 });
});

test("bounded admission, overlap, supersession, and immutable non-clearing snapshots", () => {
  const measurements = createFeedMeasurements({ limit: 2, clock: () => 0 });
  const first = measurements.start("frame", "a")!;
  const second = measurements.start("refresh", "b")!;
  assert.equal(measurements.start("open", "c"), undefined);
  first.finish("superseded", metadata);
  const before = measurements.snapshot();
  second.finish("published", metadata);
  assert.equal(before.records.length, 1);
  const snapshot = measurements.seal();
  assert.deepEqual(
    [snapshot.started, snapshot.finished, snapshot.active, snapshot.maxActive, snapshot.unrecorded],
    [2, 2, 0, 2, 1],
  );
  assert.equal(snapshot.overflow, true);
  assert.deepEqual(snapshot.invalidReasons, ["overflow"]);
  assert.deepEqual(
    snapshot.records.map((record) => record.outcome),
    ["superseded", "published"],
  );
  assert.equal(measurements.snapshot().records.length, 2);
});

test("seal and late activity latch invalidity without blocking callbacks", async () => {
  const measurements = createFeedMeasurements({ clock: () => 0 });
  const attempt = measurements.start("open", "session")!;
  assert.deepEqual(measurements.seal().invalidReasons, ["active-at-seal"]);
  assert.equal(measurements.start("frame", "session"), undefined);
  let calls = 0;
  await attempt.stage("remember", () =>
    attempt.operation("rememberTitle", async () => {
      calls += 1;
    }),
  );
  attempt.stageSync("presenter", () => {
    calls += 1;
  });
  attempt.finish("published", metadata);
  assert.equal(calls, 2);
  assert.deepEqual(measurements.seal().invalidReasons, [
    "active-at-seal",
    "late-start",
    "late-finish",
  ]);
  assert.equal(measurements.snapshot().active, 0);
});

test("negative/nonfinite durations invalidate, with 0.001 ms rounding tolerance", () => {
  for (const delta of [-1, NaN, Infinity, -0.0005]) {
    let now = 1;
    const measurements = createFeedMeasurements({ clock: () => now });
    const attempt = measurements.start("frame", "s")!;
    attempt.stageSync("presenter", () => {
      now += delta;
    });
    attempt.finish("published", metadata);
    assert.equal(
      measurements.seal().invalidReasons.includes("invalid-duration"),
      delta !== -0.0005,
    );
  }
  assert.throws(() => createFeedMeasurements({ limit: -1 }), /feedMeasurements.limit/);
});

test("the default bound is 4096 total admitted attempts, not concurrent or retained records", () => {
  const measurements = createFeedMeasurements({ clock: () => 0 });
  for (let index = 0; index < 4096; index += 1) {
    const attempt = measurements.start("frame", "session");
    assert.ok(attempt);
    attempt.finish("published", metadata);
  }
  assert.equal(measurements.start("frame", "session"), undefined);
  const snapshot = measurements.seal();
  assert.deepEqual(
    [snapshot.started, snapshot.finished, snapshot.active, snapshot.unrecorded],
    [4096, 4096, 0, 1],
  );
  assert.equal(snapshot.records.at(-1)?.attemptId, 4096);
  assert.deepEqual(snapshot.invalidReasons, ["overflow"]);
});
