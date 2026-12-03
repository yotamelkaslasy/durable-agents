import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  createSession,
  MemoryStorage,
  type CommitResult,
  type Seq,
  type Session,
  type StorageWrite,
} from "@earendil-works/pi-durable";
import { NOOP_TELEMETRY_CONTEXT } from "@earendil-works/pi-telemetry";
import { DEFAULT_WORKSPACE_CONTAINER, DEFAULT_WORKSPACE_TITLE, INSIDE_DATA_DIR } from "./index.js";
import {
  UnknownWorkspaceError,
  WorkspaceArchivedSessionPinError,
  WorkspaceRegistryCorruptionError,
  WorkspaceRegistryDoc,
  WorkspaceSessionMismatchError,
} from "./registry-doc.js";
import {
  HostWorkspaceRegistry,
  WorkspaceRegistryNotOpenError,
  type WorkspaceRegistryContext,
} from "./registry.js";
import { WorkspacePathError } from "./workspace.js";

/**
 * The invocation context every pi-durable read and commit takes. This package does
 * not depend on Chord, so the test builds the structural context itself.
 */
const CONTEXT: WorkspaceRegistryContext = {
  abortSignal: undefined,
  telemetry: NOOP_TELEMETRY_CONTEXT,
  value: () => undefined,
  toString: () => "workspace-registry-test",
};

/**
 * A storage that records each commit's writes, so "one commit per mutation" is
 * asserted. A session commit is one batch in 1.5.0's batched `commit()`; the recording
 * flattens the batches so a test counts the writes of one mutation.
 */
class CountingStorage extends MemoryStorage {
  readonly commits: (readonly StorageWrite[])[] = [];

  override async commit(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    context: WorkspaceRegistryContext,
  ): Promise<CommitResult> {
    for (const batch of batches) this.commits.push(batch);
    return super.commit(batches, receive, context);
  }
}

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix = "durable-agents-registry-"): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

interface OpenRegistry {
  readonly registry: HostWorkspaceRegistry;
  readonly session: Session;
  readonly storage: CountingStorage;
}

async function openRegistry(storage = new CountingStorage()): Promise<OpenRegistry> {
  const session = createSession(storage);
  const registry = new HostWorkspaceRegistry({ harness: session, context: CONTEXT });
  await registry.open();
  return { registry, session, storage };
}

function documentWrites(storage: CountingStorage, index: number): readonly StorageWrite[] {
  const writes = storage.commits[index];
  if (writes === undefined) {
    throw new assert.AssertionError({ message: `commit ${index} is missing` });
  }
  return writes;
}

test("open reads without creating and a registry document is absent until the first write", async () => {
  const { registry, session } = await openRegistry();
  assert.deepEqual(registry.list(), []);
  assert.deepEqual(registry.view(), {
    workspaces: [],
    archivedSessionIds: [],
    pinnedSessionIds: [],
  });
  assert.equal(await session.snapshot(WorkspaceRegistryDoc, CONTEXT), undefined);
});

test("create canonicalizes a directory and commits the whole document once", async () => {
  const root = await tempDir();
  const project = join(root, "project");
  await mkdir(project);
  const { registry, session, storage } = await openRegistry();

  const created = await registry.create(project);
  assert.equal(created.path, project);
  assert.equal(created.title, "project");
  assert.deepEqual(created.sessionIds, []);
  assertValue(registry.list(), [created]);

  assert.equal(storage.commits.length, 1);
  assert.equal(documentWrites(storage, 0).length, 1);
  assert.equal(documentWrites(storage, 0)[0]?.type, "document.create");
  assert.notEqual(await session.snapshot(WorkspaceRegistryDoc, CONTEXT), undefined);

  // A second create for the same canonical path is the same record and no write.
  const again = await registry.create(project);
  assert.equal(again.workspaceId, created.workspaceId);
  assert.equal(registry.list().length, 1);
  assert.equal(storage.commits.length, 1);
});

