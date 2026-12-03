import assert from "node:assert/strict";
import { test } from "node:test";
import { ScheduleOperationQueue } from "./operations.js";

test("cancelling a queued tool releases its waiter before archive releases the lane", async () => {
  const lane = new ScheduleOperationQueue();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered = () => {};
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const archive = lane.run(async () => {
    entered();
    await held;
  });
  await started;
  const controller = new AbortController();
  let writes = 0;
  const mutation = lane.run(async () => {
    writes += 1;
  }, controller.signal);
  const failure = assert.rejects(mutation, /tool aborted/);
  controller.abort(new Error("tool aborted"));
  // Would deadlock if cancellation waited for the archive callback to return.
  await failure;
  assert.equal(writes, 0);
  release();
  await archive;
  await lane.drain();
  assert.equal(writes, 0);
});

test("the lane recovers after rejection and finishes accepted work despite later abort", async () => {
  const lane = new ScheduleOperationQueue();
  await assert.rejects(
    lane.run(async () => {
      throw new Error("failed");
    }),
    /failed/,
  );
  const controller = new AbortController();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered = () => {};
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const calls: string[] = [];
  const first = lane.run(async () => {
    entered();
    calls.push("start");
    await held;
    calls.push("finish");
  }, controller.signal);
  await started;
  controller.abort();
  const second = lane.run(async () => {
    calls.push("next");
  });
  assert.deepEqual(calls, ["start"]);
  release();
  await Promise.all([first, second]);
  await lane.drain();
  assert.deepEqual(calls, ["start", "finish", "next"]);
});
