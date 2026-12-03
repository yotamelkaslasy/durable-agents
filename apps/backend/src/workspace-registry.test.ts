import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, test } from "node:test";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import type { ConversationId, StorageWrite } from "@earendil-works/pi-durable";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { openSessionStorage, sessionStorageConfig } from "@durable-agents/host-storage";
import { UnknownWorkspaceError, WorkspaceActiveSessionError } from "@durable-agents/host-workspace";
import { firstWorkspaceId, openTestHost } from "./testing/test-host.js";

/**
 * The real-host acceptance for the durable Workspace registry: first use and replay,
 * refusal of a pre-registry journal store, open-time reconcile, the
 * host-layer verbs, and the registry-backed archive set. No registry fact is mocked:
 * every assertion reads the document the host wrote or the state the host serves.
 */

const dirs: string[] = [];
const context = {} as never;

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix = "durable-agents-registry-"): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

function conversation(id: number): StorageWrite {
  return { type: "conversation", value: { id: id as ConversationId } };
}

test("a fresh store creates the first-use default workspace and replays it on reopen", async () => {
  const dataDir = await tempDir();
  const documents = await tempDir("durable-agents-documents-");
  const expected = join(documents, "durable-agents", "default-workspace");

  const first = await openTestHost({ dataDir, documentsDirectory: documents });
  let workspaceId: string;
  let createdAt: number;
  try {
    const state = await first.listWorkspaces();
    assert.equal(state.workspaces.length, 1);
    const [row] = state.workspaces;
    assert.ok(row !== undefined);
    workspaceId = row.workspaceId;
    createdAt = row.createdAt;
    assert.equal(row.path, expected);
    assert.equal(row.title, "default-workspace");
    assert.deepEqual(row.sessionIds, [first.rootSessionId]);
    assert.deepEqual(state.archivedSessionIds, []);
    assert.deepEqual(state.pinnedSessionIds, []);
    // The host names its home so the rail can abbreviate a Workspace path for display.
    assert.equal(state.home, homedir());
    // The directory exists and is the root session's fixed cwd.
    assert.equal((await stat(expected)).isDirectory(), true);
    assert.deepEqual((await first.snapshot()).workspace, { path: expected });
  } finally {
    await first.close();
  }

  // A reopen replays the same row: no first-use record is created twice.
  const second = await openTestHost({ dataDir, documentsDirectory: documents });
  try {
    const state = await second.listWorkspaces();
    assert.equal(state.workspaces.length, 1);
    assert.equal(state.workspaces[0]?.workspaceId, workspaceId);
    assert.equal(state.workspaces[0]?.createdAt, createdAt);
    assert.deepEqual(state.workspaces[0]?.sessionIds, [second.rootSessionId]);
    assert.deepEqual((await second.snapshot()).workspace, { path: expected });
  } finally {
    await second.close();
  }
});

test("a pre-registry journal store is refused instead of migrated", async () => {
  const dataDir = await tempDir();
  const cwd = await tempDir("durable-agents-pre-registry-");

  // A store written by the host before the registry existed: headers, no
  // `da.workspaceRegistry`. The host no longer invents rows or archive state for it.
  const storage = await openSessionStorage(sessionStorageConfig(dataDir), context);
  storage.registerConversation(1, { cwd });
  await commitWrites(storage, [conversation(1)], context);
  await storage.close(context);

  await assert.rejects(
    () => openTestHost({ dataDir }),
    (error: unknown) =>
      error instanceof Error &&
      error.message.includes("no Workspace registry document") &&
      error.message.includes(dataDir),
    "a pre-registry store fails host open, naming the directory",
  );
});