test("create refuses paths in the reference's words and the host data directory", async () => {
  const root = await tempDir();
  const file = join(root, "file.txt");
  await writeFile(file, "x", "utf8");
  const data = join(root, "data");
  await mkdir(join(data, "artifacts"), { recursive: true });
  const project = join(root, "project");
  await mkdir(project);
  const { registry } = await openRegistry();

  await assert.rejects(
    () => registry.create("relative/path"),
    (error: unknown) =>
      error instanceof WorkspacePathError && error.message === "Workspace path must be absolute",
  );
  await assert.rejects(
    () => registry.create(join(root, "missing")),
    (error: unknown) =>
      error instanceof WorkspacePathError && error.message === "Workspace path does not exist",
  );
  await assert.rejects(
    () => registry.create(file),
    (error: unknown) =>
      error instanceof WorkspacePathError && error.message === "Workspace path must be a directory",
  );
  await assert.rejects(
    () => registry.create(data, { denyInside: data }),
    (error: unknown) => error instanceof WorkspacePathError && error.message === INSIDE_DATA_DIR,
  );
  assert.equal((await registry.create(project)).path, project);
});

test("a created registry is read back from the store by a fresh provider", async () => {
  const root = await tempDir();
  const project = join(root, "project");
  await mkdir(project);
  const storage = new CountingStorage();
  const first = await openRegistry(storage);
  const created = await first.registry.create(project);

  const second = await openRegistry(storage);
  assertValue(second.registry.list(), [created]);
});

test("the first-use default creates its directory once and is never recreated", async () => {
  const root = await tempDir();
  const target = join(root, DEFAULT_WORKSPACE_CONTAINER, DEFAULT_WORKSPACE_TITLE);
  const { registry, storage } = await openRegistry();
  assert.equal(registry.hasDocument(), false);

  const created = await registry.initializeDefault(() => target);
  if (created === undefined) {
    throw new assert.AssertionError({ message: "the default workspace was not created" });
  }
  assert.equal(created.path, target);
  assert.equal(created.title, DEFAULT_WORKSPACE_TITLE);
  assert.deepEqual(created.sessionIds, []);
  assert.equal((await stat(target)).isDirectory(), true);
  assertValue(registry.list(), [created]);
  assert.equal(storage.commits.length, 1);
  assert.equal(registry.hasDocument(), true);

  // Second use does not resolve a directory and returns the existing record.
  const again = await registry.initializeDefault(() => {
    throw new Error("the resolver must not run once the default exists");
  });
  assert.deepEqual(again, created);
  assert.equal(storage.commits.length, 1);

  // Deleting the default retains the id: no later automatic creation.
  await registry.delete(created.workspaceId);
  assert.deepEqual(registry.list(), []);
  const afterDelete = await registry.initializeDefault(() => {
    throw new Error("the resolver must not run after the default was deleted");
  });
  assert.equal(afterDelete, undefined);
  assert.equal(storage.commits.length, 2);
});

test("hasDocument tracks the registry document across open, write and adoption", async () => {
  const root = await tempDir();
  const project = join(root, "project");
  await mkdir(project);
  const storage = new CountingStorage();
  const { registry } = await openRegistry(storage);
  assert.equal(registry.hasDocument(), false);
  await registry.create(project);
  assert.equal(registry.hasDocument(), true);

  const reopened = await openRegistry(storage);
  assert.equal(reopened.registry.hasDocument(), true);

  // Adoption writes the initialized marker even when no fact yields a row, so the
  // document exists afterwards and a later first-use call must not run.
  const adopting = await openRegistry();
  assert.equal(adopting.registry.hasDocument(), false);
  await adopting.registry.adopt([]);
  assert.equal(adopting.registry.hasDocument(), true);
  assert.equal(adopting.storage.commits.length, 1);
});

