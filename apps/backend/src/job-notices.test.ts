import assert from "node:assert/strict";
import { test } from "node:test";
import type { JobNoticeData } from "@durable-agents/contracts";
import { JobRegistry } from "@durable-agents/host-jobs";
import type { SettledJobSnapshot } from "@durable-agents/host-jobs";
import type { SubagentNoticeDraft } from "@durable-agents/host-subagent";
import { createJobNoticeProducer, jobNoticeText } from "./job-notices.js";

/**
 * Keep the event loop open while a wait resolves on its own bound timer.
 *
 * `JobRegistry.wait` arms that timer unref'd on purpose: a pending wait must not keep the host
 * process alive. Under `node:test` on the declared Node floor nothing else holds the loop, so the
 * timer never fires and the runner cancels the pending test ("Promise resolution is still pending
 * but the event loop has already resolved"); a ref'd timer for the duration of the wait stands in
 * for the live server's socket. The same pattern as `wait.test.ts`'s `holdEventLoop`.
 */
function holdEventLoop(): () => void {
  const timer = setTimeout(() => {}, 5_000);
  return () => clearTimeout(timer);
}

function snapshot(overrides: Partial<SettledJobSnapshot> = {}): SettledJobSnapshot {
  return {
    id: "job-1",
    sessionId: "7",
    kind: "bash",
    label: "build",
    origin: "background",
    status: "completed",
    startedAt: 1,
    finishedAt: 2,
    exitCode: 0,
    ...overrides,
  };
}

test("the notice carries upstream's sentence, the job facts and the notice entry kind", () => {
  assert.equal(
    jobNoticeText(snapshot()),
    "background job job-1 (bash: build) finished completed. Read its output with job_output.",
  );
  const huge = jobNoticeText(snapshot({ label: "x".repeat(8_000) }));
  assert.ok(Buffer.byteLength(huge, "utf8") <= 4_096);
  assert.match(huge, /background job job-1 \(bash\) finished completed\./);
});

test("an inlined notice states the result, the output and stays within the bound", () => {
  const inlined = jobNoticeText(snapshot({ detail: "Command exited with code 0" }), "hello\n");
  assert.equal(
    inlined,
    "background job job-1 (bash: build) finished completed.\n" +
      "Result: Command exited with code 0\nOutput:\nhello\n",
  );
  assert.doesNotMatch(inlined, /Read its output with job_output\./);
  assert.equal(
    jobNoticeText(snapshot(), ""),
    "background job job-1 (bash: build) finished completed.\nOutput:\n(no output)",
  );
  // A label that leaves no room for the block falls back to the bounded pointer.
  const overflow = jobNoticeText(snapshot({ label: "x".repeat(8_000) }), "hello\n");
  assert.ok(Buffer.byteLength(overflow, "utf8") <= 4_096);
  assert.equal(overflow, jobNoticeText(snapshot({ label: "x".repeat(8_000) })));
  assert.match(overflow, /Read its output with job_output\./);
});

test("a background settlement is delivered; a model kill and teardown are skipped", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  const drafts: SubagentNoticeDraft[] = [];
  const producer = createJobNoticeProducer({
    jobs,
    sessionIdOf: (id) => (id === "7" ? "session-7" : undefined),
    deliverNotice: async (draft) => {
      drafts.push(draft);
      return { submissionId: draft.requestId };
    },
  });
  const plain = jobs.register({ sessionId: "7", kind: "bash", label: "a", origin: "background" });
  jobs.settle(plain.id, "completed", undefined, 0);
  const killed = jobs.register({ sessionId: "7", kind: "bash", label: "b", origin: "background" });
  jobs.kill(killed.id, "7", "stop", "model");
  jobs.settle(killed.id, "killed", undefined, 0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]?.targetSessionId, "session-7");
  assert.equal(drafts[0]?.entryKind, "da.job-notice");
  assert.equal(drafts[0]?.source, "job");
  assert.equal(drafts[0]?.form, "notice");
  const expectedData: JobNoticeData = {
    jobId: plain.id,
    kind: "bash",
    label: "a",
    status: "completed",
    exitCode: 0,
  };
  assert.deepEqual(drafts[0]?.data, expectedData);
  producer.dispose();
});

test("an old job notice draft retains its facts without a sourceFacts projection", () => {
  const data: JobNoticeData = {
    jobId: "job-old",
    kind: "bash",
    label: "build",
    status: "completed",
    exitCode: 0,
  };
  const oldDraft: SubagentNoticeDraft = {
    targetSessionId: "session-7",
    entryKind: "da.job-notice",
    source: "job",
    producer: "host",
    form: "notice",
    text: "background job job-old (bash: build) finished completed. Read its output with job_output.",
    requestId: "job-notice:job-old",
    data,
  };

  assert.deepEqual(oldDraft.data, data);
  assert.equal(Object.hasOwn(oldDraft.data, "sourceFacts"), false);
  assert.equal(Object.hasOwn(oldDraft, "sourceFacts"), false);
  assert.equal(oldDraft.text, jobNoticeText(snapshot({ id: "job-old" })));
});

