import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import type {
  ConversationId,
  DocumentId,
  EntryId,
  JsonObject,
  StorageWrite,
  TaskId,
} from "@earendil-works/pi-durable";
import { sessionStorageConfig } from "./session-config.js";
import type { SessionStorageConfig } from "./session-config.js";
import { DELETED_SESSIONS_FILE_NAME, journalPath } from "./session-layout.js";
import {
  readSessionTombstones,
  SessionDeleteBlockedError,
  SessionJournalAppendError,
  SessionJournalCorruptionError,
  SessionJournalStorage,
  UnknownStoredSessionError,
} from "./session-journal.js";

const context = {} as never;
const CWD = "/home/tester/lifecycle";

async function tempStore(overrides: Partial<SessionStorageConfig> = {}): Promise<{
  readonly dir: string;
  readonly config: SessionStorageConfig;
  readonly storage: SessionJournalStorage;
}> {
  const dir = await mkdtemp(join(tmpdir(), "da-session-lifecycle-"));
  const config = { ...sessionStorageConfig(dir), ...overrides };
  return { dir, config, storage: await SessionJournalStorage.open(config, context) };
}

function conversation(id: number, parent?: { conversationId: number; at: number }): StorageWrite {
  return {
    type: "conversation",
    value: {
      id: id as ConversationId,
      ...(parent === undefined
        ? {}
        : {
            parent: {
              conversationId: parent.conversationId as ConversationId,
              at: parent.at as EntryId,
            },
          }),
    },
  };
}

function entry(conversationId: number, id: number, text: string): StorageWrite {
  return {
    type: "entry",
    value: {
      id: id as EntryId,
      conversationId: conversationId as ConversationId,
      kind: "pi.user",
      model: [{ role: "user", content: text }] as never,
    },
  };
}

function conversationDocumentCreate(
  id: number,
  kind: string,
  conversationId: number,
): StorageWrite {
  return {
    type: "document.create",
    record: {
      id: id as DocumentId,
      kind,
      scope: { kind: "conversation", conversationId: conversationId as ConversationId },
      history: "latest",
      fork: "current",
    },
    content: { kind: "base", version: 1, value: {} },
  };
}

function documentChange(id: number, version: number): StorageWrite {
  return {
    type: "document.change",
    id: id as DocumentId,
    content: { kind: "base", version, value: {} },
  };
}

function taskWrite(id: number, conversationId: number): StorageWrite {
  return {
    type: "task",
    value: {
      id: id as TaskId<JsonObject>,
      conversationId: conversationId as ConversationId,
      kind: "test.task",
      version: 1,
      input: {},
      state: { status: "pending", checkpoint: {} },
      background: false,
      abortRequested: false,
    },
  };
}

