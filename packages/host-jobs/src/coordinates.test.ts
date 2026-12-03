import assert from "node:assert/strict";
import { test } from "node:test";
import type { JobOutputView } from "@durable-agents/contracts";
import { JOB_OUTPUT_RETAIN_BYTES, JOB_SETTLED_RETAIN_BYTES } from "./constants.js";
import { JobError } from "./definition.js";
import { JobRegistry } from "./registry.js";
import { jobViews, readJobOutput } from "./view.js";

/**
 * J2: the output ring as absolute coordinates. `total` is the offset the next chunk
 * starts at and only grows; `earliest` is the oldest retained offset and only moves
 * when retention drops the head; a coordinate read never moves the model cursor, and a
 * read below `earliest` reports the gap instead of shifting the numbers. The producer
 * append surface is the seam a stream another process owns writes through.
 */

function registry(): JobRegistry {
  return new JobRegistry(() => 1_000, "t");
}

function background(jobs: JobRegistry, sessionId = "conv"): string {
  return jobs.register({
    sessionId,
    kind: "bash",
    label: "build",
    origin: "background",
  }).id;
}

/** One read-window text: the chunks joined, which is what the page draws. */
function text(read: JobOutputView): string {
  return read.chunks.map((chunk) => chunk.text).join("");
}

test("total counts every appended byte from 0; retained offsets never move", () => {
  const jobs = registry();
  const id = background(jobs);
  // The row exists before any output: total and earliest are 0, and no spill is claimed.
  assert.deepEqual(jobViews(jobs, "conv")[0]?.output, { total: 0, earliest: 0 });

  // Each append reports its absolute start offset and advances total by its UTF-8 bytes.
  assert.equal(jobs.appendOutput(id, "hello\n"), 0);
  assert.equal(jobs.appendOutput(id, "wörld\n"), 6);
  const expectedTotal = 6 + Buffer.byteLength("wörld\n", "utf8");
  const read = jobs.readAt(id, 0);
  assert.deepEqual(read, {
    chunks: [
      { at: 0, text: "hello\n" },
      { at: 6, text: "wörld\n" },
    ],
    next: expectedTotal,
    total: expectedTotal,
    earliest: 0,
    lossy: false,
  });
  assert.deepEqual(jobs.get(id, "conv").output, { total: expectedTotal, earliest: 0 });
  // The wire roster carries the same coordinates as a fresh object.
  assert.deepEqual(jobViews(jobs, "conv")[0]?.output, { total: expectedTotal, earliest: 0 });
});

test("earliest is 0 until retention drops the head, then names the oldest retained byte", () => {
  const jobs = registry();
  const id = background(jobs);
  jobs.appendOutput(id, "x".repeat(100));
  assert.equal(jobs.readAt(id, 0).earliest, 0);

  // Past the live cap, the head is evicted: total keeps counting, earliest advances,
  // and the retained chunk starts exactly at earliest.
  jobs.appendOutput(id, "y".repeat(JOB_OUTPUT_RETAIN_BYTES));
  const trimmed = jobs.readAt(id, 0);
  assert.equal(trimmed.total, 100 + JOB_OUTPUT_RETAIN_BYTES);
  assert.ok(trimmed.earliest > 0);
  assert.equal(trimmed.chunks[0]?.at, trimmed.earliest);
  assert.deepEqual(jobs.get(id, "conv").output, {
    total: trimmed.total,
    earliest: trimmed.earliest,
  });
});

