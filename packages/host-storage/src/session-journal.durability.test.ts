import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs, { fstatSync, statSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { access, mkdir, mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import type { ConversationId, StorageWrite } from "@earendil-works/pi-durable";
import { sessionStorageConfig } from "./session-config.js";
import type { SessionStorageConfig } from "./session-config.js";
import { SessionJournalAppendError, SessionJournalStorage } from "./session-journal.js";
import { journalPath } from "./session-layout.js";
import { scanZstdFrames } from "./zstd-frames.js";

const context = {} as never;
const CWD = "/kill/test";
const here = dirname(fileURLToPath(import.meta.url));
const hostStorageSource = join(here, "index.ts");
const repoRoot = join(here, "../../..");

async function tempStore(): Promise<{
  readonly dir: string;
  readonly config: SessionStorageConfig;
  readonly storage: SessionJournalStorage;
}> {
  const dir = await mkdtemp(join(tmpdir(), "da-journal-barrier-"));
  const config = sessionStorageConfig(dir);
  return { dir, config, storage: await SessionJournalStorage.open(config, context) };
}

function conversationWrite(id: number): StorageWrite {
  return { type: "conversation", value: { id: id as ConversationId } };
}

async function commitConversation(storage: SessionJournalStorage, id: number): Promise<void> {
  await storage.commit([[conversationWrite(id)]], () => {}, context);
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Record which files the store actually fsyncs. `FileHandle.prototype.sync` is the one
 * seam every barrier goes through, whether the handle was cached or opened just for the
 * sync; each call records the handle's inode, which is compared with the journal's.
 * The returned seam can also inject one failure for a chosen file.
 */
interface SyncSpy {
  readonly synced: ReadonlySet<bigint>;
  failNext(file: string): void;
  inoOf(file: string): bigint;
  restore(): void;
}

async function installSyncSpy(): Promise<SyncSpy> {
  const probe = await open(process.execPath, "r");
  const prototype = Object.getPrototypeOf(probe) as {
    readonly fd: number;
    sync(this: { readonly fd: number }): Promise<void>;
  };
  await probe.close();
  const syncProperty = Object.getOwnPropertyDescriptor(prototype, "sync");
  if (syncProperty === undefined || typeof syncProperty.value !== "function") {
    throw new Error("FileHandle.prototype.sync is not a method");
  }
  const originalSync = syncProperty.value as (this: { readonly fd: number }) => Promise<void>;
  const synced = new Set<bigint>();
  const failures = new Set<bigint>();
  prototype.sync = async function (this: { readonly fd: number }): Promise<void> {
    const ino = fstatSync(this.fd, { bigint: true }).ino;
    if (failures.delete(ino)) throw new Error("injected journal sync failure");
    await originalSync.call(this);
    synced.add(ino);
  };
  return {
    synced,
    failNext(file) {
      failures.add(statSync(file, { bigint: true }).ino);
    },
    inoOf(file) {
      return statSync(file, { bigint: true }).ino;
    },
    restore() {
      Object.defineProperty(prototype, "sync", syncProperty);
    },
  };
}

test("a delete still syncs a surviving journal on flush and never recreates the deleted one", async () => {
  const { dir, config, storage } = await tempStore();
  const spy = await installSyncSpy();
  try {
    const survivingId = storage.registerConversation(1, { cwd: CWD });
    await commitConversation(storage, 1);
    const deletedId = storage.registerConversation(2, { cwd: CWD });
    await commitConversation(storage, 2);
    // Neither journal has passed a barrier: both commits are accepted but unsynced.
    await storage.deleteSessions([deletedId]);
    assert.equal(storage.sessionIdFor(2), undefined);

    const survivingFile = journalPath(config.root, CWD, survivingId, "zstd");
    const deletedFile = journalPath(config.root, CWD, deletedId, "zstd");
    await storage.flush();
    assert.ok(
      spy.synced.has(spy.inoOf(survivingFile)),
      "flush syncs the surviving journal's accepted commit",
    );
    // The deleted journal's dirty entry was dropped, not retried against a recreated file.
    assert.equal(await fileExists(deletedFile), false);
    assert.equal(await fileExists(dirname(deletedFile)), false);

    await storage.close(context);
    const reopened = await SessionJournalStorage.open(config, context);
    assert.deepEqual(await reopened.conversation(1 as ConversationId, context), { id: 1 });
    assert.equal(await reopened.conversation(2 as ConversationId, context), undefined);
    await reopened.close(context);
  } finally {
    spy.restore();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a delete still syncs a surviving journal on close", async () => {
  const { dir, config, storage } = await tempStore();
  const spy = await installSyncSpy();
  try {
    const survivingId = storage.registerConversation(1, { cwd: CWD });
    await commitConversation(storage, 1);
    const deletedId = storage.registerConversation(2, { cwd: CWD });
    await commitConversation(storage, 2);
    await storage.deleteSessions([deletedId]);

    const survivingFile = journalPath(config.root, CWD, survivingId, "zstd");
    await storage.close(context);
    assert.ok(
      spy.synced.has(spy.inoOf(survivingFile)),
      "close syncs the surviving journal's accepted commit",
    );
  } finally {
    spy.restore();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an append-failure reload keeps another journal dirty for the next barrier", async () => {
  const { dir, config, storage } = await tempStore();
  const spy = await installSyncSpy();
  try {
    await commitConversation(storage, 1);
    const thirdId = storage.registerConversation(2, { cwd: CWD });
    await commitConversation(storage, 2);
    const failingId = storage.registerConversation(3, { cwd: CWD });
    // A directory at the journal path makes the append fail after its header is skipped.
    await mkdir(journalPath(config.root, CWD, failingId, "zstd"), { recursive: true });

    await assert.rejects(
      storage.commit([[conversationWrite(3)]], () => {}, context),
      SessionJournalAppendError,
    );
    // The failed call's adopted batch is not served after the recovery replay.
    assert.equal(await storage.conversation(3 as ConversationId, context), undefined);

    const thirdFile = journalPath(config.root, CWD, thirdId, "zstd");
    await storage.flush();
    assert.ok(
      spy.synced.has(spy.inoOf(thirdFile)),
      "the next barrier syncs the journal the failed append did not roll back",
    );
  } finally {
    spy.restore();
    await storage.close(context);
    await rm(dir, { recursive: true, force: true });
  }
});

test("a failed sync rejects flush, stays dirty, and a later flush retries it", async () => {
  const { dir, config, storage } = await tempStore();
  const spy = await installSyncSpy();
  try {
    const survivingId = storage.registerConversation(1, { cwd: CWD });
    await commitConversation(storage, 1);
    const deletedId = storage.registerConversation(2, { cwd: CWD });
    await commitConversation(storage, 2);
    // The delete reload closes the surviving journal's cached handle; its dirty state must
    // survive so the retry below reaches the temporary-handle path.
    await storage.deleteSessions([deletedId]);

    const survivingFile = journalPath(config.root, CWD, survivingId, "zstd");
    spy.failNext(survivingFile);
    await assert.rejects(storage.flush(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(
        (error as Error & { code: string; file: string }).code,
        "SESSION_JOURNAL_SYNC_FAILED",
      );
      assert.equal((error as Error & { file: string }).file, survivingFile);
      assert.match(String(error.cause), /injected journal sync failure/);
      return true;
    });
    await storage.flush();
    assert.ok(spy.synced.has(spy.inoOf(survivingFile)), "the retry syncs the surviving journal");
  } finally {
    spy.restore();
    await storage.close(context);
    await rm(dir, { recursive: true, force: true });
  }
});

test("close reports both sync and handle-release failure while attempting every handle", async () => {
  const { dir, config, storage } = await tempStore();
  const syncSpy = await installSyncSpy();
  // FileHandle.close is an own bound method, not a prototype method. Wrap the
  // builtin open export before any journal handle is cached and restore it afterward.
  const promises = fs.promises;
  const originalOpen = promises.open;
  const closed = new Set<bigint>();
  let armed = false;
  let firstInode: bigint | undefined;
  promises.open = async (path, flags, mode) => {
    const handle = await originalOpen(path, flags, mode);
    const originalClose = handle.close.bind(handle);
    handle.close = async () => {
      if (armed) {
        const inode = fstatSync(handle.fd, { bigint: true }).ino;
        closed.add(inode);
        await originalClose();
        if (inode === firstInode) throw new Error("injected handle close failure");
        return;
      }
      await originalClose();
    };
    return handle;
  };
  syncBuiltinESMExports();
  try {
    const first = storage.registerConversation(1, { cwd: CWD });
    await commitConversation(storage, 1);
    const second = storage.registerConversation(2, { cwd: CWD });
    await commitConversation(storage, 2);
    const firstFile = journalPath(config.root, CWD, first, "zstd");
    firstInode = statSync(firstFile, { bigint: true }).ino;
    const secondInode = statSync(journalPath(config.root, CWD, second, "zstd"), {
      bigint: true,
    }).ino;
    syncSpy.failNext(firstFile);
    armed = true;
    await assert.rejects(storage.close(context), (error: unknown) => {
      assert.ok(error instanceof AggregateError, String(error));
      assert.equal(error.errors.length, 2);
      assert.ok(
        error.errors.some(
          (failure: unknown) =>
            failure instanceof Error &&
            "code" in failure &&
            failure.code === "SESSION_JOURNAL_SYNC_FAILED",
        ),
      );
      assert.ok(
        error.errors.some(
          (failure: unknown) =>
            failure instanceof Error &&
            failure.message.includes(firstFile) &&
            String(failure.cause).includes("injected handle close failure"),
        ),
      );
      return true;
    });
    assert.deepEqual(closed, new Set([firstInode, secondInode]));
  } finally {
    promises.open = originalOpen;
    syncBuiltinESMExports();
    syncSpy.restore();
    await storage.close(context).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * A commit that reached the store's flush barrier must survive a process that dies without
 * closing the store. The child commits, calls `flush()`, reports the receipt, and is
 * killed; the parent reopens the same directory. The barrier that makes this hold across an
 * OS crash — rather than only across a process kill — is the flush's fsync; a power-loss
 * claim is a contract, which the journal note records.
 */
test("a flushed commit survives a SIGKILL and replays on reopen", async () => {
  const dir = await mkdtemp(join(tmpdir(), "da-journal-kill-"));
  const config = sessionStorageConfig(dir);
  const childFile = join(dir, "writer.ts");
  await writeFile(
    childFile,
    [
      `import { SessionJournalStorage, sessionStorageConfig } from ${JSON.stringify(hostStorageSource)};`,
      ``,
      `const directory = String(process.argv[2]);`,
      `const context = {};`,
      `const storage = await SessionJournalStorage.open(sessionStorageConfig(directory), context);`,
      `const id = storage.registerConversation(1, { cwd: ${JSON.stringify(CWD)} });`,
      `const result = await storage.commit(`,
      `  [[{ type: "conversation", value: { id: 1 } }]],`,
      `  () => {},`,
      `  context,`,
      `);`,
      `await storage.flush();`,
      `process.stdout.write(\`flushed:\${String(result.stored)}:\${id}\\n\`);`,
      `// Stay alive with the store open: the parent kills this process, it never closes.`,
      `setInterval(() => {}, 1_000);`,
      ``,
    ].join("\n"),
  );

  const child = spawn("vpx", [childFile, dir], {
    cwd: repoRoot,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  const receipt = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`the writer never reported a commit; stderr: ${stderr}`));
    }, 60_000);
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      const end = stdout.indexOf("\n");
      if (end < 0) return;
      clearTimeout(timer);
      resolve(stdout.slice(0, end));
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      reject(
        new Error(
          `the writer exited before its receipt (code ${String(code)}, signal ${String(signal)}); stderr: ${stderr}`,
        ),
      );
    });
  });
  const [marker, stored, id] = receipt.split(":");
  assert.equal(marker, "flushed");
  assert.equal(stored, "1");
  assert.equal(typeof id, "string");
  child.kill("SIGKILL");
  await once(child, "exit");

  // The last frame is complete, not a torn tail: the commit ended at a frame boundary.
  const journal = journalPath(config.root, CWD, id!, "zstd");
  const scan = scanZstdFrames(await readFile(journal));
  assert.equal(scan.tornStart, undefined);
  assert.equal(scan.frames.length, 2);

  const reopened = await SessionJournalStorage.open(config, context);
  assert.deepEqual(await reopened.conversation(1 as ConversationId, context), { id: 1 });
  assert.equal(reopened.sessionIdFor(1), id);
  await reopened.close(context);
  await rm(dir, { recursive: true, force: true });
});