test("initializeDefault refuses an existing empty registry document", async () => {
  // A present but never-initialized document: an existing registry, not a fresh store.
  const storage = new CountingStorage();
  const session = createSession(storage);
  await session.commit(async (tx) => {
    await tx.doc(WorkspaceRegistryDoc);
  }, CONTEXT);
  assert.notEqual(await session.snapshot(WorkspaceRegistryDoc, CONTEXT), undefined);
  const registry = new HostWorkspaceRegistry({ harness: session, context: CONTEXT });
  await registry.open();
  assert.equal(registry.hasDocument(), true);
  assert.deepEqual(registry.list(), []);
  const commits = storage.commits.length;
  assert.equal(
    await registry.initializeDefault(() => {
      throw new Error("the resolver must not run on an existing registry document");
    }),
    undefined,
  );
  assert.equal(storage.commits.length, commits);

  // The user-deleted-everything case: a written registry with no rows and no
  // default id is still an existing registry, never a fresh store.
  const root = await tempDir();
  const project = join(root, "project");
  await mkdir(project);
  const deleted = await openRegistry();
  const workspace = await deleted.registry.create(project);
  await deleted.registry.delete(workspace.workspaceId);
  assert.equal(deleted.registry.hasDocument(), true);
  assert.deepEqual(deleted.registry.list(), []);
  assert.equal(
    await deleted.registry.initializeDefault(() => {
      throw new Error("the resolver must not run on an existing registry document");
    }),
    undefined,
  );
});

test("adoption groups canonical facts once and imports archived flags", async () => {
  const root = await tempDir();
  const alpha = join(root, "alpha");
  const beta = join(root, "beta");
  await mkdir(alpha);
  await mkdir(beta);
  const { registry, storage } = await openRegistry();

  const view = await registry.adopt(
    [
      { sessionId: "root", cwd: alpha, createdAt: 1 },
      { sessionId: "sub", cwd: alpha, origin: "subagent", createdAt: 2 },
      { sessionId: "beta-session", cwd: beta, createdAt: 3 },
      { sessionId: "gone", cwd: join(root, "missing"), createdAt: 4 },
      { sessionId: "archived", createdAt: 5 },
    ],
    new Map([
      ["root", true],
      ["archived", true],
    ]),
  );
  assert.equal(view.workspaces.length, 2);
  assert.deepEqual(
    view.workspaces.map((workspace) => [workspace.path, workspace.sessionIds]),
    [
      [alpha, ["root"]],
      [beta, ["beta-session"]],
    ],
  );
  assert.deepEqual(
    view.workspaces.map((workspace) => workspace.title),
    ["alpha", "beta"],
  );
  assert.deepEqual(view.archivedSessionIds, ["root", "archived"]);
  assert.deepEqual(view.pinnedSessionIds, []);
  assert.equal(storage.commits.length, 1);

  // A second adoption is a no-op on the existing document.
  const again = await registry.adopt([{ sessionId: "late", cwd: alpha, createdAt: 9 }]);
  assert.deepEqual(again, view);
  assert.equal(storage.commits.length, 1);
});

test("membership and order mutations commit the whole document each time", async () => {
  const root = await tempDir();
  const first = join(root, "first");
  const second = join(root, "second");
  await mkdir(first);
  await mkdir(second);
  const { registry, storage } = await openRegistry();

  const one = await registry.create(first);
  const two = await registry.create(second);
  assert.deepEqual(
    registry.list().map((workspace) => workspace.workspaceId),
    [two.workspaceId, one.workspaceId],
  );

  const order = await registry.insertBefore(one.workspaceId, two.workspaceId);
  assert.deepEqual(order, [one.workspaceId, two.workspaceId]);
  assert.deepEqual(
    registry.list().map((workspace) => workspace.workspaceId),
    [one.workspaceId, two.workspaceId],
  );

  await registry.attach(one.workspaceId, "session-a", first);
  await registry.attach(one.workspaceId, "session-b", first);
  await registry.attach(one.workspaceId, "session-c", first);
  const moved = await registry.insertSessionBefore(one.workspaceId, "session-c", "session-a");
  assert.deepEqual(moved.sessionIds, ["session-c", "session-a", "session-b"]);

  const renamed = await registry.rename(one.workspaceId, "Renamed");
  assert.equal(renamed.title, "Renamed");

  // Every accepted mutation is one commit with one whole-document write.
  assert.equal(storage.commits.length, 8);
  for (let index = 0; index < storage.commits.length; index += 1) {
    assert.equal(documentWrites(storage, index).length, 1);
  }
  // A no-op rename writes nothing.
  await registry.rename(one.workspaceId, "Renamed");
  assert.equal(storage.commits.length, 8);

  // A fresh provider replays the same registry from the store.
  const reopened = await openRegistry(storage);
  assertValue(reopened.registry.list(), registry.list());
});

