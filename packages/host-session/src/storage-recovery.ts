import {
  ATTACHMENT_MAX_FILES,
  ATTACHMENT_MAX_IMAGE_BYTES,
  ATTACHMENT_MAX_TOTAL_BYTES,
  STORAGE_RECOVERY_DOCUMENT_KIND,
  STORAGE_RECOVERY_DRAFT_ENTRY_KIND,
  type StorageRecoveryCheckpointDoc,
} from "@durable-agents/contracts";
import {
  defineDoc,
  InboxDoc,
  type Conversation,
  type ConversationId,
  type EntryRecord,
  type InboxItem,
  type SubmissionRecord,
  type Storage,
  type TaskId,
  type SubmissionId,
} from "@earendil-works/pi-durable";
import type { HostConversationContext } from "./conversation-context.js";
import type { SessionContext, SessionRuntime } from "./definition.js";
import {
  AttachmentLimitError,
  RecoveryNoticeError,
  StorageRecoveryCorruptError,
} from "./errors.js";

export const RECOVERY_NOTICE_TEXT =
  "Recovery stopped unfinished work. Tools may have produced effects that were not recorded. Inspect the workspace and external state before retrying work. Queued prompts were preserved for explicit resubmission.";
export const RECOVERY_NOTICE_SOURCE = "storage-recovery";
export const RECOVERY_NOTICE_REQUEST_PREFIX = "storage-recovery:";

type MutableCheckpoint = {
  kind: typeof STORAGE_RECOVERY_DOCUMENT_KIND;
  version: 1;
  active: null | {
    id: string;
    fromGeneration: string;
    startedAt: number;
    noticeVersion: 1;
    phase: "preserving" | "stopping" | "notifying";
    affectedConversationIds: string[];
    taskIds: string[];
    queuedSubmissions: { id: string; conversationId: string; kind: "input" | "write" }[];
  };
};

const checkpointDoc = defineDoc<MutableCheckpoint>({
  kind: STORAGE_RECOVERY_DOCUMENT_KIND,
  version: 1,
  scope: "session",
  checkpointWhen: () => false,
  initial: () => ({ kind: STORAGE_RECOVERY_DOCUMENT_KIND, version: 1, active: null }),
});

/** A durable record must be checked as JSON at admission, not trusted as an in-process TS value. */
export function validateStorageRecoveryCheckpoint(value: unknown): StorageRecoveryCheckpointDoc {
  if (
    !object(value) ||
    !only(value, ["kind", "version", "active"]) ||
    value.kind !== STORAGE_RECOVERY_DOCUMENT_KIND ||
    value.version !== 1
  ) {
    throw new StorageRecoveryCorruptError("document.active");
  }
  const active = value.active;
  if (active === null) return { kind: STORAGE_RECOVERY_DOCUMENT_KIND, version: 1, active: null };
  if (
    !object(active) ||
    !only(active, [
      "id",
      "fromGeneration",
      "startedAt",
      "noticeVersion",
      "phase",
      "affectedConversationIds",
      "taskIds",
      "queuedSubmissions",
    ]) ||
    !uuid(active.id) ||
    !uuid(active.fromGeneration) ||
    !Number.isSafeInteger(active.startedAt) ||
    (active.startedAt as number) < 0 ||
    active.noticeVersion !== 1 ||
    !["preserving", "stopping", "notifying"].includes(String(active.phase)) ||
    !ids(active.affectedConversationIds) ||
    !ids(active.taskIds) ||
    !Array.isArray(active.queuedSubmissions) ||
    !active.queuedSubmissions.every(queued)
  )
    throw new StorageRecoveryCorruptError("document.active");
  return {
    kind: STORAGE_RECOVERY_DOCUMENT_KIND,
    version: 1,
    active: active as NonNullable<StorageRecoveryCheckpointDoc["active"]>,
  };
}

function queued(value: unknown): boolean {
  return (
    object(value) &&
    only(value, ["id", "conversationId", "kind"]) &&
    decimal(value.id) &&
    decimal(value.conversationId) &&
    ["input", "write"].includes(String(value.kind))
  );
}
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function only(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key)) && keys.every((key) => key in value);
}
function decimal(value: unknown): boolean {
  return (
    typeof value === "string" && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))
  );
}
function uuid(value: unknown): boolean {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}
function ids(value: unknown): boolean {
  return Array.isArray(value) && value.every(decimal) && new Set(value).size === value.length;
}

