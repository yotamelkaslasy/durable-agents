import assert from "node:assert/strict";
import { test } from "node:test";
import {
  adoptWorkspaceRegistry,
  archiveSession,
  assertWorkspaceRegistryState,
  attachSession,
  createWorkspace,
  deleteWorkspace,
  findWorkspaceByPath,
  frontSessionInWorkspace,
  initialWorkspaceRegistryState,
  initializeDefaultWorkspace,
  insertSessionBefore,
  insertWorkspaceBefore,
  normalizePinnedOrder,
  pinSession,
  renameWorkspace,
  unarchiveSession,
  unpinSession,
  UnknownWorkspaceError,
  UnknownWorkspaceSessionError,
  WorkspaceArchivedSessionPinError,
  WorkspaceRegistryCorruptionError,
  WorkspaceRegistryDoc,
  WorkspaceSessionMismatchError,
  workspaceTitleFromPath,
  type WorkspaceRegistryState,
} from "./registry-doc.js";

/** A valid two-workspace registry with one session each, in its stored shape. */
function validRegistry(): WorkspaceRegistryState {
  let state = initialWorkspaceRegistryState();
  state = createWorkspace(state, { workspaceId: "w1", path: "/work/one", title: "one", now: 1 });
  state = createWorkspace(state, { workspaceId: "w2", path: "/work/two", title: "two", now: 2 });
  state = attachSession(state, { workspaceId: "w1", sessionId: "s1", path: "/work/one", now: 3 });
  state = attachSession(state, { workspaceId: "w2", sessionId: "s2", path: "/work/two", now: 4 });
  return state;
}

function corruptCopy(state: WorkspaceRegistryState): WorkspaceRegistryState {
  return structuredClone(state);
}

test("the registry is one session-scoped host-global document", () => {
  assert.equal(WorkspaceRegistryDoc.definition.kind, "da.workspaceRegistry");
  assert.equal(WorkspaceRegistryDoc.definition.version, 1);
  assert.deepEqual(WorkspaceRegistryDoc.definition.initial(), {
    initialized: false,
    order: [],
    workspaces: {},
    archivedSessionIds: [],
    pinnedSessionIds: [],
  });
  assertValidRegistryState(initialWorkspaceRegistryState());
});

test("create prepends a canonical record and is idempotent by path", () => {
  const first = createWorkspace(initialWorkspaceRegistryState(), {
    workspaceId: "a",
    path: "/one",
    title: "one",
    now: 10,
  });
  assert.equal(first.initialized, true);
  assert.deepEqual(first.order, ["a"]);
  assert.deepEqual(first.workspaces["a"], {
    workspaceId: "a",
    path: "/one",
    title: "one",
    sessionIds: [],
    createdAt: 10,
    updatedAt: 10,
  });

  const second = createWorkspace(first, {
    workspaceId: "b",
    path: "/two",
    title: "one",
    now: 11,
  });
  // Creation prepends; duplicate titles across paths are allowed.
  assert.deepEqual(second.order, ["b", "a"]);
  assert.equal(second.workspaces["b"]?.title, "one");

  // An already-owned canonical path returns the same state, never a retitling.
  const again = createWorkspace(second, {
    workspaceId: "c",
    path: "/one",
    title: "renamed",
    now: 12,
  });
  assert.equal(again, second);
  assert.equal(findWorkspaceByPath(again, "/one")?.workspaceId, "a");
  assertValidRegistryState(again);
});

test("rename replaces the stored title verbatim and refuses unknown ids", () => {
  const state = validRegistry();
  const renamed = renameWorkspace(state, { workspaceId: "w1", title: " spaced ", now: 30 });
  assert.equal(renamed.workspaces["w1"]?.title, " spaced ");
  assert.equal(renamed.workspaces["w1"]?.updatedAt, 30);
  assert.equal(renamed.workspaces["w2"]?.title, "two");
  assert.equal(
    renameWorkspace(renamed, { workspaceId: "w1", title: " spaced ", now: 31 }),
    renamed,
  );
  assert.throws(
    () => renameWorkspace(renamed, { workspaceId: "ghost", title: "x", now: 32 }),
    (error: unknown) => error instanceof UnknownWorkspaceError,
  );
});

