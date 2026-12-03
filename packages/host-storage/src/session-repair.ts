import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, open, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ConversationId, Storage } from "@earendil-works/pi-durable";
import {
  inspectJournalFile,
  inspectStore,
  readJournalContents,
  type InspectStoreOptions,
  type JournalFailure,
  type JournalInspection,
  type StoreInspection,
} from "./inspect.js";
import {
  SessionJournalStorage,
  readSessionTombstones,
  syncDirectoryEntry,
  type SessionHeaderRecord,
  type SessionStorageContext,
} from "./session-journal.js";
import { journalPath, projectDir, sessionDir, type JournalCompression } from "./session-layout.js";
import { compressZstdFrame } from "./zstd-frames.js";

/**
 * The two writes beside the read-only inspector: a salvage that replays the readable prefix
 * into a **new** session directory, and an explicit in-place truncate for the one repairable
 * case (a torn final frame), which writes a durable backup first.
 *
 * Why salvage cannot accept a served source: every copied commit names the source's internal
 * conversation id, and the header must carry that same id for the replay to materialize the
 * conversation. The store treats two headers naming one conversation as a store-level
 * duplicate. A torn-tail journal is served after the store's own repair, so copying it would
 * create exactly that pair; a hard-deleted session must not be resurrected at all.
 */

/** Why a salvage or repair was refused, or failed after it started. */
export type SessionsRepairFailure =
  | "not-found"
  | "ambiguous"
  | "healthy"
  | "source-served"
  | "torn-tail"
  | "unsupported"
  | "tombstoned"
  | "unreadable-ledger"
  | "unreadable-header"
  | "no-creation-commit"
  | "invalid-target"
  | "target-exists"
  | "changed"
  | "unrepairable"
  | "verification-failed";

/** A salvage or repair refused with a stable code; the message names the file or session. */
export class SessionsRepairError extends Error {
  readonly code: SessionsRepairFailure;
  readonly sessionId: string | undefined;

  constructor(
    code: SessionsRepairFailure,
    message: string,
    sessionId?: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "SessionsRepairError";
    this.code = code;
    this.sessionId = sessionId;
  }
}

export interface SalvageSessionOptions {
  readonly root: string;
  readonly sessionId: string;
  readonly compression: JournalCompression;
  /** The ordinary store's read context, used only by the verification reopen. */
  readonly context: SessionStorageContext;
  /** The new public id; a fresh `session-<uuid>` when omitted. */
  readonly to?: string;
}

export interface SalvageReport {
  readonly source: string;
  readonly targetId: string;
  readonly file: string;
  readonly copiedEntries: number;
  readonly copiedRecords: number;
  /** Records at or after the first unreadable one, plus an unreadable frame or torn tail. */
  readonly droppedRecords: number;
  readonly firstDropped?: JournalFailure;
}

export interface RepairSessionOptions {
  readonly root: string;
  readonly sessionId: string;
  readonly compression: JournalCompression;
}

/** What `repair --check-only` prints and `repair --yes` would do. */
export interface RepairPlan {
  readonly file: string;
  /** The journal's current size. */
  readonly from: number;
  /** The last complete frame's end: everything after it is the torn tail. */
  readonly to: number;
  /** Complete records the repaired journal keeps. */
  readonly records: number;
  /** The backup `--yes` writes before truncating. */
  readonly backupFile: string;
}

export interface RepairReport extends RepairPlan {
  /** The backup actually written; it holds the original bytes. */
  readonly backupFile: string;
  /** Records the journal holds after the truncation, re-read from the bytes. */
  readonly recordsAfter: number;
}

/**
 * Copy every complete record before the first failure into a new session directory. The
 * source is opened only for reading, never renamed and never deleted; the new journal is
 * verified by reopening the same bytes through the ordinary store in a scratch root, so the
 * source is not touched by that reopen either.
 */
