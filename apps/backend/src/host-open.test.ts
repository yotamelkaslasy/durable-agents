import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFile, chmod, mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  acquireDataDirLock,
  DataDirBusyError,
  journalPath,
  prepareDataDirectory,
  SessionJournalStorage,
  SessionJournalSyncError,
} from "@durable-agents/host-storage";
import { HostFailureSchema } from "@durable-agents/contracts";
import { Value } from "typebox/value";
import { openHostGeneration, storageFailure } from "./host.js";
import { createMockModels } from "./testing/mock-models.js";

import {
  firstView,
  raceChildExit,
  tempDir,
  waitForExit,
  waitForJournalEntry,
  waitForSessionStatus,
  waitForStdout,
} from "./testing/host-suite.js";
import { openTestHost } from "./testing/test-host.js";
import { createFeedMeasurements } from "./view/feed-measurement.js";

test("storage health names a bounded, control-free file without exposing the OS cause", () => {
  const failure = storageFailure(
    new SessionJournalSyncError(`/${"x".repeat(5_000)}\u001b[31m\nsecret`, {
      cause: new Error("private filesystem diagnostic"),
    }),
  );
  assert.ok(failure);
  assert.equal(failure.code, "SESSION_JOURNAL_SYNC_FAILED");
  assert.equal("file" in failure && failure.file.length, 4096);
  assert.equal(Value.Check(HostFailureSchema, failure), true);
  assert.doesNotMatch(JSON.stringify(failure), /secret|private filesystem diagnostic|\\u001b/);
});

test("Pi's SessionFailed cause retains typed storage provenance without classifying ordinary errors", () => {
  const storage = new SessionJournalSyncError("/sessions/root/session.v1.jsonl");
  const wrapped = new Error("Pi session failed", { cause: storage });
  assert.deepEqual(storageFailure(wrapped), storageFailure(storage));
  assert.equal(
    storageFailure(new Error("provider failed", { cause: new Error("bad key") })),
    undefined,
  );
  const cyclic = new Error("cycle");
  cyclic.cause = cyclic;
  assert.equal(storageFailure(cyclic), undefined);
});

/** A killed owner is admitted only as a paused recovery generation. */
async function reopenKilledHost(dir: string) {
  await prepareDataDirectory(dir);
  const claim = await acquireDataDirLock(dir);
  const result = await openHostGeneration(
    {
      dataDir: dir,
      runtime: createMockModels(),
      documentsDirectory: join(dir, "documents"),
      skillRoots: { userAgentsHome: join(dir, "agents") },
      settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" },
    },
    claim,
    "00000000-0000-4000-8000-000000000007",
    {
      code: "HOST_UNCLEAN_SHUTDOWN",
      field: ".backend.lock",
      diagnostic: "The prior backend did not close cleanly.",
    },
    undefined,
    "00000000-0000-4000-8000-000000000006",
  );
  assert.equal(
    result.kind,
    "opened",
    result.kind === "failed" ? JSON.stringify(result.failure) : "",
  );
  if (result.kind !== "opened") throw new Error("the recovery generation did not open");
  return {
    host: result.handle.host,
    close: async () => {
      const teardown = await result.handle.close();
      assert.equal(teardown.kind, "complete");
      await claim.release("clean");
    },
  };
}

test("reopen keeps the conversation and does not submit the same request twice", async () => {
  const dir = await tempDir();
  const first = await openTestHost({ dataDir: dir });
  const submitted = await first.submit("hello", "same");
  assert.equal(submitted.status, "done");
  assert.equal(submitted.answerText, "mock: hello");
  const conversationId = first.rootSessionId;
  await first.close();

  const second = await openTestHost({ dataDir: dir });
  assert.equal(second.rootSessionId, conversationId);
  const again = await second.submit("hello again", "same");
  assert.equal(again.submissionId, submitted.submissionId);
  const view = await second.snapshot();
  assert.equal(view.entries.filter((entry) => entry.kind === "pi.user").length, 1);
  assert.equal(
    view.entries.some((entry) => entry.text === "mock: hello"),
    true,
  );
  await second.close();
});

test("artifact sweep errors are reported without preventing host startup", async () => {
  const dir = await tempDir();
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "artifacts"), "not a directory");
  const reported: unknown[] = [];
  const host = await openTestHost({
    dataDir: dir,
    onReport: (error) => reported.push(error),
  });
  try {
    assert.equal((await host.snapshot()).sessionId, host.rootSessionId);
    assert.equal(reported.length, 1);
    const error = reported[0];
    assert.ok(error instanceof Error);
    assert.match(error.message, /artifact retention sweep skipped non-directory root/);
  } finally {
    await host.close();
  }
});

