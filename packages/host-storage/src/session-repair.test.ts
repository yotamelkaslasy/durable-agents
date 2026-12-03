import assert from "node:assert/strict";
import {
  appendFile,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import type { ConversationId, EntryId, StorageWrite } from "@earendil-works/pi-durable";
import { journalPath } from "./session-layout.js";
import { sessionStorageConfig, type SessionStorageConfig } from "./session-config.js";
import { SessionJournalStorage } from "./session-journal.js";
import { planSessionRepair, repairSession, salvageSession } from "./session-repair.js";
import { compressZstdFrame, scanZstdFrames } from "./zstd-frames.js";

const context = {} as never;
const CWD = "/home/tester/project";

function conversation(id: number): StorageWrite {
  return { type: "conversation", value: { id: id as ConversationId } };
}

function entry(id: EntryId, text: string): StorageWrite {
  return {
    type: "entry",
    value: { id, conversationId: 1 as ConversationId, kind: "message", data: { text } },
  };
}

interface Fixture {
  readonly dir: string;
  readonly config: SessionStorageConfig;
  readonly id: string;
  readonly file: string;
}

async function buildSession(compression: "zstd" | "none" = "zstd", text = "one"): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), "da-repair-"));
  const config = { ...sessionStorageConfig(dir), compression };
  const storage = await SessionJournalStorage.open(config, context);
  const id = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  await commitWrites(storage, [entry(await storage.mintId<EntryId>(), text)], context);
  await commitWrites(storage, [entry(await storage.mintId<EntryId>(), "two")], context);
  await storage.close(context);
  return { dir, config, id, file: journalPath(config.root, CWD, id, compression) };
}

/** A session whose creation commit lives in its parent's journal (a subagent child). */
async function buildChildSession(): Promise<Fixture & { readonly parentId: string }> {
  const dir = await mkdtemp(join(tmpdir(), "da-repair-child-"));
  const config = sessionStorageConfig(dir);
  const storage = await SessionJournalStorage.open(config, context);
  const parentId = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  const childConversation = await storage.mintId<ConversationId>();
  const taskId = await storage.mintId();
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
    ] as never,
    context,
  );
  await storage.close(context);
  return {
    dir,
    config,
    id: childId,
    file: journalPath(config.root, CWD, childId, "zstd"),
    parentId,
  };
}

/**
 * Damage the last complete frame's record without breaking the frame: the journal stays
 * structurally sound and the record inside it fails to parse.
 */
async function corruptLastFrame(file: string): Promise<void> {
  const buffer = await readFile(file);
  const frames = scanZstdFrames(buffer).frames;
  const last = frames.at(-1);
  assert.ok(last !== undefined);
  const replacement = await compressZstdFrame("{not json}\n");
  await writeFile(
    file,
    Buffer.concat([buffer.subarray(0, last.start), replacement, buffer.subarray(last.end)]),
  );
}

async function snapshot(root: string): Promise<Record<string, string>> {
  const entries: Record<string, string> = {};
  const walk = async (directory: string): Promise<void> => {
    for (const child of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, child.name);
      if (child.isDirectory()) await walk(path);
      else {
        const info = await stat(path);
        entries[path] = `${info.size}:${info.mtimeMs}`;
      }
    }
  };
  await walk(root);
  return entries;
}

async function entriesOf(config: SessionStorageConfig, conversationId: number): Promise<number> {
  const storage = await SessionJournalStorage.open(config, context);
  try {
    const page = await storage.scanEntries(
      { conversationId: conversationId as ConversationId, order: "ascending" },
      100,
      undefined,
      context,
    );
    return page.items.length;
  } finally {
    await storage.close(context);
  }
}

test("salvage copies the complete records into a new session and leaves the source alone", async () => {
  const { dir, config, id, file } = await buildSession();
  await corruptLastFrame(file);
  const before = await readFile(file);
  const listing = await snapshot(config.root);
  const report = await salvageSession({
    root: config.root,
    sessionId: id,
    compression: "zstd",
    context,
    to: "session-copy",
  });
  assert.equal(report.targetId, "session-copy");
  assert.equal(report.source, file);
  assert.equal(report.copiedRecords, 2);
  assert.equal(report.copiedEntries, 1);
  assert.equal(report.droppedRecords, 1);
  assert.equal(report.firstDropped?.record, 4);
  assert.match(report.firstDropped?.message ?? "", /invalid JSON/);
  assert.deepEqual(await readFile(file), before);
  const after = await snapshot(config.root);
  for (const [path, stamp] of Object.entries(listing)) assert.equal(after[path], stamp);
  // The copy is an ordinary session: the store serves it and still refuses the source.
  const reopened = await SessionJournalStorage.open(config, context);
  try {
    assert.equal(reopened.sessionIdFor(1), "session-copy");
    assert.deepEqual(
      reopened.refusals().map((refusal) => refusal.sessionId),
      [id],
    );
  } finally {
    await reopened.close(context);
  }
  assert.equal(await entriesOf(config, 1), 1);
  assert.deepEqual(await readFile(file), before);
  await rm(dir, { recursive: true, force: true });
});

