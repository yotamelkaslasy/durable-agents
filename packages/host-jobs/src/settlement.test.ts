import assert from "node:assert/strict";
import { test } from "node:test";
import { JobRegistry } from "./registry.js";
import type { SettledJobEvent } from "./definition.js";

function registry(): JobRegistry {
  return new JobRegistry(() => 1_000, "test");
}

test("a retained background settlement reaches the listener with a snapshot", () => {
  const jobs = registry();
  const events: SettledJobEvent[] = [];
  jobs.watchSettled((event) => events.push(event));
  const job = jobs.register({ sessionId: "1", kind: "bash", label: "build", origin: "background" });
  jobs.settle(job.id, "completed", "Command exited with code 0", 0);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.job.id, job.id);
  assert.equal(events[0]?.job.status, "completed");
  assert.equal(events[0]?.job.label, "build");
  assert.equal(events[0]?.killSource, undefined);
});

test("a promoted settlement is reported; a foreground settlement is not", () => {
  const jobs = registry();
  const events: SettledJobEvent[] = [];
  jobs.watchSettled((event) => events.push(event));
  const promoted = jobs.register({
    sessionId: "1",
    kind: "bash",
    label: "p",
    origin: "foreground",
  });
  jobs.promote(promoted.id);
  jobs.settle(promoted.id, "completed", undefined, 0);
  const foreground = jobs.register({
    sessionId: "1",
    kind: "bash",
    label: "f",
    origin: "foreground",
  });
  jobs.settle(foreground.id, "completed", undefined, 0);
  assert.deepEqual(
    events.map((event) => event.job.label),
    ["p"],
  );
});

test("a kill source is recorded and reported with the settlement", () => {
  const jobs = registry();
  const events: SettledJobEvent[] = [];
  jobs.watchSettled((event) => events.push(event));
  const job = jobs.register({ sessionId: "1", kind: "bash", label: "k", origin: "background" });
  assert.equal(jobs.kill(job.id, "1", "stop", "model"), "requested");
  jobs.settle(job.id, "killed", undefined, 0);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.killSource, "model");
});

test("the disposer removes exactly its listener and a throwing listener is contained", () => {
  const jobs = registry();
  const events: SettledJobEvent[] = [];
  const dispose = jobs.watchSettled(() => {
    throw new Error("listener failure");
  });
  jobs.watchSettled((event) => events.push(event));
  const first = jobs.register({ sessionId: "1", kind: "bash", label: "a", origin: "background" });
  assert.doesNotThrow(() => jobs.settle(first.id, "completed", undefined, 0));
  assert.equal(events.length, 1);
  dispose();
  const second = jobs.register({ sessionId: "1", kind: "bash", label: "b", origin: "background" });
  jobs.settle(second.id, "completed", undefined, 0);
  assert.equal(events.length, 2);
});

test("close settles live jobs as teardown but the roster is empty afterwards", async () => {
  const jobs = registry();
  const events: SettledJobEvent[] = [];
  jobs.watchSettled((event) => events.push(event));
  jobs.register({ sessionId: "1", kind: "bash", label: "live", origin: "background" });
  await jobs.close();
  assert.equal(events.length, 0);
  assert.deepEqual(jobs.list("1"), []);
});