test("delete removes the registration and order entry but keeps the default id", () => {
  const initialized = initializeDefaultWorkspace(validRegistry(), {
    workspaceId: "default",
    path: "/work/default",
    title: "default-workspace",
    now: 40,
  });
  const deleted = deleteWorkspace(initialized, "default");
  assert.equal(deleted.defaultWorkspaceId, "default");
  assert.deepEqual(deleted.order, ["w2", "w1"]);
  assert.equal(deleted.workspaces["default"], undefined);
  // The sessions it accounted for are ungrouped, not deleted from their journals.
  assert.deepEqual(deleted.workspaces["w1"]?.sessionIds, ["s1"]);
  assert.throws(
    () => deleteWorkspace(deleted, "default"),
    (error: unknown) => error instanceof UnknownWorkspaceError,
  );
  assertValidRegistryState(deleted);
});

test("insertBefore moves only the requested id; an anchorless move appends", () => {
  let state = initialWorkspaceRegistryState();
  for (const [workspaceId, path] of [
    ["a", "/a"],
    ["b", "/b"],
    ["c", "/c"],
  ] as const) {
    state = createWorkspace(state, { workspaceId, path, title: workspaceId, now: 1 });
  }
  assert.deepEqual(state.order, ["c", "b", "a"]);

  const moved = insertWorkspaceBefore(state, { workspaceId: "a", beforeWorkspaceId: "c" });
  assert.deepEqual(moved.order, ["a", "c", "b"]);
  const appended = insertWorkspaceBefore(moved, { workspaceId: "a" });
  assert.deepEqual(appended.order, ["c", "b", "a"]);
  assert.equal(
    insertWorkspaceBefore(appended, { workspaceId: "a", beforeWorkspaceId: "a" }),
    appended,
  );
  assert.throws(
    () => insertWorkspaceBefore(appended, { workspaceId: "ghost" }),
    (error: unknown) => error instanceof UnknownWorkspaceError,
  );
  assert.throws(
    () => insertWorkspaceBefore(appended, { workspaceId: "a", beforeWorkspaceId: "ghost" }),
    (error: unknown) => error instanceof UnknownWorkspaceError,
  );
});

test("insertSessionBefore reorders one accounted member and refuses others", () => {
  let state = validRegistry();
  state = attachSession(state, { workspaceId: "w1", sessionId: "s2", path: "/work/one", now: 5 });
  state = attachSession(state, { workspaceId: "w1", sessionId: "s3", path: "/work/one", now: 6 });
  assert.deepEqual(state.workspaces["w1"]?.sessionIds, ["s1", "s2", "s3"]);

  const moved = insertSessionBefore(state, {
    workspaceId: "w1",
    sessionId: "s3",
    beforeSessionId: "s1",
    now: 7,
  });
  assert.deepEqual(moved.workspaces["w1"]?.sessionIds, ["s3", "s1", "s2"]);
  const appended = insertSessionBefore(moved, { workspaceId: "w1", sessionId: "s3", now: 8 });
  assert.deepEqual(appended.workspaces["w1"]?.sessionIds, ["s1", "s2", "s3"]);
  assert.equal(
    insertSessionBefore(appended, {
      workspaceId: "w1",
      sessionId: "s3",
      beforeSessionId: "s3",
      now: 9,
    }),
    appended,
  );
  assert.throws(
    () => insertSessionBefore(appended, { workspaceId: "w1", sessionId: "ghost", now: 10 }),
    (error: unknown) => error instanceof UnknownWorkspaceSessionError,
  );
  assert.throws(
    () =>
      insertSessionBefore(appended, {
        workspaceId: "w1",
        sessionId: "s1",
        beforeSessionId: "ghost",
        now: 10,
      }),
    (error: unknown) => error instanceof UnknownWorkspaceSessionError,
  );
  assert.throws(
    () => insertSessionBefore(appended, { workspaceId: "ghost", sessionId: "s1", now: 10 }),
    (error: unknown) => error instanceof UnknownWorkspaceError,
  );
});

test("attach validates the canonical cwd against the record path", () => {
  const state = initialWorkspaceRegistryState();
  const created = createWorkspace(state, {
    workspaceId: "w1",
    path: "/work/one",
    title: "one",
    now: 1,
  });
  const attached = attachSession(created, {
    workspaceId: "w1",
    sessionId: "s1",
    path: "/work/one",
    now: 2,
  });
  assert.deepEqual(attached.workspaces["w1"]?.sessionIds, ["s1"]);
  // A session already accounted resolves without a write.
  assert.equal(
    attachSession(attached, { workspaceId: "w1", sessionId: "s1", path: "/work/one", now: 3 }),
    attached,
  );
  assert.throws(
    () =>
      attachSession(attached, { workspaceId: "w1", sessionId: "s2", path: "/work/two", now: 4 }),
    (error: unknown) => error instanceof WorkspaceSessionMismatchError,
  );
  assert.throws(
    () =>
      attachSession(attached, { workspaceId: "ghost", sessionId: "s2", path: "/work/one", now: 4 }),
    (error: unknown) => error instanceof UnknownWorkspaceError,
  );
});