test("a second backend cannot open a data directory the first one holds", async () => {
  const dir = await tempDir();
  const first = await openTestHost({ dataDir: dir });
  try {
    await assert.rejects(
      () => openTestHost({ dataDir: dir }),
      (error: unknown) =>
        error instanceof DataDirBusyError && error.message.includes(String(process.pid)),
    );
  } finally {
    await first.close();
  }
  // Closing releases the claim: the next backend opens the same store.
  const second = await openTestHost({ dataDir: dir });
  try {
    assert.equal(typeof (await second.snapshot()).sessionId, "string");
  } finally {
    await second.close();
  }
});

test("a dead-owner lock refuses normal open; a generation borrows the reclaimed claim", async () => {
  const dir = await tempDir();
  await writeFile(join(dir, ".backend.lock"), `999999\n${Date.now()}\n`, "utf8");
  await prepareDataDirectory(dir);
  const claim = await acquireDataDirLock(dir);
  assert.equal(claim.reclaimedDeadOwner, true);
  const result = await openHostGeneration(
    {
      dataDir: dir,
      runtime: createMockModels(),
      documentsDirectory: join(dir, "documents"),
      skillRoots: { userAgentsHome: join(dir, "agents") },
      settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" },
    },
    claim,
    "00000000-0000-4000-8000-000000000001",
  );
  assert.equal(result.kind, "failed");
  if (result.kind === "failed") {
    assert.equal(result.failure.code, "HOST_UNCLEAN_SHUTDOWN");
    assert.equal(result.teardown.kind, "complete");
    assert.equal(result.teardown.resources.length, 18);
  }
  await claim.release("preserve-unclean");
});

test("a ready generation closes 18 resources without releasing its borrowed claim", async () => {
  const dir = await tempDir();
  await prepareDataDirectory(dir);
  const claim = await acquireDataDirLock(dir);
  const generation = "00000000-0000-4000-8000-000000000002";
  const result = await openHostGeneration(
    {
      dataDir: dir,
      runtime: createMockModels(),
      documentsDirectory: join(dir, "documents"),
      skillRoots: { userAgentsHome: join(dir, "agents") },
      settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" },
    },
    claim,
    generation,
  );
  assert.equal(result.kind, "opened");
  if (result.kind !== "opened") return;
  try {
    assert.equal((await result.handle.host.submit("hello", "generation-1")).status, "done");
    assert.equal(result.handle.trustedSnapshot().journals.length > 0, true);
    result.handle.seal?.();
    const report = await result.handle.close();
    assert.equal(report.kind, "complete");
    assert.equal(report.resources.length, 18);
    assert.equal(
      (await readFile(join(dir, ".backend.lock"), "utf8")).includes(String(process.pid)),
      true,
    );
  } finally {
    await claim.release("clean");
  }
});

test("initial configuration failure leaves its borrowed claim available to its owner", async () => {
  const dir = await tempDir();
  await prepareDataDirectory(dir);
  const claim = await acquireDataDirLock(dir);
  const base = {
    dataDir: dir,
    runtime: createMockModels(),
    documentsDirectory: join(dir, "documents"),
    skillRoots: { userAgentsHome: join(dir, "agents") },
  };
  try {
    await assert.rejects(
      () =>
        openHostGeneration(
          { ...base, settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "not-a-mode" } },
          claim,
          "00000000-0000-4000-8000-000000000039",
        ),
      /DURABLE_AGENTS_SANDBOX_MODE/,
    );
    assert.equal(
      (await readFile(join(dir, ".backend.lock"), "utf8")).includes(String(process.pid)),
      true,
    );
    const retry = await openHostGeneration(
      { ...base, settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" } },
      claim,
      "00000000-0000-4000-8000-000000000040",
    );
    assert.equal(
      retry.kind,
      "opened",
      retry.kind === "failed" ? JSON.stringify(retry.failure) : "",
    );
    if (retry.kind === "opened") assert.equal((await retry.handle.close()).kind, "complete");
  } finally {
    await claim.release("clean");
  }
});