/** Absence is a clean session; a present malformed checkpoint blocks recovery before mutation. */
export async function readStorageRecoveryCheckpoint(
  runtime: Pick<SessionRuntime, "snapshot">,
  context: SessionContext,
): Promise<StorageRecoveryCheckpointDoc> {
  const value = await runtime.snapshot(checkpointDoc, context);
  return value === undefined
    ? { kind: STORAGE_RECOVERY_DOCUMENT_KIND, version: 1, active: null }
    : validateStorageRecoveryCheckpoint(value);
}

/** Read-only storage admission before Harness.open or any migration/reconciliation commit. */
export async function readStorageRecoveryCheckpointAdmission(
  read: Pick<Storage, "scanDocuments" | "document" | "conversation" | "task" | "submission">,
  context: SessionContext,
): Promise<StorageRecoveryCheckpointDoc> {
  const page = await read.scanDocuments(
    { scope: { kind: "session" }, at: "current", kind: STORAGE_RECOVERY_DOCUMENT_KIND },
    2,
    undefined,
    context,
  );
  if (page.items.length > 1 || page.next !== undefined)
    throw new StorageRecoveryCorruptError("document.da.storage-recovery");
  const record = page.items[0];
  if (record === undefined)
    return { kind: STORAGE_RECOVERY_DOCUMENT_KIND, version: 1, active: null };
  const stored = await read.document(record.id, "current", context);
  if (
    stored === undefined ||
    stored.record.kind !== STORAGE_RECOVERY_DOCUMENT_KIND ||
    stored.record.scope.kind !== "session" ||
    stored.version !== 1
  ) {
    throw new StorageRecoveryCorruptError("document.da.storage-recovery");
  }
  const checkpoint = validateStorageRecoveryCheckpoint(stored.value);
  if (checkpoint.active === null) return checkpoint;
  for (const id of checkpoint.active.affectedConversationIds) {
    if ((await read.conversation(Number(id) as ConversationId, context)) === undefined) {
      throw new StorageRecoveryCorruptError(`document.affectedConversationIds.${id}`);
    }
  }
  for (const id of checkpoint.active.taskIds) {
    if ((await read.task(Number(id) as TaskId, context)) === undefined) {
      throw new StorageRecoveryCorruptError(`document.taskIds.${id}`);
    }
  }
  for (const item of checkpoint.active.queuedSubmissions) {
    const submission = await read.submission(Number(item.id) as SubmissionId, context);
    if (
      submission === undefined ||
      String(submission.conversationId) !== item.conversationId ||
      submission.type !== item.kind
    ) {
      throw new StorageRecoveryCorruptError(`document.queuedSubmissions.${item.id}`);
    }
  }
  return checkpoint;
}

/** Commit the complete checkpoint, keeping its affected set until the notice barrier succeeds. */
export async function writeStorageRecoveryCheckpoint(
  runtime: Pick<SessionRuntime, "commit">,
  context: SessionContext,
  checkpoint: StorageRecoveryCheckpointDoc,
): Promise<void> {
  const valid = validateStorageRecoveryCheckpoint(checkpoint);
  await runtime.commit(async (tx) => {
    const doc = await tx.doc(checkpointDoc);
    doc.active =
      valid.active === null
        ? null
        : {
            ...valid.active,
            affectedConversationIds: [...valid.active.affectedConversationIds],
            taskIds: [...valid.active.taskIds],
            queuedSubmissions: valid.active.queuedSubmissions.map((item) => ({ ...item })),
          };
  }, context);
}

/** Immutable archive payload; the inbox item is the exact original, including image bytes and custom entry. */
export interface StorageRecoveryDraftData {
  readonly recoveryId: string;
  readonly originalSubmissionId: string;
  readonly item: Extract<InboxItem, { readonly mode: "steer" | "followUp" }>;
}

