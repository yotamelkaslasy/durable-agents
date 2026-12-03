import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import {
  STORAGE_RECOVERY_DOCUMENT_KIND,
  STORAGE_RECOVERY_DRAFT_ENTRY_KIND,
  StorageRecoveryCheckpointDocSchema,
  StorageRecoveryDraftDataSchema,
  RecoveredInputIdSchema,
  RecoveredInputPreviewSchema,
  RecoveredInputPageSchema,
  RecoveredInputPageRequestSchema,
  RecoveredInputResubmitRequestSchema,
  RecoveredInputSubmitResultSchema,
  type StorageRecoveryCheckpointDoc,
} from "./storage-recovery.js";

const uuid = "d4e36ad1-0a61-4809-b653-8046a02ea52f";
const checkpoint: StorageRecoveryCheckpointDoc = {
  kind: STORAGE_RECOVERY_DOCUMENT_KIND,
  version: 1,
  active: {
    id: uuid,
    fromGeneration: uuid,
    startedAt: 1_700_000_000_000,
    noticeVersion: 1,
    phase: "preserving",
    affectedConversationIds: ["conversation-1"],
    taskIds: ["task-1"],
    queuedSubmissions: [
      { id: "submission-1", conversationId: "conversation-1", kind: "input" },
      { id: "submission-2", conversationId: "conversation-1", kind: "write" },
    ],
  },
};

test("checkpoint names, versions, phases and provenance are strict", () => {
  assert.equal(STORAGE_RECOVERY_DRAFT_ENTRY_KIND, "da.storage-recovery-draft");
  assert.equal(Value.Check(StorageRecoveryCheckpointDocSchema, checkpoint), true);
  assert.equal(
    Value.Check(StorageRecoveryCheckpointDocSchema, { ...checkpoint, active: null }),
    true,
  );
  for (const phase of ["preserving", "stopping", "notifying"])
    assert.equal(
      Value.Check(StorageRecoveryCheckpointDocSchema, {
        ...checkpoint,
        active: { ...checkpoint.active, phase },
      }),
      true,
    );
  for (const bad of [
    { ...checkpoint, version: 2 },
    { ...checkpoint, kind: "other" },
    { ...checkpoint, extra: true },
    { ...checkpoint, active: { ...checkpoint.active, id: "bad" } },
    { ...checkpoint, active: { ...checkpoint.active, startedAt: -1 } },
    { ...checkpoint, active: { ...checkpoint.active, noticeVersion: 2 } },
    { ...checkpoint, active: { ...checkpoint.active, phase: "ready" } },
    {
      ...checkpoint,
      active: {
        ...checkpoint.active,
        queuedSubmissions: [{ id: "a", conversationId: "b", kind: "continue" }],
      },
    },
    {
      ...checkpoint,
      active: {
        ...checkpoint.active,
        queuedSubmissions: [{ id: "a", conversationId: "b", kind: "input", payload: "duplicated" }],
      },
    },
  ])
    assert.equal(Value.Check(StorageRecoveryCheckpointDocSchema, bad), false, JSON.stringify(bad));
});

test("archive envelope preserves exact item and requires host validation of payload", () => {
  const item = {
    id: "submission-1",
    mode: "followUp",
    content: [
      { type: "text", text: "exact 🐘" },
      { type: "image", mimeType: "image/png", data: "aW1hZ2U=" },
    ],
  };
  assert.equal(
    Value.Check(StorageRecoveryDraftDataSchema, {
      recoveryId: uuid,
      originalSubmissionId: item.id,
      item,
    }),
    true,
  );
  assert.equal(
    Value.Check(StorageRecoveryDraftDataSchema, {
      recoveryId: uuid,
      originalSubmissionId: item.id,
      item,
      model: [],
    }),
    false,
  );
  assert.equal(
    Value.Check(StorageRecoveryDraftDataSchema, {
      recoveryId: "bad",
      originalSubmissionId: item.id,
      item,
    }),
    false,
  );
  assert.equal(
    Value.Check(StorageRecoveryDraftDataSchema, {
      recoveryId: uuid,
      originalSubmissionId: item.id,
    }),
    false,
  );
});

test("archive ids are positive safe decimal integers, never UUIDs", () => {
  for (const id of ["1", "9", "10", "9007199254740990", "9007199254740991"])
    assert.equal(Value.Check(RecoveredInputIdSchema, id), true, id);
  for (const id of [
    "",
    "0",
    "01",
    "-1",
    "1.0",
    "1e2",
    "9007199254740992",
    "9999999999999999",
    "10000000000000000",
    uuid,
  ])
    assert.equal(Value.Check(RecoveredInputIdSchema, id), false, id);
});

test("bounded previews count Unicode scalars and exclude unexpected fields", () => {
  const preview = { id: "1", text: "🐘".repeat(200), attachmentCount: 0, source: "user" };
  assert.equal(Value.Check(RecoveredInputPreviewSchema, preview), true);
  for (const bad of [
    { ...preview, text: "🐘".repeat(201) },
    { ...preview, text: "\ud800" },
    { ...preview, attachmentCount: -1 },
    { ...preview, attachmentCount: 0.5 },
    { ...preview, attachmentCount: Number.MAX_SAFE_INTEGER + 1 },
    { ...preview, source: "s".repeat(65) },
    { ...preview, data: "image bytes" },
  ])
    assert.equal(Value.Check(RecoveredInputPreviewSchema, bad), false);
});

test("page, requests and receipts keep exact bounded shapes", () => {
  const item = { id: "1", text: "preview", attachmentCount: 2, source: "user" };
  assert.equal(
    Value.Check(RecoveredInputPageSchema, {
      items: Array(20).fill(item),
      total: 30,
      nextCursor: "cursor",
    }),
    true,
  );
  for (const bad of [
    { items: Array(21).fill(item), total: 30 },
    { items: [item], total: -1 },
    { items: [item], total: 1, nextCursor: "x".repeat(513) },
    { items: [item], total: 1, payload: "raw" },
  ])
    assert.equal(Value.Check(RecoveredInputPageSchema, bad), false);
  assert.equal(Value.Check(RecoveredInputPageRequestSchema, {}), true);
  assert.equal(Value.Check(RecoveredInputPageRequestSchema, { cursor: "cursor" }), true);
  assert.equal(Value.Check(RecoveredInputPageRequestSchema, { cursor: "cursor", extra: 1 }), false);
  assert.equal(Value.Check(RecoveredInputResubmitRequestSchema, { id: "1" }), true);
  assert.equal(Value.Check(RecoveredInputResubmitRequestSchema, { id: "0" }), false);
  for (const status of ["queued", "done", "unanswered"])
    assert.equal(
      Value.Check(RecoveredInputSubmitResultSchema, { submissionId: "sub", status }),
      true,
    );
  assert.equal(
    Value.Check(RecoveredInputSubmitResultSchema, { submissionId: "sub", status: "placed" }),
    false,
  );
  assert.equal(
    Value.Check(RecoveredInputSubmitResultSchema, {
      submissionId: "sub",
      status: "done",
      extra: 1,
    }),
    false,
  );
});
