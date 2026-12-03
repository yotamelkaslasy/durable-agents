import assert from "node:assert/strict";
import fs, { fstatSync, statSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ConversationId, EntryId, StorageWrite } from "@earendil-works/pi-durable";
import { journalPath } from "./session-layout.js";
import { compressZstdFrame, scanZstdFrames } from "./zstd-frames.js";
import { sessionStorageConfig } from "./session-config.js";
import {
  SessionJournalAppendError,
  SessionJournalCorruptionError,
  SessionJournalRecoveryError,
  SessionJournalStorage,
  SessionJournalSyncError,
} from "./session-journal.js";

const context = {} as never;
const cwd = "/non-default/project";
const conversation = (id: number): StorageWrite => ({
  type: "conversation",
  value: { id: id as ConversationId },
});
const entry = (id: EntryId): StorageWrite => ({
  type: "entry",
  value: {
    id,
    conversationId: 1 as ConversationId,
    kind: "message",
    data: { text: "fault" },
  },
});

async function fixture(run: (dir: string, storage: SessionJournalStorage) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "da-recovery-journal-"));
  const storage = await SessionJournalStorage.open(
    sessionStorageConfig(dir, {}, { compression: "none" }),
    context,
  );
  try {
    await run(dir, storage);
  } finally {
    await storage.close(context).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
}

async function injectAppendFailure(file: string, count: number, onFailure?: () => Promise<void>) {
  const probe = await open(process.execPath, "r");
  const prototype = Object.getPrototypeOf(probe) as {
    readonly fd: number;
    write(
      this: { readonly fd: number },
      data: Uint8Array,
      offset: number,
      length: number,
      position: number | null,
    ): Promise<{ bytesWritten: number; buffer: Uint8Array }>;
  };
  await probe.close();
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "write")!;
  const original = Reflect.get(prototype, "write") as typeof prototype.write;
  const inode = statSync(file, { bigint: true }).ino;
  let failed = 0;
  prototype.write = async function (data, offset, length, position) {
    if (fstatSync(this.fd, { bigint: true }).ino === inode && failed < count) {
      failed++;
      await onFailure?.();
      throw Object.assign(new Error("injected transient append"), { code: "EBUSY" });
    }
    return original.call(this, data, offset, length, position);
  };
  return {
    get failed() {
      return failed;
    },
    restore() {
      Object.defineProperty(prototype, "write", descriptor);
    },
  };
}

function countJournalReads(t: TestContext, file: string) {
  const spy = t.mock.method(fs.promises, "readFile");
  syncBuiltinESMExports();
  return {
    get count() {
      return spy.mock.calls.filter((call) => call.arguments[0] === file).length;
    },
    restore() {
      spy.mock.restore();
      syncBuiltinESMExports();
    },
  };
}

