import {
  COMMAND_NAMES,
  COMMAND_ROW_STATES,
  COMMAND_SOURCES,
  type CommandName,
  type CommandRowState,
  type CommandSource,
} from "@durable-agents/contracts";
import {
  defineDocFamily,
  type ConversationId,
  type Cursor,
  type DocumentRecord,
  type Storage,
} from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";

/** Newest members kept in the `da.command` family. Older attempts are retired. */
const COMMAND_ROW_LIMIT = 50;

const COMMAND_KIND = "da.command";

/** One persisted lifecycle row. `id` becomes the committed checkpoint's own id. */
export type StoredCommand = {
  readonly id: string;
  readonly command: CommandName;
  readonly state: CommandRowState;
  readonly summary: string;
  readonly outcome?: string;
  readonly source?: CommandSource;
  readonly createdAt: number;
  readonly anchorEntryId?: string;
  /**
   * The compaction task this row follows. Written after `conversation.compact()`
   * admits it, so a crash before settlement can rejoin the task on the next read.
   */
  readonly taskId?: string;
};

/** One stored member with the family key a rewrite needs. */
export interface StoredCommandRow {
  readonly key: string;
  readonly value: StoredCommand;
}

/**
 * Latest-only conversation document family: one member per `/compact` attempt.
 * `initial(seed)` runs only for an absent member and cannot see the family, so
 * the cap is applied by the writer after each write.
 */
const CommandDoc = defineDocFamily<StoredCommand, { readonly id: string }>({
  kind: COMMAND_KIND,
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  family: true,
  initial: (seed) => ({
    id: seed.id,
    command: "compact",
    state: "running",
    summary: "Running…",
    createdAt: Date.now(),
  }),
});

/** What one write stores. Optional fields stay absent until they exist. */
export interface CommandWrite {
  readonly id: string;
  readonly state: StoredCommand["state"];
  readonly summary: string;
  readonly createdAt: number;
  readonly outcome?: string;
  readonly anchorEntryId?: string;
  readonly taskId?: string;
}

/**
 * Reads the live members, oldest first, with the family key. `snapshot` does not
 * create, and a member this version cannot read is skipped rather than invented.
 */
export async function readCommands(
  harness: SessionRuntime,
  storage: Storage,
  conversationId: ConversationId,
  context: SessionContext,
): Promise<readonly StoredCommandRow[]> {
  const rows: StoredCommandRow[] = [];
  for (const key of await commandKeys(storage, conversationId, context)) {
    const snapshot = await harness.snapshot(CommandDoc, conversationId, key, context);
    if (snapshot === undefined) continue;
    const value = storedCommandOf(snapshot);
    if (value !== undefined) rows.push({ key, value });
  }
  return rows;
}

/** Writes one member, then retires the oldest ones past the cap. */
export async function writeCommand(
  harness: SessionRuntime,
  storage: Storage,
  conversationId: ConversationId,
  key: string,
  write: CommandWrite,
  context: SessionContext,
): Promise<void> {
  await harness.commit(async (tx) => {
    const draft = await tx.doc(CommandDoc, conversationId, key, { id: key });
    draft.id = write.id;
    draft.command = "compact";
    draft.state = write.state;
    draft.summary = write.summary;
    draft.createdAt = write.createdAt;
    draft.source = "command";
    if (write.outcome !== undefined) draft.outcome = write.outcome;
    if (write.anchorEntryId !== undefined) draft.anchorEntryId = write.anchorEntryId;
    if (write.taskId !== undefined) draft.taskId = write.taskId;
  }, context);
  await enforceCap(harness, storage, conversationId, context);
}

/** The reference row's own fields, or undefined when a stored value is not one. */
function storedCommandOf(value: unknown): StoredCommand | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const id = record["id"];
  const command = record["command"];
  const state = record["state"];
  const summary = record["summary"];
  const createdAt = record["createdAt"];
  const source = record["source"];
  const outcome = record["outcome"];
  const anchorEntryId = record["anchorEntryId"];
  const taskId = record["taskId"];
  if (typeof id !== "string" || !isOneOf(COMMAND_NAMES, command)) return undefined;
  if (!isOneOf(COMMAND_ROW_STATES, state)) return undefined;
  if (source !== undefined && !isOneOf(COMMAND_SOURCES, source)) return undefined;
  if (typeof summary !== "string" || typeof createdAt !== "number") return undefined;
  return {
    id,
    command,
    state,
    summary,
    createdAt,
    ...(typeof outcome === "string" ? { outcome } : {}),
    ...(source === undefined ? {} : { source }),
    ...(typeof anchorEntryId === "string" ? { anchorEntryId } : {}),
    ...(typeof taskId === "string" ? { taskId } : {}),
  };
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

async function commandKeys(
  storage: Storage,
  conversationId: ConversationId,
  context: SessionContext,
): Promise<string[]> {
  const keys: string[] = [];
  let cursor: Cursor | undefined;
  for (;;) {
    const page = await storage.scanDocuments(
      { scope: { kind: "conversation", conversationId }, at: "current", kind: COMMAND_KIND },
      100,
      cursor,
      context,
    );
    for (const record of page.items) {
      if (record.key !== undefined) keys.push(record.key);
    }
    if (page.next === undefined) return keys;
    cursor = page.next;
  }
}

/**
 * Retires the oldest members past `COMMAND_ROW_LIMIT`. Scans are read outside
 * the commit line; only the retirements run inside one.
 */
async function enforceCap(
  harness: SessionRuntime,
  storage: Storage,
  conversationId: ConversationId,
  context: SessionContext,
): Promise<void> {
  const records: DocumentRecord[] = [];
  let cursor: Cursor | undefined;
  for (;;) {
    const page = await storage.scanDocuments(
      { scope: { kind: "conversation", conversationId }, at: "current", kind: COMMAND_KIND },
      100,
      cursor,
      context,
    );
    records.push(...page.items);
    if (page.next === undefined) break;
    cursor = page.next;
  }
  const excess = records.length - COMMAND_ROW_LIMIT;
  if (excess <= 0) return;
  const retiring = records
    .slice(0, excess)
    .flatMap((record) => (record.key === undefined ? [] : [record.key]));
  if (retiring.length === 0) return;
  await harness.commit(async (tx) => {
    for (const key of retiring) await tx.retireDoc(CommandDoc, conversationId, key);
  }, context);
}
