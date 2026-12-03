import { createHash, randomUUID, type Hash } from "node:crypto";
import {
  access,
  chmod,
  link,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  truncate,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import type {
  CommitResult,
  ConversationId,
  ConversationRecord,
  EntryId,
  Id,
  Seq,
  Storage,
  StorageWrite,
} from "@earendil-works/pi-durable";
import { MemoryStorage } from "@earendil-works/pi-durable";
import type { SessionStorageConfig } from "./session-config.js";
import { SessionLogSearch, type SessionLogSearchHit } from "./session-search.js";
import {
  DELETED_SESSIONS_FILE_NAME,
  DELETED_SESSIONS_FORMAT,
  JOURNAL_FORMAT_VERSION,
  JOURNAL_GENERATION,
  decodeSegment,
  journalFileName,
  parseJournalFileName,
  projectDir,
  sessionDir,
  type JournalCompression,
} from "./session-layout.js";
import {
  compressZstdFrame,
  decompressZstdFrame,
  decompressZstdPrefix,
  inspectZstdFrames,
  scanZstdFrames,
} from "./zstd-frames.js";

/** The physical layout does not match the store: a flat `.jsonl` file sits inside a project directory. */
export class UnsupportedSessionLayoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedSessionLayoutError";
  }
}

/** The store root contains the other encoding; one root belongs to one encoding. */
export class MixedSessionEncodingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MixedSessionEncodingError";
  }
}

/** A journal cannot be trusted; the caller must not serve it. */
export class SessionJournalCorruptionError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SessionJournalCorruptionError";
  }
}

/** A journal was written by another generation or build; this one cannot read it. */
export class SessionJournalUnsupportedError extends Error {
  /** The journal file the refusal names. */
  readonly file: string;

  constructor(file: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SessionJournalUnsupportedError";
    this.file = file;
  }
}

/** A frame append failed; the partial frame was rolled back and the store stays usable. */
export class SessionJournalAppendError extends Error {
  /** The journal file the append failed on. */
  readonly file: string;
  readonly code = "SESSION_JOURNAL_APPEND_FAILED";
  readonly attempts: 1 | 2 | 3;

  constructor(file: string, options?: ErrorOptions, attempts: 1 | 2 | 3 = 1) {
    super(`session journal "${file}" append failed after ${attempts} attempt(s)`, options);
    this.name = "SessionJournalAppendError";
    this.file = file;
    this.attempts = attempts;
  }
}

export class SessionJournalRecoveryError extends Error {
  readonly code = "SESSION_JOURNAL_RECOVERY_FAILED";
  constructor(
    readonly file: string,
    readonly phase: "append" | "rollback" | "replay" | "admission",
    options?: ErrorOptions,
  ) {
    super(`session journal "${file}" cannot prove storage restoration during ${phase}`, options);
    this.name = "SessionJournalRecoveryError";
  }
}

export class SessionJournalSyncError extends Error {
  readonly code = "SESSION_JOURNAL_SYNC_FAILED";
  constructor(
    readonly file: string,
    options?: ErrorOptions,
  ) {
    super(`session journal "${file}" sync failed`, options);
    this.name = "SessionJournalSyncError";
  }
}

/** A hard delete named a session this store does not hold. */
export class UnknownStoredSessionError extends Error {
  constructor(sessionId: string) {
    super(`unknown session: ${sessionId}`);
    this.name = "UnknownStoredSessionError";
  }
}

/** Why a hard delete was refused: a surviving journal still depends on the deleted sessions. */
export type SessionDeleteBlocker =
  | {
      readonly kind: "document";
      readonly documentId: string;
      /** The surviving session whose journal still writes the document. */
      readonly writerSessionId: string;
    }
  | {
      readonly kind: "task";
      readonly taskId: string;
      readonly taskKind: string;
      /** The deleted session's conversation the live task runs in. */
      readonly conversationId: string;
    };

/**
 * A hard delete would strand references the surviving journals still hold: a document the
 * deleted session created that another journal keeps writing, or a task that stays live for
 * the deleted conversation. Removing the journal would leave the next replay with a missing
 * referent — a document write it cannot apply, or a task whose conversation no longer
 * exists — so the delete is refused before the ledger or a directory is touched.
 */
export class SessionDeleteBlockedError extends Error {
  /** Stable code for the boundary. */
  readonly code = "SESSION_DELETE_BLOCKED";
  /** Everything that blocked the delete: documents first, then live tasks. */
  readonly blockers: readonly SessionDeleteBlocker[];

  constructor(sessionIds: readonly string[], blockers: readonly SessionDeleteBlocker[]) {
    super(deleteBlockedMessage(sessionIds, blockers));
    this.name = "SessionDeleteBlockedError";
    this.blockers = blockers;
  }
}

/** Name the documents, writer sessions and tasks at fault, capped so one log line stays readable. */
function deleteBlockedMessage(
  sessionIds: readonly string[],
  blockers: readonly SessionDeleteBlocker[],
): string {
  const documents = new Map<string, string[]>();
  const tasks: string[] = [];
  for (const blocker of blockers) {
    if (blocker.kind === "document") {
      const ids = documents.get(blocker.writerSessionId) ?? [];
      ids.push(blocker.documentId);
      documents.set(blocker.writerSessionId, ids);
    } else {
      tasks.push(
        `task ${blocker.taskId} (${blocker.taskKind}, conversation ${blocker.conversationId})`,
      );
    }
  }
  const parts = [...documents].map(([sessionId, ids]) => {
    const shown = ids.slice(0, DOCUMENT_NAMES_IN_MESSAGE).join(", ");
    const more =
      ids.length > DOCUMENT_NAMES_IN_MESSAGE
        ? `, +${String(ids.length - DOCUMENT_NAMES_IN_MESSAGE)} more`
        : "";
    return `session "${sessionId}" still writes document${ids.length === 1 ? "" : "s"} ${shown}${more}`;
  });
  if (tasks.length > 0) {
    const shown = tasks.slice(0, TASK_NAMES_IN_MESSAGE).join("; ");
    const more =
      tasks.length > TASK_NAMES_IN_MESSAGE
        ? `; +${String(tasks.length - TASK_NAMES_IN_MESSAGE)} more`
        : "";
    parts.push(`still live: ${shown}${more}`);
  }
  const named =
    sessionIds.length === 1
      ? `session "${sessionIds[0]}"`
      : `sessions ${sessionIds.map((id) => `"${id}"`).join(", ")}`;
  return `cannot delete ${named}: ${parts.join("; ")}`;
}

/** How many document ids one refusal message names before it counts the rest. */
const DOCUMENT_NAMES_IN_MESSAGE = 6;
/** How many live tasks one refusal message names before it counts the rest. */
const TASK_NAMES_IN_MESSAGE = 4;

/** Why one session journal is refused at open: another generation, or damage. */
export type SessionJournalRefusalKind = "unsupported" | "corrupt";

/** The errno values a directory sync answers where the platform has no such operation. */
const DIRECTORY_SYNC_UNSUPPORTED = new Set(["EPERM", "EISDIR", "EINVAL", "ENOTSUP", "ENOSYS"]);

/**
 * Make one directory's own entry durable. A directory handle cannot be written but it can
 * be synced, and that sync is the only way a create, rename or remove survives an OS crash.
 * Windows and some filesystems refuse the operation outright; there the file's own sync is
 * the strongest guarantee the platform offers and this call is a no-op, not a failure.
 */
export async function syncDirectoryEntry(directory: string): Promise<void> {
  const handle = await open(directory, "r").catch((error: NodeJS.ErrnoException) => {
    if (DIRECTORY_SYNC_UNSUPPORTED.has(error.code ?? "")) return undefined;
    throw error;
  });
  if (handle === undefined) return;
  try {
    await handle.sync();
  } catch (error) {
    if (!DIRECTORY_SYNC_UNSUPPORTED.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
  } finally {
    await handle.close();
  }
}

/**
 * One session the store will not serve. Every other session stays readable: the refusal
 * is scoped to the journal that failed, and the file it names is the host-side fact the
 * page never receives.
 */
export interface SessionJournalRefusal {
  readonly kind: SessionJournalRefusalKind;
  /** The journal file that could not be read. */
  readonly file: string;
  /** The session's public id: its readable header's, else the decoded directory name. */
  readonly sessionId: string;
  readonly conversationId?: string;
  readonly createdAt?: number;
  /** The reason, naming the file, for the host's failure channel. */
  readonly message: string;
}

/**
 * One session's durable identity, stored in its header frame and repeated as a
 * catalog record in the journal of the session that created it. `conversation`
 * is the internal pi-durable string id; `id` is the public session id.
 */
export interface SessionHeaderRecord {
  readonly format: 1;
  readonly type: "header";
  readonly version: 1;
  readonly id: string;
  readonly conversation: string;
  readonly cwd?: string;
  readonly parentSession?: string;
  readonly origin?: "subagent";
  readonly delegationDepth?: number;
  readonly createdAt: number;
}

/** The catalog copy of a session header, carried by the journal that created the session. */
type SessionCatalogRecord = Omit<SessionHeaderRecord, "type"> & {
  readonly type: "session";
};

/** One storage call's ordered commit records, written as the lines of one frame. */
interface CommitRecord {
  readonly format: 1;
  readonly type: "commit";
  readonly seq: number;
  readonly writes: readonly StorageWrite[];
}

/** One parsed journal line: a header, a catalog record, or one commit. */
export type JournalRecord = SessionHeaderRecord | SessionCatalogRecord | CommitRecord;

/**
 * The identity facts a journal's first record carries. Best-effort and unvalidated — the
 * store uses them only to name a refused row, and the inspector to name the journal; they
 * never become a served identity. `cwd` is here for the salvage verb's target layout.
 */
export interface JournalHeaderFacts {
  readonly id?: string;
  readonly conversation?: string;
  readonly createdAt?: number;
  readonly cwd?: string;
}

interface StoredSession {
  readonly header: SessionHeaderRecord;
  readonly dir: string;
  readonly file: string;
}

interface PendingSession {
  readonly id: string;
  readonly cwd: string | undefined;
  readonly parentConversationId: string | undefined;
  readonly origin: "subagent" | undefined;
  readonly createdAt: number;
}

interface CollectedCommit {
  readonly seq: number;
  readonly writes: readonly StorageWrite[];
  readonly sourceSessionId: string;
}

/** The latest task row one journal holds, for judging a live task after a delete. */
interface TaskRowWrite {
  readonly conversationId: string;
  readonly taskKind: string;
  readonly status: string;
  readonly seq: number;
}

export interface SessionRegistration {
  /** The fixed workspace cwd, for a top-level session. */
  readonly cwd?: string;
  /** The conversation whose session owns this one; required for a subagent session. */
  readonly parentConversationId?: string;
  /** Subagent classification; omitted for an ordinary session (including a fork). */
  readonly origin?: "subagent";
}

export type SessionStorageContext = Parameters<Storage["commit"]>[2];

/** Opaque, owner-produced journal inventory; callers pass it back without reconstructing it. */
export interface StorageTrustSnapshot {
  readonly journals: readonly {
    readonly file: string;
    readonly header: SessionHeaderRecord;
    readonly acceptedCount: number;
    readonly lastSeq: number;
    readonly digest: string;
  }[];
  readonly logical: string;
}

export type StorageAdmissionRead = Pick<
  Storage,
  | "document"
  | "scanDocuments"
  | "conversation"
  | "scanConversations"
  | "task"
  | "scanTasks"
  | "submission"
  | "scanSubmissions"
>;
export interface SessionStorageOpenOptions {
  readonly mode: "normal" | "recovery";
  readonly trustedSnapshot?: StorageTrustSnapshot;
  readonly beforeMutations?: (read: StorageAdmissionRead) => Promise<void>;
}

const APPEND_RETRY_DELAYS = [50, 200] as const;
const RETRYABLE_APPEND_CODES = new Set(["EINTR", "EAGAIN", "EBUSY"]);
function retryableAppend(error: SessionJournalAppendError): boolean {
  const cause = error.cause;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    typeof cause.code === "string" &&
    RETRYABLE_APPEND_CODES.has(cause.code)
  );
}