test("a preservation sync failure closes the paused candidate before another generation opens", async () => {
  const dir = await tempDir();
  const seed = await openTestHost({ dataDir: dir });
  await seed.close();
  const claim = await acquireDataDirLock(dir);
  const options = {
    dataDir: dir,
    runtime: createMockModels(),
    documentsDirectory: join(dir, "documents"),
    skillRoots: { userAgentsHome: join(dir, "agents") },
    settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" },
  };
  const prior = {
    code: "HOST_UNCLEAN_SHUTDOWN" as const,
    file: join(dir, ".backend.lock"),
    diagnostic: "The earlier runtime ended unexpectedly.",
  };
  const original = Object.getOwnPropertyDescriptor(
    SessionJournalStorage.prototype,
    "flushRequiredSessions",
  )?.value as SessionJournalStorage["flushRequiredSessions"] | undefined;
  assert.ok(original);
  let injected = false;
  SessionJournalStorage.prototype.flushRequiredSessions = async function (ids) {
    if (!injected) {
      injected = true;
      throw new SessionJournalSyncError(join(dir, "sessions", "injected-journal"));
    }
    return original.call(this, ids);
  };
  try {
    const first = await openHostGeneration(
      options,
      claim,
      "00000000-0000-4000-8000-000000000030",
      prior,
      undefined,
      "00000000-0000-4000-8000-000000000029",
    );
    assert.equal(first.kind, "failed");
    if (first.kind !== "failed") return;
    assert.equal(first.failure.code, "SESSION_JOURNAL_SYNC_FAILED");
    assert.equal(first.teardown.kind, "complete", JSON.stringify(first.teardown.resources));
    assert.equal(first.teardown.resources.length, 18);
    assert.equal(first.pendingCleanup, undefined);
    assert.ok(first.trustedSnapshot !== undefined);
    const next = await openHostGeneration(
      options,
      claim,
      "00000000-0000-4000-8000-000000000031",
      first.failure,
      first.trustedSnapshot,
      "00000000-0000-4000-8000-000000000030",
    );
    assert.equal(next.kind, "opened", next.kind === "failed" ? JSON.stringify(next.failure) : "");
    if (next.kind === "opened") {
      const report = await next.handle.close();
      assert.equal(report.kind, "complete");
    }
  } finally {
    SessionJournalStorage.prototype.flushRequiredSessions = original;
    await claim.release("clean");
  }
});

test("a generation refuses a mismatched canonical claim before touching another directory", async () => {
  const first = await tempDir();
  const second = join(await tempDir(), "not-created");
  await prepareDataDirectory(first);
  const claim = await acquireDataDirLock(first);
  try {
    await assert.rejects(
      () =>
        openHostGeneration(
          {
            dataDir: second,
            runtime: createMockModels(),
            documentsDirectory: join(first, "documents"),
          },
          claim,
          "00000000-0000-4000-8000-000000000009",
        ),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "DATA_DIR_LOCK_ROOT_MISMATCH" &&
        "file" in error &&
        error.file === join(first, ".backend.lock"),
    );
    await assert.rejects(
      () => stat(second),
      (error: unknown) =>
        typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT",
    );
  } finally {
    await claim.release("clean");
  }
});

test("an unreadable backend lock says how to recover", async () => {
  const dir = await tempDir();
  await writeFile(join(dir, ".backend.lock"), "not-a-pid\n", "utf8");
  await assert.rejects(
    () => openTestHost({ dataDir: dir }),
    (error: unknown) =>
      error instanceof DataDirBusyError &&
      error.message.includes(".backend.lock") &&
      error.message.includes("delete"),
  );
});

test("a failed open releases the data directory lock", async () => {
  const dir = await tempDir();
  // A flat `.jsonl` inside a project directory is the unsupported layout: open rejects
  // after the lock was claimed, so the lock must still be released.
  await mkdir(join(dir, "sessions", "--broken--"), { recursive: true });
  await writeFile(join(dir, "sessions", "--broken--", "legacy.jsonl"), "{}\n");
  await assert.rejects(() => openTestHost({ dataDir: dir }));
  await assert.rejects(
    () => readFile(join(dir, ".backend.lock"), "utf8"),
    (error: unknown) =>
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { readonly code?: unknown }).code === "ENOENT",
  );
});

test("the data directory is private even when it already existed", async (t) => {
  if (process.platform === "win32") {
    t.skip("POSIX directory modes");
    return;
  }
  const dir = await tempDir();
  // A directory the host inherits from an earlier install may already be 0755.
  await chmod(dir, 0o755);
  const host = await openTestHost({ dataDir: dir });
  try {
    assert.equal((await stat(dir)).mode & 0o077, 0);
  } finally {
    await host.close();
  }
});