test("archive is a display set that drops a pin in the same state change", () => {
  let state = validRegistry();
  state = pinSession(state, "s1");
  state = pinSession(state, "s2");
  assert.deepEqual(state.pinnedSessionIds, ["s2", "s1"]);

  const archived = archiveSession(state, "s1");
  assert.deepEqual(archived.archivedSessionIds, ["s1"]);
  assert.deepEqual(archived.pinnedSessionIds, ["s2"]);
  // The accounting slot never moved: unarchive restores the recorded position.
  assert.deepEqual(archived.workspaces["w1"]?.sessionIds, ["s1"]);
  assert.equal(archiveSession(archived, "s1"), archived);

  const restored = unarchiveSession(archived, "s1");
  assert.deepEqual(restored.archivedSessionIds, []);
  assert.deepEqual(restored.workspaces["w1"]?.sessionIds, ["s1"]);
  assert.equal(unarchiveSession(restored, "s1"), restored);
  assertValidRegistryState(restored);

  const archivedAgain = archiveSession(restored, "s1");
  assert.deepEqual(archivedAgain.archivedSessionIds, ["s1"]);
  assert.throws(
    () => pinSession(archivedAgain, "s1"),
    (error: unknown) => error instanceof WorkspaceArchivedSessionPinError,
  );
});

test("pin prepends, is idempotent, and unpin removes", () => {
  let state = validRegistry();
  state = pinSession(state, "s1");
  state = pinSession(state, "s2");
  assert.deepEqual(state.pinnedSessionIds, ["s2", "s1"]);
  assert.equal(pinSession(state, "s2"), state);

  const unpinned = unpinSession(state, "s1");
  assert.deepEqual(unpinned.pinnedSessionIds, ["s2"]);
  assert.equal(unpinSession(unpinned, "s1"), unpinned);
  assertValidRegistryState(unpinned);
});

test("normalization makes pinned ids a membership prefix without changing their order", () => {
  let state = validRegistry();
  // A pre-phase-2/legacy shape: pinned ids behind an unpinned one in w1.
  state = attachSession(state, { workspaceId: "w1", sessionId: "s2x", path: "/work/one", now: 5 });
  state = attachSession(state, { workspaceId: "w1", sessionId: "s3", path: "/work/one", now: 6 });
  state = pinSession(state, "s2x");
  state = pinSession(state, "s3");
  // w1 membership: ["s1", "s2x", "s3"]; pinned (legacy shape forced below).
  const legacy: WorkspaceRegistryState = {
    ...state,
    pinnedSessionIds: ["s3", "s2x"],
    workspaces: {
      ...state.workspaces,
      w1: { ...state.workspaces["w1"]!, sessionIds: ["s1", "s2x", "s3"] },
    },
  };
  const normalized = normalizePinnedOrder(legacy, 9);
  assert.deepEqual(normalized.workspaces["w1"]?.sessionIds, ["s2x", "s3", "s1"]);
  assert.equal(normalized.workspaces["w1"]?.updatedAt, 9);
  // Already normalized: same value.
  assert.equal(normalizePinnedOrder(normalized, 10), normalized);
  assertValidRegistryState(normalized);
});

test("fronting a session moves it to the head of its workspace membership", () => {
  let state = validRegistry();
  state = attachSession(state, { workspaceId: "w1", sessionId: "s2x", path: "/work/one", now: 5 });
  state = attachSession(state, { workspaceId: "w1", sessionId: "s3", path: "/work/one", now: 6 });
  assert.deepEqual(state.workspaces["w1"]?.sessionIds, ["s1", "s2x", "s3"]);

  const fronted = frontSessionInWorkspace(state, "s3", 7);
  assert.deepEqual(fronted.workspaces["w1"]?.sessionIds, ["s3", "s1", "s2x"]);
  assert.equal(fronted.workspaces["w1"]?.updatedAt, 7);
  // Already first, a stray session, and an unknown id are all no-ops.
  assert.equal(frontSessionInWorkspace(fronted, "s3", 8), fronted);
  assert.equal(frontSessionInWorkspace(fronted, "ghost", 8), fronted);
  assertValidRegistryState(fronted);
});