test("attach refuses a cwd that is not the workspace path and writes no membership", async () => {
  const root = await tempDir();
  const first = join(root, "first");
  const second = join(root, "second");
  await mkdir(first);
  await mkdir(second);
  const { registry } = await openRegistry();
  const workspace = await registry.create(first);

  await assert.rejects(
    () => registry.attach(workspace.workspaceId, "session-a", second),
    (error: unknown) => error instanceof WorkspaceSessionMismatchError,
  );
  await assert.rejects(
    () => registry.attach(workspace.workspaceId, "session-a", join(root, "missing")),
    (error: unknown) => error instanceof WorkspaceSessionMismatchError,
  );
  assert.deepEqual(registry.list()[0]?.sessionIds, []);

  const attached = await registry.attach(workspace.workspaceId, "session-a", first);
  assert.deepEqual(attached.sessionIds, ["session-a"]);
  // Attaching again is a no-op and does not duplicate the account.
  const again = await registry.attach(workspace.workspaceId, "session-a", first);
  assert.deepEqual(again.sessionIds, ["session-a"]);
});

test("archive and pin are whole-registry display sets", async () => {
  const root = await tempDir();
  const first = join(root, "first");
  await mkdir(first);
  const { registry, storage } = await openRegistry();
  const workspace = await registry.create(first);
  await registry.attach(workspace.workspaceId, "session-a", first);
  await registry.attach(workspace.workspaceId, "session-b", first);

  assert.deepEqual(await registry.pinSession("session-a"), ["session-a"]);
  // Pinning fronts the session in its workspace membership, so the pinned block
  // leads the group in the durable order the rail renders.
  assert.deepEqual(registry.list()[0]?.sessionIds, ["session-a", "session-b"]);
  assert.deepEqual(await registry.pinSession("session-b"), ["session-b", "session-a"]);
  assert.deepEqual(registry.list()[0]?.sessionIds, ["session-b", "session-a"]);
  // Pinning again writes nothing.
  const pinnedBefore = storage.commits.length;
  await registry.pinSession("session-b");
  assert.equal(storage.commits.length, pinnedBefore);
  assert.deepEqual(await registry.archiveSession("session-a"), ["session-a"]);
  // Archiving drops the pin in the same commit but never moves the account slot.
  assert.deepEqual(registry.view().pinnedSessionIds, ["session-b"]);
  assert.deepEqual(registry.list()[0]?.sessionIds, ["session-b", "session-a"]);
  await assert.rejects(
    () => registry.pinSession("session-a"),
    (error: unknown) => error instanceof WorkspaceArchivedSessionPinError,
  );
  assert.deepEqual(await registry.unarchiveSession("session-a"), []);
  assert.deepEqual(await registry.unpinSession("session-b"), []);

  // Idempotent set verbs write nothing.
  const before = storage.commits.length;
  assert.deepEqual(await registry.unarchiveSession("session-a"), []);
  assert.deepEqual(await registry.unpinSession("session-b"), []);
  assert.equal(storage.commits.length, before);

  // Archiving never moved the account slot.
  assert.deepEqual(registry.list()[0]?.sessionIds, ["session-b", "session-a"]);
});