test("a small complete output is inlined with the detail and exit code", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  const drafts: SubagentNoticeDraft[] = [];
  const producer = createJobNoticeProducer({
    jobs,
    sessionIdOf: (id) => (id === "7" ? "session-7" : undefined),
    deliverNotice: async (draft) => {
      drafts.push(draft);
      return { submissionId: draft.requestId };
    },
  });
  const job = jobs.register({ sessionId: "7", kind: "bash", label: "build", origin: "background" });
  jobs.appendOutput(job.id, "hello\nworld\n", "7");
  jobs.settle(job.id, "completed", "Command exited with code 0", 0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drafts.length, 1);
  assert.equal(
    drafts[0]?.text,
    `background job ${job.id} (bash: build) finished completed.\n` +
      "Result: Command exited with code 0\nOutput:\nhello\nworld\n",
  );
  assert.deepEqual(drafts[0]?.data, {
    jobId: job.id,
    kind: "bash",
    label: "build",
    status: "completed",
    exitCode: 0,
    detail: "Command exited with code 0",
  });
  producer.dispose();
});

test("the inline gate is 2 KiB: the bound inlines, one byte more keeps the pointer", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  const drafts: SubagentNoticeDraft[] = [];
  const producer = createJobNoticeProducer({
    jobs,
    sessionIdOf: (id) => (id === "7" ? "session-7" : undefined),
    deliverNotice: async (draft) => {
      drafts.push(draft);
      return { submissionId: draft.requestId };
    },
  });
  const fits = jobs.register({ sessionId: "7", kind: "bash", label: "fits", origin: "background" });
  jobs.appendOutput(fits.id, "x".repeat(2_048), "7");
  jobs.settle(fits.id, "completed", undefined, 0);
  const tooLarge = jobs.register({
    sessionId: "7",
    kind: "bash",
    label: "large",
    origin: "background",
  });
  jobs.appendOutput(tooLarge.id, "x".repeat(2_049), "7");
  jobs.settle(tooLarge.id, "completed", undefined, 0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drafts.length, 2);
  assert.ok((drafts[0]?.text ?? "").endsWith(`\nOutput:\n${"x".repeat(2_048)}`));
  assert.equal(
    drafts[1]?.text,
    `background job ${tooLarge.id} (bash: large) finished completed. Read its output with job_output.`,
  );
  producer.dispose();
});

test("an empty complete output is stated rather than omitted", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  const drafts: SubagentNoticeDraft[] = [];
  const producer = createJobNoticeProducer({
    jobs,
    sessionIdOf: (id) => (id === "7" ? "session-7" : undefined),
    deliverNotice: async (draft) => {
      drafts.push(draft);
      return { submissionId: draft.requestId };
    },
  });
  const job = jobs.register({ sessionId: "7", kind: "bash", label: "quiet", origin: "background" });
  jobs.settle(job.id, "completed", undefined, 0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drafts.length, 1);
  assert.equal(
    drafts[0]?.text,
    `background job ${job.id} (bash: quiet) finished completed.\nOutput:\n(no output)`,
  );
  assert.deepEqual(drafts[0]?.data, {
    jobId: job.id,
    kind: "bash",
    label: "quiet",
    status: "completed",
    exitCode: 0,
  });
  producer.dispose();
});

test("a lossy or shifted read keeps the pointer", async () => {
  // Real retention: a stream past the settled window reads lossy from offset zero.
  const jobs = new JobRegistry(() => 10, "t");
  const drafts: SubagentNoticeDraft[] = [];
  const producer = createJobNoticeProducer({
    jobs,
    sessionIdOf: (id) => (id === "7" ? "session-7" : undefined),
    deliverNotice: async (draft) => {
      drafts.push(draft);
      return { submissionId: draft.requestId };
    },
  });
  const job = jobs.register({ sessionId: "7", kind: "bash", label: "long", origin: "background" });
  jobs.appendOutput(job.id, "y".repeat(300_000), "7");
  jobs.settle(job.id, "completed", undefined, 0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drafts.length, 1);
  const read = jobs.readAt(job.id, 0, "7");
  assert.equal(read.lossy, true);
  assert.ok(read.earliest > 0);
  assert.equal(
    drafts[0]?.text,
    `background job ${job.id} (bash: long) finished completed. Read its output with job_output.`,
  );

  // The earliest guard on its own: a read that claims no loss but does not start at
  // offset zero is still only a window, never the complete output.
  const shifted = new JobRegistry(() => 10, "t");
  const shiftedDrafts: SubagentNoticeDraft[] = [];
  const shiftedProducer = createJobNoticeProducer({
    jobs: {
      watchSettled: (listener) => shifted.watchSettled(listener),
      readAt: () => ({
        chunks: [{ at: 4, text: "tail" }],
        next: 8,
        total: 8,
        earliest: 4,
        lossy: false,
      }),
    },
    sessionIdOf: (id) => (id === "7" ? "session-7" : undefined),
    deliverNotice: async (draft) => {
      shiftedDrafts.push(draft);
      return { submissionId: draft.requestId };
    },
  });
  const shiftedJob = shifted.register({
    sessionId: "7",
    kind: "bash",
    label: "shifted",
    origin: "background",
  });
  shifted.settle(shiftedJob.id, "completed", undefined, 0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(shiftedDrafts.length, 1);
  assert.equal(
    shiftedDrafts[0]?.text,
    `background job ${shiftedJob.id} (bash: shifted) finished completed. Read its output with job_output.`,
  );
  shiftedProducer.dispose();
  producer.dispose();
});

test("a throwing output read falls back to the pointer and still delivers", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  const drafts: SubagentNoticeDraft[] = [];
  const producer = createJobNoticeProducer({
    jobs: {
      watchSettled: (listener) => jobs.watchSettled(listener),
      readAt: () => {
        throw new Error("output read failed");
      },
    },
    sessionIdOf: (id) => (id === "7" ? "session-7" : undefined),
    deliverNotice: async (draft) => {
      drafts.push(draft);
      return { submissionId: draft.requestId };
    },
  });
  const job = jobs.register({
    sessionId: "7",
    kind: "bash",
    label: "broken",
    origin: "background",
  });
  assert.doesNotThrow(() => jobs.settle(job.id, "completed", undefined, 0));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drafts.length, 1);
  assert.equal(
    drafts[0]?.text,
    `background job ${job.id} (bash: broken) finished completed. Read its output with job_output.`,
  );
  producer.dispose();
});