test("a coordinate read from 0, from the latest offset, and below earliest", () => {
  const jobs = registry();
  const id = background(jobs);
  jobs.appendOutput(id, "first\n");
  jobs.appendOutput(id, "second\n");

  // From 0: the whole retained window, no gap, resumable at total.
  const fromStart = jobs.readAt(id, 0);
  assert.equal(text(fromStart), "first\nsecond\n");
  assert.equal(fromStart.lossy, false);
  assert.equal(fromStart.next, fromStart.total);

  // From the latest offset: nothing new, still lossless, and next stays total so a
  // consumer that resumes there can never re-read text.
  const fromLatest = jobs.readAt(id, fromStart.total);
  assert.deepEqual(fromLatest.chunks, []);
  assert.equal(fromLatest.next, fromStart.total);
  assert.equal(fromLatest.lossy, false);

  // An offset inside a retained chunk returns that whole chunk: chunks are whole
  // appends, never slices, so concatenating them never duplicates text.
  const inside = jobs.readAt(id, 3);
  assert.deepEqual(inside.chunks[0], { at: 0, text: "first\n" });

  // Below earliest: the retained window plus the lossy marker, never an error.
  jobs.appendOutput(id, "z".repeat(JOB_OUTPUT_RETAIN_BYTES));
  const lossy = jobs.readAt(id, 0);
  assert.equal(lossy.lossy, true);
  assert.equal(lossy.earliest > 0, true);
  assert.equal(text(lossy).length > 0, true);
  assert.equal(text(lossy).includes("first\n"), false);
  // Reading from the retained head is lossless: the gap is before, not the window.
  assert.equal(jobs.readAt(id, lossy.earliest).lossy, false);
});

test("a later read from a retained coordinate never loses or reorders bytes", () => {
  const jobs = registry();
  const id = background(jobs);
  jobs.appendOutput(id, "one\n");
  const before = jobs.readAt(id, 0);
  jobs.appendOutput(id, "two\n");
  const after = jobs.readAt(id, 0);
  // The same retained bytes come back unchanged; the append only extends the tail.
  assert.equal(after.total > before.total, true);
  assert.equal(after.earliest, before.earliest);
  assert.equal(text(after).startsWith(text(before)), true);
  assert.deepEqual(after.chunks.slice(0, before.chunks.length), before.chunks);
});

test("a coordinate read never moves the model-facing cursor", () => {
  const jobs = registry();
  const id = background(jobs);
  jobs.appendOutput(id, "a\n");
  const first = jobs.readAt(id, 0);
  const second = jobs.readAt(id, 0);
  // Two browser reads return the same bytes: the display read owns no cursor.
  assert.deepEqual(second, first);

  // The model read still gets everything since its own last read, then only the delta.
  assert.equal(jobs.read(id, "conv").text, "a\n");
  jobs.appendOutput(id, "b\n");
  assert.equal(text(jobs.readAt(id, 0)), "a\nb\n");
  assert.equal(jobs.read(id, "conv").text, "b\n");
});

test("a retention-trimmed chunk carries the gap marker", () => {
  const jobs = registry();
  const id = background(jobs);
  // One chunk larger than the live cap keeps a UTF-8-safe tail, with gapBefore set.
  jobs.appendOutput(id, "é".repeat(JOB_OUTPUT_RETAIN_BYTES / 2 + 1));
  const read = jobs.readAt(id, 0);
  assert.equal(read.chunks.length, 1);
  assert.equal(read.chunks[0]?.gapBefore, true);
  assert.equal(read.lossy, true);
  // The surviving text starts at the retained offset, not at 0.
  assert.equal(read.chunks[0]?.at, read.earliest);
});

test("the producer append surface reports absolute offsets, drops a settled stream, and refuses a foreign id", () => {
  const jobs = registry();
  const id = background(jobs);
  // The producer sees the coordinate each chunk landed at: offsets are the registry owns.
  assert.equal(jobs.appendOutput(id, "alpha"), 0);
  assert.equal(jobs.appendOutput(id, "beta"), 5);
  assert.equal(jobs.appendOutput(id, ""), 9, "an empty chunk appends nothing and keeps the offset");
  assert.deepEqual(
    jobs.readAt(id, 0).chunks.map((chunk) => chunk.at),
    [0, 5],
  );

  // The stream ends at settlement: a trailing producer chunk is dropped, not spliced in.
  jobs.settle(id, "completed", "Command exited with code 0");
  assert.equal(jobs.appendOutput(id, "late"), undefined);
  assert.equal(text(jobs.readAt(id, 0)), "alphabeta");

  // The owner fence is the same as every other registry read.
  assert.throws(
    () => jobs.appendOutput(id, "x", "other"),
    (error: unknown) => error instanceof JobError && error.code === "JOB_NOT_FOUND",
  );
  assert.throws(
    () => jobs.appendOutput("job-t-unknown", "x", "conv"),
    (error: unknown) => error instanceof JobError && error.code === "JOB_NOT_FOUND",
  );
});