test("a killed run reopens without hanging", { timeout: 20_000 }, async () => {
  const dir = await tempDir();
  const child = spawn(
    process.execPath,
    [
      "--import",
      "vite-plus/register",
      fileURLToPath(new URL("./crash-child.ts", import.meta.url)),
      dir,
    ],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stderr = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    stderr += chunk;
  });

  try {
    await waitForStdout(child, "ready\n");
    await raceChildExit(child, () => stderr, waitForJournalEntry(dir, "pi.user", "crash-me"));
    child.kill("SIGKILL");
    await waitForExit(child);

    const recovered = await reopenKilledHost(dir);
    try {
      await recovered.host.settled();
      const view = await recovered.host.snapshot();
      assert.equal(view.sessionId.length > 0, true);
      assert.equal(
        view.entries.some((entry) => entry.text.includes("crash-me")),
        true,
        stderr,
      );
    } finally {
      await recovered.close();
    }
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
});

test("reopen repairs a running status the crash left behind", { timeout: 20_000 }, async () => {
  const dir = await tempDir();
  const child = spawn(
    process.execPath,
    [
      "--import",
      "vite-plus/register",
      fileURLToPath(new URL("./crash-child.ts", import.meta.url)),
      dir,
    ],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stderr = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    stderr += chunk;
  });

  try {
    await waitForStdout(child, "ready\n");
    await raceChildExit(child, () => stderr, waitForJournalEntry(dir, "pi.user", "crash-me"));
    // The admission split writes the run status after the user entry commits (a busy
    // submit must never claim a run bracket, B11's T05), so the crash point waits for the
    // status write as well. The generation task's own record also carries
    // `"state":{"status":"running"}` before the status document exists, so the wait keys
    // on the durable status document, not the bare substring. This regression is about
    // the reopen repair, not about the order's race; the widened window is named in the
    // batch's record.
    await raceChildExit(child, () => stderr, waitForSessionStatus(dir, "running"));
    child.kill("SIGKILL");
    await waitForExit(child);

    const recovered = await reopenKilledHost(dir);
    const host = recovered.host;
    try {
      // The paused recovery stops the run, so stale running status is repaired
      // against its committed interruption rather than resuming the model.
      await host.settled();
      const stale = (await host.listSessions()).find(
        (session) => session.id === host.rootSessionId,
      );
      assert.equal(stale?.runStatus, "running");
      // Archive admission reads the live run, not this crash-left document: no
      // phantom turn, and the archive is not refused against a settled session.
      assert.deepEqual(await host.sessionActivity(host.rootSessionId), []);
      await host.archiveSession(host.rootSessionId);
      assert.equal(
        (await host.listWorkspaces()).archivedSessionIds.includes(host.rootSessionId),
        true,
      );

      // Opening the session is the reconcile point: the resumed run committed its
      // end_turn answer, so the stored status is repaired from the transcript.
      await host.snapshot();
      const repaired = (await host.listSessions()).find(
        (session) => session.id === host.rootSessionId,
      );
      assert.notEqual(repaired?.runStatus, "running", stderr);
      // The repair recovers a fact; it is not a run finishing behind the reader, so
      // it carries no completed reminder.
      assert.equal(repaired?.completionUnread, undefined);
    } finally {
      await recovered.close();
    }
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
});

test("a reopen replays the registry and keeps the root's fixed cwd", async () => {
  const dir = await tempDir();
  const firstWorkspace = await realpath(await tempDir());
  const secondWorkspace = await realpath(await tempDir());

  const first = await openTestHost({ dataDir: dir, workspace: firstWorkspace });
  let createdInFirst: string;
  let workspaceId: string;
  try {
    const [row] = (await first.listWorkspaces()).workspaces;
    assert.ok(row !== undefined);
    workspaceId = row.workspaceId;
    createdInFirst = await first.createSession(workspaceId);
    assert.equal((await first.snapshot()).workspace?.path, firstWorkspace);
  } finally {
    await first.close();
  }

  const second = await openTestHost({ dataDir: dir, workspace: secondWorkspace });
  try {
    // The stored root cwd is the fact; the new process's option did not move it, and
    // the first-use registry row is not re-created against the new option.
    assert.equal((await second.snapshot()).workspace?.path, firstWorkspace);
    const state = await second.listWorkspaces();
    assert.equal(state.workspaces.length, 1);
    assert.equal(state.workspaces[0]?.workspaceId, workspaceId);
    assert.deepEqual(state.workspaces[0]?.sessionIds, [second.rootSessionId, createdInFirst]);
    // A session created after the reopen targets the replayed row.
    const fresh = await second.createSession(workspaceId);
    const frame = await firstView(second, fresh);
    assert.deepEqual(frame.workspace, { path: firstWorkspace });
    const listed = await second.listSessions();
    assert.equal(
      listed.find((session) => session.id === createdInFirst)?.workspace?.path,
      firstWorkspace,
    );
  } finally {
    await second.close();
  }
});

