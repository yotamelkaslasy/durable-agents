import assert from "node:assert/strict";
import { test } from "node:test";
import { bindWorkspaceWire } from "./workspace.js";
import { ScheduleError } from "@durable-agents/host-schedule";

/**
 * J4 owner disposal at the archive boundary. Stop-and-archive is session disposal: the
 * binder hands the whole session to `jobs.disposeSession` (cancel as teardown, await
 * settlement, drop the records) instead of killing the roster's ids one at a time, and a
 * disposal failure is reported without un-archiving or rejecting the call.
 */

function services(
  options: {
    readonly failDispose?: boolean;
    readonly retainedCreation?: boolean;
    readonly failTerminalDispose?: boolean;
    readonly failPrune?: boolean;
    readonly failReport?: boolean;
    /** The activity snapshot's job facts: a settled-only roster lists nothing live. */
    readonly activityJobs?: readonly { id: string; label: string; status: "running" }[];
  } = {},
) {
  const disposed: string[] = [];
  const disposedOwners: string[] = [];
  const reports: unknown[] = [];
  const archived: string[] = [];
  const pruned: { sessionId: string; mode?: "archive" | "delete" }[] = [];
  const servicesValue = {
    runtime: {},
    context: {},
    storage: {
      conversationIdFor: () => undefined,
      isSessionDocumentCarrier: () => options.retainedCreation === true,
    },
    sessions: { list: async () => [], abort: async () => {} },
    workspace: {
      view: () => ({ workspaces: [], archivedSessionIds: [...archived], pinnedSessionIds: [] }),
      archiveSession: async (sessionId: string) => {
        archived.push(sessionId);
      },
    },
    view: { notifyWorkspaces() {} },
    presentation: { refreshSessions() {} },
    creations: {},
    enqueueMutation: async (run: () => Promise<unknown>) => run(),
    resolveSession: (id: string) => `conversation-${id}`,
    resolveSessionUuid: (id: string) => id,
    resolveFirstUseWorkspace: async () => ({ path: "/tmp" }),
    jobs: {
      list: () =>
        options.activityJobs ?? [{ id: "job-1", label: "sleep 30", status: "running" as const }],
      disposeSession: async (sessionId: string) => {
        disposed.push(sessionId);
        if (options.failDispose === true) throw new Error("disposal failed");
      },
    },
    terminals: {
      disposeOwner: async (owner: string) => {
        disposedOwners.push(owner);
        if (options.failTerminalDispose === true) throw new Error("terminal close failed");
      },
    },
    schedule: {
      inOperation: {
        hasPersistentState: () => options.retainedCreation === true,
        pruneSession: async (sessionId: string, mode?: "archive" | "delete") => {
          pruned.push(mode === undefined ? { sessionId } : { sessionId, mode });
          if (options.failPrune === true) throw new Error("schedule prune failed");
        },
      } satisfies Pick<
        Parameters<typeof bindWorkspaceWire>[0]["schedule"]["inOperation"],
        "pruneSession" | "hasPersistentState"
      >,
    },
    report: (error: unknown) => {
      reports.push(error);
      if (options.failReport === true) throw new Error("reporter failed");
    },
    dataDirReal: "/tmp/data",
    // The fake is deliberately shallow; a moved port fails at its member annotation, not here.
  } as unknown as Parameters<typeof bindWorkspaceWire>[0];
  return {
    surface: bindWorkspaceWire(servicesValue),
    disposed,
    disposedOwners,
    reports,
    archived,
    pruned,
  };
}

test("identity-only schedule carrier refuses deletion before stopping activity or pruning", async () => {
  const { surface, disposed, disposedOwners, pruned, archived } = services({
    retainedCreation: true,
  });
  await assert.rejects(
    () => surface.deleteSession("carrier", true),
    (error: unknown) =>
      error instanceof ScheduleError &&
      error.code === "SCHEDULE_INVALID_STATE" &&
      error.message.includes("retained creation identities"),
  );
  assert.deepEqual(disposed, []);
  assert.deepEqual(disposedOwners, []);
  assert.deepEqual(pruned, []);
  assert.deepEqual(archived, []);
});

test("stop-and-archive disposes the whole session's jobs and terminals by owner key", async () => {
  const { surface, disposed, disposedOwners, reports, archived, pruned } = services();
  await surface.archiveSession("session-1", true);
  // Jobs and terminals are keyed by the same decimal conversation id: session disposal
  // hands both registries the identical owner key.
  assert.deepEqual(disposed, ["conversation-session-1"]);
  assert.deepEqual(disposedOwners, ["conversation-session-1"]);
  assert.deepEqual(reports, []);
  assert.deepEqual(archived, ["session-1"]);
  assert.deepEqual(pruned, [{ sessionId: "session-1", mode: "archive" }]);
});

test("a settled-only roster is still disposed: the activity snapshot names only live jobs", async () => {
  const { surface, disposed, disposedOwners } = services({ activityJobs: [] });
  await surface.archiveSession("session-1", true);
  // No job family appeared in the activity read, so the old per-family branch would have
  // kept the settled records until host close. Terminals are not in the snapshot at all,
  // so their disposal is unconditional for the same reason.
  assert.deepEqual(disposed, ["conversation-session-1"]);
  assert.deepEqual(disposedOwners, ["conversation-session-1"]);
});

test("a disposal failure is reported and never fails or un-archives the call", async () => {
  const { surface, reports } = services({ failDispose: true });
  await assert.doesNotReject(() => surface.archiveSession("session-1", true));
  assert.equal(reports.length, 1);
  assert.match(String(reports[0]), /disposal failed/);
});

test("a terminal close failure is reported and never rejects the archive", async () => {
  const { surface, disposed, disposedOwners, reports } = services({ failTerminalDispose: true });
  await assert.doesNotReject(() => surface.archiveSession("session-1", true));
  // The job family still disposed; the terminal failure is the one reported.
  assert.deepEqual(disposed, ["conversation-session-1"]);
  assert.deepEqual(disposedOwners, ["conversation-session-1"]);
  assert.equal(reports.length, 1);
  assert.match(String(reports[0]), /terminal close failed/);
});

test("a schedule prune failure is reported and never fails or un-archives the call", async () => {
  const { surface, reports } = services({ failPrune: true });
  await assert.doesNotReject(() => surface.archiveSession("session-1", true));
  // The registry write stands; the scheduler's failure is the one reported.
  assert.equal(reports.length, 1);
  assert.match(String(reports[0]), /schedule prune failed/);
});

test("a throwing reporter cannot reject a durable archive or skip remaining disposal", async () => {
  const { surface, disposed, disposedOwners, reports, archived, pruned } = services({
    failPrune: true,
    failDispose: true,
    failTerminalDispose: true,
    failReport: true,
  });
  await assert.doesNotReject(() => surface.archiveSession("session-1", true));
  assert.deepEqual(archived, ["session-1"]);
  assert.deepEqual(pruned, [{ sessionId: "session-1", mode: "archive" }]);
  assert.deepEqual(disposed, ["conversation-session-1"]);
  assert.deepEqual(disposedOwners, ["conversation-session-1"]);
  assert.deepEqual(reports.map(String), [
    "Error: schedule prune failed",
    "Error: disposal failed",
    "Error: terminal close failed",
  ]);
});