test("pin fronting keeps the pinned prefix through unpin, archive and a cross-block move", async () => {
  const root = await tempDir();
  const first = join(root, "first");
  await mkdir(first);
  const { registry, storage } = await openRegistry();
  const workspace = await registry.create(first);
  for (const id of ["a", "b", "c"]) await registry.attach(workspace.workspaceId, id, first);
  assert.deepEqual(registry.list()[0]?.sessionIds, ["a", "b", "c"]);

  await registry.pinSession("c");
  await registry.pinSession("a");
  // Newest pin leads, then the earlier pin, then the unpinned rows.
  assert.deepEqual(registry.list()[0]?.sessionIds, ["a", "c", "b"]);
  assert.deepEqual(registry.view().pinnedSessionIds, ["a", "c"]);

  // Unpinning the leading row drops it into the unpinned block in the same commit.
  await registry.unpinSession("a");
  assert.deepEqual(registry.list()[0]?.sessionIds, ["c", "a", "b"]);

  // A cross-block move cannot leave a pinned row behind an unpinned one: the same
  // commit restores the prefix (the rail's displayed order is the durable order).
  await registry.insertSessionBefore(workspace.workspaceId, "c", "a");
  assert.deepEqual(registry.list()[0]?.sessionIds, ["c", "a", "b"]);
  await registry.insertSessionBefore(workspace.workspaceId, "a", undefined);
  assert.deepEqual(registry.list()[0]?.sessionIds, ["c", "b", "a"]);

  // Archiving the pinned row drops its pin and normalizes in one commit.
  await registry.archiveSession("c");
  assert.deepEqual(registry.view().pinnedSessionIds, []);
  assert.deepEqual(registry.list()[0]?.sessionIds, ["c", "b", "a"]);

  // A reattach of a pinned session fronts it again (open reconcile path).
  await registry.pinSession("a");
  await registry.attach(workspace.workspaceId, "c", first);
  assert.deepEqual(registry.list()[0]?.sessionIds, ["a", "c", "b"]);

  // The explicit normalize is a no-op once every row is normalized.
  const before = storage.commits.length;
  await registry.normalizePinnedMembershipOrder();
  assert.equal(storage.commits.length, before);
});

test("delete removes the row, keeps the store and refuses an unknown id", async () => {
  const root = await tempDir();
  const first = join(root, "first");
  await mkdir(first);
  const { registry } = await openRegistry();
  const workspace = await registry.create(first);
  await registry.attach(workspace.workspaceId, "session-a", first);

  await registry.delete(workspace.workspaceId);
  assert.deepEqual(registry.list(), []);
  // The sessions are ungrouped, not forgotten by their own journals.
  assert.deepEqual(registry.view().archivedSessionIds, []);
  await assert.rejects(
    () => registry.rename(workspace.workspaceId, "ghost"),
    (error: unknown) => error instanceof UnknownWorkspaceError,
  );
});

test("a corrupt stored document fails open instead of running against a phantom registry", async () => {
  const storage = new CountingStorage();
  const session = createSession(storage);
  await session.commit(async (tx) => {
    const draft = await tx.doc(WorkspaceRegistryDoc);
    draft.order = ["ghost"];
  }, CONTEXT);
  const registry = new HostWorkspaceRegistry({ harness: session, context: CONTEXT });
  await assert.rejects(
    () => registry.open(),
    (error: unknown) => error instanceof WorkspaceRegistryCorruptionError,
  );
});

test("reads before open are refused", async () => {
  const session = createSession(new CountingStorage());
  const registry = new HostWorkspaceRegistry({ harness: session, context: CONTEXT });
  assert.throws(
    () => registry.list(),
    (error: unknown) => error instanceof WorkspaceRegistryNotOpenError,
  );
  assert.throws(
    () => registry.view(),
    (error: unknown) => error instanceof WorkspaceRegistryNotOpenError,
  );
  await assert.rejects(
    () => registry.archiveSession("session-a"),
    (error: unknown) => error instanceof WorkspaceRegistryNotOpenError,
  );
});

function assertValue(
  actual: readonly { readonly workspaceId: string }[],
  expected: readonly { readonly workspaceId: string }[],
): void {
  assert.deepEqual(
    actual.map((workspace) => workspace.workspaceId),
    expected.map((workspace) => workspace.workspaceId),
  );
}
