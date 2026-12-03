import type { RecoveredInputPage, RecoveredInputPreview } from "@durable-agents/contracts";
import { STORAGE_RECOVERY_DRAFT_ENTRY_KIND } from "@durable-agents/contracts";
import type {
  ConversationId,
  EntryId,
  EntryRecord,
  Storage,
  SubmissionRecord,
} from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";
import { RecoveredInputError, StorageRecoveryCorruptError } from "./errors.js";
import { validateStorageRecoveryDraft, type StorageRecoveryDraftData } from "./storage-recovery.js";

interface Node {
  readonly id: string;
  readonly originalSubmissionId: string;
  readonly conversationId: ConversationId;
  readonly preview: RecoveredInputPreview;
  older: Node | undefined;
  newer: Node | undefined;
  pending: boolean;
}
interface List {
  newest: Node | undefined;
  oldest: Node | undefined;
  total: number;
}
const PAGE_SIZE = 20;

/** Generation-local metadata index: no archived attachment bytes are retained in the projection. */
export class RecoveredInputs {
  readonly #generation: string;
  readonly #runtime: Pick<SessionRuntime, "commit">;
  readonly #storage: Pick<Storage, "scanSubmissions">;
  readonly #context: SessionContext;
  readonly #watchChanged: (conversationId: ConversationId) => void;
  readonly #archives = new Map<string, Node>();
  readonly #sourceIds = new Map<string, string>();
  readonly #lists = new Map<string, List>();
  #revision = 0;
  #rebuilding = false;

  constructor(options: {
    generation: string;
    runtime: Pick<SessionRuntime, "commit">;
    storage: Pick<Storage, "scanSubmissions">;
    context: SessionContext;
    watchChanged?: (conversationId: ConversationId) => void;
  }) {
    this.#generation = options.generation;
    this.#runtime = options.runtime;
    this.#storage = options.storage;
    this.#context = options.context;
    this.#watchChanged = options.watchChanged ?? (() => {});
  }

  /** Stream all committed own entries/receipts once at generation open. Fork-inherited entries are not re-owned. */
  async rebuild(): Promise<void> {
    this.#rebuilding = true;
    try {
      let conversationsCursor: import("@earendil-works/pi-durable").Cursor | undefined;
      do {
        const conversations = await this.#runtime.commit(
          (tx) => tx.scanConversations({ order: "ascending" }, 100, conversationsCursor),
          this.#context,
        );
        for (const conversation of conversations.items) {
          let entriesCursor: import("@earendil-works/pi-durable").Cursor | undefined;
          do {
            const entries = await this.#runtime.commit(
              (tx) =>
                tx.scanEntries(
                  { conversationId: conversation.id, order: "ascending" },
                  100,
                  entriesCursor,
                ),
              this.#context,
            );
            for (const entry of entries.items) {
              if (entry.conversationId === conversation.id) this.recordArchive(entry);
            }
            entriesCursor = entries.next;
          } while (entriesCursor !== undefined);
        }
        conversationsCursor = conversations.next;
      } while (conversationsCursor !== undefined);
      // Receipts are globally ordered; consume only after archives have all been indexed.
      let receiptsCursor: import("@earendil-works/pi-durable").Cursor | undefined;
      do {
        const receipts = await this.#storage.scanSubmissions(
          { order: "ascending" },
          100,
          receiptsCursor,
          this.#context,
        );
        for (const receipt of receipts.items) this.recordSubmission(receipt);
        receiptsCursor = receipts.next;
      } while (receiptsCursor !== undefined);
    } finally {
      this.#rebuilding = false;
    }
  }

  /** Initial rebuild and new committed archives use the same bounded-metadata ingestion. */
  recordArchive(entry: EntryRecord): void {
    if (entry.kind !== STORAGE_RECOVERY_DRAFT_ENTRY_KIND) return;
    const data = validateStorageRecoveryDraft(entry);
    const id = String(entry.id);
    if (this.#archives.has(id) || this.#sourceIds.has(data.originalSubmissionId)) {
      throw new StorageRecoveryCorruptError(`entry.${id}`);
    }
    const preview = previewOf(id, data);
    const node: Node = {
      id,
      originalSubmissionId: data.originalSubmissionId,
      conversationId: entry.conversationId,
      preview,
      pending: true,
      older: undefined,
      newer: undefined,
    };
    const list = this.#list(entry.conversationId);
    node.older = list.newest;
    if (list.newest !== undefined) list.newest.newer = node;
    else list.oldest = node;
    list.newest = node;
    list.total++;
    this.#archives.set(id, node);
    this.#sourceIds.set(data.originalSubmissionId, id);
    this.#changed(entry.conversationId);
  }

  /** A matching committed input receipt removes its list node in O(1); entries stay archived. */
  recordSubmission(record: SubmissionRecord): void {
    if (record.requestId?.startsWith("recovery:") !== true) return;
    const id = this.#sourceIds.get(record.requestId.slice("recovery:".length));
    if (id === undefined) return;
    const node = this.#archives.get(id)!;
    if (record.conversationId !== node.conversationId || record.type !== "input") {
      throw new StorageRecoveryCorruptError(`submission.${String(record.id)}`);
    }
    if (!node.pending) return;
    const list = this.#list(node.conversationId);
    if (node.newer === undefined) list.newest = node.older;
    else node.newer.older = node.older;
    if (node.older === undefined) list.oldest = node.newer;
    else node.older.newer = node.newer;
    node.pending = false;
    node.newer = undefined;
    node.older = undefined;
    list.total--;
    this.#changed(node.conversationId);
  }

  page(sessionId: string, conversationId: ConversationId, cursor?: string): RecoveredInputPage {
    const list = this.#list(conversationId);
    let current = list.newest;
    if (cursor !== undefined) {
      const decoded = decodeCursor(cursor);
      if (
        decoded === undefined ||
        decoded.version !== 1 ||
        decoded.generation !== this.#generation ||
        decoded.sessionId !== sessionId ||
        decoded.revision !== this.#revision
      ) {
        throw new RecoveredInputError("RECOVERED_INPUT_CURSOR_INVALID", "cursor");
      }
      current = this.#archives.get(decoded.nextArchiveId);
      if (current?.pending !== true || current.conversationId !== conversationId) {
        throw new RecoveredInputError("RECOVERED_INPUT_CURSOR_INVALID", "cursor.nextArchiveId");
      }
    }
    const items: RecoveredInputPreview[] = [];
    for (
      let count = 0;
      current !== undefined && count < PAGE_SIZE;
      count++, current = current.older
    ) {
      items.push(current.preview);
    }
    return {
      items,
      total: list.total,
      ...(current === undefined
        ? {}
        : {
            nextCursor: encodeCursor({
              version: 1,
              generation: this.#generation,
              sessionId,
              revision: this.#revision,
              nextArchiveId: current.id,
            }),
          }),
    };
  }

  /** Exact payload is read from the committed entry, never from its preview. */
  async exact(id: string, conversationId: ConversationId): Promise<StorageRecoveryDraftData> {
    const node = this.#archives.get(id);
    if (node === undefined || node.conversationId !== conversationId) {
      throw new RecoveredInputError("RECOVERED_INPUT_NOT_FOUND", "archive.id");
    }
    const entry = await this.#runtime.commit(
      (tx) => tx.entry(Number(id) as EntryId),
      this.#context,
    );
    if (entry === undefined) throw new StorageRecoveryCorruptError(`entry.${id}`);
    const data = validateStorageRecoveryDraft(entry);
    if (
      data.originalSubmissionId !== node.originalSubmissionId ||
      entry.conversationId !== conversationId
    ) {
      throw new StorageRecoveryCorruptError(`entry.${id}`);
    }
    return data;
  }

  archiveIdForSubmission(submissionId: string): string | undefined {
    return this.#sourceIds.get(submissionId);
  }

  isPending(id: string): boolean {
    return this.#archives.get(id)?.pending === true;
  }
  get revision(): number {
    return this.#revision;
  }

  #list(conversationId: ConversationId): List {
    const key = String(conversationId);
    let list = this.#lists.get(key);
    if (list === undefined) {
      list = { newest: undefined, oldest: undefined, total: 0 };
      this.#lists.set(key, list);
    }
    return list;
  }
  #changed(conversationId: ConversationId): void {
    this.#revision++;
    if (!this.#rebuilding) this.#watchChanged(conversationId);
  }
}