test("a top-level session missing from an opened registry is reconciled by its cwd", async () => {
  const dataDir = await tempDir();
  const documents = await tempDir("durable-agents-reconcile-documents-");
  const first = await openTestHost({ dataDir, documentsDirectory: documents });
  let workspacePath: string;
  try {
    const [row] = (await first.listWorkspaces()).workspaces;
    assert.ok(row !== undefined);
    workspacePath = row.path;
  } finally {
    await first.close();
  }

  // The crash window: a session commit landed after the session-create commit but its
  // registry attach never ran. The next open must repair the membership from the
  // replayed header's cwd.
  const storage = await openSessionStorage(sessionStorageConfig(dataDir), context);
  const conversation = (await storage.mintId()) as ConversationId;
  const sessionId = storage.registerConversation(conversation, { cwd: workspacePath });
  await commitWrites(storage, [{ type: "conversation", value: { id: conversation } }], context);
  await storage.close(context);

  const reopened = await openTestHost({ dataDir, documentsDirectory: documents });
  try {
    const state = await reopened.listWorkspaces();
    assert.equal(state.workspaces.length, 1);
    assert.deepEqual(state.workspaces[0]?.sessionIds, [reopened.rootSessionId, sessionId]);
  } finally {
    await reopened.close();
  }
});

test("the host verbs register, order, rename, delete and reorder sessions", async () => {
  const dataDir = await tempDir();
  const documents = await tempDir("durable-agents-verbs-documents-");
  const pathA = await tempDir("durable-agents-verbs-a-");
  const host = await openTestHost({ dataDir, documentsDirectory: documents });
  try {
    const defaultId = await firstWorkspaceId(host);
    const created = await host.createWorkspace(pathA);
    assert.equal(created.created, true);
    assert.equal(created.workspace.path, pathA);
    assert.equal(created.workspace.title, basename(pathA));
    // Idempotent by canonical path: no duplicate, no retitle.
    const again = await host.createWorkspace(pathA);
    assert.equal(again.created, false);
    assert.equal(again.workspace.workspaceId, created.workspace.workspaceId);
    // A new registration is prepended to the order.
    assert.deepEqual(
      (await host.listWorkspaces()).workspaces.map((row) => row.workspaceId),
      [created.workspace.workspaceId, defaultId],
    );

    // Rename: trimmed, stored verbatim, unique across rows.
    const renamed = await host.renameWorkspace(created.workspace.workspaceId, "  Project A  ");
    assert.equal(renamed.title, "Project A");
    await assert.rejects(
      () => host.renameWorkspace(created.workspace.workspaceId, "   "),
      /Workspace title is empty/,
    );
    await assert.rejects(
      () => host.renameWorkspace(created.workspace.workspaceId, "default-workspace"),
      /already exists/,
    );

    // Order: DOM insertBefore; an omitted anchor appends.
    assert.deepEqual(await host.moveWorkspace(defaultId, created.workspace.workspaceId), [
      defaultId,
      created.workspace.workspaceId,
    ]);
    assert.deepEqual(await host.moveWorkspace(defaultId), [
      created.workspace.workspaceId,
      defaultId,
    ]);

    // Session membership and session order inside the row.
    const firstSession = await host.createSession(defaultId);
    const secondSession = await host.createSession(defaultId);
    assert.deepEqual((await host.listWorkspaces()).workspaces[1]?.sessionIds, [
      host.rootSessionId,
      firstSession,
      secondSession,
    ]);
    const moved = await host.moveSessionInWorkspace(defaultId, secondSession, host.rootSessionId);
    assert.deepEqual(moved.sessionIds, [secondSession, host.rootSessionId, firstSession]);

    // Pinning fronts the session in its workspace membership, so the pinned block leads
    // the group; unpinning leaves the membership where the pin put it.
    assert.deepEqual(await host.pinSession(firstSession), [firstSession]);
    assert.deepEqual((await host.listWorkspaces()).workspaces[1]?.sessionIds, [
      firstSession,
      secondSession,
      host.rootSessionId,
    ]);
    assert.deepEqual(await host.unpinSession(firstSession), []);
    assert.deepEqual((await host.listWorkspaces()).workspaces[1]?.sessionIds, [
      firstSession,
      secondSession,
      host.rootSessionId,
    ]);

    // Archive/pin sets: registry-owned, reflected in the session list, disjoint.
    assert.deepEqual(await host.sessionActivity(firstSession), []);
    await host.archiveSession(firstSession);
    assert.equal((await host.listWorkspaces()).archivedSessionIds.includes(firstSession), true);
    assert.equal(
      (await host.listSessions()).find((session) => session.id === firstSession)?.archived,
      true,
    );
    await host.unarchiveSession(firstSession);
    assert.equal((await host.listWorkspaces()).archivedSessionIds.includes(firstSession), false);

    // An unknown row or session is the host's own refusal, before any write.
    await assert.rejects(() => host.createSession("no-such-workspace"), UnknownWorkspaceError);
    await assert.rejects(() => host.deleteWorkspace("no-such-workspace"), UnknownWorkspaceError);
    await assert.rejects(() => host.sessionActivity("session-ghost"), /unknown session/);
    await assert.rejects(() => host.pinSession("session-ghost"), /unknown session/);
    await assert.rejects(() => host.archiveSession("session-ghost"), /unknown session/);
  } finally {
    await host.close();
  }
});

