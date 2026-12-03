import assert from "node:assert/strict";
import test from "node:test";
import {
  STORAGE_RECOVERY_DOCUMENT_KIND,
  STORAGE_RECOVERY_DRAFT_ENTRY_KIND,
} from "@durable-agents/contracts";
import type { EntryRecord, InboxItem, Storage, SubmissionRecord } from "@earendil-works/pi-durable";
import { RecoveryNoticeError, StorageRecoveryCorruptError } from "./errors.js";
import {
  RECOVERY_NOTICE_TEXT,
  readStorageRecoveryCheckpointAdmission,
  validateStorageRecoveryCheckpoint,
  validateStorageRecoveryDraft,
  verifyNoticeRecord,
  verifyRecoveredSubmission,
  verifyRecoveryNotice,
} from "./storage-recovery.js";
import type { HostConversationContext } from "./conversation-context.js";
import type { SessionContext, SessionRuntime } from "./definition.js";

const generation = "6ea621c4-1466-4a78-ab40-2d91b916ca26";
const episode = "24b74702-0753-4876-9445-9b52e309140f";
const active = {
  id: episode,
  fromGeneration: generation,
  startedAt: 1_729_000_000_000,
  noticeVersion: 1,
  phase: "notifying",
  affectedConversationIds: ["7"],
  taskIds: ["3"],
  queuedSubmissions: [{ id: "10", conversationId: "7", kind: "input" }],
} as const;

const checkpoint = { kind: STORAGE_RECOVERY_DOCUMENT_KIND, version: 1, active };

test("checkpoint validates closed versioned intent and every referent id", () => {
  assert.deepEqual(validateStorageRecoveryCheckpoint(checkpoint), checkpoint);
  assert.throws(
    () => validateStorageRecoveryCheckpoint({ ...checkpoint, version: 2 }),
    StorageRecoveryCorruptError,
  );
  assert.throws(
    () =>
      validateStorageRecoveryCheckpoint({ ...checkpoint, active: { ...active, taskIds: ["0"] } }),
    StorageRecoveryCorruptError,
  );
  assert.throws(
    () =>
      validateStorageRecoveryCheckpoint({ ...checkpoint, active: { ...active, extra: "ignored" } }),
    StorageRecoveryCorruptError,
  );
  assert.throws(
    () =>
      validateStorageRecoveryCheckpoint({ ...checkpoint, active: { ...active, id: "not-a-uuid" } }),
    StorageRecoveryCorruptError,
  );
});

test("read-only admission validates checkpoint referents without writes", async () => {
  let conversationReads = 0;
  const stored = {
    record: { id: 3, scope: { kind: "session" }, kind: STORAGE_RECOVERY_DOCUMENT_KIND },
    version: 1,
    value: checkpoint,
  };
  const read = {
    scanDocuments: async () => ({ items: [stored.record] }),
    document: async () => stored,
    conversation: async () => {
      conversationReads++;
      return undefined;
    },
    task: async () => {
      throw new Error("must not reach task after missing conversation");
    },
    submission: async () => {
      throw new Error("must not reach submission after missing conversation");
    },
  } as unknown as Pick<
    Storage,
    "scanDocuments" | "document" | "conversation" | "task" | "submission"
  >;
  await assert.rejects(
    () => readStorageRecoveryCheckpointAdmission(read, {} as SessionContext),
    (error) =>
      error instanceof StorageRecoveryCorruptError &&
      error.field === "document.affectedConversationIds.7",
  );
  assert.equal(conversationReads, 1);
});

test("archive preserves exact image and custom entry while rejecting arbitrary JSON objects", () => {
  const item: InboxItem = {
    id: 10 as InboxItem["id"],
    mode: "followUp",
    content: [
      { type: "text", text: "recover me" },
      { type: "image", data: "AQID", mimeType: "image/png" },
    ],
    entry: { kind: "user-note", data: { origin: "original" } },
  };
  const entry = {
    id: 21,
    conversationId: 7,
    kind: STORAGE_RECOVERY_DRAFT_ENTRY_KIND,
    data: { recoveryId: episode, originalSubmissionId: "10", item },
  } as unknown as EntryRecord;
  assert.deepEqual(validateStorageRecoveryDraft(entry).item, item);
  assert.throws(
    () =>
      validateStorageRecoveryDraft({
        ...entry,
        model: [{ role: "user", content: "leak", timestamp: 1 }],
      }),
    StorageRecoveryCorruptError,
  );
  assert.throws(
    () =>
      validateStorageRecoveryDraft({
        ...entry,
        data: { ...(entry.data as object), item: { ...item, content: { x: 1 } } },
      }),
    StorageRecoveryCorruptError,
  );
  assert.throws(
    () =>
      validateStorageRecoveryDraft({
        ...entry,
        data: { ...(entry.data as object), item: { ...item, mode: "write" } },
      }),
    StorageRecoveryCorruptError,
  );
});