test("salvage without --to picks a fresh id that reopens with the copied entries", async () => {
  const { dir, config, id, file } = await buildSession();
  await corruptLastFrame(file);
  const report = await salvageSession({
    root: config.root,
    sessionId: id,
    compression: "zstd",
    context,
  });
  assert.match(report.targetId, /^session-[0-9a-f-]{36}$/);
  assert.notEqual(report.targetId, id);
  assert.equal(await entriesOf(config, 1), 1);
  await rm(dir, { recursive: true, force: true });
});

test("a second salvage to the same id is refused and writes nothing", async () => {
  const { dir, config, id, file } = await buildSession();
  await corruptLastFrame(file);
  await salvageSession({
    root: config.root,
    sessionId: id,
    compression: "zstd",
    context,
    to: "session-copy",
  });
  const listing = await snapshot(config.root);
  await assert.rejects(
    salvageSession({
      root: config.root,
      sessionId: id,
      compression: "zstd",
      context,
      to: "session-copy",
    }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "target-exists");
      return true;
    },
  );
  assert.deepEqual(await snapshot(config.root), listing);
  await rm(dir, { recursive: true, force: true });
});

test("salvage refuses a served journal, a torn tail, a newer generation and a tombstone", async () => {
  const served = await buildSession();
  await assert.rejects(
    salvageSession({
      root: served.config.root,
      sessionId: served.id,
      compression: "zstd",
      context,
    }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "healthy");
      return true;
    },
  );
  await rm(served.dir, { recursive: true, force: true });

  const torn = await buildSession();
  const size = (await readFile(torn.file)).length;
  await truncate(torn.file, size - 4);
  const tornBytes = await readFile(torn.file);
  await assert.rejects(
    salvageSession({ root: torn.config.root, sessionId: torn.id, compression: "zstd", context }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "torn-tail");
      assert.match((error as Error).message, /repair/);
      return true;
    },
  );
  assert.deepEqual(await readFile(torn.file), tornBytes);
  await rm(torn.dir, { recursive: true, force: true });

  const newer = await buildSession();
  await rename(newer.file, join(dirname(newer.file), "session.v2.jsonl.zstd"));
  await assert.rejects(
    salvageSession({ root: newer.config.root, sessionId: newer.id, compression: "zstd", context }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "unsupported");
      return true;
    },
  );
  await rm(newer.dir, { recursive: true, force: true });

  const deleted = await buildSession();
  await writeFile(
    join(deleted.config.root, "deleted-sessions.json"),
    `${JSON.stringify({ format: 1, sessions: [{ sessionId: deleted.id, conversationId: "1" }] })}\n`,
  );
  await assert.rejects(
    salvageSession({
      root: deleted.config.root,
      sessionId: deleted.id,
      compression: "zstd",
      context,
    }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "tombstoned");
      return true;
    },
  );
  await rm(deleted.dir, { recursive: true, force: true });
});

test("salvage refuses a journal whose conversation was created in another journal", async () => {
  const { dir, config, id, file, parentId } = await buildChildSession();
  assert.notEqual(parentId, id);
  await appendFile(file, Buffer.from("not-a-zstandard-frame"));
  await assert.rejects(
    salvageSession({ root: config.root, sessionId: id, compression: "zstd", context }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "no-creation-commit");
      assert.match((error as Error).message, /creation commit/);
      return true;
    },
  );
  await rm(dir, { recursive: true, force: true });
});

test("salvage refuses a store whose hard-delete ledger is unreadable", async () => {
  const { dir, config, id, file } = await buildSession();
  await corruptLastFrame(file);
  await writeFile(join(config.root, "deleted-sessions.json"), "{not json");
  await assert.rejects(
    salvageSession({ root: config.root, sessionId: id, compression: "zstd", context }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "unreadable-ledger");
      assert.match((error as Error).message, /resurrected/);
      return true;
    },
  );
  await rm(dir, { recursive: true, force: true });
});

test("a plain torn tail with a multi-byte record is served, so salvage refuses it", async () => {
  const { dir, config, id, file } = await buildSession("none", "héllo 🙂");
  const original = await readFile(file, "utf8");
  await appendFile(file, '{"format":1,"type":"commit"');
  const withTail = await readFile(file);
  await assert.rejects(
    salvageSession({ root: config.root, sessionId: id, compression: "none", context }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "torn-tail");
      return true;
    },
  );
  assert.deepEqual(await readFile(file), withTail);
  // The ordinary store serves the same bytes after its own repair: inspect was right, and
  // salvage refusing is what keeps the store from holding a duplicate conversation.
  const reopened = await SessionJournalStorage.open(config, context);
  try {
    assert.equal(reopened.sessionIdFor(1), id);
    assert.deepEqual(reopened.refusals(), []);
  } finally {
    await reopened.close(context);
  }
  assert.equal(await readFile(file, "utf8"), original);
  await rm(dir, { recursive: true, force: true });
});