test("deleting the default workspace keeps its id and is not recreated on reopen", async () => {
  const dataDir = await tempDir();
  const documents = await tempDir("durable-agents-delete-documents-");
  const first = await openTestHost({ dataDir, documentsDirectory: documents });
  let defaultId: string;
  let otherId: string;
  try {
    defaultId = await firstWorkspaceId(first);
    otherId = (await first.createWorkspace(await tempDir("durable-agents-delete-other-"))).workspace
      .workspaceId;
    await first.deleteWorkspace(defaultId);
    const state = await first.listWorkspaces();
    assert.deepEqual(
      state.workspaces.map((row) => row.workspaceId),
      [otherId],
    );
    // The document exists, so first use never runs again even with no default row.
    assert.equal(await first.initializeDefaultWorkspace(), undefined);
  } finally {
    await first.close();
  }

  const reopened = await openTestHost({ dataDir, documentsDirectory: documents });
  try {
    // The default id was retained: no first-use row was re-created.
    assert.deepEqual(
      (await reopened.listWorkspaces()).workspaces.map((row) => row.workspaceId),
      [otherId],
    );
    assert.equal(await reopened.initializeDefaultWorkspace(), undefined);
  } finally {
    await reopened.close();
  }
});

test("archiving a running session is refused with its activity, then stops it on request", async () => {
  const dataDir = await tempDir();
  const documents = await tempDir("durable-agents-activity-documents-");
  const host = await openTestHost({ dataDir, documentsDirectory: documents, replyDelayMs: 60_000 });
  try {
    const workspaceId = await firstWorkspaceId(host);
    const id = await host.createSession(workspaceId);
    const pending = host.submitSession(id, "hello", "activity-run-1");
    await waitUntil("the running turn", async () => {
      const summary = (await host.listSessions()).find((session) => session.id === id);
      return summary?.runStatus === "running";
    });

    // The turn is the only family, and it refuses the archive before any write.
    assert.deepEqual(await host.sessionActivity(id), [{ kind: "turn" }]);
    await assert.rejects(
      () => host.archiveSession(id),
      (error: unknown) => error instanceof WorkspaceActiveSessionError,
    );
    assert.equal((await host.listWorkspaces()).archivedSessionIds.includes(id), false);

    // The stop-and-archive path writes the archive first, then aborts the turn.
    await host.archiveSession(id, true);
    assert.equal((await host.listWorkspaces()).archivedSessionIds.includes(id), true);
    const settled = await pending;
    assert.equal(settled.status, "unanswered");
    assert.equal(settled.reason, "aborted");
    await waitUntil("the aborted status", async () => {
      const summary = (await host.listSessions()).find((session) => session.id === id);
      return summary?.runStatus === "aborted";
    });
    assert.deepEqual(await host.sessionActivity(id), []);
  } finally {
    await host.close();
  }
});

