import assert from "node:assert/strict";
import {
  appendFile,
  copyFile,
  mkdir,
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
import { inspectJournalFile, inspectStore } from "./inspect.js";
import { sessionStorageConfig, type SessionStorageConfig } from "./session-config.js";
import { SessionJournalStorage } from "./session-journal.js";
import { journalFileName, journalPath } from "./session-layout.js";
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

async function tempStore(compression: "zstd" | "none" = "zstd"): Promise<{
  readonly dir: string;
  readonly config: SessionStorageConfig;
}> {
  const dir = await mkdtemp(join(tmpdir(), "da-inspect-"));
  return { dir, config: { ...sessionStorageConfig(dir), compression } };
}

/** A served session: a header, the creating commit and two entries, each in its own frame. */
async function buildSession(
  compression: "zstd" | "none" = "zstd",
  text = "one",
): Promise<{
  readonly dir: string;
  readonly config: SessionStorageConfig;
  readonly id: string;
  readonly file: string;
}> {
  const { dir, config } = await tempStore(compression);
  const storage = await SessionJournalStorage.open(config, context);
  const id = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(storage, [conversation(1)], context);
  await commitWrites(storage, [entry(await storage.mintId<EntryId>(), text)], context);
  await commitWrites(storage, [entry(await storage.mintId<EntryId>(), "two")], context);
  await storage.close(context);
  return { dir, config, id, file: journalPath(config.root, CWD, id, compression) };
}

async function framesOf(file: string): Promise<Buffer[]> {
  const buffer = await readFile(file);
  return scanZstdFrames(buffer).frames.map((frame) => buffer.subarray(frame.start, frame.end));
}

/** Replace one complete frame with a frame that decompresses to `text`. */
async function replaceFrame(file: string, index: number, text: string): Promise<void> {
  const frames = await framesOf(file);
  frames[index] = await compressZstdFrame(text);
  await writeFile(file, Buffer.concat(frames));
}

/** Every file under the store root with its size and mtime: proof that nothing was written. */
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

test("a served journal reports its header, record count and the whole file as good", async () => {
  const { dir, config, id, file } = await buildSession();
  const store = await inspectStore(config.root, { compression: "zstd" });
  assert.deepEqual(store.storeErrors, []);
  assert.equal(store.journals.length, 1);
  const [journal] = store.journals;
  assert.equal(journal?.sessionId, id);
  assert.equal(journal?.file, file);
  assert.equal(journal?.verdict, "served");
  assert.equal(journal?.kind, undefined);
  assert.equal(journal?.failure, undefined);
  assert.equal(journal?.tornTail, undefined);
  assert.equal(journal?.records, 4);
  assert.equal(journal?.entries, 2);
  assert.equal(journal?.fileSize, (await stat(file)).size);
  assert.equal(journal?.lastGoodOffset, journal?.fileSize);
  assert.equal(journal?.header?.id, id);
  assert.equal(journal?.header?.conversation, "1");
  assert.equal(journal?.header?.cwd, CWD);
  await rm(dir, { recursive: true, force: true });
});

test("inspect writes nothing: same bytes and mtimes before and after", async () => {
  const { dir, config } = await buildSession();
  const before = await snapshot(dir);
  await inspectStore(config.root, { compression: "zstd" });
  await inspectStore(config.root, { compression: "zstd" });
  assert.deepEqual(await snapshot(dir), before);
  await rm(dir, { recursive: true, force: true });
});

test("a torn tail is reported separately from a refusal and is not repaired on inspect", async () => {
  const { dir, config, file } = await buildSession();
  const size = (await readFile(file)).length;
  await truncate(file, size - 4);
  const before = await snapshot(dir);
  const store = await inspectStore(config.root, { compression: "zstd" });
  const [journal] = store.journals;
  assert.equal(journal?.verdict, "torn-tail");
  assert.equal(journal?.kind, undefined);
  assert.equal(journal?.failure, undefined);
  // The last frame is cut off, so the record it carried is not a complete record.
  assert.equal(journal?.records, 3);
  assert.equal(journal?.tornTail?.offset, journal?.lastGoodOffset);
  assert.equal(journal?.tornTail?.bytes, size - 4 - (journal?.lastGoodOffset ?? 0));
  assert.ok((journal?.lastGoodOffset ?? size) < size - 4);
  // Inspect must not do what open does: the file is still torn.
  assert.equal((await readFile(file)).length, size - 4);
  assert.deepEqual(await snapshot(dir), before);
  await rm(dir, { recursive: true, force: true });
});

test("a malformed interior record is a corrupt refusal with the failing record and offset", async () => {
  const { dir, config, id, file } = await buildSession();
  await replaceFrame(file, 3, "{not json}\n");
  const before = await snapshot(dir);
  const store = await inspectStore(config.root, { compression: "zstd" });
  const [journal] = store.journals;
  assert.equal(journal?.sessionId, id);
  assert.equal(journal?.verdict, "corrupt");
  assert.equal(journal?.kind, "corrupt");
  assert.equal(journal?.records, 3);
  assert.equal(journal?.failure?.record, 4);
  assert.match(journal?.failure?.message ?? "", /invalid JSON/);
  assert.ok((journal?.failure?.offset ?? -1) >= 0);
  // Every frame is structurally complete; only a record inside the last one is bad.
  assert.equal(journal?.lastGoodOffset, journal?.fileSize);
  assert.deepEqual(await snapshot(dir), before);
  await rm(dir, { recursive: true, force: true });
});

test("garbage after a sound header keeps the header facts and the complete records", async () => {
  const { dir, config, id, file } = await buildSession();
  const original = await readFile(file);
  await writeFile(file, Buffer.concat([original, Buffer.from("not-a-zstandard-frame")]));
  const [journal] = (await inspectStore(config.root, { compression: "zstd" })).journals;
  assert.equal(journal?.sessionId, id);
  assert.equal(journal?.verdict, "corrupt");
  assert.equal(journal?.kind, "corrupt");
  assert.equal(journal?.records, 4);
  assert.equal(journal?.header?.id, id);
  assert.match(journal?.failure?.message ?? "", /invalid frame magic/);
  assert.equal(journal?.lastGoodOffset, original.length);
  await rm(dir, { recursive: true, force: true });
});

test("a record format bump is unsupported, not corrupt", async () => {
  const { dir, config, file } = await buildSession("none");
  const text = await readFile(file, "utf8");
  await writeFile(file, text.replace('"format":1', '"format":2'));
  const [journal] = (await inspectStore(config.root, { compression: "none" })).journals;
  assert.equal(journal?.verdict, "unsupported");
  assert.equal(journal?.kind, "unsupported");
  assert.match(journal?.failure?.message ?? "", /newer version/);
  assert.equal(journal?.header?.conversation, "1");
  await rm(dir, { recursive: true, force: true });
});

test("a newer journal generation is unsupported and still names the file", async () => {
  const { dir, config, file } = await buildSession();
  const newer = join(dirname(file), "session.v2.jsonl.zstd");
  await rename(file, newer);
  const [journal] = (await inspectStore(config.root, { compression: "zstd" })).journals;
  assert.equal(journal?.file, newer);
  assert.equal(journal?.verdict, "unsupported");
  assert.equal(journal?.kind, "unsupported");
  assert.match(journal?.failure?.message ?? "", /generation 2/);
  assert.equal(journal?.records, 4);
  await rm(dir, { recursive: true, force: true });
});

test("a flat journal in a project directory is a store-level error beside the journals", async () => {
  const { dir, config } = await buildSession();
  await writeFile(join(config.root, "--home-tester-project--", "legacy.jsonl"), "{}\n");
  const store = await inspectStore(config.root, { compression: "zstd" });
  assert.equal(store.journals.length, 1);
  assert.equal(store.storeErrors.length, 1);
  assert.match(store.storeErrors[0] ?? "", /unsupported flat-file session layout/);
  await rm(dir, { recursive: true, force: true });
});

test("a mixed encoding is a store-level error and yields no journal for that directory", async () => {
  const { dir, config, id } = await buildSession();
  await writeFile(join(config.root, "--home-tester-project--", id, "session.v1.jsonl"), "{}\n");
  const store = await inspectStore(config.root, { compression: "zstd" });
  assert.deepEqual(store.journals, []);
  assert.equal(store.storeErrors.length, 1);
  assert.match(store.storeErrors[0] ?? "", /one root belongs to one encoding/);
  await rm(dir, { recursive: true, force: true });
});

test("a tombstoned journal is a completed delete, not a refusal", async () => {
  const { dir, config, id } = await buildSession();
  await writeFile(
    join(config.root, "deleted-sessions.json"),
    `${JSON.stringify({ format: 1, sessions: [{ sessionId: id, conversationId: "1" }] })}\n`,
  );
  const [journal] = (await inspectStore(config.root, { compression: "zstd" })).journals;
  assert.equal(journal?.verdict, "tombstoned");
  assert.equal(journal?.kind, undefined);
  assert.equal(journal?.failure, undefined);
  await rm(dir, { recursive: true, force: true });
});

test("an unreadable hard-delete ledger is a store-level error, not an empty ledger", async () => {
  const { dir, config, id } = await buildSession();
  await writeFile(join(config.root, "deleted-sessions.json"), "{not json");
  const store = await inspectStore(config.root, { compression: "zstd" });
  assert.equal(store.storeErrors.length, 1);
  assert.match(store.storeErrors[0] ?? "", /invalid JSON/);
  // The journal itself is still described; the ledger error is what open would refuse on.
  assert.equal(store.journals[0]?.sessionId, id);
  assert.equal(store.journals[0]?.verdict, "served");
  await rm(dir, { recursive: true, force: true });
});

test("a missing store root is an empty store, not a damage report", async () => {
  const { dir, config } = await buildSession();
  const store = await inspectStore(join(config.root, "missing"), { compression: "zstd" });
  assert.deepEqual(store.journals, []);
  assert.deepEqual(store.storeErrors, []);
  await rm(dir, { recursive: true, force: true });
});

test("a plain journal with a multi-byte record and a torn tail is torn-tail, not corrupt", async () => {
  const { dir, config, id, file } = await buildSession("none", "héllo 🙂");
  const original = await readFile(file, "utf8");
  // A partial last line: the store truncates it at the last newline and serves the session.
  await appendFile(file, '{"format":1,"type":"commit"');
  const [journal] = (await inspectStore(config.root, { compression: "none" })).journals;
  assert.equal(journal?.verdict, "torn-tail");
  assert.equal(journal?.kind, undefined);
  assert.equal(journal?.records, 4);
  assert.equal(journal?.lastGoodOffset, Buffer.byteLength(original));
  assert.equal(journal?.tornTail?.offset, Buffer.byteLength(original));
  // The ordinary store agrees: the same bytes are served, with the tail repaired.
  const reopened = await SessionJournalStorage.open(config, context);
  try {
    assert.equal(reopened.sessionIdFor(1), id);
    assert.deepEqual(reopened.refusals(), []);
  } finally {
    await reopened.close(context);
  }
  await rm(dir, { recursive: true, force: true });
});

test("a duplicate session id in two project directories is a store-level error", async () => {
  const { dir, config, id, file } = await buildSession();
  const otherProject = join(config.root, "--other-project--", id);
  await mkdir(otherProject, { recursive: true });
  await copyFile(file, join(otherProject, journalFileName("zstd")));
  const store = await inspectStore(config.root, { compression: "zstd" });
  assert.equal(store.journals.length, 2);
  assert.equal(store.storeErrors.filter((error) => /duplicate session id/.test(error)).length, 1);
  await rm(dir, { recursive: true, force: true });
});

test("a duplicate conversation under two session ids is a store-level error", async () => {
  const { dir, config, id, file } = await buildSession("none");
  const text = await readFile(file, "utf8");
  const lines = text.split("\n");
  lines[0] = lines[0]!.replace(`"id":"${id}"`, '"id":"session-other"');
  const otherProject = join(config.root, "--other-project--", "session-other");
  await mkdir(otherProject, { recursive: true });
  await writeFile(join(otherProject, journalFileName("none")), lines.join("\n"));
  const store = await inspectStore(config.root, { compression: "none" });
  assert.equal(store.storeErrors.filter((error) => /duplicate conversation/.test(error)).length, 1);
  await rm(dir, { recursive: true, force: true });
});

test("one journal file can be inspected alone", async () => {
  const { dir, file, id } = await buildSession();
  const journal = await inspectJournalFile(file, "zstd");
  assert.equal(journal.sessionId, id);
  assert.equal(journal.verdict, "served");
  assert.equal(journal.records, 4);
  await rm(dir, { recursive: true, force: true });
});
