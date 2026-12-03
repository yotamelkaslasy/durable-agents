import assert from "node:assert/strict";
import { test } from "node:test";
import { JobError, JobRegistry } from "@durable-agents/host-jobs";
import { bindJobsWire } from "./jobs.js";

/**
 * J2: the page's job-output coordinate read at the wire binder. The registry is real and
 * the session-lifecycle port is a minimal stub, so the test pins the composition the page
 * actually drives: the binder resolves the wire session id, forwards the absolute offset,
 * and returns the ring's snapshot without touching the model-facing consuming cursor.
 */

/** The wire binder with a real registry and a stubbed session-lifecycle read. */
function wire() {
  const jobs = new JobRegistry(() => 1_000, "t");
  const services = {
    runtime: { conversation: async () => ({}) },
    context: {},
    jobs,
    // The public session id resolves to the registry's internal conversation id.
    resolveSession: (_id: string) => "7",
  } as unknown as Parameters<typeof bindJobsWire>[0];
  return { surface: bindJobsWire(services), jobs };
}

/** One background job in the registry's "7" conversation. */
function background(jobs: JobRegistry): string {
  return jobs.register({
    sessionId: "7",
    kind: "bash",
    label: "build",
    origin: "background",
  }).id;
}

test("the page's read forwards the absolute offset and answers the ring snapshot", async () => {
  const { surface, jobs } = wire();
  const id = background(jobs);
  jobs.appendOutput(id, "hello\n");
  jobs.appendOutput(id, "world\n");

  const read = await surface.jobOutput("session-a", id, 0);
  assert.deepEqual(read, {
    chunks: [
      { at: 0, text: "hello\n" },
      { at: 6, text: "world\n" },
    ],
    next: 12,
    total: 12,
    earliest: 0,
    lossy: false,
  });
  // The same call from the latest coordinate returns nothing new and stays lossless.
  assert.deepEqual(await surface.jobOutput("session-a", id, 12), {
    chunks: [],
    next: 12,
    total: 12,
    earliest: 0,
    lossy: false,
  });
});

test("an omitted coordinate anchors at the oldest retained byte, as upstream's fresh observation does", async () => {
  const { surface, jobs } = wire();
  const id = background(jobs);
  jobs.appendOutput(id, "head\n");
  // Past the live cap, the ring drops the head: the view's earliest moves above zero.
  jobs.appendOutput(id, "y".repeat(262_144));
  const earliest = jobs.get(id, "7").output.earliest;
  assert.ok(earliest > 0);

  const read = await surface.jobOutput("session-a", id);
  // A fresh read anchored at earliest is lossless and starts exactly there.
  assert.equal(read.lossy, false);
  assert.equal(read.earliest, earliest);
  assert.equal(read.chunks[0]?.at, earliest);
  // The wire's view (SessionView.jobs) carries the same coordinates the page anchors at.
  assert.deepEqual(jobs.get(id, "7").output, {
    total: read.total,
    earliest: read.earliest,
  });
});

test("a coordinate below earliest reads as lossy, not as an error", async () => {
  const { surface, jobs } = wire();
  const id = background(jobs);
  jobs.appendOutput(id, "head\n");
  jobs.appendOutput(id, "y".repeat(262_144));

  const read = await surface.jobOutput("session-a", id, 0);
  assert.equal(read.lossy, true);
  assert.equal(read.earliest > 0, true);
  assert.equal(read.chunks.length > 0, true);
  // The chunks join the retained bytes only: the dropped head is not reassembled.
  assert.equal(read.chunks.map((chunk) => chunk.text).includes("head\n"), false);
});

test("the page's coordinate read never moves the model-facing cursor", async () => {
  const { surface, jobs } = wire();
  const id = background(jobs);
  jobs.appendOutput(id, "a\n");

  const first = await surface.jobOutput("session-a", id, 0);
  const second = await surface.jobOutput("session-a", id, 0);
  assert.deepEqual(second, first);

  // The model's consuming read still gets everything since its own last read.
  const modelRead = jobs.read(id, "7");
  assert.equal(modelRead.text, "a\n");
  assert.equal(modelRead.lossy, false);
  // A read after the model's keeps the display snapshot unchanged.
  assert.deepEqual(await surface.jobOutput("session-a", id, 0), first);
});

test("a foreign or unknown job and an invalid coordinate are typed refusals", async () => {
  const { surface, jobs } = wire();
  const id = background(jobs);

  await assert.rejects(
    () => surface.jobOutput("session-a", id, -1),
    (error: unknown) => error instanceof JobError && error.code === "JOB_INVALID_OFFSET",
  );
  await assert.rejects(
    () => surface.jobOutput("session-a", "job-t-unknown", 0),
    (error: unknown) => error instanceof JobError && error.code === "JOB_NOT_FOUND",
  );
  // The registry's owner fence still applies at this seam: another conversation's id is
  // the same refusal as an unknown one.
  const foreign = jobs.register({
    sessionId: "8",
    kind: "bash",
    label: "other",
    origin: "background",
  });
  await assert.rejects(
    () => surface.jobOutput("session-a", foreign.id, 0),
    (error: unknown) => error instanceof JobError && error.code === "JOB_NOT_FOUND",
  );
});

test("the stop path still reaches the registry's owner-fenced kill", async () => {
  const { surface, jobs } = wire();
  const id = background(jobs);
  let cancelled = false;
  jobs.get(id, "7").onKill(() => {
    cancelled = true;
  });

  await surface.cancelJob("session-a", id);
  assert.equal(cancelled, true);
  assert.equal(jobs.get(id, "7").status, "stopping");
});