export function validateStorageRecoveryDraft(entry: EntryRecord): StorageRecoveryDraftData {
  const data = entry.data;
  if (
    entry.kind !== STORAGE_RECOVERY_DRAFT_ENTRY_KIND ||
    entry.model !== undefined ||
    !object(data) ||
    !only(data, ["recoveryId", "originalSubmissionId", "item"]) ||
    !uuid(data.recoveryId) ||
    !decimal(data.originalSubmissionId) ||
    !object(data.item) ||
    !only(
      data.item,
      data.item.entry === undefined
        ? ["id", "mode", "content"]
        : ["id", "mode", "content", "entry"],
    ) ||
    typeof data.item.id !== "number" ||
    !Number.isSafeInteger(data.item.id) ||
    data.item.id <= 0 ||
    String(data.item.id) !== data.originalSubmissionId ||
    (data.item.mode !== "steer" && data.item.mode !== "followUp") ||
    !validContent(data.item.content) ||
    (data.item.entry !== undefined &&
      (!object(data.item.entry) ||
        !only(data.item.entry, data.item.entry.data === undefined ? ["kind"] : ["kind", "data"]) ||
        typeof data.item.entry.kind !== "string" ||
        !validJson(data.item.entry.data)))
  ) {
    throw new StorageRecoveryCorruptError(`entry.${String(entry.id)}`);
  }
  return {
    recoveryId: data.recoveryId as string,
    originalSubmissionId: data.originalSubmissionId as string,
    item: data.item as StorageRecoveryDraftData["item"],
  };
}

function validContent(value: unknown): boolean {
  if (typeof value === "string") return true;
  if (!Array.isArray(value)) return false;
  return value.every(
    (block) =>
      object(block) &&
      ((only(block, ["type", "text"]) && block.type === "text" && typeof block.text === "string") ||
        (only(block, ["type", "data", "mimeType"]) &&
          block.type === "image" &&
          typeof block.data === "string" &&
          typeof block.mimeType === "string")),
  );
}

/** Re-check retained images before user-driven submission, without rebuilding or altering bytes. */
export function assertRecoveredInputAllowed(item: StorageRecoveryDraftData["item"]): void {
  if (typeof item.content === "string") return;
  const images = item.content.filter((block) => block.type === "image");
  if (images.length > ATTACHMENT_MAX_FILES)
    throw new AttachmentLimitError("Recovered image count exceeds the attachment limit");
  let total = 0;
  for (const image of images) {
    if (image.type !== "image") continue;
    if (
      !image.mimeType.toLowerCase().startsWith("image/") ||
      image.data.length % 4 !== 0 ||
      Buffer.from(image.data, "base64").toString("base64") !== image.data
    ) {
      throw new AttachmentLimitError("Recovered image has invalid encoding or type");
    }
    const bytes = Buffer.from(image.data, "base64").length;
    if (bytes > ATTACHMENT_MAX_IMAGE_BYTES)
      throw new AttachmentLimitError("Recovered image exceeds the attachment limit");
    total += bytes;
  }
  if (total > ATTACHMENT_MAX_TOTAL_BYTES)
    throw new AttachmentLimitError("Recovered images exceed the total attachment limit");
}

function validJson(value: unknown): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(validJson);
  return object(value) && Object.values(value).every(validJson);
}

/** Caller supplies the already indexed original ids; this operation never schedules Pi work. */
export async function archiveRecoveredInput(
  runtime: Pick<SessionRuntime, "commit">,
  context: SessionContext,
  conversationId: ConversationId,
  recoveryId: string,
  item: InboxItem,
): Promise<EntryRecord> {
  if (item.mode === "write") throw new StorageRecoveryCorruptError("archive.item.mode");
  const data: StorageRecoveryDraftData = {
    recoveryId,
    originalSubmissionId: String(item.id),
    item,
  };
  return runtime.commit(async (tx) => {
    let cursor: import("@earendil-works/pi-durable").Cursor | undefined;
    do {
      const page = await tx.scanEntries({ conversationId, order: "ascending" }, 100, cursor);
      for (const entry of page.items) {
        if (
          entry.kind !== STORAGE_RECOVERY_DRAFT_ENTRY_KIND ||
          entry.conversationId !== conversationId
        )
          continue;
        const archived = validateStorageRecoveryDraft(entry);
        if (archived.originalSubmissionId === data.originalSubmissionId) return entry;
      }
      cursor = page.next;
    } while (cursor !== undefined);
    return tx.appendEntry(conversationId, {
      kind: STORAGE_RECOVERY_DRAFT_ENTRY_KIND,
      data: {
        recoveryId: data.recoveryId,
        originalSubmissionId: data.originalSubmissionId,
        item: data.item,
      },
    });
  }, context);
}