type StorageContext = SessionStorageContext;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafePositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function corruption(file: string, message: string): SessionJournalCorruptionError {
  return new SessionJournalCorruptionError(`session journal "${file}" is corrupt: ${message}`);
}

/** The ledger's optional high-water: a non-negative safe integer or nothing at all. */
function isHighWater(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Apply an erased numeric ID brand at this store's one allocation boundary. Mirroring Pi's
 * erased `idFromNumber`, this is the only place a bare counter becomes a Storage ID; no
 * caller casts, and the store never calls Pi's `mintId()` per allocation.
 */
function idFromNumber<I extends Id<string>>(value: number): I {
  return value as I;
}

/**
 * The explicit numeric ID one applied write names. A document change or retire addresses a
 * record that already exists, so only the write that creates a record can raise the floor.
 */
function writeStorageId(write: StorageWrite): number | undefined {
  switch (write.type) {
    case "conversation":
    case "entry":
    case "task":
    case "submission":
      return write.value.id;
    case "document.create":
    case "document.copy":
      return write.record.id;
    case "document.change":
    case "document.retire":
      return undefined;
  }
}

/**
 * The store's corruption text for one file: a message that already names the journal is kept,
 * anything else is wrapped. The inspector and the store both use this so a refusal's text
 * cannot depend on which one read the bytes.
 */
export function journalCorruptionMessage(file: string, message: string): string {
  return message.startsWith(`session journal "${file}"`)
    ? message
    : corruption(file, message).message;
}

/**
 * The identity facts of the first non-empty JSON line in `text`, read leniently. Never throws:
 * a header this build cannot parse still names its row, and a damaged body never hides it.
 */
export function headerFactsOfLine(text: string): JournalHeaderFacts | undefined {
  const line = text.split("\n").find((candidate) => candidate.trim().length > 0);
  if (line === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isObject(value)) return undefined;
  return {
    ...(typeof value["id"] === "string" ? { id: value["id"] } : {}),
    ...(typeof value["conversation"] === "string" ? { conversation: value["conversation"] } : {}),
    ...(typeof value["createdAt"] === "number" && Number.isSafeInteger(value["createdAt"])
      ? { createdAt: value["createdAt"] }
      : {}),
    ...(typeof value["cwd"] === "string" ? { cwd: value["cwd"] } : {}),
  };
}

/**
 * The identity facts a journal's first frame carries, read without trusting the rest.
 * A refused journal may have a sound header and a damaged body, and its row needs the
 * header's id to land under the workspace the registry knows. Never throws: a header it
 * cannot read leaves the row named by its directory.
 */
async function readJournalHeaderFacts(
  file: string,
  compression: JournalCompression,
): Promise<JournalHeaderFacts | undefined> {
  try {
    const buffer = await readFile(file);
    let text: string;
    if (compression === "zstd") {
      // The tolerant scan returns the frames before a bad span, so a sound header is still
      // readable when a later frame is garbage.
      const scan = inspectZstdFrames(buffer);
      const first = scan.frames[0];
      if (first === undefined) return undefined;
      text = decompressZstdFrame(buffer.subarray(first.start, first.end)).toString("utf8");
    } else {
      text = buffer.toString("utf8");
    }
    return headerFactsOfLine(text);
  } catch {
    return undefined;
  }
}

export function parseJournalLine(file: string, line: string): JournalRecord {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch (error) {
    throw corruption(file, `invalid JSON (${String(error)})`);
  }
  if (!isObject(value)) throw corruption(file, "record is not an object");
  if (value["format"] !== JOURNAL_FORMAT_VERSION) {
    throw new SessionJournalUnsupportedError(
      file,
      `session journal "${file}" has record format ${String(value["format"])}; this build reads format ${JOURNAL_FORMAT_VERSION}, so the journal was written by a newer version`,
    );
  }
  switch (value["type"]) {
    case "header":
    case "session":
      return parseSessionRecord(file, value);
    case "commit": {
      if (!isSafePositiveInteger(value["seq"]))
        throw corruption(file, "commit seq must be a positive integer");
      if (!Array.isArray(value["writes"])) throw corruption(file, "commit writes must be an array");
      return {
        format: 1,
        type: "commit",
        seq: value["seq"],
        writes: value["writes"] as StorageWrite[],
      };
    }
    default:
      throw corruption(file, `unknown record type "${String(value["type"])}"`);
  }
}

function parseSessionRecord(
  file: string,
  value: Record<string, unknown>,
): SessionHeaderRecord | SessionCatalogRecord {
  const id = value["id"];
  const conversation = value["conversation"];
  const createdAt = value["createdAt"];
  if (typeof id !== "string" || id.length === 0)
    throw corruption(file, "session id must be a non-empty string");
  if (typeof conversation !== "string" || conversation.length === 0)
    throw corruption(file, "conversation id must be a non-empty string");
  if (typeof createdAt !== "number" || !Number.isSafeInteger(createdAt) || createdAt < 0) {
    throw corruption(file, "createdAt must be a non-negative safe integer");
  }
  const cwd = value["cwd"];
  if (cwd !== undefined && (typeof cwd !== "string" || !isAbsolute(cwd))) {
    throw corruption(file, "cwd must be an absolute path when present");
  }
  const parentSession = value["parentSession"];
  if (
    parentSession !== undefined &&
    (typeof parentSession !== "string" || parentSession.length === 0)
  ) {
    throw corruption(file, "parentSession must be a non-empty string when present");
  }
  const origin = value["origin"];
  if (origin !== undefined && origin !== "subagent")
    throw corruption(file, "origin must be absent or subagent");
  const delegationDepth = value["delegationDepth"];
  if (
    delegationDepth !== undefined &&
    (typeof delegationDepth !== "number" ||
      !Number.isSafeInteger(delegationDepth) ||
      delegationDepth < 0)
  ) {
    throw corruption(file, "delegationDepth must be a non-negative integer when present");
  }
  const record: SessionHeaderRecord = {
    format: 1,
    type: "header",
    version: 1,
    id,
    conversation,
    createdAt,
    ...(cwd === undefined ? {} : { cwd: cwd as string }),
    ...(parentSession === undefined ? {} : { parentSession: parentSession as string }),
    ...(origin === undefined ? {} : { origin: origin as "subagent" }),
    ...(delegationDepth === undefined ? {} : { delegationDepth: delegationDepth as number }),
  };
  if (value["type"] === "session") return { ...record, type: "session" };
  if (value["version"] !== 1) {
    throw new SessionJournalUnsupportedError(
      file,
      `session journal "${file}" has header version ${String(value["version"])}; this build reads version 1, so the journal was written by a newer version`,
    );
  }
  return record;
}

/** What one session directory holds for this build: no journal, the current one, or a refusal. */
type JournalProbe =
  | { readonly kind: "none" }
  | { readonly kind: "current"; readonly file: string }
  | { readonly kind: "unsupported"; readonly file: string; readonly message: string }
  | { readonly kind: "mixed"; readonly file: string; readonly message: string };

/**
 * The journal this build should read in one session directory. A generation other than
 * this build's is refused by name, never silently skipped; the current generation in the
 * other encoding is the store-level mixed-encoding error (one root belongs to one
 * encoding). A directory with no journal is a session directory that never materialized.
 * Shared with the read-only inspector so a verdict cannot diverge from the store's.
 */
export async function probeJournalDirectory(
  dir: string,
  compression: JournalCompression,
  root: string = dir,
): Promise<JournalProbe> {
  let current: string | undefined;
  let otherEncoding: string | undefined;
  let foreign: { readonly generation: number; readonly name: string } | undefined;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const parsed = parseJournalFileName(entry.name);
    if (parsed === undefined) continue;
    if (parsed.generation !== JOURNAL_GENERATION) {
      if (foreign === undefined || parsed.generation > foreign.generation) {
        foreign = { generation: parsed.generation, name: parsed.name };
      }
      continue;
    }
    const file = join(dir, entry.name);
    if (parsed.compression !== compression) {
      otherEncoding ??= file;
      continue;
    }
    current ??= file;
  }
  if (foreign !== undefined) {
    const file = join(dir, foreign.name);
    const why =
      foreign.generation > JOURNAL_GENERATION
        ? "the journal was written by a newer version"
        : "this build does not migrate an older generation";
    return {
      kind: "unsupported",
      file,
      message: `session journal "${file}" is generation ${foreign.generation}; this build reads generation ${JOURNAL_GENERATION} (${why})`,
    };
  }
  if (otherEncoding !== undefined) {
    return {
      kind: "mixed",
      file: otherEncoding,
      message: `session store root "${root}" is ${compression} but "${otherEncoding}" uses the other encoding; one root belongs to one encoding`,
    };
  }
  return current === undefined ? { kind: "none" } : { kind: "current", file: current };
}

/** The durable hard-delete ledger, read without changing it. */
export interface SessionTombstones {
  readonly sessionIds: ReadonlySet<string>;
  readonly conversationIds: ReadonlySet<string>;
  readonly conversationBySession: ReadonlyMap<string, string>;
  /**
   * The highest storage ID the store had issued or observed when the ledger was written.
   * An old ledger that predates the field has no floor of its own, so its highest recorded
   * deleted conversation stands in for it; either way a later mint clears the tombstone.
   */
  readonly highWater: number;
}