for (const compression of ["none", "zstd"] as const) {
  test(`normal admission retains a clean ${compression} replay and finalizes directory permissions`, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "da-normal-admission-"));
    const config = sessionStorageConfig(dir, {}, { compression });
    const storage = await SessionJournalStorage.open(config, context);
    let reopened: SessionJournalStorage | undefined;
    let reads: ReturnType<typeof countJournalReads> | undefined;
    try {
      const id = storage.registerConversation(1, { cwd });
      await storage.commit([[conversation(1), entry(2 as EntryId)]], () => {}, context);
      const trusted = storage.trustedSnapshot();
      await storage.close(context);
      const file = journalPath(config.root, cwd, id, compression);
      const emptyProject = join(config.root, "empty-project");
      await mkdir(emptyProject);
      const directories = [config.root, dirname(dirname(file)), dirname(file), emptyProject];
      for (const directory of directories) await chmod(directory, 0o755);
      reads = countJournalReads(t, file);
      let admissions = 0;
      reopened = await SessionJournalStorage.open(config, context, {
        mode: "normal",
        beforeMutations: async (read) => {
          admissions++;
          assert.equal(reads!.count, 1);
          assert.deepEqual(await read.conversation(1 as ConversationId, context), { id: 1 });
          for (const directory of directories) {
            assert.equal((await stat(directory)).mode & 0o777, 0o755);
          }
        },
      });
      assert.equal(reads.count, 1, "accepted clean admission does not reread the journal");
      reads.restore();
      reads = undefined;
      assert.equal(admissions, 1);
      assert.equal(reopened.sessionIdFor(1), id);
      assert.deepEqual(reopened.trustedSnapshot(), trusted);
      for (const directory of directories) {
        assert.equal((await stat(directory)).mode & 0o777, 0o700);
      }
      const next = await reopened.mintId<EntryId>();
      assert.ok(Number(next) > 2);
      const receipts: number[] = [];
      const result = await reopened.commit(
        [[entry(next)]],
        (_, seq) => receipts.push(Number(seq)),
        context,
      );
      assert.equal(result.stored, 1);
      assert.equal(receipts.length, 1);
      assert.equal(reopened.trustedSnapshot().journals[0]?.acceptedCount, 2);
    } finally {
      reads?.restore();
      await reopened?.close(context);
      await storage.close(context).catch(() => {});
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test("normal admission can adopt an empty store without creating it before acceptance", async () => {
  const dir = await mkdtemp(join(tmpdir(), "da-empty-admission-"));
  const config = sessionStorageConfig(dir, {}, { compression: "none" });
  let storage: SessionJournalStorage | undefined;
  try {
    storage = await SessionJournalStorage.open(config, context, {
      mode: "normal",
      beforeMutations: async () => {
        await assert.rejects(stat(config.root), { code: "ENOENT" });
      },
    });
    assert.equal((await stat(config.root)).mode & 0o777, 0o700);
    assert.deepEqual(storage.sessionHeaders(), []);
  } finally {
    await storage?.close(context);
    await rm(dir, { recursive: true, force: true });
  }
});

for (const fault of ["torn-tail", "tombstone", "interrupted-creation", "refusal"] as const) {
  for (const accepted of [false, true]) {
    test(`normal admission ${accepted ? "accepts" : "rejects"} ${fault} before physical cleanup`, async (t) => {
      await fixture(async (dir, storage) => {
        const id = storage.registerConversation(1, { cwd });
        await storage.commit([[conversation(1)]], () => {}, context);
        await storage.close(context);
        const config = sessionStorageConfig(dir, {}, { compression: "none" });
        const file = journalPath(config.root, cwd, id, "none");
        const clean = await readFile(file);
        const extraId = "session-00000000-0000-4000-8000-000000000900";
        const extraFile = journalPath(config.root, cwd, extraId, "none");
        if (fault === "torn-tail") {
          await writeFile(file, Buffer.concat([clean, Buffer.from("partial")]));
        } else {
          await mkdir(dirname(extraFile), { recursive: true });
          let header = clean
            .toString("utf8")
            .split("\n")[0]!
            .replace(id, extraId)
            .replace('"conversation":"1"', '"conversation":"900"');
          if (fault === "refusal") header = header.replace('"version":1', '"version":2');
          await writeFile(extraFile, `${header}\n`);
          if (fault === "tombstone") {
            await writeFile(
              join(config.root, "deleted-sessions.json"),
              JSON.stringify({
                format: 1,
                sessions: [{ sessionId: extraId, conversationId: "900" }],
                highWater: 900,
              }),
            );
          }
        }
        const before = await readFile(file);
        const extraBefore = fault === "torn-tail" ? undefined : await readFile(extraFile);
        const originalRead = fs.promises.readFile;
        const reads = countJournalReads(t, file);
        let reopened: SessionJournalStorage | undefined;
        let admissions = 0;
        const rejection = new Error("reject normal admission");
        const attempt = async () => {
          reopened = await SessionJournalStorage.open(config, context, {
            mode: "normal",
            beforeMutations: async (read) => {
              admissions++;
              assert.ok(await read.conversation(1 as ConversationId, context));
              assert.equal(await read.conversation(900 as ConversationId, context), undefined);
              assert.deepEqual(await originalRead(file), before);
              if (extraBefore !== undefined)
                assert.deepEqual(await originalRead(extraFile), extraBefore);
              if (!accepted) throw rejection;
            },
          });
        };
        try {
          if (accepted) {
            await attempt();
            assert.equal(reads.count, 2, "deferred effects retain the full reload fallback");
            if (fault === "refusal") {
              assert.equal(reopened!.refusals()[0]?.kind, "unsupported");
              assert.deepEqual(await originalRead(extraFile), extraBefore);
            } else if (fault !== "torn-tail") {
              await assert.rejects(stat(extraFile), { code: "ENOENT" });
              if (fault === "tombstone") assert.ok(Number(await reopened!.mintId()) > 900);
            }
            assert.deepEqual(await originalRead(file), clean);
          } else {
            await assert.rejects(attempt, (error: unknown) => error === rejection);
            assert.equal(reads.count, 1);
            assert.deepEqual(await originalRead(file), before);
            if (extraBefore !== undefined)
              assert.deepEqual(await originalRead(extraFile), extraBefore);
          }
          assert.equal(admissions, 1);
        } finally {
          reads.restore();
          await reopened?.close(context);
        }
      });
    });
  }
}

for (const fault of [
  "missing-catalog-header",
  "unmapped-conversation",
  "duplicate-sequence",
] as const) {
  test(`normal admission preserves ${fault} rejection before callback or torn-tail cleanup`, async () => {
    await fixture(async (dir, storage) => {
      const id = storage.registerConversation(1, { cwd });
      await storage.commit([[conversation(1)]], () => {}, context);
      const childConversation = await storage.mintId<ConversationId>();
      const child = storage.registerConversation(childConversation, {
        origin: "subagent",
        parentConversationId: "1",
      });
      await storage.commit(
        [
          [
            {
              type: "conversation",
              value: {
                id: childConversation,
                owner: { conversationId: 1 as ConversationId, taskId: 50 },
              },
            },
          ],
        ] as never,
        () => {},
        context,
      );
      await storage.close(context);
      const config = sessionStorageConfig(dir, {}, { compression: "none" });
      const file = journalPath(config.root, cwd, id, "none");
      const childFile = journalPath(config.root, cwd, child, "none");
      let lines = (await readFile(file, "utf8")).trimEnd().split("\n");
      if (fault === "duplicate-sequence") {
        lines.push(lines.find((line) => line.includes('"type":"commit"'))!);
      } else {
        await rm(childFile);
        if (fault === "unmapped-conversation")
          lines = lines.filter((line) => !line.includes('"type":"session"'));
      }
      await writeFile(file, `${lines.join("\n")}\npartial`);
      const before = await readFile(file);
      await assert.rejects(
        SessionJournalStorage.open(config, context, {
          mode: "normal",
          beforeMutations: async () =>
            assert.fail("a thrown replay failure must not reach admission"),
        }),
        (error: unknown) => {
          if (fault === "duplicate-sequence")
            assert.ok(error instanceof SessionJournalCorruptionError);
          else {
            assert.ok(error instanceof SessionJournalRecoveryError);
            assert.equal(error.phase, "admission");
          }
          return true;
        },
      );
      assert.deepEqual(await readFile(file), before);
    });
  });
}

for (const salvage of [false, true]) {
  for (const accepted of [false, true]) {
    test(`normal zstd admission ${accepted ? "accepts" : "rejects"} a torn frame ${salvage ? "with" : "without"} complete lines`, async (t) => {
      const dir = await mkdtemp(join(tmpdir(), "da-zstd-admission-"));
      const config = sessionStorageConfig(dir);
      const storage = await SessionJournalStorage.open(config, context);
      let reopened: SessionJournalStorage | undefined;
      let reads: ReturnType<typeof countJournalReads> | undefined;
      try {
        const id = storage.registerConversation(1, { cwd });
        await storage.commit([[conversation(1)]], () => {}, context);
        if (salvage) await storage.commit([[entry(2 as EntryId)]], () => {}, context);
        await storage.close(context);
        const file = journalPath(config.root, cwd, id, "zstd");
        const clean = await readFile(file);
        await writeFile(
          file,
          salvage
            ? clean.subarray(0, clean.length - 4)
            : Buffer.concat([clean, (await compressZstdFrame("partial")).subarray(0, 6)]),
        );
        const before = await readFile(file);
        const originalRead = fs.promises.readFile;
        reads = countJournalReads(t, file);
        const rejection = new Error("reject torn zstd admission");
        const attempt = async () => {
          reopened = await SessionJournalStorage.open(config, context, {
            mode: "normal",
            beforeMutations: async (read) => {
              assert.ok(await read.conversation(1 as ConversationId, context));
              assert.deepEqual(await originalRead(file), before);
              if (!accepted) throw rejection;
            },
          });
        };
        if (accepted) {
          await attempt();
          assert.equal(reads.count, 2);
          const repaired = scanZstdFrames(await originalRead(file));
          assert.equal(repaired.tornStart, undefined);
          const entries = await reopened!.scanEntries(
            { conversationId: 1 as ConversationId },
            10,
            undefined,
            context,
          );
          assert.equal(entries.items.length, salvage ? 1 : 0);
        } else {
          await assert.rejects(attempt, (error: unknown) => error === rejection);
          assert.equal(reads.count, 1);
          assert.deepEqual(await originalRead(file), before);
        }
      } finally {
        reads?.restore();
        await reopened?.close(context);
        await storage.close(context).catch(() => {});
        await rm(dir, { recursive: true, force: true });
      }
    });
  }
}

test("transient append retries preserve receipt, identity, workspace and prefix", async () => {
  await fixture(async (dir, storage) => {
    const id = storage.registerConversation(1, { cwd });
    await storage.commit([[conversation(1)]], () => {}, context);
    const file = journalPath(
      sessionStorageConfig(dir, {}, { compression: "none" }).root,
      cwd,
      id,
      "none",
    );
    const baseline = storage.trustedSnapshot();
    const spy = await injectAppendFailure(file, 2);
    const receipts: number[] = [];
    try {
      const result = await storage.commit(
        [
          [
            {
              type: "entry",
              value: {
                id: await storage.mintId<EntryId>(),
                conversationId: 1 as ConversationId,
                kind: "message",
                data: { text: "one" },
              },
            },
          ],
        ],
        (_, seq) => receipts.push(Number(seq)),
        context,
      );
      assert.equal(result.stored, 1);
      assert.equal(spy.failed, 2);
      assert.equal(receipts.length, 1);
      assert.equal(storage.sessionHeaders()[0]?.id, id);
      assert.equal(storage.sessionHeaders()[0]?.cwd, cwd);
      assert.equal(
        storage.trustedSnapshot().journals[0]?.acceptedCount,
        baseline.journals[0]!.acceptedCount + 1,
      );
    } finally {
      spy.restore();
    }
  });
});

test("nested creations retain registered ids, parents and inherited workspace across retry", async () => {
  await fixture(async (dir, storage) => {
    const rootId = storage.registerConversation(1, { cwd });
    await storage.commit([[conversation(1)]], () => {}, context);
    const childConversation = await storage.mintId<ConversationId>();
    const grandchildConversation = await storage.mintId<ConversationId>();
    const childId = storage.registerConversation(childConversation, {
      origin: "subagent",
      parentConversationId: "1",
    });
    const grandchildId = storage.registerConversation(grandchildConversation, {
      origin: "subagent",
      parentConversationId: String(childConversation),
    });
    const file = journalPath(
      sessionStorageConfig(dir, {}, { compression: "none" }).root,
      cwd,
      rootId,
      "none",
    );
    const spy = await injectAppendFailure(file, 1);
    try {
      const result = await storage.commit(
        [
          [
            {
              type: "conversation",
              value: {
                id: childConversation,
                owner: { conversationId: 1 as ConversationId, taskId: 50 },
              },
            },
          ],
          [
            {
              type: "conversation",
              value: {
                id: grandchildConversation,
                owner: { conversationId: childConversation, taskId: 51 },
              },
            },
          ],
        ] as never,
        () => {},
        context,
      );
      assert.equal(result.stored, 2);
      assert.equal(spy.failed, 1);
      const child = storage.sessionHeaders().find((header) => header.id === childId);
      const grandchild = storage.sessionHeaders().find((header) => header.id === grandchildId);
      assert.equal(child?.parentSession, rootId);
      assert.equal(grandchild?.parentSession, childId);
      assert.equal(grandchild?.cwd, cwd);
      assert.equal(grandchild?.delegationDepth, 2);
      assert.ok(
        storage.trustedSnapshot().journals.some((journal) => journal.header.id === grandchildId),
      );
    } finally {
      spy.restore();
    }
  });
});

test("append exhaustion keeps trusted snapshot and rejects with three attempts", async () => {
  await fixture(async (dir, storage) => {
    const id = storage.registerConversation(1, { cwd });
    await storage.commit([[conversation(1)]], () => {}, context);
    const file = journalPath(
      sessionStorageConfig(dir, {}, { compression: "none" }).root,
      cwd,
      id,
      "none",
    );
    const before = storage.trustedSnapshot();
    const spy = await injectAppendFailure(file, 3);
    try {
      await assert.rejects(
        storage.commit(
          [[entry(await storage.mintId<EntryId>())]],
          () => assert.fail("receipt"),
          context,
        ),
        (error: unknown) => {
          assert.ok(error instanceof SessionJournalAppendError);
          assert.equal(error.attempts, 3);
          assert.equal(error.file, file);
          return true;
        },
      );
      assert.equal(spy.failed, 3);
      assert.deepEqual(storage.trustedSnapshot(), before);
    } finally {
      spy.restore();
    }
  });
});

test("strict replay poisons if another previously trusted journal disappears", async () => {
  await fixture(async (dir, storage) => {
    const first = storage.registerConversation(1, { cwd });
    await storage.commit([[conversation(1)]], () => {}, context);
    const other = storage.registerConversation(2, { cwd });
    await storage.commit([[conversation(2)]], () => {}, context);
    const root = sessionStorageConfig(dir, {}, { compression: "none" }).root;
    const firstFile = journalPath(root, cwd, first, "none");
    const otherFile = journalPath(root, cwd, other, "none");
    const baseline = storage.trustedSnapshot();
    const spy = await injectAppendFailure(firstFile, 1, async () => {
      await rm(otherFile);
    });
    try {
      await assert.rejects(
        storage.commit(
          [[entry(await storage.mintId<EntryId>())]],
          () => assert.fail("receipt"),
          context,
        ),
        (error: unknown) => {
          assert.ok(error instanceof SessionJournalRecoveryError);
          assert.equal(error.file, otherFile);
          return true;
        },
      );
      assert.equal(spy.failed, 1);
      assert.deepEqual(storage.trustedSnapshot(), baseline);
      await assert.rejects(
        storage.conversation(1 as ConversationId, context),
        SessionJournalRecoveryError,
      );
    } finally {
      spy.restore();
    }
  });
});

test("strict retry refuses a newly unsupported journal or changed accepted prefix", async () => {
  for (const fault of ["unsupported", "prefix"] as const) {
    await fixture(async (dir, storage) => {
      const first = storage.registerConversation(1, { cwd });
      await storage.commit([[conversation(1)]], () => {}, context);
      const other = storage.registerConversation(2, { cwd });
      await storage.commit([[conversation(2)]], () => {}, context);
      const root = sessionStorageConfig(dir, {}, { compression: "none" }).root;
      const firstFile = journalPath(root, cwd, first, "none");
      const otherFile = journalPath(root, cwd, other, "none");
      const before = storage.trustedSnapshot();
      const spy = await injectAppendFailure(firstFile, 1, async () => {
        const lines = (await readFile(otherFile, "utf8")).split("\n");
        if (fault === "unsupported") lines[0] = lines[0]!.replace('"format":1', '"format":2');
        else lines[1] += " "; // valid JSON, changed exact committed line, unchanged logical value
        await writeFile(otherFile, lines.join("\n"));
      });
      try {
        await assert.rejects(
          storage.commit(
            [[entry(await storage.mintId<EntryId>())]],
            () => assert.fail("receipt"),
            context,
          ),
          (error: unknown) => {
            assert.ok(error instanceof SessionJournalRecoveryError);
            assert.equal(error.file, otherFile);
            return true;
          },
        );
        assert.equal(spy.failed, 1);
        assert.deepEqual(storage.trustedSnapshot(), before);
      } finally {
        spy.restore();
      }
    });
  }
});

test("zstd read-only recovery compares trusted digest and admits stored reads", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "da-zstd-recovery-"));
  const config = sessionStorageConfig(dir);
  const storage = await SessionJournalStorage.open(config, context);
  try {
    const id = storage.registerConversation(1, { cwd });
    await storage.commit([[conversation(1)]], () => {}, context);
    const trusted = storage.trustedSnapshot();
    await storage.close(context);
    const reads = countJournalReads(t, journalPath(config.root, cwd, id, "zstd"));
    let reopened: SessionJournalStorage | undefined;
    try {
      let admissionRead = false;
      reopened = await SessionJournalStorage.open(config, context, {
        mode: "recovery",
        trustedSnapshot: trusted,
        beforeMutations: async (read) => {
          assert.ok(await read.conversation(1 as ConversationId, context));
          admissionRead = true;
        },
      });
      assert.equal(reads.count, 2, "strict recovery retains its full read-only check and reload");
      assert.equal(admissionRead, true);
      assert.equal(reopened.sessionIdFor(1), id);
      assert.deepEqual(reopened.trustedSnapshot(), trusted);
    } finally {
      reads.restore();
      await reopened?.close(context);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("recovery admission rejects lost prefix before repair or callback", async () => {
  await fixture(async (dir, storage) => {
    const id = storage.registerConversation(1, { cwd });
    await storage.commit([[conversation(1)]], () => {}, context);
    const baseline = storage.trustedSnapshot();
    const config = sessionStorageConfig(dir, {}, { compression: "none" });
    const file = journalPath(config.root, cwd, id, "none");
    await storage.close(context);
    const bytes = await readFile(file);
    await truncate(file, bytes.indexOf(10) + 1);
    const damaged = await readFile(file);
    let called = false;
    await assert.rejects(
      SessionJournalStorage.open(config, context, {
        mode: "recovery",
        trustedSnapshot: baseline,
        beforeMutations: async () => {
          called = true;
        },
      }),
      SessionJournalRecoveryError,
    );
    assert.equal(called, false);
    assert.deepEqual(await readFile(file), damaged);
  });
});

test("read-only callback rejects a torn journal without changing its bytes", async () => {
  await fixture(async (dir, storage) => {
    const id = storage.registerConversation(1, { cwd });
    await storage.commit([[conversation(1)]], () => {}, context);
    const config = sessionStorageConfig(dir, {}, { compression: "none" });
    const file = journalPath(config.root, cwd, id, "none");
    await storage.close(context);
    await writeFile(file, Buffer.concat([await readFile(file), Buffer.from("partial")]));
    const before = await readFile(file);
    await assert.rejects(
      SessionJournalStorage.open(config, context, {
        mode: "recovery",
        beforeMutations: async (read) => {
          assert.ok(await read.conversation(1 as ConversationId, context));
          throw new Error("reject admission");
        },
      }),
      /reject admission/,
    );
    assert.deepEqual(await readFile(file), before);
  });
});

test("required session flush refuses missing names or unlinked cached journals", async () => {
  await fixture(async (dir, storage) => {
    const id = storage.registerConversation(1, { cwd });
    await storage.commit([[conversation(1)]], () => {}, context);
    await storage.flushRequiredSessions([id]);
    await assert.rejects(storage.flushRequiredSessions(["missing"]), (error: unknown) => {
      assert.ok(error instanceof SessionJournalSyncError);
      assert.equal(error.code, "SESSION_JOURNAL_SYNC_FAILED");
      return true;
    });
    const file = journalPath(
      sessionStorageConfig(dir, {}, { compression: "none" }).root,
      cwd,
      id,
      "none",
    );
    await rm(file);
    await assert.rejects(storage.flushRequiredSessions([id]), (error: unknown) => {
      assert.ok(error instanceof SessionJournalSyncError);
      assert.equal(error.file, file);
      return true;
    });
  });
});
