import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { SessionView } from "@durable-agents/contracts";
import { BACKGROUND_CONTEXT, withCancel } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { UnknownDecisionError } from "@durable-agents/host-interaction";
import { InvalidPermissionError } from "@durable-agents/host-tools";
import type { Host } from "./host.js";
import { firstWorkspaceId, openTestHost } from "./testing/test-host.js";

/**
 * The run-status, jobs and permission producers: the host writes them before their
 * views exist, so these tests assert the wire facts a later phase reads.
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix = "da-run-status-"): Promise<string> {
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

test("a new session records idle, and its run records running then completed", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, replyDelayMs: 150 });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    const created = (await host.listSessions()).find((session) => session.id === id);
    assert.equal(created?.runStatus, "idle");
    assert.equal(typeof created?.updatedAt, "number");

    const run = host.submitSession(id, "hello status", "run-status-1");
    await waitFor(async () => {
      const row = (await host.listSessions()).find((session) => session.id === id);
      return row?.runStatus === "running";
    });
    const during = await viewOf(host, id);
    assert.equal(during.runStatus, "running");
    // The observed run's clock reaches the pending footer's own field.
    assert.equal(typeof during.turns?.at(-1)?.openedAt, "number");

    const settled = await run;
    assert.equal(settled.status, "done");
    const row = (await host.listSessions()).find((session) => session.id === id);
    assert.equal(row?.runStatus, "completed");
    assert.equal(typeof row?.updatedAt, "number");

    const after = await viewOf(host, id);
    assert.equal(after.runStatus, "completed");
    // A settled run swaps the process-only start for the durable bracket: the Turn
    // keeps a clock because the host that settled it recorded both ends.
    const settledTurn = after.turns?.at(-1);
    assert.ok(settledTurn !== undefined);
    assert.equal(settledTurn.openedAt, during.turns?.at(-1)?.openedAt);
    assert.equal(typeof settledTurn.closedAt, "number");
    assert.equal(settledTurn.ranMs, (settledTurn.closedAt ?? 0) - (settledTurn.openedAt ?? 0));
  } finally {
    await host.close();
  }
});

test("a reader's Stop records aborted", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, replyDelayMs: 400 });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    const run = host.submitSession(id, "stop me", "run-abort-1");
    await waitFor(async () => {
      const row = (await host.listSessions()).find((session) => session.id === id);
      return row?.runStatus === "running";
    });
    await host.abort(id);
    const settled = await run;
    assert.equal(settled.status, "unanswered");
    await waitFor(async () => {
      const row = (await host.listSessions()).find((session) => session.id === id);
      return row?.runStatus === "aborted";
    });
  } finally {
    await host.close();
  }
});

test("the recorded status survives a reopen", async () => {
  const dir = await tempDir();
  const first = await openTestHost({ dataDir: dir });
  const id = await first.createSession(await firstWorkspaceId(first));
  await first.submitSession(id, "persist me", "run-persist-1");
  assert.equal(
    (await first.listSessions()).find((session) => session.id === id)?.runStatus,
    "completed",
  );
  await first.close();

  const second = await openTestHost({ dataDir: dir });
  try {
    const row = (await second.listSessions()).find((session) => session.id === id);
    assert.equal(row?.runStatus, "completed");
    assert.equal(typeof row?.updatedAt, "number");
  } finally {
    await second.close();
  }
});

test("the session view carries the recorded jobs, and cancelJob stops a running one", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir("da-run-status-root-"));
  let replies = 0;
  const host = await openTestHost({
    dataDir: dir,
    workspace: root,
    reply: () => {
      replies += 1;
      if (replies === 1) {
        return fauxAssistantMessage(
          [
            fauxToolCall(
              "bash",
              {
                command: "sleep 20",
                description: "sleep for twenty seconds",
                run_in_background: true,
              },
              { id: "call-1" },
            ),
          ],
          {
            stopReason: "toolUse",
          },
        );
      }
      return "done";
    },
  });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    const run = host.submitSession(id, "start a job", "jobs-1");
    await waitFor(
      async () => (await viewOf(host, id)).jobs?.some((job) => job.status === "running") === true,
    );
    const view = await viewOf(host, id);
    const job = view.jobs?.find((candidate) => candidate.status === "running");
    assert.ok(job !== undefined, "a background shell command is a job row");
    // The registry records the starting tool's own name as the kind (B7).
    assert.equal(job.kind, "bash");
    // Only background work reaches the header roster; the turn's own call is not painted.
    assert.equal(job.origin, "background");
    // The required description is the roster label; the raw command is only a fallback.
    assert.equal(job.label, "sleep for twenty seconds");
    assert.equal(view.runStatus, "running");

    await host.cancelJob(id, job.id);
    assert.equal((await run).status, "done");
    // A settled background row is retained: the header control stays and the row states
    // the recorded terminal status (a kill request settles as `killed`).
    await waitFor(async () => {
      const jobs = (await viewOf(host, id)).jobs ?? [];
      return jobs.some((candidate) => candidate.id === job.id && candidate.status === "killed");
    });
    const settled = (await viewOf(host, id)).jobs?.find((candidate) => candidate.id === job.id);
    assert.equal(settled?.origin, "background");
    // A retained settled row answers already-finished instead of refusing.
    await host.cancelJob(id, job.id);
    // An id the registry never owned is the host's own refusal too.
    await assert.rejects(() => host.cancelJob(id, "job-does-not-exist"), /No such job/);
  } finally {
    await host.close();
  }
});

test("a running compaction command row is anchored to the transcript", async () => {
  const dir = await tempDir();
  const host = await openTestHost({
    dataDir: dir,
    replyDelayMs: 120,
    reply: (prompt) =>
      prompt.startsWith("<conversation>") ? "a clean summary" : "word ".repeat(17_000),
  });
  try {
    await host.submit("compress me", "compact-anchor-1");
    const taskId = await host.compact(host.rootSessionId, "focus");
    assert.match(taskId, /^[0-9]+$/);
    const rows = await host.commands(host.rootSessionId);
    const running = rows.find((row) => row.state === "running");
    assert.ok(running !== undefined, "the admission row is readable while it runs");
    // The observed bug: an unanchored row is listed above the transcript. The row now
    // names the entry it sits after, so the page has no top-of-panel placement to guess.
    assert.equal(typeof running.anchorEntryId, "string");
    await host.settled();
    await waitFor(async () =>
      (await host.commands(host.rootSessionId)).every((row) => row.state !== "running"),
    );
  } finally {
    await host.close();
  }
});

test("permission is a durable per-session document, defaulting to auto", async () => {
  const dir = await tempDir();
  const first = await openTestHost({ dataDir: dir });
  const id = await first.createSession(await firstWorkspaceId(first));
  try {
    assert.deepEqual(await first.permission(id), {
      preset: "auto",
      presets: [
        {
          key: "read-only",
          label: "Read-only",
          description:
            "Read files and list the workspace. Write, edit, shell commands and terminal control are refused.",
        },
        {
          key: "ask",
          label: "Ask",
          description:
            "Write, edit, shell commands and terminal control wait for your approval before they run.",
        },
        {
          key: "auto",
          label: "Auto",
          description: "Every installed tool runs without asking.",
        },
      ],
      source: "default",
    });
    await first.setPermission(id, "ask");
    assert.equal((await first.permission(id)).preset, "ask");
    assert.equal((await first.permission(id)).source, "session");
    const view = await viewOf(first, id);
    assert.equal(view.permission?.preset, "ask");
    // An unknown preset is refused before anything is written.
    await assert.rejects(() => first.setPermission(id, "danger"), InvalidPermissionError);
    assert.equal((await first.permission(id)).preset, "ask");
  } finally {
    await first.close();
  }

  const second = await openTestHost({ dataDir: dir });
  try {
    const stored = await second.permission(id);
    // The stored preset is the whole document, and the reopen keeps it.
    assert.equal(stored.preset, "ask");
    assert.equal(stored.source, "session");
  } finally {
    await second.close();
  }
});

test("a read-only bash refusal reaches the view as a denied row", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir("da-run-status-root-"));
  let replies = 0;
  const host = await openTestHost({
    dataDir: dir,
    workspace: root,
    reply: () => {
      replies += 1;
      if (replies === 1) {
        return fauxAssistantMessage(
          [
            fauxToolCall(
              "bash",
              { command: "echo hi", description: "say hi" },
              { id: "call-bash" },
            ),
          ],
          { stopReason: "toolUse" },
        );
      }
      return "done";
    },
  });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    await host.setPermission(id, "read-only");
    const run = host.submitSession(id, "run it", "perm-read-only-view");
    assert.equal((await run).status, "done");

    const view = await viewOf(host, id);
    const tool = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((row) => row.name === "bash");
    assert.ok(tool !== undefined, "the refused bash call is a committed tool row");
    // The refusal is a neutral stop the page names through `outcome`, not a generic error.
    assert.equal(tool.rowState, "stopped");
    assert.equal(tool.outcome, "denied");
  } finally {
    await host.close();
  }
});

test("ask gates a host run, and the approval round-trips through the session view", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir("da-run-status-root-"));
  let replies = 0;
  const host = await openTestHost({
    dataDir: dir,
    workspace: root,
    reply: () => {
      replies += 1;
      // The observation comes first; the write parks at the permission gate and only
      // reaches the file gate after the reader approves it.
      if (replies === 1) {
        return fauxAssistantMessage(
          [fauxToolCall("read", { path: "approved.txt" }, { id: "call-r" })],
          { stopReason: "toolUse" },
        );
      }
      if (replies === 2) {
        return fauxAssistantMessage(
          [fauxToolCall("write", { path: "approved.txt", content: "hi" }, { id: "call-w" })],
          { stopReason: "toolUse" },
        );
      }
      return "done";
    },
  });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    await host.setPermission(id, "ask");
    let latest: SessionView | undefined;
    const stop = await host.watchSession(id, (frame) => {
      latest = frame;
    });
    try {
      const run = host.submitSession(id, "write it", "perm-host-1");
      // Observe rejection immediately: if an assertion below fails, closing the host rejects
      // this pending waiter. That cleanup rejection must not hide the originating assertion.
      void run.catch(() => undefined);
      // Two facts land asynchronously: the approval request is in-memory and
      // re-presented, while the parked status is the durable document. A frame can
      // carry the card before the status read reflects it, so wait for both.
      await waitFor(() => latest?.approval !== undefined && latest?.runStatus === "interrupted");
      // The run parks as the waiting state the rail reads, and the card names the call.
      assert.equal(
        latest?.runStatus,
        "interrupted",
        `approval frame: ${JSON.stringify({ status: latest?.runStatus, approval: latest?.approval })}`,
      );
      assert.equal(latest?.approval?.toolName, "write");
      assert.equal(latest?.approval?.summary, "Write approved.txt");
      const requestId = latest?.approval?.id;
      assert.ok(requestId !== undefined);

      await host.approve(id, requestId);
      assert.equal((await run).status, "done");
      assert.equal(await readFile(join(root, "approved.txt"), "utf8"), "hi");
      await waitFor(() => latest?.approval === undefined);
      assert.equal(latest?.runStatus, "completed");

      // A stale card's id is refused with the host's own words, never silently dropped.
      await assert.rejects(() => host.approve(id, requestId), UnknownDecisionError);
    } finally {
      stop();
    }
  } finally {
    await host.close();
  }
});

test("a cancelled caller still settles the run's status", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, replyDelayMs: 1_000 });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    const caller = withCancel(BACKGROUND_CONTEXT);
    const run = host.submitSession(id, "navigate away", "cancel-settle-1", [], caller.context);
    await waitFor(
      async () =>
        (await host.listSessions()).find((session) => session.id === id)?.runStatus === "running",
    );
    // The caller's context is the Chord call's abort signal: cancelling it ends only
    // the wait, so the settle write must not sit behind it. The background waiter the
    // host leaves behind writes the run's real end.
    caller.cancel(new Error("caller went away"));
    await assert.rejects(run, /caller went away/);
    await waitFor(async () => {
      const row = (await host.listSessions()).find((session) => session.id === id);
      return row?.runStatus === "completed";
    });
  } finally {
    await host.close();
  }
});

test("a completed run is unread until acknowledged, and the ack is durable", async () => {
  const dir = await tempDir();
  const first = await openTestHost({ dataDir: dir, replyDelayMs: 120 });
  let id = "";
  try {
    id = await first.createSession(await firstWorkspaceId(first));
    await first.submitSession(id, "read me later", "unread-1");
    const completed = (await first.listSessions()).find((session) => session.id === id);
    // No view feed was open at settle: the rail's completed reminder is set.
    assert.equal(completed?.runStatus, "completed");
    assert.equal(completed?.completionUnread, true);
    const updatedAt = completed?.updatedAt;
    assert.equal(typeof updatedAt, "number");

    await first.acknowledgeRun(id);
    const acked = (await first.listSessions()).find((session) => session.id === id);
    // The acknowledgement is a read receipt: the outcome and its age survive it.
    assert.equal(acked?.runStatus, "completed");
    assert.equal(acked?.completionUnread, undefined);
    assert.equal(acked?.updatedAt, updatedAt);
  } finally {
    await first.close();
  }

  const second = await openTestHost({ dataDir: dir, replyDelayMs: 1_000 });
  try {
    const reopened = (await second.listSessions()).find((session) => session.id === id);
    // The read receipt is durable: a reopen keeps the cleared reminder.
    assert.equal(reopened?.runStatus, "completed");
    assert.equal(reopened?.completionUnread, undefined);

    // The next run's running write also clears it: a live session has no unseen
    // finished run, so the flag can never stick across a run it does not describe.
    const run = second.submitSession(id, "run again", "unread-2");
    await waitFor(async () => {
      const row = (await second.listSessions()).find((session) => session.id === id);
      return row?.runStatus === "running";
    });
    const running = (await second.listSessions()).find((session) => session.id === id);
    assert.equal(running?.completionUnread, undefined);
    await run;
  } finally {
    await second.close();
  }
});

test("a completed run leaves the reminder even with an open feed, and the ack clears it", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, replyDelayMs: 120 });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    // The host has no honest "the reader is watching" signal: Chord opens a Session's
    // view resource on any handle fetch, so an open feed does not mean the outcome was
    // seen. Every completed settle therefore leaves the durable reminder, and the
    // page's acknowledge-on-open is the read receipt (the named deviation from upstream's
    // client-side main-view retention).
    const stop = await host.watchSession(id, () => {});
    try {
      const run = host.submitSession(id, "watch me", "watched-1");
      await waitFor(
        async () =>
          (await host.listSessions()).find((session) => session.id === id)?.runStatus === "running",
      );
      await run;
      const row = (await host.listSessions()).find((session) => session.id === id);
      assert.equal(row?.runStatus, "completed");
      assert.equal(row?.completionUnread, true);
      // The open session acknowledges it: the reminder clears, the outcome stays.
      await host.acknowledgeRun(id);
      const acked = (await host.listSessions()).find((session) => session.id === id);
      assert.equal(acked?.runStatus, "completed");
      assert.equal(acked?.completionUnread, undefined);
    } finally {
      stop();
    }
  } finally {
    await host.close();
  }
});