/**
 * Read `deleted-sessions.json` under one store root. The same strict parse open uses:
 * malformed JSON, a wrong format, an invalid entry or a malformed high-water rejects,
 * because a ledger this build cannot interpret must not be treated as empty. A missing
 * ledger is an empty one.
 */
export async function readSessionTombstones(root: string): Promise<SessionTombstones> {
  const file = join(root, DELETED_SESSIONS_FILE_NAME);
  const sessionIds = new Set<string>();
  const conversationIds = new Set<string>();
  const conversationBySession = new Map<string, string>();
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { sessionIds, conversationIds, conversationBySession, highWater: 0 };
    }
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw corruption(file, `invalid JSON (${String(error)})`);
  }
  if (!isObject(value)) throw corruption(file, "deleted-sessions record is not an object");
  if (value["format"] !== DELETED_SESSIONS_FORMAT) {
    throw new SessionJournalUnsupportedError(
      file,
      `deleted-sessions ledger "${file}" has format ${String(value["format"])}; this build reads format ${DELETED_SESSIONS_FORMAT}`,
    );
  }
  const sessions = value["sessions"];
  if (!Array.isArray(sessions)) throw corruption(file, "sessions must be an array");
  for (const entry of sessions) {
    if (!isObject(entry)) throw corruption(file, "every deleted session must be an object");
    const sessionId = entry["sessionId"];
    if (typeof sessionId !== "string" || sessionId.length === 0) {
      throw corruption(file, "every deleted session id must be a non-empty string");
    }
    sessionIds.add(sessionId);
    const conversationId = entry["conversationId"];
    if (conversationId !== undefined) {
      if (typeof conversationId !== "string" || conversationId.length === 0) {
        throw corruption(file, "a deleted session's conversation id must be a non-empty string");
      }
      conversationIds.add(conversationId);
      conversationBySession.set(sessionId, conversationId);
    }
  }
  // The high-water is optional so a ledger an older build wrote still opens. When it is
  // absent, the highest deleted conversation is the only floor that ledger recorded; when
  // it is present but not a non-negative safe integer the ledger is damaged, and defaulting
  // it would let the allocator reuse a deleted identity.
  let highWater = 0;
  const recordedHighWater = value["highWater"];
  if (recordedHighWater !== undefined) {
    if (!isHighWater(recordedHighWater)) {
      throw corruption(file, "highWater must be a non-negative safe integer");
    }
    highWater = recordedHighWater;
  }
  for (const conversationId of conversationIds) {
    const decoded = Number(conversationId);
    if (Number.isSafeInteger(decoded) && decoded > highWater) highWater = decoded;
  }
  return { sessionIds, conversationIds, conversationBySession, highWater };
}

/**
 * pi-durable `Storage` over one reference-shaped session store.
 *
 * Writes go to a per-session journal: an atomically published header frame, then
 * one checksummed Zstandard frame per storage call. A frame carries the call's
 * ordered commit records, one per batch, so consecutive batches of one journal
 * share one append and each record stays a complete, replayable commit. A commit
 * is stored exactly once, in the journal of the session that owns its initiating
 * conversation; a session created by that commit gets its header materialized
 * first and a catalog record line in the initiating journal. Reads are served from
 * a `MemoryStorage` replayed from every journal at open, with stored commit seqs
 * preserved.
 */
export class SessionJournalStorage implements Storage {
  #memory = new MemoryStorage();
  /**
   * The next storage ID this store issues. The store, not Pi, owns allocation: a hard
   * delete removes the journal that held the highest ID, so a fresh replay would seed Pi's
   * allocator below a tombstoned identity. Pi still raises its own allocator when a commit
   * with an explicit ID applies, so the two counters cannot hand out the same ID.
   */
  #nextId = 2;
  /** The highest storage ID issued or observed; the hard-delete ledger persists it. */
  #highWater = 0;
  readonly #config: SessionStorageConfig;
  readonly #context: StorageContext;
  readonly #sessions = new Map<string, StoredSession>();
  readonly #byConversation = new Map<string, string>();
  readonly #pending = new Map<string, PendingSession>();
  readonly #documentConversation = new Map<string, string>();
  /**
   * Owning conversation of each task whose `task` write the store has already applied. A
   * task-scoped document record names only its task, and the task write that carries the
   * conversation may be in an earlier commit, so this map is the routing fact for it.
   */
  readonly #taskConversation = new Map<string, string>();
  /**
   * What a hard delete must not strand: the session whose journal created each document,
   * the sessions whose journals write it, and every task row per journal with the seq of
   * its latest write. A delete is judged against the state replay would hold after it.
   */
  readonly #documentCreator = new Map<string, string>();
  readonly #documentWriters = new Map<string, Set<string>>();
  readonly #taskRows = new Map<string, Map<string, TaskRowWrite>>();
  /** Sessions refused at open: another journal generation, or damage. Never served. */
  readonly #refusals: SessionJournalRefusal[] = [];
  /**
   * Public ids the hard-delete ledger names. Loaded before any journal, so a session
   * whose purge was interrupted is completed at open and a surviving catalog record
   * never resurrects it.
   */
  readonly #tombstones = new Set<string>();
  /** The internal ids the ledger also names, so a commit in another journal cannot resurrect one. */
  readonly #tombstonedConversations = new Set<string>();
  /** The conversation each tombstone named when it was written, for later ledger rewrites. */
  readonly #tombstoneConversation = new Map<string, string>();
  /** The cross-session full-text index; built lazily from the replayed log. */
  #search: SessionLogSearch | undefined;
  /** A write since the last build may be missing from the index: the next read rebuilds. */
  #searchStale = true;
  /**
   * Journals with accepted frames the last barrier has not synced. A reload closes their
   * cached handles but never the durability they still owe: `flush()` and `close()` sync
   * these, and a deleted journal leaves the set only when a barrier proves its file gone.
   */
  readonly #dirty = new Set<string>();
  /** One append handle per journal, kept across commits so an append is one write syscall. */
  readonly #handles = new Map<string, Awaited<ReturnType<typeof open>>>();
  /** The known on-disk length of each open journal, for a failed append's rollback. */
  readonly #lengths = new Map<string, number>();
  #rootSessionId: string | undefined;
  #tail: Promise<void> = Promise.resolve();
  /** Resolves once the commit being appended is done; reads wait on it. */
  #writing: Promise<void> | undefined;
  #closed = false;
  #poison: Error | undefined;
  readonly #prefixes = new Map<string, { hash: Hash; count: number; lastSeq: number }>();
  #trusted: StorageTrustSnapshot | undefined;
  #readOnlyRecovery = false;
  /** A read-only pass observed physical cleanup that still requires the existing reload. */
  #admissionNeedsReload = false;
  #creationHeaders: Map<string, SessionHeaderRecord> | undefined;

  private constructor(config: SessionStorageConfig, context: StorageContext) {
    this.#config = config;
    this.#context = context;
  }

  /** Open the store: create the root, repair torn journals, replay every commit into memory. */
  static async open(
    config: SessionStorageConfig,
    context: StorageContext,
    options?: SessionStorageOpenOptions,
  ): Promise<SessionJournalStorage> {
    const storage = new SessionJournalStorage(config, context);
    if (
      options !== undefined &&
      (options.mode === "recovery" || options.beforeMutations !== undefined)
    ) {
      storage.#readOnlyRecovery = true;
      try {
        const admission = await storage.#recover(false);
        if (options.mode === "recovery") {
          const refusal = storage.#refusals[0];
          if (refusal !== undefined)
            throw new SessionJournalRecoveryError(refusal.file, "admission");
          if (options.trustedSnapshot !== undefined)
            storage.#assertRestored(options.trustedSnapshot, "admission");
        }
        if (options.beforeMutations !== undefined)
          await options.beforeMutations(storage.#admissionRead());
        storage.#readOnlyRecovery = false;
        if (
          options.mode === "normal" &&
          options.trustedSnapshot === undefined &&
          !admission.needsReload
        ) {
          // Admission already reconstructed every index. Only permissions/root creation
          // remain; a clean pass must not reread and replay the corpus a second time.
          await mkdir(config.root, { recursive: true, mode: 0o700 });
          for (const directory of admission.directories) {
            await chmod(directory, 0o700).catch(() => {});
          }
        } else {
          await storage.#reload(true);
        }
      } catch (error) {
        await storage.#closeHandlesAfterFailedOpen();
        throw error;
      }
    } else {
      await storage.#recover(true);
    }
    storage.#trusted = storage.#snapshot();
    return storage;
  }

  trustedSnapshot(): StorageTrustSnapshot {
    return this.#trusted ?? this.#snapshot();
  }

  #admissionRead(): StorageAdmissionRead {
    return {
      document: this.document,
      scanDocuments: this.scanDocuments,
      conversation: this.conversation,
      scanConversations: this.scanConversations,
      task: this.task,
      scanTasks: this.scanTasks,
      submission: this.submission,
      scanSubmissions: this.scanSubmissions,
    };
  }