test("notice verifies a committed done write and exact content, not a returned handle", () => {
  const record = {
    id: 11,
    conversationId: 7,
    requestId: `storage-recovery:${episode}`,
    type: "write",
    status: "done",
    entry: 19,
  } as SubmissionRecord;
  const entry = {
    id: 19,
    conversationId: 7,
    kind: "da.context",
    data: {
      source: "storage-recovery",
      producer: "host",
      form: "notice",
      recoveryId: episode,
      noticeVersion: 1,
      timestamp: active.startedAt,
    },
    model: [{ role: "user", content: RECOVERY_NOTICE_TEXT, timestamp: active.startedAt }],
  } as unknown as EntryRecord;
  verifyNoticeRecord(record.conversationId, record.requestId!, active, record, entry);
  assert.throws(
    () =>
      verifyNoticeRecord(
        record.conversationId,
        record.requestId!,
        active,
        { ...record, status: "queued", entry: undefined } as SubmissionRecord,
        entry,
      ),
    RecoveryNoticeError,
  );
  assert.throws(
    () =>
      verifyNoticeRecord(record.conversationId, record.requestId!, active, record, {
        ...entry,
        model: [{ role: "user", content: "wrong", timestamp: active.startedAt }],
      }),
    RecoveryNoticeError,
  );
  assert.throws(
    () =>
      verifyNoticeRecord(record.conversationId, record.requestId!, active, record, {
        ...entry,
        data: { ...(entry.data as object), recoveryId: generation },
      }),
    RecoveryNoticeError,
  );
});

test("a reused recovery request id requires matching queued or placed exact payload", async () => {
  const item: InboxItem = {
    id: 10 as InboxItem["id"],
    mode: "followUp",
    content: [
      { type: "text", text: "exact prompt" },
      { type: "image", data: "AQID", mimeType: "image/png" },
    ],
    entry: { kind: "original-input", data: { origin: "reader" } },
  };
  const data = { recoveryId: episode, originalSubmissionId: "10", item } as Parameters<
    typeof verifyRecoveredSubmission
  >[3];
  const receipt = {
    id: 22,
    conversationId: 7,
    requestId: "recovery:10",
    type: "input",
    status: "queued",
  } as unknown as SubmissionRecord;
  let inbox = { items: [{ ...item, id: receipt.id }] };
  let entry = {
    id: 33,
    conversationId: 7,
    kind: "original-input",
    data: item.entry!.data,
    model: [{ role: "user", content: item.content, timestamp: 42 }],
  } as unknown as EntryRecord;
  const runtime = {
    async snapshot() {
      return inbox;
    },
    async commit(callback: (tx: object) => Promise<unknown>) {
      return callback({ entry: async () => entry });
    },
  } as unknown as SessionRuntime;
  const context = {} as SessionContext;
  const id = 7 as Parameters<typeof verifyRecoveredSubmission>[2];
  await verifyRecoveredSubmission(runtime, context, id, data, receipt);
  inbox = { items: [{ ...item, id: receipt.id, content: "collision" }] };
  await assert.rejects(
    () => verifyRecoveredSubmission(runtime, context, id, data, receipt),
    StorageRecoveryCorruptError,
  );
  const placed = { ...receipt, status: "placed", entry: entry.id } as SubmissionRecord;
  await verifyRecoveredSubmission(runtime, context, id, data, placed);
  entry = { ...entry, model: [{ role: "user", content: "collision", timestamp: 42 }] };
  await assert.rejects(
    () => verifyRecoveredSubmission(runtime, context, id, data, placed),
    StorageRecoveryCorruptError,
  );
  await assert.rejects(
    () =>
      verifyRecoveredSubmission(runtime, context, id, data, {
        ...receipt,
        status: "unanswered",
      } as SubmissionRecord),
    StorageRecoveryCorruptError,
  );
});

test("recovery notice admits immutable identity and verifies read-back before reporting done", async () => {
  const conversation = { id: 7 } as unknown as Parameters<typeof verifyRecoveryNotice>[2];
  let stored: SubmissionRecord | undefined;
  let entry: EntryRecord | undefined;
  let writes = 0;
  const runtime = {
    async commit(callback: (tx: object) => Promise<unknown>) {
      return callback({ submissionByRequest: async () => stored, entry: async () => entry });
    },
  } as unknown as SessionRuntime;
  const writer = {
    async admitNotice(
      _conversation: unknown,
      draft: {
        requestId?: string;
        timestamp?: number;
        data?: object;
        text: string;
      },
    ) {
      writes++;
      assert.equal(draft.requestId, `storage-recovery:${episode}`);
      assert.equal(draft.timestamp, active.startedAt);
      assert.equal(draft.text, RECOVERY_NOTICE_TEXT);
      assert.deepEqual(draft.data, { recoveryId: episode, noticeVersion: 1 });
      stored = {
        id: 11,
        conversationId: 7,
        requestId: draft.requestId,
        type: "write",
        status: "done",
        entry: 19,
      } as unknown as SubmissionRecord;
      entry = {
        id: 19,
        conversationId: 7,
        kind: "da.context",
        data: {
          source: "storage-recovery",
          producer: "host",
          form: "notice",
          recoveryId: episode,
          noticeVersion: 1,
          timestamp: active.startedAt,
        },
        model: [{ role: "user", content: RECOVERY_NOTICE_TEXT, timestamp: active.startedAt }],
      } as unknown as EntryRecord;
      return { submissionId: "11" };
    },
  } as HostConversationContext;
  await verifyRecoveryNotice(runtime, {} as SessionContext, conversation, active, writer);
  await verifyRecoveryNotice(runtime, {} as SessionContext, conversation, active, writer);
  assert.equal(writes, 1, "committed receipt and entry suppress duplicate admission");
});
