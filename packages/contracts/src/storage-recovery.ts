import { Type } from "typebox";
import { RecoveryUuidSchema } from "./host-health.js";

export const STORAGE_RECOVERY_DOCUMENT_KIND = "da.storage-recovery";
export const STORAGE_RECOVERY_DRAFT_ENTRY_KIND = "da.storage-recovery-draft";
export const STORAGE_RECOVERY_PHASES = ["preserving", "stopping", "notifying"] as const;
export type StorageRecoveryPhase = (typeof STORAGE_RECOVERY_PHASES)[number];

/** Session-scoped, latest-history checkpoint; an active episode quarantines open. */
export interface StorageRecoveryCheckpointDoc {
  readonly kind: typeof STORAGE_RECOVERY_DOCUMENT_KIND;
  readonly version: 1;
  readonly active: null | {
    readonly id: string;
    readonly fromGeneration: string;
    readonly startedAt: number;
    readonly noticeVersion: 1;
    readonly phase: StorageRecoveryPhase;
    readonly affectedConversationIds: readonly string[];
    readonly taskIds: readonly string[];
    readonly queuedSubmissions: readonly {
      readonly id: string;
      readonly conversationId: string;
      readonly kind: "input" | "write";
    }[];
  };
}

const safeCount = () => Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
export const StorageRecoveryCheckpointDocSchema = Type.Object(
  {
    kind: Type.Literal(STORAGE_RECOVERY_DOCUMENT_KIND),
    version: Type.Literal(1),
    active: Type.Union([
      Type.Null(),
      Type.Object(
        {
          id: RecoveryUuidSchema,
          fromGeneration: RecoveryUuidSchema,
          startedAt: safeCount(),
          noticeVersion: Type.Literal(1),
          phase: Type.Union(STORAGE_RECOVERY_PHASES.map((value) => Type.Literal(value))),
          affectedConversationIds: Type.Array(Type.String()),
          taskIds: Type.Array(Type.String()),
          queuedSubmissions: Type.Array(
            Type.Object(
              {
                id: Type.String(),
                conversationId: Type.String(),
                kind: Type.Union([Type.Literal("input"), Type.Literal("write")]),
              },
              { additionalProperties: false },
            ),
          ),
        },
        { additionalProperties: false },
      ),
    ]),
  },
  { additionalProperties: false },
);

/** The exact inbox payload is validated by host-session against Pi's InboxItem boundary. */
export interface StorageRecoveryDraftData<TItem = unknown> {
  readonly recoveryId: string;
  readonly originalSubmissionId: string;
  readonly item: TItem;
}

/** Envelope only; the host additionally validates `item` as an actual Pi input InboxItem. */
export const StorageRecoveryDraftDataSchema = Type.Object(
  {
    recoveryId: RecoveryUuidSchema,
    originalSubmissionId: Type.String(),
    item: Type.Unknown(),
  },
  { additionalProperties: false },
);

/** Archive entry ids are decimal-serialized positive safe integers, not UUIDs. */
const maxId = String(Number.MAX_SAFE_INTEGER);
const idPatterns = ["[1-9][0-9]{0,14}"];
for (let index = 0; index < maxId.length; index++) {
  const digit = Number(maxId[index]);
  const lowest = index === 0 ? 1 : 0;
  if (digit <= lowest) continue;
  const prefix = maxId.slice(0, index);
  const range = digit - lowest === 1 ? String(lowest) : `[${lowest}-${digit - 1}]`;
  const remaining = maxId.length - index - 1;
  idPatterns.push(`${prefix}${range}${remaining ? `[0-9]{${remaining}}` : ""}`);
}
idPatterns.push(maxId);
export const RecoveredInputIdSchema = Type.String({ pattern: `^(?:${idPatterns.join("|")})$` });

/** Safe bounded display projection, never the exact archived content or image bytes. */
export interface RecoveredInputPreview {
  readonly id: string;
  readonly text: string;
  readonly attachmentCount: number;
  readonly source: string;
}
export const RecoveredInputPreviewSchema = Type.Object(
  {
    id: RecoveredInputIdSchema,
    // One pattern unit is one valid UTF-16 scalar pair or unpaired-free BMP code point.
    text: Type.String({
      pattern: "^(?:[\\uD800-\\uDBFF][\\uDC00-\\uDFFF]|[^\\uD800-\\uDFFF]){0,200}$",
    }),
    attachmentCount: safeCount(),
    source: Type.String({ maxLength: 64 }),
  },
  { additionalProperties: false },
);

export interface RecoveredInputPage {
  readonly items: readonly RecoveredInputPreview[];
  readonly total: number;
  readonly nextCursor?: string;
}
export const RecoveredInputPageSchema = Type.Object(
  {
    items: Type.Array(RecoveredInputPreviewSchema, { maxItems: 20 }),
    total: safeCount(),
    nextCursor: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
  },
  { additionalProperties: false },
);

export interface RecoveredInputPageRequest {
  readonly cursor?: string;
}
export const RecoveredInputPageRequestSchema = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
  },
  { additionalProperties: false },
);

export interface RecoveredInputResubmitRequest {
  readonly id: string;
}
export const RecoveredInputResubmitRequestSchema = Type.Object(
  {
    id: RecoveredInputIdSchema,
  },
  { additionalProperties: false },
);

export interface RecoveredInputSubmitResult {
  readonly submissionId: string;
  readonly status: "queued" | "done" | "unanswered";
}
export const RecoveredInputSubmitResultSchema = Type.Object(
  {
    submissionId: Type.String(),
    status: Type.Union([Type.Literal("queued"), Type.Literal("done"), Type.Literal("unanswered")]),
  },
  { additionalProperties: false },
);