test("the full-text index searches committed entry text and follows new commits", async () => {
  const { dir, storage } = await tempStore();
  const id = storage.registerConversation(1, { cwd: CWD });
  const first = await storage.mintId<EntryId>();
  await commitWrites(storage, [conversation(1), entry(1, first, "The quick brown fox")], context);
  const hits = await storage.searchEntries("brown", 10);
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.conversationId, "1");
  assert.equal(hits[0]?.entryId, String(first));
  assert.match(hits[0]?.snippet ?? "", /brown/u);

  const second = await storage.mintId<EntryId>();
  await commitWrites(storage, [entry(1, second, "A lazy dog sleeps")], context);
  assert.equal((await storage.searchEntries("lazy", 10))[0]?.entryId, String(second));
  // A query with no letter or number never reaches FTS5's grammar.
  assert.deepEqual(await storage.searchEntries("!!!", 10), []);
  assert.equal(storage.sessionIdFor(1), id);
  await storage.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a hard delete purges the journal, the tombstone survives reopen, and search forgets it", async () => {
  const { dir, config, storage } = await tempStore();
  const id = storage.registerConversation(1, { cwd: CWD });
  const entryId = await storage.mintId<EntryId>();
  await commitWrites(
    storage,
    [conversation(1), entry(1, entryId, "delete only this line")],
    context,
  );
  assert.equal((await storage.searchEntries("delete", 10)).length, 1);
  assert.equal(storage.isDeletedSession(id), false);
  assert.equal(storage.isDeletedSession("session-unknown"), false);

  await storage.deleteSessions([id]);
  assert.equal(storage.isDeletedSession(id), true);
  assert.equal(storage.isDeletedSession("session-unknown"), false);
  assert.equal(storage.sessionIdFor(1), undefined);
  assert.equal(storage.conversationIdFor(id), undefined);
  assert.deepEqual(storage.sessionHeaders(), []);
  assert.deepEqual(await storage.searchEntries("delete", 10), []);
  assert.deepEqual(await storage.conversation(1 as ConversationId, context), undefined);
  const ledger: unknown = JSON.parse(
    await readFile(join(config.root, DELETED_SESSIONS_FILE_NAME), "utf8"),
  );
  // The entry minted above the deleted conversation raised the durable floor with it.
  assert.deepEqual(ledger, {
    format: 1,
    sessions: [{ sessionId: id, conversationId: "1" }],
    highWater: 2,
  });
  await storage.close(context);

  const reopened = await SessionJournalStorage.open(config, context);
  assert.equal(reopened.isDeletedSession(id), true);
  assert.equal(reopened.isDeletedSession("session-unknown"), false);
  assert.equal(reopened.sessionIdFor(1), undefined);
  assert.deepEqual(reopened.sessionHeaders(), []);
  assert.deepEqual(await reopened.searchEntries("delete", 10), []);
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a deleted child created by its parent's commit is not resurrected by that catalog record", async () => {
  const { dir, config, storage } = await tempStore();
  const parentId = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  const childId = storage.registerConversation(2, { parentConversationId: "1" });
  // The child's creation commit is stored in the parent journal; its header and catalog
  // record name the child that the delete below removes.
  await commitWrites(storage, [conversation(2, { conversationId: 1, at: 1 })], context);
  assert.equal(storage.sessionIdFor(2), childId);

  await storage.deleteSessions([childId]);
  assert.equal(storage.sessionIdFor(2), undefined);
  assert.deepEqual(
    storage.sessionHeaders().map((header) => header.id),
    [parentId],
  );
  await storage.close(context);

  const reopened = await SessionJournalStorage.open(config, context);
  assert.equal(reopened.sessionIdFor(2), undefined);
  assert.equal(reopened.sessionIdFor(1), parentId);
  assert.deepEqual(
    reopened.sessionHeaders().map((header) => header.id),
    [parentId],
  );
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("the session-document carrier follows the surviving journal after a delete and reopen", async () => {
  const { dir, config, storage } = await tempStore();
  const root = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  const survivor = storage.registerConversation(2, { cwd: CWD });
  await commitWrites(storage, [conversation(2)], context);
  assert.equal(storage.isSessionDocumentCarrier(root), true);
  assert.equal(storage.isSessionDocumentCarrier(survivor), false);
  assert.equal(storage.isSessionDocumentCarrier("unknown"), false);

  await storage.deleteSessions([root]);
  assert.equal(storage.isSessionDocumentCarrier(root), false);
  assert.equal(storage.isSessionDocumentCarrier(survivor), true);
  await storage.close(context);

  const reopened = await SessionJournalStorage.open(config, context);
  assert.equal(reopened.isSessionDocumentCarrier(root), false);
  assert.equal(reopened.isSessionDocumentCarrier(survivor), true);
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("deleting an unknown session is refused and an empty delete is a no-op", async () => {
  const { dir, storage } = await tempStore();
  await assert.rejects(() => storage.deleteSessions(["session-nope"]), UnknownStoredSessionError);
  await storage.deleteSessions([]);
  await storage.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a fork's inherited entry matches under the child's own conversation", async () => {
  const { dir, storage } = await tempStore();
  const parent = storage.registerConversation(1, { cwd: CWD });
  const cut = await storage.mintId<EntryId>();
  await commitWrites(storage, [conversation(1), entry(1, cut, "inherited needle")], context);
  const child = storage.registerConversation(10, { parentConversationId: "1" });
  await commitWrites(storage, [conversation(10, { conversationId: 1, at: cut })], context);
  assert.ok(parent.length > 0 && child.length > 0);

  const hits = await storage.searchEntries("needle", 10);
  assert.deepEqual(new Set(hits.map((hit) => hit.conversationId)), new Set(["1", "10"]));
  await storage.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a hard delete never lets the next mint reuse the deleted conversation id, before or after reopen", async () => {
  const { dir, config, storage } = await tempStore();
  const keptConversation = await storage.mintId<ConversationId>();
  const deletedConversation = await storage.mintId<ConversationId>();
  storage.registerConversation(Number(keptConversation), { cwd: CWD });
  const deletedSession = storage.registerConversation(Number(deletedConversation), { cwd: CWD });
  await commitWrites(storage, [conversation(Number(keptConversation))], context);
  await commitWrites(storage, [conversation(Number(deletedConversation))], context);

  // The deleted session holds the highest IDs and takes them out of the replayed log.
  await storage.deleteSessions([deletedSession]);
  assert.equal(storage.sessionIdFor(Number(deletedConversation)), undefined);
  const next = await storage.mintId<ConversationId>();
  assert.ok(Number(next) > Number(deletedConversation));
  const ledger = await readSessionTombstones(config.root);
  assert.ok(ledger.conversationIds.has(String(deletedConversation)));
  assert.equal(ledger.conversationIds.has(String(next)), false);
  await storage.close(context);

  // A restart reads the same floor from the ledger; the replay alone cannot supply it.
  const reopened = await SessionJournalStorage.open(config, context);
  const afterReopen = await reopened.mintId<ConversationId>();
  assert.ok(Number(afterReopen) > Number(deletedConversation));
  assert.notEqual(String(afterReopen), String(deletedConversation));
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a replacement session created after deleting the highest is searchable before and after reopen", async () => {
  const { dir, config, storage } = await tempStore();
  // The survivor's IDs are lower than the deleted conversation's, so a fix that lets the
  // allocator fall back to the replayed survivor would hand the replacement that exact id.
  const keptConversation = await storage.mintId<ConversationId>();
  const keptEntry = await storage.mintId<EntryId>();
  const deletedConversation = await storage.mintId<ConversationId>();
  const deletedEntry = await storage.mintId<EntryId>();
  storage.registerConversation(Number(keptConversation), { cwd: CWD });
  const deletedSession = storage.registerConversation(Number(deletedConversation), { cwd: CWD });
  await commitWrites(
    storage,
    [
      conversation(Number(keptConversation)),
      entry(Number(keptConversation), Number(keptEntry), "kept survivor line"),
    ],
    context,
  );
  await commitWrites(
    storage,
    [
      conversation(Number(deletedConversation)),
      entry(Number(deletedConversation), Number(deletedEntry), "tombstoned line"),
    ],
    context,
  );
  assert.equal((await storage.searchEntries("tombstoned", 10)).length, 1);

  await storage.deleteSessions([deletedSession]);

  // The replacement reuses no identity, so the tombstone filter cannot hide its text.
  const replacementConversation = await storage.mintId<ConversationId>();
  const replacementSession = storage.registerConversation(Number(replacementConversation), {
    cwd: CWD,
  });
  const replacementEntry = await storage.mintId<EntryId>();
  await commitWrites(
    storage,
    [
      conversation(Number(replacementConversation)),
      entry(Number(replacementConversation), Number(replacementEntry), "replacement needle line"),
    ],
    context,
  );
  // This is the CR-3 symptom: a stolen tombstoned id is filtered out of the index, so the
  // replacement's committed text is silently absent from cross-session search.
  const before = await storage.searchEntries("replacement", 10);
  assert.equal(before.length, 1);
  assert.equal(before[0]?.conversationId, String(replacementConversation));
  assert.equal((await storage.searchEntries("kept", 10)).length, 1);
  assert.deepEqual(await storage.searchEntries("tombstoned", 10), []);
  assert.ok(Number(replacementConversation) > Number(deletedEntry));
  assert.ok(Number(replacementConversation) > Number(deletedConversation));
  assert.notEqual(replacementSession, deletedSession);
  await storage.close(context);

  const reopened = await SessionJournalStorage.open(config, context);
  const after = await reopened.searchEntries("replacement", 10);
  assert.equal(after.length, 1);
  assert.equal(after[0]?.conversationId, String(replacementConversation));
  assert.equal((await reopened.searchEntries("kept", 10)).length, 1);
  assert.deepEqual(await reopened.searchEntries("tombstoned", 10), []);
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("deleting every session still leaves a fresh, searchable identity for the next one", async () => {
  const { dir, storage } = await tempStore();
  const firstConversation = await storage.mintId<ConversationId>();
  const secondConversation = await storage.mintId<ConversationId>();
  const firstEntry = await storage.mintId<EntryId>();
  const secondEntry = await storage.mintId<EntryId>();
  const firstSession = storage.registerConversation(Number(firstConversation), { cwd: CWD });
  const secondSession = storage.registerConversation(Number(secondConversation), { cwd: CWD });
  await commitWrites(
    storage,
    [
      conversation(Number(firstConversation)),
      entry(Number(firstConversation), Number(firstEntry), "first doomed line"),
    ],
    context,
  );
  await commitWrites(
    storage,
    [
      conversation(Number(secondConversation)),
      entry(Number(secondConversation), Number(secondEntry), "second doomed line"),
    ],
    context,
  );
  assert.equal((await storage.searchEntries("doomed", 10)).length, 2);

  await storage.deleteSessions([firstSession, secondSession]);
  assert.deepEqual(storage.sessionHeaders(), []);
  assert.deepEqual(await storage.searchEntries("doomed", 10), []);

  const freshConversation = await storage.mintId<ConversationId>();
  const freshSession = storage.registerConversation(Number(freshConversation), { cwd: CWD });
  const freshEntry = await storage.mintId<EntryId>();
  await commitWrites(
    storage,
    [
      conversation(Number(freshConversation)),
      entry(Number(freshConversation), Number(freshEntry), "fresh replacement line"),
    ],
    context,
  );
  assert.ok(Number(freshConversation) > Number(secondConversation));
  assert.notEqual(freshSession, firstSession);
  assert.notEqual(freshSession, secondSession);
  const hits = await storage.searchEntries("fresh", 10);
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.conversationId, String(freshConversation));
  assert.deepEqual(await storage.searchEntries("doomed", 10), []);
  await storage.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("an explicit commit id above the minted range raises the floor across delete and reopen", async () => {
  const { dir, config, storage } = await tempStore();
  const sessionId = storage.registerConversation(50, { cwd: CWD });
  await commitWrites(storage, [conversation(50)], context);
  await storage.deleteSessions([sessionId]);

  const minted = await storage.mintId<ConversationId>();
  assert.ok(Number(minted) > 50, "the observed explicit id settles the floor");
  await storage.close(context);

  const reopened = await SessionJournalStorage.open(config, context);
  const afterReopen = await reopened.mintId<ConversationId>();
  assert.ok(Number(afterReopen) > 50);
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a ledger without a high-water opens and keeps its highest deleted conversation fresh", async () => {
  const { dir, config, storage } = await tempStore();
  const sessionId = storage.registerConversation(50, { cwd: CWD });
  await commitWrites(storage, [conversation(50)], context);
  await storage.deleteSessions([sessionId]);

  // Rewrite the ledger the way a build that predates the field wrote it.
  const file = join(config.root, DELETED_SESSIONS_FILE_NAME);
  const recorded = JSON.parse(await readFile(file, "utf8")) as { sessions: unknown };
  await writeFile(file, `${JSON.stringify({ format: 1, sessions: recorded.sessions })}\n`);
  await storage.close(context);

  const reopened = await SessionJournalStorage.open(config, context);
  const next = await reopened.mintId<ConversationId>();
  assert.ok(Number(next) > 50, "the highest deleted conversation is the fallback floor");
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a malformed ledger high-water fails open naming the ledger and field", async () => {
  const { dir, config, storage } = await tempStore();
  await storage.close(context);
  const file = join(config.root, DELETED_SESSIONS_FILE_NAME);
  for (const highWater of [-1, 1.5, "7"]) {
    await writeFile(file, `${JSON.stringify({ format: 1, sessions: [], highWater })}\n`);
    await assert.rejects(
      () => SessionJournalStorage.open(config, context),
      (error: unknown) => {
        assert.ok(error instanceof SessionJournalCorruptionError);
        assert.match(error.message, /deleted-sessions\.json/);
        assert.match(error.message, /highWater/);
        return true;
      },
    );
  }
  await rm(dir, { recursive: true, force: true });
});

test("an append-failure reload keeps the allocation counter from falling back", async () => {
  const { dir, config, storage } = await tempStore();
  const sessionId = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  const mintedBeforeFailure = await storage.mintId<EntryId>();

  // A directory where the next session's journal file belongs makes its append fail after
  // the batch was adopted; the store rolls back and replays the surviving journal.
  const failingSession = storage.registerConversation(2, { cwd: CWD });
  await mkdir(journalPath(config.root, CWD, failingSession, "zstd"), { recursive: true });
  await assert.rejects(
    () => commitWrites(storage, [conversation(2)], context),
    SessionJournalAppendError,
  );
  assert.equal(await storage.conversation(2 as ConversationId, context), undefined);
  assert.equal(storage.sessionIdFor(2), undefined);

  const mintedAfterReload = await storage.mintId<EntryId>();
  assert.ok(
    Number(mintedAfterReload) > Number(mintedBeforeFailure),
    "the reload must not reset the in-process allocation counter",
  );
  assert.equal(storage.sessionIdFor(1), sessionId);
  await storage.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a hard delete is refused when a surviving journal still writes a document it created", async () => {
  const { dir, storage } = await tempStore();
  const root = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  const child = storage.registerConversation(2, { cwd: CWD, parentConversationId: "1" });
  const documentId = 100;
  // The parent journals the child's document before the child has a session of its own; the
  // child's later write lands in the child's journal, so deleting the parent would strand it.
  await commitWrites(
    storage,
    [conversationDocumentCreate(documentId, "test.document", 2)],
    context,
  );
  await commitWrites(storage, [conversation(2)], context);
  await commitWrites(storage, [documentChange(documentId, 2)], context);
  assert.equal(storage.sessionIdFor(1), root);
  assert.equal(storage.sessionIdFor(2), child);

  await assert.rejects(
    () => storage.deleteSessions([root]),
    (error: unknown) => {
      assert.ok(error instanceof SessionDeleteBlockedError);
      assert.equal(error.code, "SESSION_DELETE_BLOCKED");
      assert.deepEqual(error.blockers, [
        { kind: "document", documentId: String(documentId), writerSessionId: child },
      ]);
      assert.match(error.message, new RegExp(String(documentId), "u"));
      assert.match(error.message, new RegExp(child, "u"));
      return true;
    },
  );
  // The refusal writes nothing: both sessions are still served.
  assert.equal(storage.sessionIdFor(1), root);
  assert.equal(storage.sessionIdFor(2), child);
  assert.equal(storage.isDeletedSession(root), false);

  // Deleting the creator and every writer together leaves nothing to strand.
  await storage.deleteSessions([child, root]);
  assert.equal(storage.sessionIdFor(1), undefined);
  assert.equal(storage.sessionIdFor(2), undefined);
  await storage.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a hard delete is refused while a surviving journal holds a live task for its conversation", async () => {
  const { dir, storage } = await tempStore();
  const root = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  const child = storage.registerConversation(2, { cwd: CWD, parentConversationId: "1" });
  const taskId = 101;
  // The task opens before the child has a session, so the root's journal holds the row; the
  // child's own journal (created below) never receives it, and deleting the child would make
  // replay serve a live task whose conversation is gone.
  await commitWrites(storage, [taskWrite(taskId, 2)], context);
  await commitWrites(storage, [conversation(2)], context);
  assert.equal(storage.sessionIdFor(2), child);

  await assert.rejects(
    () => storage.deleteSessions([child]),
    (error: unknown) => {
      assert.ok(error instanceof SessionDeleteBlockedError);
      assert.deepEqual(error.blockers, [
        {
          kind: "task",
          taskId: String(taskId),
          taskKind: "test.task",
          conversationId: "2",
        },
      ]);
      return true;
    },
  );
  assert.equal(storage.sessionIdFor(2), child);

  // Deleting the root as well removes the journal holding the live row.
  await storage.deleteSessions([child, root]);
  assert.equal(storage.sessionIdFor(2), undefined);
  await storage.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a replay failure after a hard delete poisons the store instead of serving partial state", async () => {
  const { dir, config, storage } = await tempStore({ compression: "none" });
  const parent = storage.registerConversation(1, { cwd: CWD });
  const survivor = storage.registerConversation(2, { cwd: CWD });
  // One journal owns a batch, chosen among the sessions that batch creates, so each
  // conversation is committed on its own and the survivor's journal owns its own commit.
  await commitWrites(storage, [conversation(1)], context);
  await commitWrites(storage, [conversation(2)], context);

  // Duplicate the surviving journal's last commit outside the store. The delete guard never
  // observed this write; the post-delete replay rejects the non-increasing sequence.
  const file = journalPath(config.root, CWD, survivor, "none");
  const records = (await readFile(file, "utf8"))
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as { type?: string });
  const lastCommit = records.filter((record) => record.type === "commit").at(-1);
  assert.ok(lastCommit !== undefined);
  await appendFile(file, `${JSON.stringify(lastCommit)}\n`);

  await assert.rejects(
    () => storage.deleteSessions([parent]),
    (error: unknown) => {
      assert.ok(error instanceof SessionJournalCorruptionError);
      assert.match(error.message, /hard delete; reopen the store/u);
      return true;
    },
  );
  // The half-rebuilt store refuses reads instead of serving what the replay did not rebuild.
  await assert.rejects(
    () => storage.conversation(2 as ConversationId, context),
    (error: unknown) => {
      assert.ok(error instanceof SessionJournalCorruptionError);
      assert.match(error.message, /reopen the store/u);
      return true;
    },
  );
  await storage.close(context);
  await rm(dir, { recursive: true, force: true });
});