test("salvage refuses a target id another session already owns", async () => {
  const { dir, config, id, file } = await buildSession();
  const otherCwd = "/home/tester/other-project";
  const storage = await SessionJournalStorage.open(config, context);
  const otherConversation = await storage.mintId<ConversationId>();
  const otherId = storage.registerConversation(otherConversation, { cwd: otherCwd });
  await commitWrites(
    storage,
    [{ type: "conversation", value: { id: otherConversation } }],
    context,
  );
  await storage.close(context);
  await corruptLastFrame(file);
  await assert.rejects(
    salvageSession({
      root: config.root,
      sessionId: id,
      compression: "zstd",
      context,
      to: otherId,
    }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "target-exists");
      assert.match((error as Error).message, new RegExp(otherId));
      return true;
    },
  );
  await rm(dir, { recursive: true, force: true });
});

test("salvage refuses a target that is the source's own id", async () => {
  const { dir, config, id, file } = await buildSession();
  await corruptLastFrame(file);
  await assert.rejects(
    salvageSession({ root: config.root, sessionId: id, compression: "zstd", context, to: id }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "invalid-target");
      return true;
    },
  );
  await rm(dir, { recursive: true, force: true });
});

test("repair plans a torn tail without writing, then writes a backup and truncates", async () => {
  const { dir, config, id, file } = await buildSession();
  const size = (await readFile(file)).length;
  await truncate(file, size - 4);
  const original = await readFile(file);
  const listing = await snapshot(dir);
  const plan = await planSessionRepair({ root: config.root, sessionId: id, compression: "zstd" });
  assert.equal(plan.file, file);
  assert.equal(plan.from, original.length);
  assert.ok(plan.to < plan.from);
  assert.equal(plan.records, 3);
  assert.match(plan.backupFile, /\.bak-/);
  assert.deepEqual(await snapshot(dir), listing);

  const report = await repairSession({ root: config.root, sessionId: id, compression: "zstd" });
  assert.ok(report.backupFile.startsWith(`${plan.file}.bak-`));
  assert.deepEqual(await readFile(report.backupFile), original);
  assert.equal((await readFile(file)).length, plan.to);
  assert.equal(report.recordsAfter, plan.records);
  assert.equal(await entriesOf(config, 1), 1);
  await rm(dir, { recursive: true, force: true });
});

test("repair refuses an interior malformed record and points at salvage", async () => {
  const { dir, config, id, file } = await buildSession();
  await corruptLastFrame(file);
  const before = await snapshot(dir);
  await assert.rejects(
    planSessionRepair({ root: config.root, sessionId: id, compression: "zstd" }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "unrepairable");
      assert.match((error as Error).message, /salvage/);
      assert.match((error as Error).message, /record 4/);
      return true;
    },
  );
  await assert.rejects(
    repairSession({ root: config.root, sessionId: id, compression: "zstd" }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "unrepairable");
      return true;
    },
  );
  assert.deepEqual(await snapshot(dir), before);
  await rm(dir, { recursive: true, force: true });
});

test("repair refuses a served journal and a tombstoned one", async () => {
  const served = await buildSession();
  await assert.rejects(
    planSessionRepair({ root: served.config.root, sessionId: served.id, compression: "zstd" }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "healthy");
      return true;
    },
  );
  await rm(served.dir, { recursive: true, force: true });

  const deleted = await buildSession();
  await writeFile(
    join(deleted.config.root, "deleted-sessions.json"),
    `${JSON.stringify({ format: 1, sessions: [{ sessionId: deleted.id, conversationId: "1" }] })}\n`,
  );
  await assert.rejects(
    planSessionRepair({ root: deleted.config.root, sessionId: deleted.id, compression: "zstd" }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "tombstoned");
      return true;
    },
  );
  await rm(deleted.dir, { recursive: true, force: true });
});

test("repair truncates a plain journal at the last newline and serves it again", async () => {
  const { dir, config, id, file } = await buildSession("none");
  const original = await readFile(file, "utf8");
  await appendFile(file, '{"format":1,"type":"commit"');
  const plan = await planSessionRepair({ root: config.root, sessionId: id, compression: "none" });
  assert.equal(plan.to, Buffer.byteLength(original));
  const report = await repairSession({ root: config.root, sessionId: id, compression: "none" });
  assert.equal(await readFile(file, "utf8"), original);
  assert.ok(report.backupFile.length > 0);
  assert.equal(await entriesOf(config, 1), 2);
  await rm(dir, { recursive: true, force: true });
});