test("one damaged journal is refused while every other session opens and is listed", async () => {
  const dir = await tempDir();
  const workspace = await realpath(await tempDir());
  const first = await openTestHost({ dataDir: dir, workspace });
  let healthy: string;
  let damaged: string;
  try {
    const [row] = (await first.listWorkspaces()).workspaces;
    assert.ok(row !== undefined);
    healthy = await first.createSession(row.workspaceId);
    damaged = await first.createSession(row.workspaceId);
    assert.equal((await first.submitSession(healthy, "still here", "healthy-1")).status, "done");
    await first.submitSession(damaged, "will vanish", "damaged-1");
  } finally {
    await first.close();
  }

  // Damage the second session's journal past its header: a complete header frame remains,
  // then bytes that are not a Zstandard frame.
  const file = journalPath(join(dir, "sessions"), workspace, damaged, "zstd");
  await appendFile(file, Buffer.from("not-a-zstandard-frame"));

  const reports: unknown[] = [];
  const second = await openTestHost({
    dataDir: dir,
    onReport: (error) => reports.push(error),
  });
  try {
    // Host open succeeded: the healthy session is served and listed.
    const view = await firstView(second, healthy);
    assert.equal(view.sessionId, healthy);
    assert.equal(
      view.entries.some((entry) => entry.text.includes("still here")),
      true,
    );
    const listed = await second.listSessions();
    assert.equal(
      listed.some((session) => session.id === healthy),
      true,
    );
    // The damaged session keeps a visible row that names the refusal, not an omission.
    const refused = listed.find((session) => session.id === damaged);
    assert.deepEqual(refused?.refusal, { kind: "corrupt" });
    // It has no conversation behind the row, so every session-scoped call refuses it.
    await assert.rejects(
      () => second.submitSession(damaged, "hello", "refused-1"),
      (error: unknown) => error instanceof Error && error.name === "UnknownSessionError",
    );
    // The host log names the journal at fault; the page receives only the refusal kind.
    const reported = reports.find(
      (error) => error instanceof Error && error.message.includes(`session "${damaged}"`),
    );
    assert.ok(reported instanceof Error);
    assert.match(reported.message, /was refused \(corrupt\)/);
    assert.ok(reported.message.includes(file));
  } finally {
    await second.close();
  }
});

test("successful opens optionally borrow the collector without owning its seal or cleanup", async () => {
  const dir = await tempDir();
  for (const enabled of [false, true]) {
    const measurements = createFeedMeasurements();
    const host = await openTestHost({
      dataDir: dir,
      ...(enabled ? { feedMeasurements: measurements } : {}),
    });
    try {
      assert.equal((await host.snapshot()).sessionId, host.rootSessionId);
      assert.equal(measurements.snapshot().started, 0); // Cold snapshots are excluded.
      const close = await host.watchSession(host.rootSessionId, () => {});
      close();
      assert.equal(measurements.snapshot().records.length, enabled ? 1 : 0);
      assert.equal(measurements.snapshot().records[0]?.outcome, enabled ? "published" : undefined);
      await assert.rejects(
        () =>
          openTestHost({ dataDir: dir, ...(enabled ? { feedMeasurements: measurements } : {}) }),
        DataDirBusyError,
      );
    } finally {
      await host.close();
    }
    assert.equal(measurements.snapshot().sealed, false);
    assert.deepEqual(measurements.seal().invalidReasons, []);
  }
  // The same store opens again after both closes, with no collector cleanup obligation.
  const reopened = await openTestHost({ dataDir: dir });
  await reopened.close();
});

test("failed open preserves the error and releases its lock with and without borrowed measurements", async () => {
  const dir = await tempDir();
  await mkdir(join(dir, "sessions", "--broken--"), { recursive: true });
  await writeFile(join(dir, "sessions", "--broken--", "legacy.jsonl"), "{}\n");
  let original: Error | undefined;
  for (const enabled of [false, true]) {
    const measurements = createFeedMeasurements();
    await assert.rejects(
      () => openTestHost({ dataDir: dir, ...(enabled ? { feedMeasurements: measurements } : {}) }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        if (original === undefined) original = error;
        else
          assert.deepEqual(
            [error.constructor, error.name, error.message],
            [original.constructor, original.name, original.message],
          );
        return true;
      },
    );
    await assert.rejects(() => readFile(join(dir, ".backend.lock")), { code: "ENOENT" });
    assert.equal(measurements.snapshot().sealed, false);
    assert.deepEqual(measurements.seal().invalidReasons, []);
  }
});