function previewOf(id: string, data: StorageRecoveryDraftData): RecoveredInputPreview {
  const content = data.item.content;
  const blocks = typeof content === "string" ? [] : content;
  let text = "";
  if (typeof content === "string") text = firstCodepoints(content, 200);
  else {
    for (const block of blocks) {
      if (block.type === "text") text += firstCodepoints(block.text, 200 - Array.from(text).length);
      if (Array.from(text).length === 200) break;
    }
  }
  const source = data.item.entry?.kind ?? "pi.user";
  return {
    id,
    text,
    source: firstUtf16(source, 64),
    attachmentCount: blocks.filter((block) => block.type === "image").length,
  };
}

function firstCodepoints(value: string, limit: number): string {
  let result = "";
  let count = 0;
  for (const part of value) {
    if (count++ === limit) break;
    result += part;
  }
  return result;
}

function firstUtf16(value: string, limit: number): string {
  let result = "";
  for (const part of value) {
    if (result.length + part.length > limit) break;
    result += part;
  }
  return result;
}

interface Cursor {
  version: 1;
  generation: string;
  sessionId: string;
  revision: number;
  nextArchiveId: string;
}
function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}
function decodeCursor(cursor: string): Cursor | undefined {
  if (cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) return undefined;
  try {
    const bytes = Buffer.from(cursor, "base64url");
    if (bytes.length > 512 || bytes.toString("base64url") !== cursor) return undefined;
    const value: unknown = JSON.parse(bytes.toString("utf8"));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    const row = value as Record<string, unknown>;
    if (
      Object.keys(row).length !== 5 ||
      row.version !== 1 ||
      typeof row.generation !== "string" ||
      typeof row.sessionId !== "string" ||
      !Number.isSafeInteger(row.revision) ||
      typeof row.nextArchiveId !== "string"
    )
      return undefined;
    return {
      version: 1,
      generation: row.generation,
      sessionId: row.sessionId,
      revision: row.revision as number,
      nextArchiveId: row.nextArchiveId,
    };
  } catch {
    return undefined;
  }
}
