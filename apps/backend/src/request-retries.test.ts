import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { SessionView } from "@durable-agents/contracts";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { retryDelayMs } from "@earendil-works/pi-ai/utils/retry";
import type { Host } from "./host.js";
import {
  liveGenerationOf,
  TRANSIENT_RETRY_POLICY,
  willRetryGeneration,
} from "./request-retries.js";
import { firstView, journalText, waitUntil } from "./testing/host-suite.js";
import { firstWorkspaceId, openTestHost } from "./testing/test-host.js";

/**
 * T1 against the real harness: Pi 1.5.0 already retries a retryable provider failure
 * inside its generation task, so this host adds no retry loop. It records the retry
 * before Pi's backoff wait and projects it into `SessionView.requestRetries`.
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix = "da-retry-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** A provider failure pi-ai classifies as transient. */
const TRANSIENT_FAILURE = fauxAssistantMessage([], {
  stopReason: "error",
  errorMessage: "429 Too Many Requests",
});

/** A provider failure pi-ai treats as terminal (no retry pattern matches). */
const TERMINAL_FAILURE = fauxAssistantMessage([], {
  stopReason: "error",
  errorMessage: "scripted failure",
});

/** One session view through a temporary feed; the view is the whole presented contract. */
async function viewOf(host: Host, id: string): Promise<SessionView> {
  return firstView(host, id);
}

test("willRetryGeneration retries only a transient error inside the attempt bound", () => {
  const retry = (message: Parameters<typeof willRetryGeneration>[0], attempt: number) =>
    willRetryGeneration(message, attempt, TRANSIENT_RETRY_POLICY);
  // A transient provider failure is retried while the budget allows.
  assert.equal(retry(TRANSIENT_FAILURE, 1), true);
  assert.equal(retry(TRANSIENT_FAILURE, TRANSIENT_RETRY_POLICY.maxRetries), true);
  // The attempt bound: the last allowed attempt has no retry left, so four total.
  assert.equal(TRANSIENT_RETRY_POLICY.maxRetries + 1, 4);
  assert.equal(retry(TRANSIENT_FAILURE, TRANSIENT_RETRY_POLICY.maxRetries + 1), false);
  // A terminal error is never retried.
  assert.equal(retry(TERMINAL_FAILURE, 1), false);
  // A context overflow is a compaction's business, even when its text also reads transient.
  const overflow = fauxAssistantMessage([], {
    stopReason: "error",
    errorMessage: "server error: request exceeds the context window",
  });
  assert.equal(retry(overflow, 1), false);
  // A disabled policy retries nothing.
  assert.equal(
    willRetryGeneration(TRANSIENT_FAILURE, 1, { ...TRANSIENT_RETRY_POLICY, enabled: false }),
    false,
  );
});

test("Pi 1.6 socket failures use the existing bounded retry policy", () => {
  for (const errorMessage of [
    "Connection closed.",
    "read ECONNRESET",
    "write EPIPE",
    "connect ETIMEDOUT 192.0.2.1:443",
    "connection reset by peer",
  ]) {
    const message = fauxAssistantMessage([], { stopReason: "error", errorMessage });
    assert.equal(willRetryGeneration(message, 1, TRANSIENT_RETRY_POLICY), true, errorMessage);
    assert.equal(willRetryGeneration(message, 3, TRANSIENT_RETRY_POLICY), true, errorMessage);
    assert.equal(willRetryGeneration(message, 4, TRANSIENT_RETRY_POLICY), false, errorMessage);
  }
  for (const errorMessage of [
    "400 Bad Request: invalid tool arguments",
    "USER_EPIPE is an application field",
    "ECONNRESET_SUFFIX is an application field",
    "request exceeds the context window",
  ]) {
    const message = fauxAssistantMessage([], { stopReason: "error", errorMessage });
    assert.equal(willRetryGeneration(message, 1, TRANSIENT_RETRY_POLICY), false, errorMessage);
  }
  assert.deepEqual(
    [1, 2, 3].map((attempt) => retryDelayMs(TRANSIENT_RETRY_POLICY, attempt)),
    [2_000, 4_000, 8_000],
  );
});

test("liveGenerationOf reads the committed attempt, never a guessed one", () => {
  assert.deepEqual(liveGenerationOf({ generation: { attempt: 2 } }), { attempt: 2 });
  assert.equal(liveGenerationOf({ generation: { message: {} } }), undefined);
  assert.equal(liveGenerationOf({ generation: { attempt: 0 } }), undefined);
  assert.equal(liveGenerationOf({ run: {} }), undefined);
  assert.equal(liveGenerationOf(undefined), undefined);
});