test("the notice read leaves the model's job_output cursor untouched", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  const drafts: SubagentNoticeDraft[] = [];
  const producer = createJobNoticeProducer({
    jobs,
    sessionIdOf: (id) => (id === "7" ? "session-7" : undefined),
    deliverNotice: async (draft) => {
      drafts.push(draft);
      return { submissionId: draft.requestId };
    },
  });
  const job = jobs.register({ sessionId: "7", kind: "bash", label: "read", origin: "background" });
  jobs.appendOutput(job.id, "hello\n", "7");
  jobs.settle(job.id, "completed", "Command exited with code 0", 0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drafts.length, 1);
  assert.match(drafts[0]?.text ?? "", /Output:\nhello\n$/);

  // The model's own read still gets the whole output and its terminal result: the
  // notice's non-consuming observation did not advance the cursor or hand out `result`.
  const read = jobs.read(job.id, "7");
  assert.equal(read.text, "hello\n");
  assert.equal(read.lossy, false);
  assert.equal(read.offset, 6);
  assert.equal(read.result, "Command exited with code 0");
  producer.dispose();
});

test("an awaited settlement is skipped; a timed-out wait's settlement is still delivered", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  const drafts: SubagentNoticeDraft[] = [];
  const producer = createJobNoticeProducer({
    jobs,
    sessionIdOf: (id) => (id === "7" ? "session-7" : undefined),
    deliverNotice: async (draft) => {
      drafts.push(draft);
      return { submissionId: draft.requestId };
    },
  });

  // A wait is registered, so the settlement is the waiting tool call's own delivery.
  const awaited = jobs.register({ sessionId: "7", kind: "bash", label: "a", origin: "background" });
  const waiting = jobs.wait(awaited.id, "7", 60_000);
  jobs.settle(awaited.id, "completed", undefined, 0);
  await waiting;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drafts.length, 0);

  // A wait that timed out already left the waiter set: its settlement is unawaited.
  const timedOut = jobs.register({
    sessionId: "7",
    kind: "bash",
    label: "b",
    origin: "background",
  });
  const release = holdEventLoop();
  try {
    await jobs.wait(timedOut.id, "7", 5);
  } finally {
    release();
  }
  jobs.settle(timedOut.id, "completed", undefined, 0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drafts.length, 1);
  const data = drafts[0]?.data;
  assert.ok(data !== undefined && "jobId" in data);
  assert.equal(data.jobId, timedOut.id);
  producer.dispose();
});

test("dispose stops delivery and an unknown owner is reported, not thrown", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  const drafts: SubagentNoticeDraft[] = [];
  const reported: unknown[] = [];
  const producer = createJobNoticeProducer({
    jobs,
    sessionIdOf: () => undefined,
    deliverNotice: async (draft) => {
      drafts.push(draft);
      return { submissionId: draft.requestId };
    },
    onReport: (error) => reported.push(error),
  });
  const job = jobs.register({ sessionId: "7", kind: "bash", label: "a", origin: "background" });
  jobs.settle(job.id, "completed", undefined, 0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drafts.length, 0);
  assert.equal(reported.length, 1);
  producer.dispose();
});

test("a delivery rejection is reported and never fails the settlement", async () => {
  const jobs = new JobRegistry(() => 10, "t");
  const reported: unknown[] = [];
  const producer = createJobNoticeProducer({
    jobs,
    sessionIdOf: (id) => (id === "7" ? "session-7" : undefined),
    deliverNotice: async () => {
      throw new Error("delivery failed");
    },
    onReport: (error) => reported.push(error),
  });
  const job = jobs.register({ sessionId: "7", kind: "bash", label: "a", origin: "background" });
  assert.doesNotThrow(() => jobs.settle(job.id, "completed", undefined, 0));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reported.length, 1);
  assert.match(String(reported[0]), /delivery failed/);
  producer.dispose();
});