  async #closeHandlesAfterFailedOpen(): Promise<void> {
    for (const file of [...this.#handles.keys()]) await this.#closeHandle(file);
    this.#search?.close();
  }

  #snapshot(): StorageTrustSnapshot {
    const byKey = (left: readonly [string, unknown], right: readonly [string, unknown]) =>
      left[0].localeCompare(right[0]);
    return {
      journals: [...this.#sessions.values()]
        .map(({ file, header }) => {
          const prefix = this.#prefixes.get(file);
          return {
            file,
            header,
            acceptedCount: prefix?.count ?? 0,
            lastSeq: prefix?.lastSeq ?? 0,
            digest: (prefix?.hash ?? createHash("sha256")).copy().digest("hex"),
          };
        })
        .sort((left, right) => left.file.localeCompare(right.file)),
      logical: JSON.stringify({
        sessions: [...this.#sessions.values()]
          .map(({ file, header }) => [file, header] as const)
          .sort(byKey),
        documentConversation: [...this.#documentConversation].sort(byKey),
        taskConversation: [...this.#taskConversation].sort(byKey),
        documentCreator: [...this.#documentCreator].sort(byKey),
        documentWriters: [...this.#documentWriters]
          .map(([id, writers]) => [id, [...writers].sort()] as const)
          .sort(byKey),
        taskRows: [...this.#taskRows]
          .map(([id, rows]) => [id, [...rows].sort(byKey)] as const)
          .sort(byKey),
        tombstones: [...this.#tombstones].sort(),
        tombstonedConversations: [...this.#tombstonedConversations].sort(),
        root: this.#rootSessionId,
      }),
    };
  }

  #assertRestored(expected: StorageTrustSnapshot, phase: "admission" | "replay"): void {
    const actual = this.#snapshot();
    for (const journal of expected.journals) {
      const recovered = actual.journals.find((candidate) => candidate.file === journal.file);
      if (recovered === undefined || JSON.stringify(recovered) !== JSON.stringify(journal))
        throw new SessionJournalRecoveryError(journal.file, phase);
    }
    if (actual.journals.length !== expected.journals.length || actual.logical !== expected.logical)
      throw new SessionJournalRecoveryError(this.#config.root, phase);
    if (this.#refusals.length > 0)
      throw new SessionJournalRecoveryError(this.#refusals[0]!.file, phase);
  }

  get config(): SessionStorageConfig {
    return this.#config;
  }

  /**
   * Register the creation context for one conversation. Called from the host's
   * `conversationCreated` hook, before the creating commit reaches storage. The
   * returned session id is what the wire will carry once the commit is durable.
   */
  registerConversation(
    conversationId: string | number,
    registration: SessionRegistration = {},
  ): string {
    const key = String(conversationId);
    const existing = this.#pending.get(key);
    if (existing !== undefined) return existing.id;
    const child = registration.origin === "subagent";
    const id = child ? randomUUID() : `session-${randomUUID()}`;
    this.#pending.set(key, {
      id,
      cwd: registration.cwd,
      parentConversationId: registration.parentConversationId,
      origin: registration.origin,
      createdAt: Date.now(),
    });
    return id;
  }

  /** The public session id for one internal conversation id. */
  sessionIdFor(conversationId: string | number): string | undefined {
    return this.#byConversation.get(String(conversationId));
  }

  /** The internal conversation id for one public session id. */
  conversationIdFor(sessionId: string): string | undefined {
    return this.#sessions.get(sessionId)?.header.conversation;
  }

  /** Whether the hard-delete ledger names this public session id, including after purge. */
  isDeletedSession(sessionId: string): boolean {
    return this.#tombstones.has(sessionId);
  }

  /** The fallback journal for session-scoped document-only commits currently belongs here. */
  isSessionDocumentCarrier(sessionId: string): boolean {
    return this.#rootSession()?.header.id === sessionId;
  }

  /** Every known session header, in creation order, for list projection. */
  sessionHeaders(): readonly SessionHeaderRecord[] {
    return [...this.#sessions.values()]
      .map((session) => session.header)
      .sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id));
  }

  /**
   * The sessions this open refused, one per unreadable journal. A refusal is scoped to its
   * session: every other session is served normally, and the list projection turns each of
   * these into a visible row instead of dropping it.
   */
  refusals(): readonly SessionJournalRefusal[] {
    return [...this.#refusals];
  }

  /**
   * Ranked full-text matches across every served session's committed log. The index is
   * process-local and derived; a missed write marks it stale and the next read rebuilds
   * it from the replayed journals, so a search never outlives the truth it read.
   */
  async searchEntries(query: string, limit: number): Promise<readonly SessionLogSearchHit[]> {
    return this.#enqueue(async () => {
      this.#assertUsable();
      return (await this.#ensureSearch()).search(query, limit);
    });
  }

  /**
   * Hard-delete sessions: first the durable tombstone ledger, then every session
   * directory, then one replay of what remains. The ledger makes a crash between the two
   * steps safe: the next open completes the purge and skips any catalog record that still
   * names the session. A delete that would strand a surviving journal's write is refused
   * before the ledger; the caller has already refused live sessions and this method does
   * not stop work. A replay that fails after the directories are gone poisons the store:
   * it must not keep serving a partial state.
   */
  async deleteSessions(sessionIds: readonly string[]): Promise<void> {
    const ids = [...new Set(sessionIds)];
    if (ids.length === 0) return;
    return this.#enqueue(async () => {
      this.#assertUsable();
      const directories = new Map<string, string>();
      for (const id of ids) {
        const stored = this.#sessions.get(id);
        if (stored !== undefined) {
          directories.set(id, stored.dir);
          this.#tombstoneConversation.set(id, stored.header.conversation);
          continue;
        }
        const refusal = this.#refusals.find((entry) => entry.sessionId === id);
        if (refusal === undefined) throw new UnknownStoredSessionError(id);
        directories.set(id, dirname(refusal.file));
        if (refusal.conversationId !== undefined) {
          this.#tombstoneConversation.set(id, refusal.conversationId);
        }
      }
      // A delete that would strand a surviving journal's write is refused before the ledger
      // and the directories move: the strands are what make the next open refuse the store.
      const blockers = this.#deleteBlockers(ids);
      if (blockers.length > 0) throw new SessionDeleteBlockedError(ids, blockers);
      for (const id of ids) this.#tombstones.add(id);
      try {
        await this.#writeTombstones();
      } catch (error) {
        for (const id of ids) {
          this.#tombstones.delete(id);
          this.#tombstoneConversation.delete(id);
        }
        throw error;
      }
      // Reads wait on the rebuild below: a session served between its directory removal
      // and the replay would answer from memory the store no longer holds.
      let releaseWriting: () => void = () => {};
      this.#writing = new Promise<void>((resolve) => {
        releaseWriting = resolve;
      });
      let failure: unknown;
      try {
        for (const directory of directories.values()) {
          await this.#closeHandle(join(directory, journalFileName(this.#config.compression)));
          await rm(directory, { recursive: true, force: true });
        }
      } catch (error) {
        failure = error;
      }
      try {
        await this.#reload();
      } catch (error) {
        failure = failure === undefined ? error : new AggregateError([failure, error]);
        failure = this.#poisonStore(
          failure,
          "session store recovery failed after a hard delete; reopen the store",
        );
      } finally {
        this.#writing = undefined;
        releaseWriting();
      }
      if (failure !== undefined) throw failure;
      this.#trusted = this.#snapshot();
    });
  }

  /**
   * The durability barrier: resolve once every commit accepted before this call is on the
   * medium. The host awaits it at each run's settlement and at close, so a settled run
   * survives an OS crash.
   */
  async flush(): Promise<void> {
    return this.#enqueue(async () => {
      this.#assertUsable();
      await this.#syncDirty();
    });
  }

  /** A recovery-only required barrier: never silently omit a named journal. */
  async flushRequiredSessions(sessionIds: readonly string[]): Promise<void> {
    return this.#enqueue(async () => {
      this.#assertUsable();
      const files = sessionIds.map((id) => {
        const file = this.#sessions.get(id)?.file;
        if (file === undefined)
          throw new SessionJournalSyncError(join(this.#config.root, `session:${id}`));
        return file;
      });
      await this.#syncRequired(files);
    });
  }

  async #syncRequired(files: readonly string[]): Promise<void> {
    for (const file of new Set(files)) {
      if (![...this.#sessions.values()].some((session) => session.file === file))
        throw new SessionJournalSyncError(file);
      try {
        // Open the named path anew: an old cached descriptor can still sync an unlinked
        // inode, which does not prove that a required journal remains on disk.
        const handle = await open(file, "r+");
        try {
          await handle.sync();
        } finally {
          await handle.close();
        }
        this.#dirty.delete(file);
      } catch (error) {
        throw new SessionJournalSyncError(file, { cause: error });
      }
    }
    await this.#syncDirty();
  }

  /**
   * Sync every journal written since the last barrier, then drop it from the dirty set.
   * A dirty journal may have no cached handle: `#reload()` closes every handle when it
   * rebuilds, whether a delete removed one session or a failed append rolled one back.
   * A surviving journal still owes the sync, so it is opened without creating it and
   * synced through that temporary handle. A journal that was itself deleted is dropped
   * only when opening it proves the file is gone; any other failure keeps it dirty so a
   * later barrier retries instead of acknowledging a sync that did not happen.
   */
  async #syncDirty(): Promise<void> {
    for (const file of [...this.#dirty]) {
      try {
        const handle = this.#handles.get(file);
        if (handle === undefined) {
          let temporary: Awaited<ReturnType<typeof open>>;
          try {
            temporary = await open(file, "r+");
          } catch (error) {
            // Read/write never creates: ENOENT is the proof that a deleted journal's
            // pending entry has nothing left to sync.
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
              this.#dirty.delete(file);
              continue;
            }
            throw error;
          }
          try {
            await temporary.sync();
          } finally {
            await temporary.close();
          }
        } else {
          await handle.sync();
        }
        this.#dirty.delete(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") this.#dirty.delete(file);
        else throw new SessionJournalSyncError(file, { cause: error });
      }
    }
  }

  /** Drop a cached handle, reporting uncertain release instead of silently losing it. */
  async #closeHandle(file: string): Promise<void> {
    const handle = this.#handles.get(file);
    this.#handles.delete(file);
    this.#lengths.delete(file);
    if (handle === undefined) return;
    try {
      await handle.close();
    } catch (error) {
      throw new Error(`session journal "${file}" handle close failed`, { cause: error });
    }
  }