test("a transient failure is retried, recorded before the wait, and survives a restart", async () => {
  const dataDir = await tempDir();
  let calls = 0;
  const host = await openTestHost({
    dataDir,
    workspace: await tempDir("da-retry-ws-"),
    reply: () => {
      calls += 1;
      return calls === 1 ? TRANSIENT_FAILURE : "recovered after the retry";
    },
  });
  let id = "";
  try {
    id = await host.createSession(await firstWorkspaceId(host));
    const settled = await host.submitSession(id, "try the thing", "retry-1");
    assert.equal(settled.status, "done");
    assert.equal(calls, 2, "the second request is the retry Pi scheduled");

    const view = await viewOf(host, id);
    assert.equal(
      view.entries.some((entry) => entry.text.includes("recovered after the retry")),
      true,
    );
    const retries = view.requestRetries;
    assert.ok(retries !== undefined && retries.length === 1, "one record for the one retry");
    const [record] = retries;
    assert.ok(record !== undefined);
    // Attempt 2 of 4 is the first retry of the four-attempt policy.
    assert.equal(record.attempt, 2);
    assert.equal(record.maxAttempts, 4);
    assert.equal(record.state, "started");
    assert.equal(record.error, "429 Too Many Requests");
    assert.equal(record.delayMs, TRANSIENT_RETRY_POLICY.baseDelayMs);
    assert.equal(record.at, record.scheduledAt + record.delayMs);
    assert.ok(record.startedAt !== undefined && record.startedAt >= record.at);
    // The record anchors after the failed attempt's own entry, not the entry before it.
    const failedEntry = view.entries.find((entry) => entry.stopReason === "error");
    assert.ok(failedEntry !== undefined);
    assert.equal(record.anchorEntryId, failedEntry.id);

    // Commit order: the retry record's own create precedes the failed attempt entry it
    // retries, so the durable account lands before Pi classifies and sleeps.
    const journal = await journalText(dataDir);
    const recordAt = journal.indexOf("da.request-retry");
    const failedAt = journal.indexOf('"stopReason":"error"');
    assert.ok(recordAt >= 0, "the retry record is committed");
    assert.ok(failedAt >= 0, "the failed attempt entry is committed");
    assert.ok(recordAt < failedAt, "the record commits before the attempt it retries");
  } finally {
    await host.close();
  }
  // A restarted host still states the retry: Pi's live fact is gone, the record is not.
  const reopened = await openTestHost({
    dataDir,
    workspace: join(dataDir, "unused-workspace"),
    reply: () => "not requested again",
  });
  try {
    const view = await viewOf(reopened, id);
    const retries = view.requestRetries;
    assert.ok(retries !== undefined && retries.length === 1);
    assert.equal(retries[0]?.state, "started");
    assert.equal(retries[0]?.error, "429 Too Many Requests");
  } finally {
    await reopened.close();
  }
});

test("a terminal failure is not retried and records nothing", async () => {
  const dataDir = await tempDir();
  let calls = 0;
  const host = await openTestHost({
    dataDir,
    workspace: await tempDir("da-retry-ws-"),
    reply: () => {
      calls += 1;
      return TERMINAL_FAILURE;
    },
  });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    const settled = await host.submitSession(id, "try the thing", "retry-terminal-1");
    assert.equal(settled.status, "unanswered");
    assert.equal(calls, 1, "a terminal error is rethrown unchanged, never re-requested");
    const view = await viewOf(host, id);
    assert.equal(view.requestRetries, undefined);
    assert.equal(view.runFailure?.reason, "model_error");
  } finally {
    await host.close();
  }
});

test("a stop during the backoff wait leaves the retry cancelled, not waiting", async () => {
  const dataDir = await tempDir();
  let calls = 0;
  const host = await openTestHost({
    dataDir,
    workspace: await tempDir("da-retry-ws-"),
    reply: () => {
      calls += 1;
      return TRANSIENT_FAILURE;
    },
  });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    const run = host.submitSession(id, "try the thing", "retry-stop-1");
    // The record is committed before Pi sleeps, so a wait is visible while the run runs.
    await waitUntil("the scheduled retry", async () => {
      const view = await viewOf(host, id);
      return view.requestRetries?.[0]?.state === "scheduled";
    });
    await host.abort(id);
    await run;
    await waitUntil("the cancelled retry", async () => {
      const view = await viewOf(host, id);
      return view.requestRetries?.[0]?.state === "cancelled";
    });
    // The cancelled wait never issued the retry request.
    assert.equal(calls, 1);
  } finally {
    await host.close();
  }
});
