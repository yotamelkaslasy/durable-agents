import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { SessionView } from "@durable-agents/contracts";
import { ConversationBusyError } from "@durable-agents/host-session";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { Host } from "./host.js";
import { firstWorkspaceId, openTestHost } from "./testing/test-host.js";

/**
 * The run-resume command against the real harness: a run that ends without an answer leaves
 * its failure on `pi.live.runFailure`, and a continue resumes that context without committing a
 * user entry. The transcript then grows by the answer alone, and the supervisor — which owns
 * every run no submit waits on — states the continued run's end.
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix = "da-continue-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function waitFor(check: () => boolean | Promise<boolean>, deadlineMs = 8_000): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`condition not met within ${deadlineMs}ms`);
}

/** One session view, read through a temporary watch feed (its initial frame). */
async function viewOf(host: Host, id: string): Promise<SessionView> {
  let first: SessionView | undefined;
  const stop = await host.watchSession(id, (view) => {
    first ??= view;
  });
  stop();
  assert.ok(first !== undefined, "the watch feed presents its initial frame");
  return first;
}

test("a continue resumes the context a failed run left, with no new user entry", async () => {
  const dataDir = await tempDir();
  // Every attempt fails until the first run has settled, so the retry policy cannot turn the
  // failed run into a success and the continue is the only thing that can answer.
  let recovered = false;
  const host = await openTestHost({
    dataDir,
    workspace: await tempDir("da-continue-ws-"),
    reply: () =>
      recovered
        ? "recovered after the continue"
        : fauxAssistantMessage([], { stopReason: "error", errorMessage: "scripted failure" }),
  });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    const failed = await host.submitSession(id, "try the thing", "continue-1");
    assert.equal(failed.status, "unanswered");

    const before = await viewOf(host, id);
    assert.equal(before.running, false);
    assert.equal(before.runFailure?.reason, "model_error");
    const userEntries = before.entries.filter((entry) => entry.kind === "pi.user").length;
    assert.equal(userEntries, 1);

    recovered = true;
    await host.continueRun(id);

    await waitFor(async () => {
      const view = await viewOf(host, id);
      return (
        !view.running &&
        view.entries.some((entry) => entry.text.includes("recovered after the continue"))
      );
    });

    const after = await viewOf(host, id);
    // A continue places no entry: the transcript gained the answer only, and no Turn opened.
    assert.equal(after.entries.filter((entry) => entry.kind === "pi.user").length, 1);
    assert.equal(after.entries.filter((entry) => entry.text.includes("recovered")).length, 1);
    // The started run cleared the recorded failure, and the supervisor stated its end.
    assert.equal(after.runFailure, undefined);
    await waitFor(async () => (await viewOf(host, id)).runStatus === "completed");
  } finally {
    await host.close();
  }
});

test("a continue is refused while a run is live, and writes nothing", async () => {
  const dataDir = await tempDir();
  const host = await openTestHost({
    dataDir,
    workspace: await tempDir("da-continue-ws-"),
    replyDelayMs: 400,
  });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    const run = host.submitSession(id, "a slow run", "continue-busy-1");
    await waitFor(async () => (await viewOf(host, id)).running);

    await assert.rejects(
      () => host.continueRun(id),
      (error: unknown) => error instanceof ConversationBusyError,
    );
    // The refused click changed nothing: the live run is still the only one.
    assert.equal((await viewOf(host, id)).running, true);
    await run;
  } finally {
    await host.close();
  }
});