test("an invalid or foreign coordinate read is a typed refusal", () => {
  const jobs = registry();
  const id = background(jobs);
  for (const from of [-1, 1.5, Number.NaN]) {
    assert.throws(
      () => jobs.readAt(id, from),
      (error: unknown) => error instanceof JobError && error.code === "JOB_INVALID_OFFSET",
    );
  }
  assert.throws(
    () => jobs.readAt(id, 0, "other"),
    (error: unknown) => error instanceof JobError && error.code === "JOB_NOT_FOUND",
  );
});

test("spillPaths is absent before a spill and is the single kept file afterwards", () => {
  const jobs = registry();
  const id = background(jobs);
  jobs.appendOutput(id, "out\n");
  // No source keeps a complete-output file yet: the coordinate is absent, not empty.
  assert.equal("spillPaths" in jobs.get(id, "conv").output, false);
  assert.equal("spillPaths" in jobs.readAt(id, 0), false);

  // The producer reports the complete-output file at settlement; it survives the
  // settled trim because it is job metadata, not ring text.
  jobs.settle(id, "completed", "Command exited with code 0", 0, "/tmp/spill/out.log");
  assert.deepEqual(jobs.get(id, "conv").output.spillPaths, ["/tmp/spill/out.log"]);
  assert.deepEqual(jobs.readAt(id, 0).spillPaths, ["/tmp/spill/out.log"]);
  assert.deepEqual(jobViews(jobs, "conv")[0]?.output.spillPaths, ["/tmp/spill/out.log"]);
  // First report wins: the same file the diagnostic named is the one kept, deduped.
  jobs.get(id, "conv").setFullOutputPath("/tmp/spill/other.log");
  assert.deepEqual(jobs.get(id, "conv").output.spillPaths, ["/tmp/spill/out.log"]);
});

test("settlement and the terminal model read move earliest, never total", () => {
  const jobs = registry();
  const id = background(jobs);
  jobs.appendOutput(id, "x".repeat(100_000));
  jobs.settle(id, "completed", "Command exited with code 0");
  // The model never read: settlement keeps every byte for that read.
  assert.deepEqual(jobs.get(id, "conv").output, { total: 100_000, earliest: 0 });

  // The terminal model read is the point the settled stream drops to the settled cap.
  jobs.read(id, "conv");
  assert.deepEqual(jobs.get(id, "conv").output, {
    total: 100_000,
    earliest: 100_000 - JOB_SETTLED_RETAIN_BYTES,
  });
  assert.equal(jobs.readAt(id, 0).lossy, true);
  assert.equal(jobs.readAt(id, 100_000 - JOB_SETTLED_RETAIN_BYTES).lossy, false);
});

test("readJobOutput anchors a fresh read at earliest and reports a below-earliest request as lossy", () => {
  const jobs = registry();
  const id = background(jobs);
  jobs.appendOutput(id, "head\n");
  jobs.appendOutput(id, "y".repeat(JOB_OUTPUT_RETAIN_BYTES));

  // Omitted from: the reference fresh-anchor rule starts at the oldest retained byte.
  const fresh = readJobOutput(jobs, "conv", id);
  assert.equal(fresh.lossy, false);
  assert.equal(fresh.chunks[0]?.at, fresh.earliest);
  assert.equal(text(fresh).includes("head\n"), false);

  // An explicit older coordinate reports the gap and still returns the window.
  const gap = readJobOutput(jobs, "conv", id, 0);
  assert.equal(gap.lossy, true);
  assert.equal(text(gap), text(fresh));
});