test("initializeDefault records the retained first-use id", () => {
  const state = initializeDefaultWorkspace(initialWorkspaceRegistryState(), {
    workspaceId: "default",
    path: "/work/default-workspace",
    title: "default-workspace",
    now: 50,
  });
  assert.equal(state.initialized, true);
  assert.equal(state.defaultWorkspaceId, "default");
  assert.deepEqual(state.order, ["default"]);
  assert.equal(state.workspaces["default"]?.title, "default-workspace");
  // A second first-use initialization is a no-op on the same state.
  assert.equal(
    initializeDefaultWorkspace(state, {
      workspaceId: "other",
      path: "/work/other",
      title: "other",
      now: 51,
    }),
    state,
  );
});

test("workspaceTitleFromPath uses the final path segment", () => {
  assert.equal(workspaceTitleFromPath("/home/reader/project"), "project");
  assert.equal(workspaceTitleFromPath("/home/reader/project/"), "project");
  assert.equal(workspaceTitleFromPath("/"), "/");
});

test("invariant validation rejects every corruption class", () => {
  const check = (mutate: (state: WorkspaceRegistryState) => void) => {
    const state = corruptCopy(validRegistry());
    mutate(state);
    assert.throws(
      () => assertWorkspaceRegistryState(state),
      (error: unknown) => error instanceof WorkspaceRegistryCorruptionError,
    );
  };

  check((state) => {
    state.order = ["w2", "w1", "ghost"];
  });
  check((state) => {
    delete state.workspaces["w1"];
  });
  check((state) => {
    state.order = ["w1", "w2", "w2"];
  });
  check((state) => {
    state.workspaces["ghost"] = structuredClone(state.workspaces["w1"]!);
    state.workspaces["ghost"]!.workspaceId = "ghost";
  });
  check((state) => {
    state.workspaces["w2"]!.path = "/work/one";
  });
  check((state) => {
    state.workspaces["w2"]!.sessionIds = ["s1"];
  });
  check((state) => {
    state.archivedSessionIds = ["s1", "s1"];
  });
  check((state) => {
    state.pinnedSessionIds = ["s1", "s1"];
  });
  check((state) => {
    state.archivedSessionIds = ["s1"];
    state.pinnedSessionIds = ["s1"];
  });
  check((state) => {
    state.workspaces["w1"]!.path = "relative/path";
  });
  check((state) => {
    state.initialized = "yes" as unknown as boolean;
  });
});

test("adoption groups canonical session facts in creation order", () => {
  let nextId = 0;
  const state = adoptWorkspaceRegistry(
    [
      { sessionId: "s-sub", cwd: "/work/a", origin: "subagent", createdAt: 4 },
      { sessionId: "s-nocwd", createdAt: 5, archived: true },
      { sessionId: "s-b", cwd: "/work/a", createdAt: 3 },
      { sessionId: "s-root", cwd: "/work/root", createdAt: 1 },
      { sessionId: "s-a", cwd: "/work/a", createdAt: 2, archived: true },
      { sessionId: "s-missing", createdAt: 6 },
    ],
    { now: 100, newWorkspaceId: () => `ws-${++nextId}` },
  );

  assert.equal(state.initialized, true);
  assert.equal(state.defaultWorkspaceId, undefined);
  assert.deepEqual(state.pinnedSessionIds, []);
  // First appearance in creation order: the root's directory then the shared one.
  assert.deepEqual(state.order, ["ws-1", "ws-2"]);
  assert.equal(state.workspaces["ws-1"]?.path, "/work/root");
  assert.equal(state.workspaces["ws-1"]?.title, "root");
  assert.deepEqual(state.workspaces["ws-1"]?.sessionIds, ["s-root"]);
  assert.equal(state.workspaces["ws-2"]?.path, "/work/a");
  assert.deepEqual(state.workspaces["ws-2"]?.sessionIds, ["s-a", "s-b"]);
  // Archived flags are imported for every session, including ungrouped ones.
  assert.deepEqual(state.archivedSessionIds, ["s-a", "s-nocwd"]);
  assertValidRegistryState(state);

  const empty = adoptWorkspaceRegistry([], { now: 1, newWorkspaceId: () => "never" });
  assert.deepEqual(empty, {
    initialized: true,
    order: [],
    workspaces: {},
    archivedSessionIds: [],
    pinnedSessionIds: [],
  });
});

function assertValidRegistryState(state: WorkspaceRegistryState): void {
  assert.doesNotThrow(() => assertWorkspaceRegistryState(state));
}