/** Verify the committed receipt and the exact passive entry, including deduplicated older writes. */
export async function verifyRecoveryNotice(
  runtime: Pick<SessionRuntime, "commit">,
  context: SessionContext,
  conversation: Conversation,
  checkpoint: NonNullable<StorageRecoveryCheckpointDoc["active"]>,
  writer: Pick<HostConversationContext, "admitNotice">,
): Promise<EntryRecord> {
  const requestId = `${RECOVERY_NOTICE_REQUEST_PREFIX}${checkpoint.id}`;
  const inspect = () =>
    runtime.commit(async (tx) => {
      const record = await tx.submissionByRequest(conversation.id, requestId);
      const entry = record?.entry === undefined ? undefined : await tx.entry(record.entry);
      return { record, entry };
    }, context);
  let { record, entry } = await inspect();
  if (record === undefined) {
    await writer.admitNotice(conversation, {
      source: RECOVERY_NOTICE_SOURCE,
      producer: "host",
      form: "notice",
      text: RECOVERY_NOTICE_TEXT,
      requestId,
      timestamp: checkpoint.startedAt,
      data: { recoveryId: checkpoint.id, noticeVersion: 1 },
    });
    ({ record, entry } = await inspect());
  }
  verifyNoticeRecord(conversation.id, requestId, checkpoint, record, entry);
  return entry!;
}

/** A reused Pi request id is accepted only when its durable payload matches the archived input. */
export async function verifyRecoveredSubmission(
  runtime: Pick<SessionRuntime, "commit" | "snapshot">,
  context: SessionContext,
  conversationId: ConversationId,
  data: StorageRecoveryDraftData,
  receipt: SubmissionRecord,
): Promise<void> {
  if (
    receipt.type !== "input" ||
    receipt.conversationId !== conversationId ||
    receipt.requestId !== `recovery:${data.originalSubmissionId}`
  ) {
    throw new StorageRecoveryCorruptError(`submission.${String(receipt.id)}`);
  }
  if (receipt.status === "queued") {
    const inbox = await runtime.snapshot(InboxDoc, conversationId, context);
    const found = inbox?.items.find((item) => item.id === receipt.id);
    if (
      found === undefined ||
      found.mode === "write" ||
      !sameJson(found.content, data.item.content) ||
      !sameJson(found.entry, data.item.entry) ||
      found.mode !== data.item.mode
    ) {
      throw new StorageRecoveryCorruptError(`submission.${String(receipt.id)}`);
    }
    return;
  }
  if (receipt.entry === undefined) {
    // A withdrawn unanswered input has no durable payload to prove the key's provenance.
    throw new StorageRecoveryCorruptError(`submission.${String(receipt.id)}.entry`);
  }
  const entry = await runtime.commit((tx) => tx.entry(receipt.entry!), context);
  if (
    entry?.conversationId !== conversationId ||
    entry.kind !== (data.item.entry?.kind ?? "pi.user") ||
    !sameJson(entry.data, data.item.entry?.data) ||
    entry.model?.length !== 1 ||
    entry.model[0]?.role !== "user" ||
    !sameJson(entry.model[0].content, data.item.content)
  ) {
    throw new StorageRecoveryCorruptError(`entry.${String(receipt.entry)}`);
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((value, index) => sameJson(value, b[index]));
  if (!object(a) || !object(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && sameJson(a[key], b[key]))
  );
}

export function verifyNoticeRecord(
  conversationId: ConversationId,
  requestId: string,
  checkpoint: NonNullable<StorageRecoveryCheckpointDoc["active"]>,
  record: SubmissionRecord | undefined,
  entry: EntryRecord | undefined,
): void {
  if (
    record?.conversationId !== conversationId ||
    record.requestId !== requestId ||
    record.type !== "write" ||
    record.status !== "done" ||
    record.entry === undefined
  ) {
    throw new RecoveryNoticeError("submission.requestId");
  }
  const data = entry?.data;
  if (
    entry?.id !== record.entry ||
    entry.conversationId !== conversationId ||
    entry.kind !== "da.context" ||
    !object(data) ||
    !only(data, ["source", "producer", "timestamp", "form", "recoveryId", "noticeVersion"]) ||
    data.source !== RECOVERY_NOTICE_SOURCE ||
    data.producer !== "host" ||
    data.form !== "notice" ||
    data.recoveryId !== checkpoint.id ||
    data.noticeVersion !== 1 ||
    data.timestamp !== checkpoint.startedAt ||
    entry.model?.length !== 1 ||
    entry.model[0]?.role !== "user" ||
    entry.model[0].content !== RECOVERY_NOTICE_TEXT ||
    entry.model[0].timestamp !== checkpoint.startedAt
  ) {
    throw new RecoveryNoticeError(`entry.${String(record.entry)}`);
  }
}
