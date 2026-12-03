import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { awaitWithContext, BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Type } from "typebox";
import {
  createRegistry,
  defineExtension,
  defineTool,
  Harness,
  InboxDoc,
  MemoryStorage,
  type ConversationId,
} from "@earendil-works/pi-durable";
import {
  RecoveredInputs,
  StorageRecoveryCorruptError,
  readStorageRecoveryCheckpoint,
} from "@durable-agents/host-session";
import {
  SessionJournalRecoveryError,
  type SessionJournalStorage,
} from "@durable-agents/host-storage";
import { createMockModels, MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "../testing/mock-models.js";
import { toolTurn } from "../tools/test-harness.js";
import { HostRecoveryDrainError, runPausedRecovery } from "./recovery.js";

const context = BACKGROUND_CONTEXT;

/** The test store survives the first Harness close, as a caller-owned journal does. */
class ReopenableStore extends MemoryStorage {
  override async close(): Promise<void> {}
  async dispose(): Promise<void> {
    await super.close(context);
  }
}

async function fixture() {
  const store = new ReopenableStore();
  const registry = createRegistry();
  let started!: () => void;
  const running = new Promise<void>((resolve) => {
    started = resolve;
  });
  const parked = defineTool({
    name: "recovery_test_parked",
    description: "Blocked recovery test tool",
    parameters: Type.Object({}),
    replay: "safe",
    async execute(_args, _api, invocation) {
      started();
      await awaitWithContext(new Promise<never>(() => {}), invocation);
      return {};
    },
  });
  registry.install(defineExtension({ name: "recovery-test", tools: [parked] }));
  const options = {
    models: createMockModels({ reply: () => toolTurn(parked.name, {}, "blocked") }).models,
    registry,
  };
  let runtime = await Harness.open(store, options, context);
  const root = await runtime.root(context, {
    agent: { model: { provider: MOCK_PROVIDER_ID, modelId: MOCK_MODEL_ID } },
  });
  await root.submit({ type: "input", content: "start", requestId: "active" }, context);
  await running;
  await root.submit(
    {
      type: "input",
      content: [
        { type: "text", text: "exact original" },
        { type: "image", data: "aW1hZ2U=", mimeType: "image/png" },
      ],
      requestId: "queued",
      whenBusy: "followUp",
    },
    context,
  );
  await runtime.close(context);
  runtime = await Harness.open(store, options, context);
  assert.equal((await runtime.inspect(context)).scheduling, "paused");
  const ids = [root.id] as readonly ConversationId[];
  let failPreservation = true;
  let failFlushAt = -1;
  let noticeWriterEnabled = false;
  const flushes: string[][] = [];
  const storage = {
    sessionIdFor: (id: string | number) =>
      String(id) === String(root.id) ? "session-root" : undefined,
    flushRequiredSessions: async (sessions: readonly string[]) => {
      flushes.push([...sessions]);
      if (failPreservation) throw new Error("preservation sync failed");
      if (flushes.length === failFlushAt) throw new Error("required journal sync failed");
    },
  } as SessionJournalStorage;
  const reader = new RecoveredInputs({
    generation: randomUUID(),
    runtime,
    storage: store,
    context,
  });
  await reader.rebuild();
  const inputs = {
    runtime,
    storage,
    context,
    conversationIds: ids,
    checkpointSessionId: "session-root",
    fromGeneration: randomUUID(),
    recoveredInputs: reader,
    conversationContext: {
      admitNotice: async (conversation, draft) => {
        if (!noticeWriterEnabled) throw new Error("notice deliberately unavailable");
        if (draft.timestamp === undefined || draft.requestId === undefined) {
          throw new Error("recovery notice identity missing");
        }
        const submission = await conversation.submit(
          {
            type: "write",
            requestId: draft.requestId,
            entry: {
              kind: "da.context",
              data: {
                source: draft.source,
                producer: draft.producer,
                timestamp: draft.timestamp,
                form: draft.form,
                ...draft.data,
              },
              model: [{ role: "user", content: draft.text, timestamp: draft.timestamp }],
            },
          },
          context,
        );
        await submission.wait(context);
        return { submissionId: String(submission.id) };
      },
    },
  } as Parameters<typeof runPausedRecovery>[0];
  return {
    inputs,
    store,
    reader,
    flushes,
    repair: () => {
      failPreservation = false;
    },
    allowNotices: () => {
      noticeWriterEnabled = true;
    },
    failOnFlush: (at: number) => {
      failFlushAt = at;
    },
    async close() {
      await runtime.close(context);
      await store.dispose();
    },
  };
}

test("preservation sync failure leaves the paused inbox and every task unmarked", async () => {
  const f = await fixture();
  try {
    const before = await f.inputs.runtime.inspect(context);
    const inbox = await f.inputs.runtime.snapshot(InboxDoc, f.inputs.conversationIds[0]!, context);
    await assert.rejects(runPausedRecovery(f.inputs), /preservation sync failed/);
    assert.deepEqual(await f.inputs.runtime.inspect(context), before);
    assert.deepEqual(
      await f.inputs.runtime.snapshot(InboxDoc, f.inputs.conversationIds[0]!, context),
      inbox,
    );
    assert.equal(
      before.tasks.every((task) => !task.record.abortRequested),
      true,
    );
    assert.deepEqual(f.flushes, [["session-root"]]);
    assert.equal(f.reader.archiveIdForSubmission(String(inbox?.items[0]?.id)) !== undefined, true);
    assert.equal(
      (await readStorageRecoveryCheckpoint(f.inputs.runtime, context)).active?.phase,
      "preserving",
    );
  } finally {
    await f.close();
  }
});

test("an archived input collision refuses before source withdrawal or task marks", async () => {
  const f = await fixture();
  try {
    await assert.rejects(runPausedRecovery(f.inputs), /preservation sync failed/);
    const id = f.inputs.conversationIds[0]!;
    const prior = await f.inputs.runtime.snapshot(InboxDoc, id, context);
    const source = prior?.items[0];
    assert.ok(source && source.mode !== "write");
    const sourceId = String(source.id);
    const archiveId = f.reader.archiveIdForSubmission(sourceId);
    assert.ok(archiveId);
    const original = await f.reader.exact(archiveId, id);
    // A read-boundary corruption fixture: the same source id now names different
    // exact content while the immutable, indexed archive retains its original bytes.
    await f.inputs.runtime.commit(async (tx) => {
      const inbox = await tx.doc(InboxDoc, id);
      const item = inbox.items[0];
      assert.ok(item && item.mode !== "write");
      item.content = [
        { type: "text", text: "tampered original" },
        { type: "image", data: "dGFtcGVyZWQ=", mimeType: "image/png" },
      ];
    }, context);
    const changed = await f.inputs.runtime.snapshot(InboxDoc, id, context);
    assert.notDeepEqual(changed?.items[0], original.item);
    const before = await f.inputs.runtime.inspect(context);
    f.repair();
    await assert.rejects(runPausedRecovery(f.inputs), (error) => {
      assert.ok(error instanceof StorageRecoveryCorruptError);
      assert.equal(error.code, "STORAGE_RECOVERY_CORRUPT");
      assert.equal(error.field, `entry.${archiveId}.item`);
      return true;
    });
    assert.deepEqual(await f.inputs.runtime.snapshot(InboxDoc, id, context), changed);
    assert.deepEqual(await f.inputs.runtime.inspect(context), before);
    assert.equal(f.flushes.length, 1, "collision cannot cross the second preservation barrier");
    assert.deepEqual((await f.reader.exact(archiveId, id)).item, original.item);
  } finally {
    await f.close();
  }
});

test("a typed archive read failure preserves its storage provenance and never marks tasks", async () => {
  const f = await fixture();
  try {
    await assert.rejects(runPausedRecovery(f.inputs), /preservation sync failed/);
    const id = f.inputs.conversationIds[0]!;
    const inbox = await f.inputs.runtime.snapshot(InboxDoc, id, context);
    const before = await f.inputs.runtime.inspect(context);
    const failure = new SessionJournalRecoveryError("archive-journal.jsonl", "admission");
    f.repair();
    await assert.rejects(
      runPausedRecovery({
        ...f.inputs,
        recoveredInputs: {
          archiveIdForSubmission: (sourceId) => f.reader.archiveIdForSubmission(sourceId),
          recordArchive: (entry) => f.reader.recordArchive(entry),
          exact: async () => {
            throw failure;
          },
        },
      }),
      (error) => error === failure,
    );
    assert.equal(failure.code, "SESSION_JOURNAL_RECOVERY_FAILED");
    assert.equal(failure.file, "archive-journal.jsonl");
    assert.deepEqual(await f.inputs.runtime.snapshot(InboxDoc, id, context), inbox);
    assert.deepEqual(await f.inputs.runtime.inspect(context), before);
    assert.equal(f.flushes.length, 1, "archive read failure cannot cross preservation barrier");
  } finally {
    await f.close();
  }
});

test("paused recovery verifies a committed passive notice before clearing the checkpoint", async () => {
  const f = await fixture();
  try {
    f.repair();
    f.allowNotices();
    await runPausedRecovery(f.inputs);
    assert.equal((await readStorageRecoveryCheckpoint(f.inputs.runtime, context)).active, null);
    assert.equal(f.flushes.length, 4);
    const root = await f.inputs.runtime.conversation(f.inputs.conversationIds[0]!, context);
    assert.ok(root);
    const entries = (await root.context(context)).entries;
    assert.equal(entries.filter((entry) => entry.kind === "da.context").length, 1);
    assert.equal(entries.filter((entry) => entry.kind === "da.storage-recovery-draft").length, 1);
    assert.equal((await f.inputs.runtime.inspect(context)).tasks.length, 0);
  } finally {
    await f.close();
  }
});

test("all three required flushes precede ready and a final flush failure never reports success", async () => {
  const f = await fixture();
  try {
    f.repair();
    f.allowNotices();
    f.failOnFlush(4);
    await assert.rejects(runPausedRecovery(f.inputs), /required journal sync failed/);
    assert.deepEqual(f.flushes, [
      ["session-root"],
      ["session-root"],
      ["session-root"],
      ["session-root"],
    ]);
    assert.equal((await readStorageRecoveryCheckpoint(f.inputs.runtime, context)).active, null);
    assert.equal((await f.inputs.runtime.inspect(context)).tasks.length, 0);
  } finally {
    await f.close();
  }
});

test("retry preserves exact archive once, drains tasks and retains notice membership on refusal", async () => {
  const f = await fixture();
  try {
    await assert.rejects(runPausedRecovery(f.inputs), /preservation sync failed/);
    const original = await f.inputs.runtime.snapshot(
      InboxDoc,
      f.inputs.conversationIds[0]!,
      context,
    );
    f.repair();
    await assert.rejects(runPausedRecovery(f.inputs), (error) => {
      assert.ok(error instanceof HostRecoveryDrainError);
      assert.equal(error.phase, `notice.conversation.${String(f.inputs.conversationIds[0])}`);
      return true;
    });
    assert.equal((await f.inputs.runtime.inspect(context)).tasks.length, 0);
    assert.equal(
      (await f.inputs.runtime.snapshot(InboxDoc, f.inputs.conversationIds[0]!, context))?.items
        .length,
      0,
    );
    const draft = await f.reader.exact(
      f.reader.archiveIdForSubmission(String(original?.items[0]?.id))!,
      f.inputs.conversationIds[0]!,
    );
    assert.deepEqual(draft.item, original?.items[0]);
    const checkpoint = await readStorageRecoveryCheckpoint(f.inputs.runtime, context);
    assert.equal(checkpoint.active?.phase, "notifying");
    assert.deepEqual(checkpoint.active?.affectedConversationIds, [
      String(f.inputs.conversationIds[0]),
    ]);
    assert.equal(f.flushes.length, 3, "preservation retry and stop barrier precede notice");
  } finally {
    await f.close();
  }
});