  /**
   * Persist `batches` in order, each as one ordinary atomic commit with its own seq,
   * checked against the state the earlier batches left. Memory adopts each batch as it
   * passes so the later checks read it; the journal appends follow and cover every batch,
   * so no receipt is made before all of them are written. A batch Durable's own checks
   * refuse ends the call: the batches before it stay, it and the later ones are not
   * stored. A failed append rolls back the frames this call wrote and replays the store
   * from disk, so the call stores nothing and the store stays usable; only an append that
   * cannot be rolled back or replayed poisons it.
   */
  async commit(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    _context: StorageContext,
  ): Promise<CommitResult> {
    return this.#enqueue(async () => {
      this.#assertUsable();
      let releaseWriting: () => void = () => {};
      this.#writing = new Promise<void>((resolve) => {
        releaseWriting = resolve;
      });
      const baseline = this.trustedSnapshot();
      const pending = new Map(this.#pending);
      this.#creationHeaders = new Map();
      try {
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            return await this.#commitAttempt(batches, receive, baseline);
          } catch (error) {
            if (!(error instanceof SessionJournalAppendError)) throw error;
            if (attempt === 3 || !retryableAppend(error))
              throw new SessionJournalAppendError(
                error.file,
                { cause: error.cause },
                attempt as 1 | 2 | 3,
              );
            for (const [key, value] of pending) this.#pending.set(key, value);
            await new Promise<void>((resolve) =>
              setTimeout(resolve, APPEND_RETRY_DELAYS[attempt - 1]),
            );
          }
        }
        throw new Error("unreachable append retry bound");
      } finally {
        this.#creationHeaders = undefined;
        this.#writing = undefined;
        releaseWriting();
      }
    });
  }

  async #commitAttempt(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    baseline: StorageTrustSnapshot,
  ): Promise<CommitResult> {
    const seqs: Seq[] = [];
    const appends: { session: StoredSession; lines: string[]; before?: number }[] = [];
    const written: { session: StoredSession; before: number }[] = [];
    const indexed: StorageWrite[] = [];
    let refused: { error: unknown } | undefined;
    try {
      for (const writes of batches) {
        const prepared = this.#prepareBatch(writes);
        if (prepared.kind === "refused") {
          refused = { error: prepared.error };
          break;
        }
        const created = this.#resolveCreatedSessions(prepared.commit.writes);
        const materialized: StoredSession[] = [];
        for (const header of created) materialized.push(await this.#materializeHeader(header));
        for (const stored of materialized) {
          this.#sessions.set(stored.header.id, stored);
          this.#byConversation.set(stored.header.conversation, stored.header.id);
          this.#pending.delete(stored.header.conversation);
          if (stored.header.conversation === "1") this.#rootSessionId = stored.header.id;
        }
        // A fork's inherited prefix belongs in its own search scope, and only a rebuild
        // reads a new conversation's fork-aware history; a created session therefore
        // makes the incremental index a prefix of the truth.
        if (materialized.length > 0) this.#searchStale = true;
        const target = this.#route(
          prepared.commit.writes,
          new Set(materialized.map((stored) => stored.header.id)),
        );
        const lines = [
          JSON.stringify({
            format: JOURNAL_FORMAT_VERSION,
            type: "commit",
            seq: Number(prepared.commit.seq),
            writes: prepared.commit.writes,
          } satisfies CommitRecord),
          ...materialized
            .filter((stored) => stored.header.id !== target.header.id)
            .map((stored) =>
              JSON.stringify({
                ...stored.header,
                type: "session",
              } satisfies SessionCatalogRecord),
            ),
        ];
        // Consecutive batches of one journal share one append, in seq order; a journal
        // switch starts the next frame, so a crash can only leave a prefix of the batches.
        const previous = appends.at(-1);
        if (previous !== undefined && previous.session === target) previous.lines.push(...lines);
        else appends.push({ session: target, lines });
        this.#applyDocumentRouting(prepared.commit.writes);
        this.#observeStorageIds(prepared.commit.writes);
        this.#observeDeleteReferences(
          prepared.commit.writes,
          target.header.id,
          Number(prepared.commit.seq),
        );
        seqs.push(prepared.commit.apply());
        indexed.push(...prepared.commit.writes);
      }
      for (const append of appends) {
        append.before = await this.#appendFrame(append.session, append.lines);
        written.push({ session: append.session, before: append.before });
      }
    } catch (error) {
      // Memory adopted at least one batch. Roll the frames this call did write back to
      // their prior lengths and replay the journals, so nothing the call adopted is served
      // past what the store holds and the store stays usable. A rollback or replay that
      // itself fails leaves no trustworthy state, so only then is the store poisoned.
      if (seqs.length === 0) throw error;
      try {
        await this.#rollbackAppends(written);
        await this.#reload(false, true);
        this.#assertRestored(baseline, "replay");
      } catch (recoveryError) {
        throw this.#poisonStore(
          new SessionJournalRecoveryError(
            recoveryError instanceof SessionJournalRecoveryError
              ? recoveryError.file
              : error instanceof SessionJournalAppendError
                ? error.file
                : this.#config.root,
            recoveryError instanceof SessionJournalRecoveryError ? recoveryError.phase : "replay",
            { cause: new AggregateError([error, recoveryError]) },
          ),
        );
      }
      throw error;
    }
    for (const append of appends) {
      const prefix = this.#prefixes.get(append.session.file) ?? {
        hash: createHash("sha256"),
        count: 0,
        lastSeq: 0,
      };
      for (const line of append.lines) {
        const record = JSON.parse(line) as JournalRecord;
        if (record.type !== "commit") continue;
        prefix.hash.update(`${line}\n`);
        prefix.count++;
        prefix.lastSeq = record.seq;
      }
      this.#prefixes.set(append.session.file, prefix);
    }
    this.#trusted = this.#snapshot();
    // The durable frames are written; indexing a derived read surface must not turn a
    // stored commit into a failed one. A failure marks the index stale for the next read.
    this.#indexWrites(indexed);
    for (const [index, seq] of seqs.entries()) receive(index, seq);
    return refused === undefined
      ? { kind: "stored", stored: seqs.length }
      : { kind: "refused", stored: seqs.length, refused: refused.error };
  }

  /**
   * Prepare one batch's commit. `MemoryStorage.prepareCommit()` only checks and detaches,
   * so a throw is one of Durable's own refusals and changes no observable state.
   */
  #prepareBatch(
    writes: readonly StorageWrite[],
  ):
    | { readonly kind: "prepared"; readonly commit: ReturnType<MemoryStorage["prepareCommit"]> }
    | { readonly kind: "refused"; readonly error: unknown } {
    try {
      return { kind: "prepared", commit: this.#memory.prepareCommit(writes) };
    } catch (error) {
      return { kind: "refused", error };
    }
  }

  /**
   * Allocate one storage ID. This store owns the counter, so an ID stays unique even after
   * the journal that held the highest one is hard-deleted and replayed away; the counter is
   * persisted by the tombstone ledger, so it survives a restart too.
   */
  async mintId<I extends Id<string>>(): Promise<I> {
    this.#assertUsable();
    if (!Number.isSafeInteger(this.#nextId)) throw new Error("ID space is exhausted");
    const id = this.#nextId++;
    if (id > this.#highWater) this.#highWater = id;
    return idFromNumber<I>(id);
  }

  // Reads wait on `#writing`: a commit adopts its batches into memory before their frames
  // are appended, so a read that did not wait could serve what is not stored yet.
  readonly conversation: Storage["conversation"] = async (...args) =>
    (await this.#readable()).conversation(...args);
  readonly scanConversations: Storage["scanConversations"] = async (...args) =>
    (await this.#readable()).scanConversations(...args);
  readonly entry: Storage["entry"] = (async (
    idOrConversationId: EntryId | ConversationId,
    idOrContext: StorageContext | EntryId,
    context?: StorageContext,
  ) => {
    const memory = await this.#readable();
    if (context === undefined) {
      return memory.entry(idOrConversationId as EntryId, idOrContext as StorageContext);
    }
    return memory.entry(idOrConversationId as ConversationId, idOrContext as EntryId, context);
  }) as Storage["entry"];
  readonly findLatestHeadMarker: Storage["findLatestHeadMarker"] = async (...args) =>
    (await this.#readable()).findLatestHeadMarker(...args);
  readonly scanEntries: Storage["scanEntries"] = async (...args) =>
    (await this.#readable()).scanEntries(...args);
  readonly task: Storage["task"] = async (...args) => (await this.#readable()).task(...args);
  readonly scanTasks: Storage["scanTasks"] = async (...args) =>
    (await this.#readable()).scanTasks(...args);
  readonly submission: Storage["submission"] = async (...args) =>
    (await this.#readable()).submission(...args);
  readonly scanSubmissions: Storage["scanSubmissions"] = async (...args) =>
    (await this.#readable()).scanSubmissions(...args);
  readonly submissionByRequest: Storage["submissionByRequest"] = async (...args) =>
    (await this.#readable()).submissionByRequest(...args);
  readonly findDocument: Storage["findDocument"] = async (...args) =>
    (await this.#readable()).findDocument(...args);
  readonly document: Storage["document"] = async (...args) =>
    (await this.#readable()).document(...args);
  readonly scanDocuments: Storage["scanDocuments"] = async (...args) =>
    (await this.#readable()).scanDocuments(...args);

  async close(context: StorageContext): Promise<void> {
    return this.#enqueue(async () => {
      if (this.#closed) return;
      // The close barrier: everything accepted before this call is synced before the store
      // stops serving.
      let syncFailure: unknown;
      try {
        await this.#syncDirty();
      } catch (error) {
        syncFailure = error;
      }
      const closeFailures: unknown[] = [];
      for (const file of [...this.#handles.keys()]) {
        try {
          await this.#closeHandle(file);
        } catch (error) {
          closeFailures.push(error);
        }
      }
      if (syncFailure !== undefined || closeFailures.length > 0) {
        const failures = [...(syncFailure === undefined ? [] : [syncFailure]), ...closeFailures];
        if (failures.length === 1) throw failures[0];
        throw new AggregateError(
          failures,
          "session journal close could not prove sync and handle release",
        );
      }
      this.#search?.close();
      this.#search = undefined;
      this.#closed = true;
      await this.#memory.close(context);
    });
  }

  // --- open / recovery -----------------------------------------------------

  async #recover(
    cleanupInterruptedCreations: boolean,
  ): Promise<{ readonly directories: readonly string[]; readonly needsReload: boolean }> {
    const root = this.#config.root;
    this.#admissionNeedsReload = false;
    const directories = this.#readOnlyRecovery ? [root] : [];
    if (!this.#readOnlyRecovery) {
      await mkdir(root, { recursive: true, mode: 0o700 });
      await chmod(root, 0o700).catch(() => {});
    }
    // The hard-delete ledger is read before any journal: a tombstoned session is purged
    // and skipped, never replayed, even when a catalog record elsewhere still names it.
    await this.#loadTombstones();
    const headers: SessionHeaderRecord[] = [];
    const catalogs: SessionCatalogRecord[] = [];
    const commits: CollectedCommit[] = [];
    const projects = await readdir(root, { withFileTypes: true }).catch((error: unknown) => {
      if (
        this.#readOnlyRecovery &&
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ENOENT"
      )
        return [];
      throw error;
    });
    for (const projectEntry of projects) {
      if (!projectEntry.isDirectory()) continue;
      const project = join(root, projectEntry.name);
      if (this.#readOnlyRecovery) directories.push(project);
      else await chmod(project, 0o700).catch(() => {});
      for (const child of await readdir(project, { withFileTypes: true })) {
        const path = join(project, child.name);
        if (
          child.isFile() &&
          (child.name.endsWith(".jsonl") || child.name.endsWith(".jsonl.zstd"))
        ) {
          throw new UnsupportedSessionLayoutError(
            `unsupported flat-file session layout at "${path}"; sessions must live in a project/session directory`,
          );
        }
        if (!child.isDirectory()) continue;
        // A crashed delete left the directory behind; its tombstone is already durable, so
        // open completes the purge instead of serving a session the ledger deleted.
        const decoded = decodeSegment(child.name);
        if (decoded !== undefined && this.#tombstones.has(decoded)) {
          if (this.#readOnlyRecovery) this.#admissionNeedsReload = true;
          else await rm(path, { recursive: true, force: true });
          continue;
        }
        const probe = await this.#probeJournal(path);
        if (probe.kind === "none") continue;
        if (probe.kind === "unsupported") {
          await this.#refuse(probe.file, "unsupported", probe.message);
          continue;
        }
        if (this.#readOnlyRecovery) directories.push(path);
        else await chmod(path, 0o700).catch(() => {});
        let records: JournalRecord[];
        try {
          records = await this.#readJournal(probe.file);
        } catch (error) {
          // One unreadable journal refuses its session, never the whole store. The typed
          // version refusal keeps its own kind; anything else — bad magic, a checksum, a
          // structural failure — is damage of this build's own format.
          if (this.#readOnlyRecovery) this.#admissionNeedsReload = true;
          if (error instanceof SessionJournalUnsupportedError) {
            await this.#refuse(probe.file, "unsupported", error.message);
          } else if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            await this.#refuse(probe.file, "corrupt", this.#corruptionMessage(probe.file, error));
          }
          continue;
        }
        if (records.length === 0) {
          await this.#refuse(
            probe.file,
            "corrupt",
            corruption(probe.file, "empty journal").message,
          );
          continue;
        }
        const header = records[0];
        if (header?.type !== "header") {
          await this.#refuse(
            probe.file,
            "corrupt",
            corruption(probe.file, "first record is not a header").message,
          );
          continue;
        }
        if (this.#tombstones.has(header.id)) {
          if (this.#readOnlyRecovery) this.#admissionNeedsReload = true;
          else await rm(path, { recursive: true, force: true });
          continue;
        }
        headers.push(header);
        for (const record of records.slice(1)) {
          if (record.type === "session") catalogs.push(record);
          else if (record.type === "commit")
            commits.push({ seq: record.seq, writes: record.writes, sourceSessionId: header.id });
        }
      }
    }

    for (const header of headers) {
      if (this.#sessions.has(header.id))
        throw new SessionJournalCorruptionError(`duplicate session id "${header.id}" in store`);
      if (this.#byConversation.has(header.conversation)) {
        throw new SessionJournalCorruptionError(
          `duplicate conversation "${header.conversation}" in store`,
        );
      }
      const stored: StoredSession = {
        header,
        dir: sessionDir(root, header.cwd, header.id),
        file: join(
          sessionDir(root, header.cwd, header.id),
          journalFileName(this.#config.compression),
        ),
      };
      this.#sessions.set(header.id, stored);
      this.#byConversation.set(header.conversation, header.id);
    }

    // A catalog record is written only after the child's header was published; if
    // the header is missing (an interrupted directory publish), recreate it here. A
    // refused journal is never resurrected from its catalog: its session stays refused,
    // and materializing an empty header would serve a session whose content is unreadable.
    const refusedSessionIds = new Set(this.#refusals.map((refusal) => refusal.sessionId));
    for (const catalog of catalogs) {
      if (
        this.#sessions.has(catalog.id) ||
        refusedSessionIds.has(catalog.id) ||
        this.#tombstones.has(catalog.id)
      ) {
        continue;
      }
      const header: SessionHeaderRecord = { ...catalog, type: "header", version: 1 };
      if (this.#readOnlyRecovery)
        throw new SessionJournalRecoveryError(this.#config.root, "admission");
      this.#sessions.set(header.id, await this.#materializeHeader(header));
      this.#byConversation.set(header.conversation, header.id);
    }

    commits.sort((left, right) => left.seq - right.seq);
    let previous = 0;
    for (const commit of commits) {
      if (commit.seq <= previous)
        throw new SessionJournalCorruptionError(
          `duplicate or non-increasing commit seq ${commit.seq} in session store`,
        );
      previous = commit.seq;
      try {
        this.#memory.prepareCommit(commit.writes, commit.seq as Seq).apply();
      } catch (error) {
        throw new SessionJournalCorruptionError(
          `session store commit ${commit.seq} failed to replay: ${String(error)}`,
          { cause: error },
        );
      }
      this.#applyDocumentRouting(commit.writes);
      this.#observeStorageIds(commit.writes);
      this.#observeDeleteReferences(commit.writes, commit.sourceSessionId, commit.seq);
    }

    // A session whose conversation never reached the replayed log is an interrupted creation
    // (header published, commit lost): drop it from memory. Its directory is removed only at
    // open, where no caller exists; a mid-process reload after a failed append must leave the
    // path in place because an in-flight caller can still hold it.
    for (const [id, stored] of [...this.#sessions]) {
      const conversation = await this.#memory.conversation(
        Number(stored.header.conversation) as ConversationId,
        this.#context,
      );
      if (conversation === undefined) {
        if (this.#readOnlyRecovery) this.#admissionNeedsReload = true;
        if (cleanupInterruptedCreations) {
          await rm(stored.dir, { recursive: true, force: true });
        }
        this.#sessions.delete(id);
        this.#byConversation.delete(stored.header.conversation);
      }
    }

    // A replayed conversation with no session header (a foreign/copied journal)
    // gets a fresh identity so every session fact remains addressable.
    for (const record of await this.#allConversations()) {
      if (
        this.#readOnlyRecovery &&
        !this.#byConversation.has(String(record.id)) &&
        !this.#tombstonedConversations.has(String(record.id))
      )
        throw new SessionJournalRecoveryError(this.#config.root, "admission");
      if (!this.#readOnlyRecovery) await this.#repairConversation(record);
    }
    this.#rootSessionId ??=
      [...this.#sessions.values()].find((session) => session.header.conversation === "1")?.header
        .id ??
      [...this.#sessions.values()].sort(
        (left, right) => left.header.createdAt - right.header.createdAt,
      )[0]?.header.id;
    // The ledger is the durable allocation floor; a replay alone can seed the counter too
    // low because the deleted journals are gone. This raises only, so a reload keeps every
    // ID this process already minted.
    this.#nextId = Math.max(this.#nextId, this.#highWater + 1, 2);
    return {
      directories,
      needsReload: this.#admissionNeedsReload || this.#refusals.length > 0,
    };
  }

  /** The session ids the hard-delete ledger names, loaded before any journal. */
  async #loadTombstones(): Promise<void> {
    const ledger = await readSessionTombstones(this.#config.root);
    for (const sessionId of ledger.sessionIds) this.#tombstones.add(sessionId);
    for (const conversationId of ledger.conversationIds) {
      this.#tombstonedConversations.add(conversationId);
    }
    for (const [sessionId, conversationId] of ledger.conversationBySession) {
      this.#tombstoneConversation.set(sessionId, conversationId);
    }
    // Reloads keep the in-process counter; the ledger can only raise what this store knows.
    if (ledger.highWater > this.#highWater) this.#highWater = ledger.highWater;
  }

  /**
   * Publish the whole tombstone ledger atomically; its sync is the delete's durability
   * point, for the deleted ids and for the allocation floor alike: the deleted session's
   * journal no longer holds its IDs, so the ledger carries the high-water that keeps a
   * future mint from reusing one of them.
   */
  async #writeTombstones(): Promise<void> {
    const file = join(this.#config.root, DELETED_SESSIONS_FILE_NAME);
    const sessions = [...this.#tombstones].sort().map((sessionId) => {
      const conversationId = this.#conversationForTombstone(sessionId);
      return conversationId === undefined ? { sessionId } : { sessionId, conversationId };
    });
    const highWater = Math.max(this.#highWater, this.#nextId - 1);
    const text = `${JSON.stringify({ format: DELETED_SESSIONS_FORMAT, sessions, highWater }, null, 2)}\n`;
    await this.#writeAtomic(file, Buffer.from(text, "utf8"));
    // The floor is durable now. A mint that raced this await may already have raised the
    // in-memory floor above the captured value, so this can only raise it.
    if (highWater > this.#highWater) this.#highWater = highWater;
  }

  /** The internal conversation a tombstoned session still mapped to when its purge began. */
  #conversationForTombstone(sessionId: string): string | undefined {
    return (
      this.#sessions.get(sessionId)?.header.conversation ??
      this.#tombstoneConversation.get(sessionId)
    );
  }

  /** The journal this build should read in one session directory; the probe owns the rules. */
  async #probeJournal(
    dir: string,
  ): Promise<
    | { readonly kind: "none" }
    | { readonly kind: "current"; readonly file: string }
    | { readonly kind: "unsupported"; readonly file: string; readonly message: string }
  > {
    const probe = await probeJournalDirectory(dir, this.#config.compression, this.#config.root);
    if (probe.kind === "mixed") throw new MixedSessionEncodingError(probe.message);
    return probe;
  }

  /** Record one refused session; its header, when readable, supplies the public identity. */
  async #refuse(file: string, kind: SessionJournalRefusalKind, message: string): Promise<void> {
    const facts = await readJournalHeaderFacts(file, this.#config.compression);
    const directory = basename(dirname(file));
    this.#refusals.push({
      kind,
      file,
      sessionId: facts?.id ?? decodeSegment(directory) ?? directory,
      message,
      ...(facts?.conversation === undefined ? {} : { conversationId: facts.conversation }),
      ...(facts?.createdAt === undefined ? {} : { createdAt: facts.createdAt }),
    });
  }

  /**
   * The store's corruption text for one file. The message rule lives in
   * `journalCorruptionMessage` so the inspector names a journal exactly as open does.
   */
  #corruptionMessage(file: string, error: unknown): string {
    return journalCorruptionMessage(file, error instanceof Error ? error.message : String(error));
  }

  /**
   * Rebuild every derived fact from the journals on disk. Called when an append failed
   * after memory adopted a batch: the frames this call wrote are rolled back first, so the
   * replay is the durable truth and no adopted batch is served past what the store holds.
   * Closing the handles discards no durability: `#dirty` survives the reload, because a
   * surviving journal's accepted frames are still unsynced and a deleted journal's entry
   * is dropped by the next barrier only once its file is proven gone. The allocation counter
   * deliberately survives the replay; the recovery that follows only raises it.
   */
  async #reload(cleanupInterruptedCreations = false, strictReadOnly = false): Promise<void> {
    for (const file of [...this.#handles.keys()]) await this.#closeHandle(file);
    this.#prefixes.clear();
    this.#sessions.clear();
    this.#byConversation.clear();
    this.#documentConversation.clear();
    this.#taskConversation.clear();
    this.#documentCreator.clear();
    this.#documentWriters.clear();
    this.#taskRows.clear();
    this.#refusals.length = 0;
    this.#rootSessionId = undefined;
    this.#search?.close();
    this.#search = undefined;
    this.#searchStale = true;
    this.#memory = new MemoryStorage();
    if (strictReadOnly) this.#readOnlyRecovery = true;
    try {
      await this.#recover(cleanupInterruptedCreations);
    } finally {
      if (strictReadOnly) this.#readOnlyRecovery = false;
    }
  }

  /** Add a stored commit to an already-built index; a failure makes the next read rebuild. */
  #indexWrites(writes: readonly StorageWrite[]): void {
    if (this.#search === undefined || this.#searchStale || writes.length === 0) return;
    try {
      this.#search.index(writes);
    } catch {
      this.#searchStale = true;
    }
  }

  /**
   * The index, built from the replayed log on first use and after any missed write. The
   * rebuild is one pass over the store's own memory: no journal is read twice and no
   * durable format is added.
   */
  async #ensureSearch(): Promise<SessionLogSearch> {
    if (this.#search !== undefined && !this.#searchStale) return this.#search;
    const search = new SessionLogSearch();
    try {
      for (const record of await this.#allConversations()) {
        if (this.#tombstonedConversations.has(String(record.id))) continue;
        let cursor: Parameters<Storage["scanEntries"]>[2] = undefined;
        for (;;) {
          const page = await this.#memory.scanEntries(
            { conversationId: record.id, order: "ascending" },
            500,
            cursor,
            this.#context,
          );
          search.indexEntries(page.items, String(record.id));
          if (page.next === undefined) break;
          cursor = page.next;
        }
      }
    } catch (error) {
      search.close();
      throw error;
    }
    this.#search?.close();
    this.#search = search;
    this.#searchStale = false;
    return search;
  }

  async #allConversations(): Promise<readonly ConversationRecord[]> {
    const result: ConversationRecord[] = [];
    let cursor: Parameters<Storage["scanConversations"]>[2] = undefined;
    for (;;) {
      const page = await this.#memory.scanConversations(
        { order: "ascending" },
        100,
        cursor,
        this.#context,
      );
      result.push(...page.items);
      if (page.next === undefined) return result;
      cursor = page.next;
    }
  }

  async #repairConversation(record: ConversationRecord): Promise<void> {
    const conversation = String(record.id);
    if (this.#byConversation.has(conversation)) return;
    // A commit in another journal can still name a deleted child's conversation; its
    // tombstone keeps it from receiving a fresh public identity after the purge.
    if (this.#tombstonedConversations.has(conversation)) return;
    const parentConversation = record.owner?.conversationId ?? record.parent?.conversationId;
    const parentSessionId =
      parentConversation === undefined
        ? undefined
        : this.#byConversation.get(String(parentConversation));
    const parent = parentSessionId === undefined ? undefined : this.#sessions.get(parentSessionId);
    const origin = record.owner === undefined ? undefined : "subagent";
    const id = origin === "subagent" ? randomUUID() : `session-${randomUUID()}`;
    const header: SessionHeaderRecord = {
      format: 1,
      type: "header",
      version: 1,
      id,
      conversation,
      createdAt: Date.now(),
      ...(origin === undefined ? {} : { origin }),
      ...(parentSessionId === undefined ? {} : { parentSession: parentSessionId }),
      ...(parent?.header.cwd === undefined ? {} : { cwd: parent.header.cwd }),
      ...(origin !== "subagent"
        ? {}
        : { delegationDepth: (parent?.header.delegationDepth ?? 0) + 1 }),
    };
    const stored = await this.#materializeHeader(header);
    this.#sessions.set(id, stored);
    this.#byConversation.set(conversation, id);
  }

  // --- journal I/O ---------------------------------------------------------

  async #readJournal(file: string): Promise<JournalRecord[]> {
    const buffer = await readFile(file);
    let text: string;
    if (this.#config.compression === "zstd") {
      const scan = scanZstdFrames(buffer);
      const parts: Buffer[] = scan.frames.map((frame) =>
        decompressZstdFrame(buffer.subarray(frame.start, frame.end)),
      );
      if (scan.tornStart !== undefined) {
        if (this.#readOnlyRecovery) this.#admissionNeedsReload = true;
        const recovered = await this.#repairTornFrame(file, buffer, scan.tornStart);
        if (recovered.length > 0) parts.push(recovered);
      }
      text = Buffer.concat(parts).toString("utf8");
    } else {
      text = buffer.toString("utf8");
      const lastNewline = text.lastIndexOf("\n");
      if (lastNewline < text.length - 1) {
        if (this.#readOnlyRecovery) this.#admissionNeedsReload = true;
        const committed = lastNewline + 1;
        if (!this.#readOnlyRecovery)
          await truncate(file, Buffer.byteLength(text.slice(0, committed)));
        text = text.slice(0, committed);
      }
    }
    const lines = text.split("\n").filter((line) => line.trim().length > 0);
    const records = lines.map((line) => parseJournalLine(file, line));
    const hash = createHash("sha256");
    let count = 0;
    let lastSeq = 0;
    for (const [index, record] of records.entries()) {
      if (record?.type !== "commit") continue;
      hash.update(`${lines[index]}\n`);
      count++;
      lastSeq = record.seq;
    }
    this.#prefixes.set(file, { hash, count, lastSeq });
    return records;
  }

  /** Salvage complete lines from a torn final frame, then truncate or re-encode them. */
  async #repairTornFrame(file: string, buffer: Buffer, tornStart: number): Promise<Buffer> {
    const base = buffer.subarray(0, tornStart);
    let prefix = "";
    try {
      prefix = (await decompressZstdPrefix(buffer.subarray(tornStart))).toString("utf8");
    } catch {
      prefix = "";
    }
    const lastNewline = prefix.lastIndexOf("\n");
    const complete = lastNewline >= 0 ? prefix.slice(0, lastNewline + 1) : "";
    const kept: string[] = [];
    for (const line of complete.split("\n")) {
      if (line.trim().length === 0) continue;
      try {
        JSON.parse(line);
        kept.push(line);
      } catch {
        break;
      }
    }
    if (kept.length === 0) {
      if (!this.#readOnlyRecovery) await truncate(file, tornStart);
      return Buffer.alloc(0);
    }
    const frame = await compressZstdFrame(`${kept.join("\n")}\n`);
    if (!this.#readOnlyRecovery) await this.#writeAtomic(file, Buffer.concat([base, frame]));
    return Buffer.from(`${kept.join("\n")}\n`);
  }

  async #materializeHeader(header: SessionHeaderRecord): Promise<StoredSession> {
    const project = projectDir(this.#config.root, header.cwd);
    const dir = sessionDir(this.#config.root, header.cwd, header.id);
    await mkdir(project, { recursive: true, mode: 0o700 });
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(project, 0o700).catch(() => {});
    await chmod(dir, 0o700).catch(() => {});
    const file = join(dir, journalFileName(this.#config.compression));
    const text = `${JSON.stringify(header)}\n`;
    const data =
      this.#config.compression === "zstd" ? await compressZstdFrame(text) : Buffer.from(text);
    if (!(await this.#exists(file))) {
      await this.#publishExclusive(file, data);
    }
    return { header, dir, file };
  }

  /**
   * Publish a new session's header. The data is not fsynced: a crash that loses it also
   * loses the creating commit's catalog record, and a surviving catalog record recreates
   * the header at open (`#recover`). Syncing it here measurably moved the create path's
   * interleaving into a pi-durable submission-wait race without buying durability.
   */
  async #publishExclusive(file: string, data: Buffer): Promise<void> {
    const temp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
    await writeFile(temp, data, { mode: 0o600 });
    try {
      await link(temp, file);
    } finally {
      await rm(temp, { force: true });
    }
  }

  /**
   * Append one coalesced frame. The frame is written here and synced by the flush barrier
   * (`flush()`, awaited at each run's settlement and at close). The returned length is the
   * file's size before this frame,
   * which the commit call needs to roll the frame back if a later append fails. A failed
   * append truncates its own partial frame back to that length before throwing, so the
   * journal never keeps a torn frame in the middle.
   */
  async #appendFrame(session: StoredSession, lines: readonly string[]): Promise<number> {
    const text = `${lines.join("\n")}\n`;
    const data =
      this.#config.compression === "zstd" ? await compressZstdFrame(text) : Buffer.from(text);
    let before = 0;
    let attempted = false;
    let failure: unknown;
    try {
      let handle = this.#handles.get(session.file);
      if (handle === undefined) {
        handle = await open(session.file, "a", 0o600);
        this.#handles.set(session.file, handle);
        this.#lengths.set(session.file, (await handle.stat()).size);
      }
      before = this.#lengths.get(session.file) ?? 0;
      // From here on the file may carry a partial frame, so a failure must truncate it.
      attempted = true;
      const written = await handle.write(data, 0, data.length, null);
      if (written.bytesWritten !== data.length) {
        throw new Error(
          `short write: ${String(written.bytesWritten)} of ${String(data.length)} bytes`,
        );
      }
      // The frame is written; `flush()` owns the durability barrier.
      this.#dirty.add(session.file);
      this.#lengths.set(session.file, before + data.length);
    } catch (error) {
      failure = error;
    }
    if (failure === undefined) return before;
    try {
      await this.#closeHandle(session.file);
    } catch (closeError) {
      throw this.#poisonStore(
        new SessionJournalRecoveryError(session.file, "rollback", {
          cause: new AggregateError([failure, closeError]),
        }),
      );
    }
    if (attempted) {
      try {
        await this.#truncateSynced(session.file, before);
      } catch (repairError) {
        throw this.#poisonStore(
          new AggregateError(
            [failure, repairError],
            `session journal "${session.file}" append failed and its partial frame could not be truncated`,
          ),
        );
      }
    }
    throw new SessionJournalAppendError(session.file, { cause: failure });
  }

  /** Truncate one journal to a known frame boundary and sync the truncation. */
  async #truncateSynced(file: string, length: number): Promise<void> {
    const handle = await open(file, "r+");
    try {
      await handle.truncate(length);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  /** Undo the frames one commit call wrote, newest first, back to their prior lengths. */
  async #rollbackAppends(
    written: readonly { session: StoredSession; before: number }[],
  ): Promise<void> {
    for (const entry of [...written].reverse()) {
      // Close first: the cached handle's tracked length is stale after a truncation, and the
      // next append must reopen and stat the truncated file.
      await this.#closeHandle(entry.session.file);
      await this.#truncateSynced(entry.session.file, entry.before);
    }
  }

  async #writeAtomic(file: string, data: Buffer): Promise<void> {
    const temp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
    const handle = await open(temp, "w", 0o600);
    try {
      await handle.write(data, 0, data.length, null);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
    // The rename publishes the file, and a rename is durable only once its directory is
    // synced: without this, a crash can keep the previous content (or no file) while the
    // work the new content authorized has already landed. The tombstone ledger is a hard
    // delete's durability point, so its rename syncs.
    await syncDirectoryEntry(dirname(file));
  }

  async #exists(path: string): Promise<boolean> {
    try {
      await access(path);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  // --- routing / identity --------------------------------------------------

  #resolveCreatedSessions(writes: readonly StorageWrite[]): SessionHeaderRecord[] {
    const created: SessionHeaderRecord[] = [];
    for (const write of writes) {
      if (write.type !== "conversation") continue;
      const conversation = String(write.value.id);
      if (this.#byConversation.has(conversation)) continue;
      const cached = this.#creationHeaders?.get(conversation);
      if (cached !== undefined) {
        created.push(cached);
        continue;
      }
      const pending = this.#pending.get(conversation);
      const parentConversation =
        write.value.owner?.conversationId ?? write.value.parent?.conversationId;
      const parentSessionId =
        parentConversation === undefined
          ? pending?.parentConversationId !== undefined
            ? this.#byConversation.get(pending.parentConversationId)
            : undefined
          : this.#byConversation.get(String(parentConversation));
      const parent =
        parentSessionId === undefined ? undefined : this.#sessions.get(parentSessionId);
      const origin = write.value.owner === undefined ? pending?.origin : "subagent";
      const id = pending?.id ?? (origin === "subagent" ? randomUUID() : `session-${randomUUID()}`);
      const cwd =
        origin === "subagent" || pending?.cwd === undefined ? parent?.header.cwd : pending.cwd;
      const header: SessionHeaderRecord = {
        format: 1,
        type: "header",
        version: 1,
        id,
        conversation,
        createdAt: pending?.createdAt ?? Date.now(),
        ...(cwd === undefined ? {} : { cwd }),
        ...(parentSessionId === undefined ? {} : { parentSession: parentSessionId }),
        ...(origin === "subagent"
          ? { origin, delegationDepth: (parent?.header.delegationDepth ?? 0) + 1 }
          : {}),
      };
      this.#creationHeaders?.set(conversation, header);
      created.push(header);
    }
    return created;
  }

  /**
   * The one session whose journal receives this commit batch. A batch prefers a session
   * that already existed before it over any session it creates: a child's creation commit
   * belongs to the session that created it (its owner), not to the child, or the parent
   * journal loses the child's catalog record whenever both headers share a `createdAt`
   * millisecond and the id tiebreak lands on the child. A batch that creates the only
   * session it names (the root bootstrap, or a top-level session with no owner write)
   * still targets that session. Otherwise the batch goes to the earliest-created named
   * session, id as the tiebreak, so replay does not depend on where a spanning batch was
   * split.
   */
  #route(writes: readonly StorageWrite[], created: ReadonlySet<string>): StoredSession {
    const candidates = new Map<string, number>();
    const consider = (conversationId: string | undefined) => {
      if (conversationId === undefined) return;
      const sessionId = this.#byConversation.get(conversationId);
      if (sessionId === undefined) return;
      const session = this.#sessions.get(sessionId);
      if (session !== undefined) candidates.set(sessionId, session.header.createdAt);
    };
    for (const write of writes) {
      switch (write.type) {
        case "conversation":
          consider(String(write.value.id));
          if (write.value.owner !== undefined) consider(String(write.value.owner.conversationId));
          break;
        case "entry":
          consider(String(write.value.conversationId));
          break;
        case "task":
          consider(String(write.value.conversationId));
          break;
        case "submission":
          consider(String(write.value.conversationId));
          break;
        case "document.create":
        case "document.copy":
          if (write.record.scope.kind === "conversation")
            consider(String(write.record.scope.conversationId));
          else if (write.record.scope.kind === "task")
            consider(this.#taskConversation.get(String(write.record.scope.taskId)));
          break;
        case "document.change":
        case "document.retire":
          consider(this.#documentConversation.get(String(write.id)));
          break;
      }
    }
    const ordered = [...candidates.entries()].sort(
      (left, right) => left[1] - right[1] || left[0].localeCompare(right[0]),
    );
    // Prefer a session that already existed before this batch. When every candidate is
    // created by the batch (the root bootstrap, or a top-level session with no owner
    // write), the batch still belongs to one of them: the earliest-created.
    const existing = ordered.filter(([sessionId]) => !created.has(sessionId));
    const pool = existing.length > 0 ? existing : ordered;
    const target = pool.length === 0 ? this.#rootSession() : this.#sessions.get(pool[0]![0]);
    if (target === undefined) {
      throw new SessionJournalCorruptionError("cannot determine the session that owns this commit");
    }
    return target;
  }

  #rootSession(): StoredSession | undefined {
    if (this.#rootSessionId !== undefined) return this.#sessions.get(this.#rootSessionId);
    const first = [...this.#sessions.values()].sort(
      (left, right) => left.header.createdAt - right.header.createdAt,
    )[0];
    return first;
  }

  /**
   * Remember, for each document applied, the conversation that owns it, so a later
   * change/retire names a session. A conversation-scoped record names its conversation; a
   * task-scoped record names only its task, whose conversation the `task` write carried. Tasks
   * are indexed first so one batch that creates a task and its documents resolves in any order.
   */
  #applyDocumentRouting(writes: readonly StorageWrite[]): void {
    for (const write of writes) {
      if (write.type === "task") {
        this.#taskConversation.set(String(write.value.id), String(write.value.conversationId));
      }
    }
    for (const write of writes) {
      if (write.type !== "document.create" && write.type !== "document.copy") continue;
      const scope = write.record.scope;
      const conversation =
        scope.kind === "conversation"
          ? String(scope.conversationId)
          : scope.kind === "task"
            ? this.#taskConversation.get(String(scope.taskId))
            : undefined;
      if (conversation !== undefined) {
        this.#documentConversation.set(String(write.record.id), conversation);
      }
    }
  }

  /**
   * Record what a hard delete must not strand. Both replay and the live commit path feed it
   * with the journal that holds the write, so a delete is judged against the state the store
   * serves now. A task row keeps every journal's latest write: after a delete the surviving
   * journal with the highest seq is the row replay would hold.
   */
  #observeDeleteReferences(writes: readonly StorageWrite[], sessionId: string, seq: number): void {
    for (const write of writes) {
      if (write.type === "document.create" || write.type === "document.copy") {
        this.#documentCreator.set(String(write.record.id), sessionId);
      } else if (write.type === "document.change" || write.type === "document.retire") {
        const documentId = String(write.id);
        const writers = this.#documentWriters.get(documentId) ?? new Set<string>();
        writers.add(sessionId);
        this.#documentWriters.set(documentId, writers);
      } else if (write.type === "task") {
        const taskId = String(write.value.id);
        const rows = this.#taskRows.get(taskId) ?? new Map<string, TaskRowWrite>();
        rows.set(sessionId, {
          conversationId: String(write.value.conversationId),
          taskKind: write.value.kind,
          status: write.value.state.status,
          seq,
        });
        this.#taskRows.set(taskId, rows);
      }
    }
  }

  /**
   * The references a hard delete would strand. Documents: a survivor still writes a document
   * the doomed session created, so replay could not apply that write. Tasks: the row replay
   * would hold after the delete (the surviving journal's latest write) is still live for a
   * doomed conversation, so the scheduler would resume work whose conversation is gone.
   */
  #deleteBlockers(sessionIds: readonly string[]): readonly SessionDeleteBlocker[] {
    const doomed = new Set(sessionIds);
    const conversations = new Set<string>();
    for (const id of sessionIds) {
      const stored = this.#sessions.get(id);
      if (stored !== undefined) {
        conversations.add(stored.header.conversation);
        continue;
      }
      const refusal = this.#refusals.find((entry) => entry.sessionId === id);
      if (refusal?.conversationId !== undefined) conversations.add(refusal.conversationId);
    }
    const blockers: SessionDeleteBlocker[] = [];
    for (const [documentId, creatorSessionId] of this.#documentCreator) {
      if (!doomed.has(creatorSessionId)) continue;
      for (const writerSessionId of this.#documentWriters.get(documentId) ?? []) {
        if (doomed.has(writerSessionId)) continue;
        blockers.push({ kind: "document", documentId, writerSessionId });
      }
    }
    for (const [taskId, rows] of this.#taskRows) {
      let latest: TaskRowWrite | undefined;
      for (const [sessionId, row] of rows) {
        if (doomed.has(sessionId)) continue;
        if (latest === undefined || row.seq > latest.seq) latest = row;
      }
      if (latest === undefined || latest.status === "terminal") continue;
      if (!conversations.has(latest.conversationId)) continue;
      blockers.push({
        kind: "task",
        taskId,
        taskKind: latest.taskKind,
        conversationId: latest.conversationId,
      });
    }
    return blockers;
  }

  /**
   * Raise the allocation floor above every explicit storage ID an applied write names.
   * Recovery must observe the IDs the journals hold; a commit may also carry an ID this
   * store did not mint. Minting below either would reuse an identity a later commit claims.
   */
  #observeStorageIds(writes: readonly StorageWrite[]): void {
    for (const write of writes) {
      const id = writeStorageId(write);
      if (id !== undefined) this.#raiseHighWater(id);
    }
  }

  #raiseHighWater(id: number): void {
    if (id >= this.#nextId) this.#nextId = id + 1;
    if (id > this.#highWater) this.#highWater = id;
  }

  // --- guards --------------------------------------------------------------

  /** The state to read once no call is appending: memory runs ahead of the journal until then. */
  async #readable(): Promise<MemoryStorage> {
    while (this.#writing !== undefined) await this.#writing;
    this.#assertUsable();
    return this.#memory;
  }

  /** Record the first fatal failure: what memory adopted past the journal cannot be served. */
  #poisonStore(
    cause: unknown,
    message = "session store commit failed after a batch was adopted; reopen the store",
  ): Error {
    this.#poison ??=
      cause instanceof SessionJournalRecoveryError
        ? cause
        : new SessionJournalCorruptionError(message, { cause });
    return this.#poison;
  }

  #assertUsable(): void {
    if (this.#closed) throw new SessionJournalCorruptionError("session store is closed");
    if (this.#poison !== undefined) throw this.#poison;
  }

  #enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.#tail.then(operation, operation);
    this.#tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