test("an unsettled background job is named as activity and killed by stop-and-archive", async () => {
  const dataDir = await tempDir();
  const documents = await tempDir("durable-agents-job-documents-");
  let turn = 0;
  const host = await openTestHost({
    dataDir,
    documentsDirectory: documents,
    reply: () => {
      turn += 1;
      return turn === 1
        ? fauxAssistantMessage(
            [
              fauxToolCall(
                "bash",
                {
                  command: "sleep 30",
                  run_in_background: true,
                  description: "sleep in background",
                },
                { id: "bash-1" },
              ),
            ],
            { stopReason: "toolUse" },
          )
        : "started";
    },
  });
  try {
    const workspaceId = await firstWorkspaceId(host);
    const id = await host.createSession(workspaceId);
    await host.submitSession(id, "start a background command", "job-activity-1");
    await waitUntil("the running job", async () =>
      (await host.sessionActivity(id)).some((entry) => entry.kind === "job"),
    );
    const activity = await host.sessionActivity(id);
    const jobFamily = activity.find((entry) => entry.kind === "job");
    assert.ok(jobFamily !== undefined);
    assert.equal(jobFamily.items?.length, 1);
    // The model's required description is the label; the command is only a fallback.
    assert.equal(jobFamily.items?.[0]?.label, "sleep in background");
    await assert.rejects(
      () => host.archiveSession(id),
      (error: unknown) => error instanceof WorkspaceActiveSessionError,
    );

    await host.archiveSession(id, true);
    assert.equal((await host.listWorkspaces()).archivedSessionIds.includes(id), true);
    await waitUntil("the killed job", async () =>
      (await host.sessionActivity(id)).every((entry) => entry.kind !== "job"),
    );
  } finally {
    await host.close();
  }
});

/** Poll until a fact the host serves says the run moved; the host owns the timing. */
async function waitUntil(label: string, ready: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

test("archiving an already-archived session is a no-op, even while it runs", async () => {
  const dataDir = await tempDir();
  const documents = await tempDir("durable-agents-noop-documents-");
  const host = await openTestHost({ dataDir, documentsDirectory: documents, replyDelayMs: 60_000 });
  try {
    const workspaceId = await firstWorkspaceId(host);
    const id = await host.createSession(workspaceId);
    await host.archiveSession(id);
    // No wake gate here: the API still accepts a run in an archived session.
    const pending = host.submitSession(id, "hello", "archived-noop-1");
    await waitUntil("the running turn", async () => {
      const summary = (await host.listSessions()).find((session) => session.id === id);
      return summary?.runStatus === "running";
    });

    // The reference's no-op: no activity read, no refusal, no stop, no write.
    await host.archiveSession(id);
    await host.archiveSession(id, true);
    const summary = (await host.listSessions()).find((session) => session.id === id);
    assert.equal(summary?.archived, true);
    assert.equal(summary?.runStatus, "running");

    await host.abort(id);
    const settled = await pending;
    assert.equal(settled.status, "unanswered");
  } finally {
    await host.close();
  }
});

test("a pinned session reattached after delete-and-recreate keeps the pinned prefix", async () => {
  const dataDir = await tempDir();
  const documents = await tempDir("durable-agents-prefix-documents-");
  const workspacePath = await tempDir("durable-agents-prefix-workspace-");
  const first = await openTestHost({ dataDir, documentsDirectory: documents });
  let a: string;
  let b: string;
  try {
    const row = await first.createWorkspace(workspacePath);
    a = await first.createSession(row.workspace.workspaceId);
    b = await first.createSession(row.workspace.workspaceId);
    await first.pinSession(a);
    await first.pinSession(b);
    assert.deepEqual(
      (await first.listWorkspaces()).workspaces.find(
        (entry) => entry.workspaceId === row.workspace.workspaceId,
      )?.sessionIds,
      [b, a],
    );
    // Deleting the row keeps the pin set; re-creating the same path starts an empty row.
    await first.deleteWorkspace(row.workspace.workspaceId);
    const again = await first.createWorkspace(workspacePath);
    assert.deepEqual(again.workspace.sessionIds, []);
  } finally {
    await first.close();
  }

  const reopened = await openTestHost({ dataDir, documentsDirectory: documents });
  try {
    const state = await reopened.listWorkspaces();
    const row = state.workspaces.find((entry) => entry.path === workspacePath);
    assert.ok(row !== undefined);
    // The open reconcile attaches in header order; normalization keeps pinned ids first,
    // so the durable order is the order the rail displays. The repair does not invent
    // pin-recency order among pinned rows: their durable membership order wins.
    assert.deepEqual(row.sessionIds, [a, b]);
    assert.deepEqual(state.pinnedSessionIds, [b, a]);
  } finally {
    await reopened.close();
  }
});