export async function salvageSession(options: SalvageSessionOptions): Promise<SalvageReport> {
  await assertReadableLedger(options.root);
  const store = await inspectStore(options.root, { compression: options.compression });
  const journal = locate(store, options.sessionId);
  refuseUnsalvageable(journal);

  const contents = await readJournalContents(journal.file, options.compression);
  const sourceHeader = contents.parsed[0];
  if (sourceHeader === undefined || sourceHeader.type !== "header") {
    throw new SessionsRepairError(
      "unreadable-header",
      `session "${journal.sessionId}" has no readable header; a body without an identity cannot be re-homed`,
      journal.sessionId,
    );
  }
  if (!carriesConversationCreation(contents.parsed, sourceHeader.conversation)) {
    throw new SessionsRepairError(
      "no-creation-commit",
      `session "${journal.sessionId}" does not carry its own conversation's creation commit (a fork's or subagent's creation lands in the creating session's journal), so replaying this journal alone would materialize no conversation and open would drop the copy`,
      journal.sessionId,
    );
  }

  const targetId = options.to ?? `session-${randomUUID()}`;
  if (targetId.trim().length === 0 || targetId === options.sessionId) {
    throw new SessionsRepairError(
      "invalid-target",
      `"${targetId}" is not a usable new session id`,
      journal.sessionId,
    );
  }
  // The store keys sessions by public id across every project group, so a free directory
  // beside the source proves nothing; a served session elsewhere with this id is fatal.
  const clash = store.journals.find(
    (candidate) => candidate.file !== journal.file && candidate.sessionId === targetId,
  );
  if (clash !== undefined) {
    throw new SessionsRepairError(
      "target-exists",
      `session "${targetId}" already exists at "${clash.file}"; pass a different --to`,
      journal.sessionId,
    );
  }
  // The copy keeps the source's conversation id, so it is only safe while the ordinary store
  // refuses the source. This reopens a scratch copy and refuses when the store serves it,
  // which makes any inspector misclassification fail safe instead of bricking the store.
  await assertSourceRefused(options, sourceHeader, journal);
  const targetDir = sessionDir(options.root, sourceHeader.cwd, targetId);
  const targetFile = journalPath(options.root, sourceHeader.cwd, targetId, options.compression);
  await mkdir(projectDir(options.root, sourceHeader.cwd), { recursive: true, mode: 0o700 });
  try {
    await mkdir(targetDir, { mode: 0o700 });
  } catch (error) {
    if (isErrno(error, "EEXIST")) {
      throw new SessionsRepairError(
        "target-exists",
        `target session "${targetId}" already exists at "${targetDir}"; pass a different --to`,
        journal.sessionId,
      );
    }
    throw error;
  }

  const header: SessionHeaderRecord = { ...sourceHeader, id: targetId };
  const copied = contents.parsed
    .slice(1)
    .map((record) =>
      record.type === "session" && record.parentSession === sourceHeader.id
        ? { ...record, parentSession: targetId }
        : record,
    );
  const headerText = `${JSON.stringify(header)}\n`;
  const bodyText = copied.map((record) => `${JSON.stringify(record)}\n`).join("");
  const data =
    options.compression === "zstd"
      ? Buffer.concat([await compressZstdFrame(headerText), await compressZstdFrame(bodyText)])
      : Buffer.from(headerText + bodyText, "utf8");
  await writeExclusive(targetFile, data);

  let copiedEntries: number;
  const scratch = await mkdtemp(join(tmpdir(), "da-salvage-verify-"));
  try {
    const scratchFile = journalPath(scratch, sourceHeader.cwd, targetId, options.compression);
    await mkdir(dirname(scratchFile), { recursive: true, mode: 0o700 });
    await copyFile(targetFile, scratchFile);
    const storage = await SessionJournalStorage.open(
      { root: scratch, compression: options.compression, listConcurrency: 1 },
      options.context,
    );
    try {
      if (storage.sessionIdFor(sourceHeader.conversation) !== targetId) {
        throw new SessionsRepairError(
          "verification-failed",
          `the new journal did not reopen as session "${targetId}"`,
          journal.sessionId,
        );
      }
      copiedEntries = await countEntries(storage, sourceHeader.conversation, options.context);
    } finally {
      await storage.close(options.context).catch(() => {});
    }
  } catch (error) {
    // The copy never verified: keep nothing half-served in the real store.
    await rm(targetDir, { recursive: true, force: true });
    if (error instanceof SessionsRepairError) throw error;
    throw new SessionsRepairError(
      "verification-failed",
      `the new journal could not be reopened (${messageOf(error)}); "${targetDir}" was removed and the source is untouched`,
      journal.sessionId,
      { cause: error },
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }

  return {
    source: journal.file,
    targetId,
    file: targetFile,
    copiedEntries,
    copiedRecords: copied.length,
    droppedRecords: contents.unreadableRecords,
    ...(contents.inspection.failure === undefined
      ? {}
      : { firstDropped: contents.inspection.failure }),
  };
}

/** What a repair would do, without writing. Refuses every case but a torn final frame. */
export async function planSessionRepair(options: RepairSessionOptions): Promise<RepairPlan> {
  const store = await inspectStore(options.root, {
    compression: options.compression,
  } satisfies InspectStoreOptions);
  const journal = locate(store, options.sessionId);
  if (journal.verdict !== "torn-tail") throw refusalFor(journal);
  if (journal.lastGoodOffset >= journal.fileSize) {
    throw new SessionsRepairError(
      "unrepairable",
      `session "${journal.sessionId}" has no torn tail to truncate (${journal.fileSize} bytes, last complete frame at ${journal.lastGoodOffset})`,
      journal.sessionId,
    );
  }
  return {
    file: journal.file,
    from: journal.fileSize,
    to: journal.lastGoodOffset,
    records: journal.records,
    backupFile: `${journal.file}.bak-${backupTimestamp()}`,
  };
}

/**
 * Truncate a torn final frame at the last complete frame, after writing a durable backup of
 * the original bytes beside the journal. The source is re-inspected afterwards; a journal
 * that still refuses keeps its backup and reports where it is.
 */
export async function repairSession(options: RepairSessionOptions): Promise<RepairReport> {
  const plan = await planSessionRepair(options);
  const data = await readFile(plan.file);
  if (data.length !== plan.from) {
    throw new SessionsRepairError(
      "changed",
      `"${plan.file}" changed after it was inspected (${data.length} bytes, inspected ${plan.from}); nothing was written`,
      options.sessionId,
    );
  }
  const backupFile = await writeBackup(plan.backupFile, data);
  // The backup is the bytes the plan was computed against. Anything else in the file now is a
  // write this command did not authorize; refuse rather than truncate it at a stale offset.
  const current = await readFile(plan.file);
  if (!current.equals(data)) {
    throw new SessionsRepairError(
      "changed",
      `"${plan.file}" changed while the backup was written; the backup is at "${backupFile}" and the journal was not truncated`,
      options.sessionId,
    );
  }
  const handle = await open(plan.file, "r+");
  try {
    const size = (await handle.stat()).size;
    if (size !== plan.from) {
      throw new SessionsRepairError(
        "changed",
        `"${plan.file}" changed while the backup was written (${size} bytes, inspected ${plan.from}); the backup is at "${backupFile}" and the journal was not truncated`,
        options.sessionId,
      );
    }
    await handle.truncate(plan.to);
    await handle.sync();
  } finally {
    await handle.close();
  }
  const after = await inspectJournalFile(plan.file, options.compression);
  if (after.verdict !== "served") {
    throw new SessionsRepairError(
      "verification-failed",
      `"${plan.file}" still refuses after truncation (${after.verdict}); the original bytes are at "${backupFile}"`,
      options.sessionId,
    );
  }
  return { ...plan, backupFile, recordsAfter: after.records };
}

/**
 * A corrupt hard-delete ledger cannot say which sessions were deleted, so a salvage would be
 * guessing. The inspector reports that error beside its verdicts; salvage refuses outright,
 * because writing a copy of a tombstoned session is a resurrection.
 */
async function assertReadableLedger(root: string): Promise<void> {
  try {
    await readSessionTombstones(root);
  } catch (error) {
    throw new SessionsRepairError(
      "unreadable-ledger",
      `the hard-delete ledger under "${root}" is unreadable (${messageOf(error)}); refusing to salvage because a deleted session could be resurrected`,
      undefined,
      { cause: error },
    );
  }
}

/**
 * Reopen the source's bytes in a scratch root — never the source — and refuse when the
 * ordinary store serves the session. A copy must keep the source's conversation id, and two
 * served headers naming one conversation make the whole store refuse to open. This check is
 * independent of the inspector's verdict, so a misclassified journal fails safe instead of
 * producing a duplicate.
 */
async function assertSourceRefused(
  options: SalvageSessionOptions,
  header: SessionHeaderRecord,
  journal: JournalInspection,
): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), "da-salvage-source-"));
  try {
    const scratchFile = journalPath(scratch, header.cwd, header.id, options.compression);
    await mkdir(dirname(scratchFile), { recursive: true, mode: 0o700 });
    await copyFile(journal.file, scratchFile);
    const storage = await SessionJournalStorage.open(
      { root: scratch, compression: options.compression, listConcurrency: 1 },
      options.context,
    );
    try {
      const served = storage.sessionIdFor(header.conversation);
      if (served !== undefined) {
        throw new SessionsRepairError(
          "source-served",
          `the ordinary store serves "${journal.sessionId}" as "${served}", so a copy would duplicate conversation "${header.conversation}"; nothing was written. A torn tail is repaired by "sessions repair"`,
          journal.sessionId,
        );
      }
    } finally {
      await storage.close(options.context).catch(() => {});
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** The one journal a session id names, refusing a miss or a duplicate by name. */
function locate(store: StoreInspection, sessionId: string): JournalInspection {
  const matches = store.journals.filter((journal) => journal.sessionId === sessionId);
  if (matches.length === 0) {
    throw new SessionsRepairError(
      "not-found",
      `no session "${sessionId}" under "${store.root}"`,
      sessionId,
    );
  }
  if (matches.length > 1) {
    throw new SessionsRepairError(
      "ambiguous",
      `session "${sessionId}" appears in ${matches.length} journal directories under "${store.root}"; run "pnpm sessions inspect" and name the file`,
      sessionId,
    );
  }
  return matches[0]!;
}

/** Refuse every source that is not a refused journal, naming the verb that does fit. */
function refuseUnsalvageable(journal: JournalInspection): void {
  switch (journal.verdict) {
    case "corrupt":
      return;
    case "served":
      throw new SessionsRepairError(
        "healthy",
        `session "${journal.sessionId}" is readable; nothing to salvage. A copy would share its conversation id, and the store refuses two headers that name one conversation.`,
        journal.sessionId,
      );
    case "torn-tail":
      throw new SessionsRepairError(
        "torn-tail",
        `session "${journal.sessionId}" has a torn final frame at byte ${journal.tornTail?.offset ?? journal.lastGoodOffset}; the store repairs it on its next open. Run "pnpm sessions repair ${journal.sessionId} --check-only", then "--yes" (a backup is written), or open the host. Salvage is for a refused journal.`,
        journal.sessionId,
      );
    case "unsupported":
      throw new SessionsRepairError(
        "unsupported",
        `session "${journal.sessionId}" was written by another generation or a newer record format; upgrade this build instead of salvaging it, because a future build would serve the source beside the copy`,
        journal.sessionId,
      );
    case "tombstoned":
      throw new SessionsRepairError(
        "tombstoned",
        `session "${journal.sessionId}" was hard-deleted; the next open removes its directory. Salvage does not resurrect a deleted session.`,
        journal.sessionId,
      );
    default:
      assertNever(journal.verdict);
  }
}

/** The refusal `planSessionRepair` raises for a journal it must not truncate. */
function refusalFor(journal: JournalInspection): SessionsRepairError {
  switch (journal.verdict) {
    case "served":
      return new SessionsRepairError(
        "healthy",
        `session "${journal.sessionId}" is readable; there is no torn tail to repair`,
        journal.sessionId,
      );
    case "torn-tail":
      return new SessionsRepairError(
        "unrepairable",
        `session "${journal.sessionId}" has no torn tail to truncate`,
        journal.sessionId,
      );
    case "tombstoned":
      return new SessionsRepairError(
        "tombstoned",
        `session "${journal.sessionId}" was hard-deleted; the next open removes its directory`,
        journal.sessionId,
      );
    case "unsupported":
      return new SessionsRepairError(
        "unrepairable",
        `session "${journal.sessionId}" was written by another generation or a newer record format; upgrade this build, and run "pnpm sessions inspect" for the file`,
        journal.sessionId,
      );
    case "corrupt": {
      const failure = journal.failure;
      const where =
        failure === undefined
          ? "the journal"
          : `record ${failure.record} at byte ${failure.offset}: ${failure.message}`;
      return new SessionsRepairError(
        "unrepairable",
        `session "${journal.sessionId}" is corrupt at ${where}; an interior record is not repairable. Run "pnpm sessions inspect" for the full report and "pnpm sessions salvage ${journal.sessionId}" to copy the records before it.`,
        journal.sessionId,
      );
    }
    default:
      return assertNever(journal.verdict);
  }
}

/** Whether the source's own commits create its conversation, which replay needs. */
function carriesConversationCreation(
  records: readonly { type: string; writes?: readonly { type: string; value?: unknown }[] }[],
  conversation: string,
): boolean {
  return records.some(
    (record) =>
      record.type === "commit" &&
      (record.writes ?? []).some(
        (write) =>
          write.type === "conversation" &&
          isObject(write.value) &&
          String(write.value["id"]) === conversation,
      ),
  );
}

/** Count every entry the reopened copy serves for one conversation. */
async function countEntries(
  storage: SessionJournalStorage,
  conversation: string,
  context: SessionStorageContext,
): Promise<number> {
  let total = 0;
  let cursor: Parameters<Storage["scanEntries"]>[2] = undefined;
  for (;;) {
    const page = await storage.scanEntries(
      { conversationId: Number(conversation) as ConversationId, order: "ascending" },
      500,
      cursor,
      context,
    );
    total += page.items.length;
    if (page.next === undefined) return total;
    cursor = page.next;
  }
}

/** Write a new file exclusively and make its bytes and its directory entry durable. */
async function writeExclusive(file: string, data: Buffer): Promise<void> {
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.write(data, 0, data.length, null);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await syncDirectoryEntry(dirname(file));
}

/** Write the original bytes beside the journal; never overwrite an earlier backup. */
async function writeBackup(preferred: string, data: Buffer): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = attempt === 0 ? preferred : `${preferred}-${attempt}`;
    try {
      await writeExclusive(candidate, data);
      return candidate;
    } catch (error) {
      if (!isErrno(error, "EEXIST")) throw error;
    }
  }
  throw new SessionsRepairError(
    "target-exists",
    `cannot find a free backup name beside "${preferred}"`,
  );
}

function backupTimestamp(): string {
  // Millisecond resolution: the plan prints the name --yes would write, and two commands in one
  // second must not predict the same backup. A collision still suffixes `-N` instead of failing.
  return new Date().toISOString().replace(/[-:.]/g, "");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isErrno(error: unknown, code: string): boolean {
  return isObject(error) && error["code"] === code;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A closed union must be exhausted, not silently defaulted. */
function assertNever(value: never): never {
  throw new Error(`unhandled journal verdict: ${String(value)}`);
}
