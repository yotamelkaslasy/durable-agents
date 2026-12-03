import assert from "node:assert/strict";
import {
  appendFile,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  truncate,
  writeFile,
  mkdir,
  copyFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { commitWrites, registerStorageConformance } from "@earendil-works/pi-durable/testing";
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
import {
  SessionJournalStorage,
  MixedSessionEncodingError,
  UnsupportedSessionLayoutError,
} from "./session-journal.js";
import { journalFileName, journalPath } from "./session-layout.js";
import { parseCompression, sessionStorageConfig as configOf } from "./session-config.js";
import { scanZstdFrames, decompressZstdFrame } from "./zstd-frames.js";

const context = {} as never;
const CWD = "/home/tester/project";

async function tempStore(overrides: Partial<SessionStorageConfig> = {}): Promise<{
  readonly dir: string;
  readonly config: SessionStorageConfig;
  readonly storage: SessionJournalStorage;
}> {
  const dir = await mkdtemp(join(tmpdir(), "da-session-journal-"));
  const config = { ...sessionStorageConfig(dir), ...overrides };
  return { dir, config, storage: await SessionJournalStorage.open(config, context) };
}

function conversation(id: number): StorageWrite {
  return { type: "conversation", value: { id: id as ConversationId } };
}

function taskWrite(id: TaskId<JsonObject>, conversationId: ConversationId): StorageWrite {
  return {
    type: "task",
    value: {
      id,
      conversationId,
      kind: "test.task",
      version: 1,
      input: {},
      state: { status: "pending", checkpoint: {} },
      background: false,
      abortRequested: false,
    },
  };
}

function taskDocumentCreate(
  id: DocumentId,
  kind: string,
  taskId: TaskId<JsonObject>,
): StorageWrite {
  return {
    type: "document.create",
    record: { id, kind, scope: { kind: "task", taskId } },
    content: { kind: "base", version: 1, value: {} },
  };
}

function conversationDocumentCreate(
  id: DocumentId,
  kind: string,
  conversationId: ConversationId,
): StorageWrite {
  return {
    type: "document.create",
    record: {
      id,
      kind,
      scope: { kind: "conversation", conversationId },
      history: "latest",
      fork: "current",
    },
    content: { kind: "base", version: 1, value: {} },
  };
}

/** The write-type groups of every commit record, in journal order (header/catalog lines skipped). */
async function journalCommitWriteTypes(
  config: SessionStorageConfig,
  sessionId: string,
): Promise<string[][]> {
  return (await readJournalLines(journalPath(config.root, CWD, sessionId, "zstd")))
    .map((line) => JSON.parse(line))
    .filter((record) => record.type === "commit")
    .map((record) => (record.writes as readonly StorageWrite[]).map((write) => write.type));
}

async function readJournalLines(file: string): Promise<string[]> {
  const buffer = await readFile(file);
  const scan = scanZstdFrames(buffer);
  return scan.frames
    .map((frame) => decompressZstdFrame(buffer.subarray(frame.start, frame.end)).toString("utf8"))
    .join("")
    .split("\n")
    .filter((line) => line.length > 0);
}

test("a registered top-level session gets a uuid directory under its project key and survives reopen", async () => {
  const { dir, config, storage } = await tempStore();
  const id = storage.registerConversation(1, { cwd: CWD });
  assert.match(id, /^session-[0-9a-f-]{36}$/);
  const seq = await commitWrites(storage, [conversation(1)], context);
  assert.equal(seq, 1);
  assert.equal(storage.sessionIdFor(1), id);
  const file = journalPath(config.root, CWD, id, "zstd");
  const lines = await readJournalLines(file);
  assert.equal(JSON.parse(lines[0]!).type, "header");
  assert.equal(JSON.parse(lines[1]!).seq, 1);
  await storage.close(context);

  const reopened = await SessionJournalStorage.open(config, context);
  assert.equal(reopened.sessionIdFor(1), id);
  assert.equal(reopened.sessionHeaders()[0]?.cwd, CWD);
  assert.deepEqual(await reopened.conversation(1 as ConversationId, context), { id: 1 });
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("one call's batches append ordered commit records in one frame and replay together", async () => {
  const { dir, config, storage } = await tempStore();
  const id = storage.registerConversation(1, { cwd: CWD });
  const entryId = await storage.mintId<EntryId>();
  const receipts: [number, number][] = [];
  const result = await storage.commit(
    [
      [conversation(1)],
      [
        {
          type: "entry",
          value: {
            id: entryId,
            conversationId: 1 as ConversationId,
            kind: "message",
            data: { text: "hello" },
          },
        },
      ],
    ],
    (index, seq) => receipts.push([index, seq]),
    context,
  );
  assert.deepEqual(result, { kind: "stored", stored: 2 });
  assert.deepEqual(
    receipts.map(([index]) => index),
    [0, 1],
  );
  assert.ok(receipts[1]![1] > receipts[0]![1]);
  // The header frame, then one frame carrying both commits in seq order.
  const file = journalPath(config.root, CWD, id, "zstd");
  assert.equal(scanZstdFrames(await readFile(file)).frames.length, 2);
  assert.deepEqual(
    (await readJournalLines(file)).map((line) => JSON.parse(line).type),
    ["header", "commit", "commit"],
  );
  await storage.close(context);

  const reopened = await SessionJournalStorage.open(config, context);
  const entries = await reopened.scanEntries(
    { conversationId: 1 as ConversationId, order: "ascending" },
    10,
    undefined,
    context,
  );
  assert.equal(entries.items.length, 1);
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a refused batch keeps the batches before it and stores none after it", async () => {
  const { dir, config, storage } = await tempStore();
  const id = storage.registerConversation(1, { cwd: CWD });
  const receipts: number[] = [];
  const result = await storage.commit(
    [
      [conversation(1)],
      // The first batch already stores conversation 1.
      [{ type: "conversation", value: { id: 1 as ConversationId } }],
    ],
    (index) => receipts.push(index),
    context,
  );
  assert.equal(result.stored, 1);
  assert.ok(result.kind === "refused" && result.refused !== undefined);
  assert.deepEqual(receipts, [0]);
  // The store keeps working after a refusal instead of poisoning.
  const lines = await readJournalLines(journalPath(config.root, CWD, id, "zstd"));
  assert.deepEqual(
    lines.map((line) => JSON.parse(line).type),
    ["header", "commit"],
  );
  await storage.close(context);

  const reopened = await SessionJournalStorage.open(config, context);
  assert.deepEqual(await reopened.conversation(1 as ConversationId, context), { id: 1 });
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("subagent conversations get their own raw-uuid directory with parentSession and inherited cwd", async () => {
  const { dir, config, storage } = await tempStore();
  const rootId = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  const taskId = await storage.mintId();
  await commitWrites(
    storage,
    [
      {
        type: "task",
        value: {
          id: taskId,
          conversationId: 1 as ConversationId,
          kind: "test.task",
          version: 1,
          input: {},
          state: { status: "pending", checkpoint: {} },
          background: false,
          abortRequested: false,
        },
      },
    ] as never,
    context,
  );

  const childConversation = await storage.mintId();
  const childId = storage.registerConversation(childConversation, {
    origin: "subagent",
    parentConversationId: "1",
  });
  assert.match(childId, /^[0-9a-f-]{36}$/);
  await commitWrites(
    storage,
    [
      {
        type: "conversation",
        value: { id: childConversation, owner: { conversationId: 1 as ConversationId, taskId } },
      },
    ] as never,
    context,
  );

  const child = storage.sessionHeaders().find((header) => header.id === childId);
  assert.equal(child?.origin, "subagent");
  assert.equal(child?.parentSession, rootId);
  assert.equal(child?.cwd, CWD);
  assert.equal(child?.delegationDepth, 1);
  const childFile = journalPath(config.root, CWD, childId, "zstd");
  assert.equal((await readFile(childFile)).length > 0, true);
  // The parent journal records the child in its catalog line.
  const parentLines = await readJournalLines(journalPath(config.root, CWD, rootId, "zstd"));
  assert.ok(
    parentLines.some((line) => line.includes(`"type":"session"`) && line.includes(childId)),
  );
  await storage.close(context);

  const reopened = await SessionJournalStorage.open(config, context);
  assert.equal(reopened.sessionIdFor(childConversation), childId);
  assert.equal(
    reopened.sessionHeaders().find((header) => header.id === childId)?.parentSession,
    rootId,
  );
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a child's creation commit belongs to the creating session, not to the child", async () => {
  const { dir, config, storage } = await tempStore();
  // Register the child before the root so the child's creation timestamp is the older
  // one: routing must follow who created the commit, never registration order. This is
  // the deterministic form of two headers sharing one `createdAt` millisecond, where
  // the id tiebreak used to hand the creation commit to the child itself.
  const childConversation = await storage.mintId();
  const childId = storage.registerConversation(childConversation, {
    origin: "subagent",
    parentConversationId: "1",
  });
  const rootId = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  const taskId = await storage.mintId();
  await commitWrites(
    storage,
    [
      {
        type: "conversation",
        value: { id: childConversation, owner: { conversationId: 1 as ConversationId, taskId } },
      },
    ] as never,
    context,
  );

  // The creator's journal holds both commits and the child's catalog record; the
  // child's own journal holds only its header until the child writes something.
  const parentLines = await readJournalLines(journalPath(config.root, CWD, rootId, "zstd"));
  assert.deepEqual(
    parentLines.map((line) => JSON.parse(line).type),
    ["header", "commit", "commit", "session"],
  );
  assert.ok(
    parentLines.some((line) => line.includes(`"type":"session"`) && line.includes(childId)),
  );
  const childLines = await readJournalLines(journalPath(config.root, CWD, childId, "zstd"));
  assert.deepEqual(
    childLines.map((line) => JSON.parse(line).type),
    ["header"],
  );
  await storage.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a task-scoped document commit lands in the journal of the session that owns the task", async () => {
  const { dir, config, storage } = await tempStore();
  const rootId = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);

  // The child session is created by a root task, like a subagent's session.
  const childConversation = await storage.mintId<ConversationId>();
  const taskId = await storage.mintId<TaskId<JsonObject>>();
  const childId = storage.registerConversation(childConversation, {
    origin: "subagent",
    parentConversationId: "1",
  });
  await commitWrites(
    storage,
    [
      {
        type: "conversation",
        value: { id: childConversation, owner: { conversationId: 1 as ConversationId, taskId } },
      },
    ],
    context,
  );

  // The task write carries the owning conversation; the task-scoped document records that
  // follow carry only the task id, so the store must remember the owner from the task write.
  await commitWrites(storage, [taskWrite(taskId, childConversation)], context);
  const runDoc = await storage.mintId<DocumentId>();
  const journalDoc = await storage.mintId<DocumentId>();
  await commitWrites(
    storage,
    [
      taskDocumentCreate(runDoc, "pi.codemode.run", taskId),
      taskDocumentCreate(journalDoc, "pi.codemode.journal", taskId),
    ],
    context,
  );
  assert.deepEqual(await journalCommitWriteTypes(config, childId), [
    ["task"],
    ["document.create", "document.create"],
  ]);
  // The root session's journal received neither the task write nor the document creates.
  assert.deepEqual(await journalCommitWriteTypes(config, rootId), [
    ["conversation"],
    ["conversation"],
  ]);

  // A change/retire batch names no session at all; the remembered document owner routes it.
  await commitWrites(
    storage,
    [
      {
        type: "document.change",
        id: journalDoc,
        content: { kind: "base", version: 2, value: { ticks: 1 } },
      },
      { type: "document.retire", id: runDoc },
    ],
    context,
  );
  assert.deepEqual(await journalCommitWriteTypes(config, childId), [
    ["task"],
    ["document.create", "document.create"],
    ["document.change", "document.retire"],
  ]);
  await storage.close(context);

  // A reopened store rebuilds the same routing from the journals it replays.
  const reopened = await SessionJournalStorage.open(config, context);
  await commitWrites(
    reopened,
    [
      {
        type: "document.change",
        id: journalDoc,
        content: { kind: "base", version: 3, value: { ticks: 2 } },
      },
    ],
    context,
  );
  assert.deepEqual(await journalCommitWriteTypes(config, childId), [
    ["task"],
    ["document.create", "document.create"],
    ["document.change", "document.retire"],
    ["document.change"],
  ]);
  assert.deepEqual(await journalCommitWriteTypes(config, rootId), [
    ["conversation"],
    ["conversation"],
  ]);
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("document routing keeps its existing rules for conversation scope, several sessions, and the root", async () => {
  const { dir, config, storage } = await tempStore();
  const rootId = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  // The root bootstrap: the batch creates the only session it names, so it belongs to it.
  assert.deepEqual(await journalCommitWriteTypes(config, rootId), [["conversation"]]);

  // Keep the child's createdAt strictly later, so the several-session tie-break is decidable.
  await new Promise((resolve) => setTimeout(resolve, 5));
  const childConversation = await storage.mintId<ConversationId>();
  const taskId = await storage.mintId<TaskId<JsonObject>>();
  const childId = storage.registerConversation(childConversation, {
    origin: "subagent",
    parentConversationId: "1",
  });
  await commitWrites(
    storage,
    [
      {
        type: "conversation",
        value: { id: childConversation, owner: { conversationId: 1 as ConversationId, taskId } },
      },
    ],
    context,
  );

  // A conversation-scoped document names its conversation for the create and, once
  // remembered, for the change too.
  const documentId = await storage.mintId<DocumentId>();
  await commitWrites(
    storage,
    [conversationDocumentCreate(documentId, "test.conversationDoc", childConversation)],
    context,
  );
  await commitWrites(
    storage,
    [
      {
        type: "document.change",
        id: documentId,
        content: { kind: "base", version: 2, value: { ticks: 1 } },
      },
    ],
    context,
  );
  assert.deepEqual(await journalCommitWriteTypes(config, childId), [
    ["document.create"],
    ["document.change"],
  ]);
  assert.deepEqual(await journalCommitWriteTypes(config, rootId), [
    ["conversation"],
    ["conversation"],
  ]);

  // A batch naming two existing sessions goes to the earliest-created one (the root).
  const rootEntry = await storage.mintId<EntryId>();
  const childEntry = await storage.mintId<EntryId>();
  await commitWrites(
    storage,
    [
      {
        type: "entry",
        value: {
          id: rootEntry,
          conversationId: 1 as ConversationId,
          kind: "test.entry",
          data: { at: "root" },
        },
      },
      {
        type: "entry",
        value: {
          id: childEntry,
          conversationId: childConversation,
          kind: "test.entry",
          data: { at: "child" },
        },
      },
    ],
    context,
  );
  assert.deepEqual(await journalCommitWriteTypes(config, rootId), [
    ["conversation"],
    ["conversation"],
    ["entry", "entry"],
  ]);
  assert.deepEqual(await journalCommitWriteTypes(config, childId), [
    ["document.create"],
    ["document.change"],
  ]);
  await storage.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a torn final frame is truncated and the complete commits replay", async () => {
  const { dir, config, storage } = await tempStore();
  const id = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  await commitWrites(
    storage,
    [
      {
        type: "entry",
        value: {
          id: 2 as never,
          conversationId: 1 as ConversationId,
          kind: "message",
          data: { text: "hello" },
        },
      },
    ] as never,
    context,
  );
  const file = journalPath(config.root, CWD, id, "zstd");
  const size = (await readFile(file)).length;
  await truncate(file, size - 4);
  await storage.close(context);

  const reopened = await SessionJournalStorage.open(config, context);
  assert.deepEqual(await reopened.conversation(1 as ConversationId, context), { id: 1 });
  const entries = await reopened.scanEntries(
    { conversationId: 1 as ConversationId, order: "ascending" },
    10,
    undefined,
    context,
  );
  assert.equal(entries.items.length, 1);
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a plaintext store round-trips and uses the plaintext filename", async () => {
  const { dir, config, storage } = await tempStore({ compression: "none" });
  const id = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  const file = join(config.root, "--home-tester-project--", id, journalFileName("none"));
  const text = await readFile(file, "utf8");
  assert.match(text.split("\n")[0]!, /"type":"header"/);
  await storage.close(context);
  const reopened = await SessionJournalStorage.open(config, context);
  assert.equal(reopened.sessionIdFor(1), id);
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("one store root refuses a mixed encoding", async () => {
  const { dir, config, storage } = await tempStore();
  const id = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  await storage.close(context);
  const project = join(config.root, "--home-tester-project--");
  const other = join(project, id, journalFileName("none"));
  await writeFile(other, '{"format":1}\n');
  await assert.rejects(SessionJournalStorage.open(config, context), MixedSessionEncodingError);
  await rm(dir, { recursive: true, force: true });
});

test("a flat jsonl file inside a project directory is refused", async () => {
  const { dir, config } = await tempStore();
  await mkdir(join(config.root, "--home-tester-project--"), { recursive: true });
  await writeFile(join(config.root, "--home-tester-project--", "legacy.jsonl"), "{}\n");
  await assert.rejects(SessionJournalStorage.open(config, context), UnsupportedSessionLayoutError);
  await rm(dir, { recursive: true, force: true });
});

test("one damaged journal refuses that session and leaves every other session readable", async () => {
  const { dir, config, storage } = await tempStore();
  const goodId = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  // A second session in its own project directory, so only its journal is damaged.
  const badConversation = await storage.mintId<ConversationId>();
  const badCwd = "/home/tester/other-project";
  const badId = storage.registerConversation(badConversation, { cwd: badCwd });
  await commitWrites(storage, [{ type: "conversation", value: { id: badConversation } }], context);
  await storage.close(context);

  const badFile = journalPath(config.root, badCwd, badId, "zstd");
  // A complete header frame, then bytes that are not a Zstandard frame: the journal is
  // damaged past its header and cannot be replayed, but the header still names the session.
  await appendFile(badFile, Buffer.from("not-a-zstandard-frame"));

  const reopened = await SessionJournalStorage.open(config, context);
  // The healthy session opens normally.
  assert.equal(reopened.sessionIdFor(1), goodId);
  assert.deepEqual(await reopened.conversation(1 as ConversationId, context), { id: 1 });
  // The damaged one is not served and is not silently dropped: it is refused by name.
  assert.equal(reopened.sessionIdFor(badConversation), undefined);
  assert.equal(
    reopened.sessionHeaders().some((header) => header.id === badId),
    false,
  );
  const [refusal, ...rest] = reopened.refusals();
  assert.equal(rest.length, 0);
  assert.equal(refusal?.kind, "corrupt");
  assert.equal(refusal?.file, badFile);
  assert.equal(refusal?.sessionId, badId);
  assert.match(refusal?.message ?? "", /is corrupt/);
  // The store still accepts and serves new commits; a refusal is not a poisoned store.
  const entryId = await reopened.mintId<EntryId>();
  await commitWrites(
    reopened,
    [
      {
        type: "entry",
        value: { id: entryId, conversationId: 1 as ConversationId, kind: "message", data: {} },
      },
    ] as never,
    context,
  );
  assert.equal(
    (
      await reopened.scanEntries(
        { conversationId: 1 as ConversationId, order: "ascending" },
        10,
        undefined,
        context,
      )
    ).items.length,
    1,
  );
  await reopened.close(context);

  // The refusal is a durable fact of the store, not a one-open accident.
  const third = await SessionJournalStorage.open(config, context);
  assert.equal(third.refusals().length, 1);
  assert.equal(third.refusals()[0]?.sessionId, badId);
  await third.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a newer journal generation is refused as unsupported instead of dropped", async () => {
  const { dir, config, storage } = await tempStore();
  const id = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  await storage.close(context);

  const current = journalPath(config.root, CWD, id, "zstd");
  const newer = join(config.root, "--home-tester-project--", id, "session.v2.jsonl.zstd");
  await rename(current, newer);

  const reopened = await SessionJournalStorage.open(config, context);
  assert.equal(reopened.sessionIdFor(1), undefined);
  assert.equal(reopened.sessionHeaders().length, 0);
  const [refusal] = reopened.refusals();
  assert.equal(refusal?.kind, "unsupported");
  assert.equal(refusal?.file, newer);
  assert.match(refusal?.message ?? "", /newer version|newer generation/);
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a record with an unknown format version is refused as unsupported, not corrupt", async () => {
  const { dir, config, storage } = await tempStore({ compression: "none" });
  const id = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  await storage.close(context);

  const file = journalPath(config.root, CWD, id, "none");
  const lines = (await readFile(file, "utf8")).split("\n");
  lines[0] = lines[0]!.replace('"format":1', '"format":2');
  await writeFile(file, lines.join("\n"));

  const reopened = await SessionJournalStorage.open(config, context);
  assert.equal(reopened.sessionIdFor(1), undefined);
  const [refusal] = reopened.refusals();
  assert.equal(refusal?.kind, "unsupported");
  assert.equal(refusal?.file, file);
  assert.match(refusal?.message ?? "", /newer version/);
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("a failed append is typed, stores nothing, and leaves the store usable", async () => {
  const { dir, config, storage } = await tempStore({ compression: "none" });
  const rootId = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);

  // A registered session whose journal path is a directory: the header publish sees the
  // path and skips, and the append cannot open it. The append fails before writing a byte,
  // so there is no partial frame; the batch memory adopted still must not be served.
  const otherConversation = await storage.mintId<ConversationId>();
  const otherId = storage.registerConversation(otherConversation, { cwd: CWD });
  await mkdir(journalPath(config.root, CWD, otherId, "none"), { recursive: true });
  await assert.rejects(
    storage.commit(
      [[{ type: "conversation", value: { id: otherConversation } }]],
      () => {
        throw new Error("a failed append must not deliver a receipt");
      },
      context,
    ),
    (error: unknown) => {
      assert.equal((error as { name?: string }).name, "SessionJournalAppendError");
      assert.equal((error as { code?: string }).code, "SESSION_JOURNAL_APPEND_FAILED");
      assert.equal((error as { attempts?: number }).attempts, 1);
      assert.match(String(error), /append failed/);
      return true;
    },
  );
  // The batch memory had adopted is rolled back with the journal: it is not served.
  assert.equal(await storage.conversation(otherConversation, context), undefined);
  // The store still commits and serves the healthy session.
  const healthyEntry = await storage.mintId<EntryId>();
  await commitWrites(
    storage,
    [
      {
        type: "entry",
        value: {
          id: healthyEntry,
          conversationId: 1 as ConversationId,
          kind: "message",
          data: {},
        },
      },
    ] as never,
    context,
  );
  assert.equal(
    (
      await storage.scanEntries(
        { conversationId: 1 as ConversationId, order: "ascending" },
        10,
        undefined,
        context,
      )
    ).items.length,
    1,
  );
  await storage.close(context);
  const reopened = await SessionJournalStorage.open(config, context);
  assert.equal(reopened.sessionIdFor(1), rootId);
  assert.equal(
    (
      await reopened.scanEntries(
        { conversationId: 1 as ConversationId, order: "ascending" },
        10,
        undefined,
        context,
      )
    ).items.length,
    1,
  );
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("the same session id in two project directories is refused", async () => {
  const { dir, config, storage } = await tempStore();
  const id = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  await storage.close(context);
  const source = join(config.root, "--home-tester-project--", id);
  const target = join(config.root, "--other-project--", id);
  await mkdir(target, { recursive: true });
  await copyFile(join(source, journalFileName("zstd")), join(target, journalFileName("zstd")));
  await assert.rejects(SessionJournalStorage.open(config, context), /duplicate session id/);
  await rm(dir, { recursive: true, force: true });
});

// Upstream's conformance suite is the contract oracle for a
// custom Storage backend. Register it with node:test's runner.
const expectLike = (actual: unknown) => ({
  toBe: (expected: unknown) => assert.strictEqual(actual, expected),
  toEqual: (expected: unknown) => assert.deepStrictEqual(actual, expected),
  toMatchObject: (expected: unknown) => assert.partialDeepStrictEqual?.(actual, expected),
  toBeTruthy: () => assert.ok(actual),
  toBeGreaterThan: (expected: number) => assert.ok((actual as number) > expected),
  rejects: {
    toThrow: async (message: string) => {
      await assert.rejects(Promise.resolve(actual), (error: unknown) => {
        assert.ok(String((error as Error | undefined)?.message ?? error).includes(message));
        return true;
      });
    },
  },
});

registerStorageConformance(
  {
    describe,
    expect: expectLike,
    it: (name, run) => test(name, run),
  },
  "SessionJournalStorage",
  async (use) => {
    const dir = await mkdtemp(join(tmpdir(), "da-session-conformance-"));
    const config = sessionStorageConfig(dir);
    const storage = await SessionJournalStorage.open(config, context);
    try {
      await use(storage);
    } finally {
      await storage.close(context).catch(() => {});
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test("directories are private and the journal file is owner-only", async () => {
  const { dir, config, storage } = await tempStore();
  const id = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  const root = await stat(config.root);
  const project = await stat(join(config.root, "--home-tester-project--"));
  const session = await stat(join(config.root, "--home-tester-project--", id));
  const file = await stat(journalPath(config.root, CWD, id, "zstd"));
  assert.equal(root.mode & 0o077, 0);
  assert.equal(project.mode & 0o077, 0);
  assert.equal(session.mode & 0o077, 0);
  assert.equal(file.mode & 0o077, 0);
  await storage.close(context);
  await rm(dir, { recursive: true, force: true });
});

test("the config seam defaults root and zstd, honors an explicit root, and rejects bad values", () => {
  const dataDir = "/data/da";
  assert.equal(configOf(dataDir, {}).root, join(dataDir, "sessions"));
  assert.equal(configOf(dataDir, {}).compression, "zstd");
  assert.equal(
    configOf(dataDir, { DURABLE_AGENTS_SESSION_COMPRESSION: "none" }).compression,
    "none",
  );
  assert.equal(configOf(dataDir, {}, { root: "/custom", compression: "none" }).root, "/custom");
  assert.throws(() => parseCompression("brotli"), /must be "zstd" or "none"/);
});

test("an ownerless fork inherits the parent cwd and keeps parentSession without origin", async () => {
  const { dir, storage } = await tempStore();
  const parent = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  const forkConversation = await storage.mintId();
  storage.registerConversation(forkConversation, { parentConversationId: "1" });
  await commitWrites(
    storage,
    [
      {
        type: "conversation",
        value: {
          id: forkConversation,
          parent: { conversationId: 1 as ConversationId, at: 1 as never },
        },
      },
    ] as never,
    context,
  );
  const fork = storage
    .sessionHeaders()
    .find((header) => header.conversation === String(forkConversation));
  assert.equal(fork?.parentSession, parent);
  assert.equal(fork?.origin, undefined);
  assert.equal(fork?.cwd, CWD);
  assert.match(fork?.id ?? "", /^session-/);
  await storage.close(context);
  await rm(dir, { recursive: true, force: true });
});
