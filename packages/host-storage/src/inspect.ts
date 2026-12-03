import { readFile, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  MixedSessionEncodingError,
  SessionJournalCorruptionError,
  SessionJournalUnsupportedError,
  UnsupportedSessionLayoutError,
  headerFactsOfLine,
  journalCorruptionMessage,
  parseJournalLine,
  probeJournalDirectory,
  readSessionTombstones,
  type JournalHeaderFacts,
  type JournalRecord,
  type SessionJournalRefusalKind,
  type SessionTombstones,
} from "./session-journal.js";
import { decodeSegment, type JournalCompression } from "./session-layout.js";
import { decompressZstdFrame, inspectZstdFrames } from "./zstd-frames.js";

/**
 * The read-only inspection of a session store.
 *
 * It answers one question from the bytes: what would `SessionJournalStorage.open` do with
 * this journal? It deliberately never opens the store, because open repairs a torn final
 * frame — and a command that claims to write nothing must not truncate the file it is
 * describing. A torn tail is therefore reported as damage the store repairs, never as a
 * refusal: only a malformed interior record, a bad frame, an empty journal or a
 * non-header first record is one.
 */

/** What one journal directory is, read from its bytes alone. */
export type JournalVerdict =
  /** Every complete record parses and the store would serve the session. */
  | "served"
  /** The final frame is incomplete; the store truncates or re-encodes it at the next open. */
  | "torn-tail"
  /** A complete record, frame or checksum is invalid: the store refuses the session. */
  | "corrupt"
  /** Another generation or a newer record format: the refusal's user action is upgrade. */
  | "unsupported"
  /** The hard-delete ledger names the session; the next open removes the directory. */
  | "tombstoned";

/** The first record that could not be read, and where its frame or line starts. */
export interface JournalFailure {
  /** 1-based record index (1 is the header); 0 when no record could be read at all. */
  readonly record: number;
  /** Byte offset of the failing frame or line; for a structural frame error, the invalid byte. */
  readonly offset: number;
  readonly message: string;
}

/** The incomplete final frame, in bytes. */
export interface JournalTornTail {
  readonly offset: number;
  readonly bytes: number;
}

/** One journal directory, described without changing it. */
export interface JournalInspection {
  /** The header's id when readable, else the decoded directory segment. */
  readonly sessionId: string;
  readonly file: string;
  readonly directory: string;
  readonly verdict: JournalVerdict;
  /** The kind the store records for this journal; absent for every non-refusal verdict. */
  readonly kind?: SessionJournalRefusalKind;
  readonly header?: JournalHeaderFacts;
  /** The pi-durable entries among the parsed commits: what a transcript reader would see. */
  readonly entries: number;
  /**
   * The records that parse in the complete frames (or newline-terminated plain lines):
   * header, catalog records and commits. A torn frame's recoverable lines are not counted;
   * only the store's own repair reads them.
   */
  readonly records: number;
  /** Byte offset just past the last complete frame (zstd) or newline-terminated line (plain). */
  readonly lastGoodOffset: number;
  readonly fileSize: number;
  readonly tornTail?: JournalTornTail;
  readonly failure?: JournalFailure;
}

/** The whole store: one record per journal directory, plus conditions open refuses it for. */
export interface StoreInspection {
  readonly root: string;
  readonly compression: JournalCompression;
  readonly journals: readonly JournalInspection[];
  /** Store-level failures `SessionJournalStorage.open` rejects on; per-journal ones stay below. */
  readonly storeErrors: readonly string[];
}

export interface InspectStoreOptions {
  readonly compression: JournalCompression;
}

/** The bytes of one journal, its record count and the records a salvage can replay. */
export interface JournalContents {
  readonly inspection: JournalInspection;
  /** The records before the first failure, header first; never the unreadable remainder. */
  readonly parsed: readonly JournalRecord[];
  /** Records at or after the first unreadable one, plus an unreadable frame or torn tail. */
  readonly unreadableRecords: number;
}

/** The store root itself could not be read; the message names the path. */
export class SessionStoreInspectionError extends Error {
  readonly root: string;

  constructor(root: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SessionStoreInspectionError";
    this.root = root;
  }
}

/**
 * Read one journal file without writing it. The scan mirrors open's order: complete frames
 * are decoded, then their lines parsed in journal order, so the first failure is the same
 * record the store's replay would reject on. A frame that cannot be decoded, a structural
 * failure after the readable frames, an empty file and a non-header first record are all
 * classified here; a torn tail is reported separately and is never a refusal.
 */
export async function readJournalContents(
  file: string,
  compression: JournalCompression,
): Promise<JournalContents> {
  const buffer = await readFile(file);
  const directory = dirname(file);
  const lines: { text: string; offset: number }[] = [];
  let structural: { offset: number; message: string } | undefined;
  let decodeFailure: { offset: number; message: string } | undefined;
  let tornStart: number | undefined;
  let lastGoodOffset = 0;

  if (compression === "zstd") {
    const scan = inspectZstdFrames(buffer);
    tornStart = scan.tornStart;
    structural = scan.failure;
    const chunks: { text: string; offset: number }[] = [];
    for (const frame of scan.frames) {
      let decoded: Buffer;
      try {
        decoded = decompressZstdFrame(buffer.subarray(frame.start, frame.end));
      } catch (error) {
        decodeFailure = { offset: frame.start, message: messageOf(error) };
        break;
      }
      lastGoodOffset = frame.end;
      chunks.push({ text: decoded.toString("utf8"), offset: frame.start });
    }
    appendChunks(lines, chunks);
  } else {
    const text = buffer.toString("utf8");
    const lastNewline = text.lastIndexOf("\n");
    // The byte count and the string index are two different units: take the prefix by the
    // newline's index, then measure it. Slicing by the byte count pulls in the torn tail
    // whenever a record holds a multi-byte character.
    const complete = lastNewline < 0 ? "" : text.slice(0, lastNewline + 1);
    const completeBytes = Buffer.byteLength(complete);
    if (completeBytes < buffer.length) tornStart = completeBytes;
    lastGoodOffset = completeBytes;
    appendLines(lines, complete, 0);
  }

  const parsed: JournalRecord[] = [];
  let failure: JournalFailure | undefined;
  let unsupported = false;
  for (const [index, line] of lines.entries()) {
    try {
      parsed.push(parseJournalLine(file, line.text));
    } catch (error) {
      unsupported = error instanceof SessionJournalUnsupportedError;
      failure = {
        record: index + 1,
        offset: line.offset,
        message: messageOf(error),
      };
      break;
    }
  }
  // A decode or structural failure is the next record after the readable prefix. A record
  // failure in front of it wins: the store parses the decoded lines in order and stops there.
  if (failure === undefined && decodeFailure !== undefined) {
    failure = {
      record: parsed.length + 1,
      offset: decodeFailure.offset,
      message: journalCorruptionMessage(file, decodeFailure.message),
    };
  }
  if (failure === undefined && structural !== undefined) {
    failure = {
      record: parsed.length + 1,
      offset: structural.offset,
      message: journalCorruptionMessage(file, structural.message),
    };
  }
  if (failure === undefined && parsed.length === 0) {
    failure = {
      record: 0,
      offset: 0,
      message: journalCorruptionMessage(file, "empty journal"),
    };
  }
  if (failure === undefined && parsed[0]?.type !== "header") {
    failure = {
      record: 1,
      offset: lines[0]?.offset ?? 0,
      message: journalCorruptionMessage(file, "first record is not a header"),
    };
  }

  const header = headerFactsOfRecord(parsed[0]) ?? headerFactsOfLine(textOf(lines));
  const directoryName = basename(directory);
  let entries = 0;
  for (const record of parsed) {
    if (record.type !== "commit") continue;
    for (const write of record.writes) if (write.type === "entry") entries += 1;
  }
  const kind: SessionJournalRefusalKind | undefined =
    failure === undefined ? undefined : unsupported ? "unsupported" : "corrupt";
  const verdict: JournalVerdict =
    failure !== undefined ? (kind ?? "corrupt") : tornStart !== undefined ? "torn-tail" : "served";
  const inspection: JournalInspection = {
    sessionId: header?.id ?? decodeSegment(directoryName) ?? directoryName,
    file,
    directory,
    verdict,
    ...(kind === undefined ? {} : { kind }),
    ...(header === undefined ? {} : { header }),
    entries,
    records: parsed.length,
    lastGoodOffset,
    fileSize: buffer.length,
    ...(tornStart === undefined
      ? {}
      : { tornTail: { offset: tornStart, bytes: buffer.length - tornStart } }),
    ...(failure === undefined ? {} : { failure }),
  };
  return {
    inspection,
    parsed,
    unreadableRecords:
      lines.length -
      parsed.length +
      (decodeFailure === undefined && structural === undefined ? 0 : 1) +
      (tornStart === undefined ? 0 : 1),
  };
}

/** One journal file, described without writing it. */
export async function inspectJournalFile(
  file: string,
  compression: JournalCompression,
): Promise<JournalInspection> {
  return (await readJournalContents(file, compression)).inspection;
}

/**
 * Inspect every journal directory under one store root. Read-only: no store is opened, no
 * journal is repaired, and the only filesystem work is reading. The walk mirrors open's —
 * a flat `.jsonl` in a project directory, a mixed encoding, a duplicate session id or
 * conversation, and a non-increasing commit sequence are store-level failures collected in
 * `storeErrors`, while a damaged journal stays a per-session verdict. A missing store root is
 * an empty store: `SessionJournalStorage.open` creates it and serves nothing.
 */
export async function inspectStore(
  root: string,
  options: InspectStoreOptions,
): Promise<StoreInspection> {
  const journals: JournalInspection[] = [];
  const storeErrors: string[] = [];
  /** The journals open would replay (after its own torn-tail repair), for the store-level checks. */
  const replayable: { inspection: JournalInspection; parsed: readonly JournalRecord[] }[] = [];

  let tombstones: SessionTombstones | undefined;
  try {
    tombstones = await readSessionTombstones(root);
  } catch (error) {
    // A ledger open would refuse the store for is reported, never treated as empty.
    storeErrors.push(messageOf(error));
  }

  let projects: string[];
  try {
    projects = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return { root, compression: options.compression, journals: [], storeErrors: [] };
    }
    throw new SessionStoreInspectionError(
      root,
      `cannot read session store "${root}": ${messageOf(error)}`,
      { cause: error },
    );
  }

  for (const project of projects) {
    const projectPath = join(root, project);
    let children;
    try {
      children = (await readdir(projectPath, { withFileTypes: true })).sort((left, right) =>
        left.name.localeCompare(right.name),
      );
    } catch (error) {
      storeErrors.push(`cannot read "${projectPath}": ${messageOf(error)}`);
      continue;
    }
    for (const child of children) {
      const directory = join(projectPath, child.name);
      if (child.isFile() && (child.name.endsWith(".jsonl") || child.name.endsWith(".jsonl.zstd"))) {
        storeErrors.push(
          new UnsupportedSessionLayoutError(
            `unsupported flat-file session layout at "${directory}"; sessions must live in a project/session directory`,
          ).message,
        );
        continue;
      }
      if (!child.isDirectory()) continue;
      const probe = await probeJournalDirectory(directory, options.compression, root);
      if (probe.kind === "none") continue;
      if (probe.kind === "mixed") {
        storeErrors.push(new MixedSessionEncodingError(probe.message).message);
        continue;
      }
      const { inspection, parsed } = await readJournalContents(probe.file, options.compression);
      const base = tombstoned(inspection, child.name, tombstones) ?? inspection;
      if (probe.kind === "unsupported") {
        // The generation probe refuses before the bytes are read. The records still describe
        // what is there, so they are reported; the verdict and the kind are the refusal.
        journals.push(
          base.verdict === "tombstoned"
            ? base
            : {
                ...base,
                verdict: "unsupported",
                kind: "unsupported",
                failure: { record: 0, offset: 0, message: probe.message },
              },
        );
        continue;
      }
      journals.push(base);
      if (base.verdict === "served" || base.verdict === "torn-tail") {
        replayable.push({ inspection: base, parsed });
      }
    }
  }

  const ids = new Map<string, string>();
  const conversations = new Map<string, string>();
  for (const { inspection } of replayable) {
    const id = inspection.header?.id;
    if (id !== undefined && !ids.has(id)) ids.set(id, inspection.file);
    else if (id !== undefined) {
      storeErrors.push(
        new SessionJournalCorruptionError(`duplicate session id "${id}" in store`).message,
      );
    }
    const conversation = inspection.header?.conversation;
    if (conversation !== undefined && !conversations.has(conversation)) {
      conversations.set(conversation, inspection.file);
    } else if (conversation !== undefined) {
      storeErrors.push(
        new SessionJournalCorruptionError(`duplicate conversation "${conversation}" in store`)
          .message,
      );
    }
  }

  const commits: { readonly seq: number; readonly file: string }[] = [];
  for (const { inspection, parsed } of replayable) {
    for (const record of parsed) {
      if (record.type === "commit") commits.push({ seq: record.seq, file: inspection.file });
    }
  }
  commits.sort((left, right) => left.seq - right.seq);
  let previous = 0;
  for (const commit of commits) {
    if (commit.seq <= previous) {
      storeErrors.push(
        new SessionJournalCorruptionError(
          `duplicate or non-increasing commit seq ${commit.seq} in session store`,
        ).message,
      );
      break;
    }
    previous = commit.seq;
  }

  return { root, compression: options.compression, journals, storeErrors };
}

/** The journal a tombstone names, as a purge the next open completes; never a refusal. */
function tombstoned(
  inspection: JournalInspection,
  directoryName: string,
  tombstones: SessionTombstones | undefined,
): JournalInspection | undefined {
  if (tombstones === undefined) return undefined;
  const decoded = decodeSegment(directoryName);
  const named =
    (decoded !== undefined && tombstones.sessionIds.has(decoded)) ||
    (inspection.header?.id !== undefined && tombstones.sessionIds.has(inspection.header.id)) ||
    (inspection.header?.conversation !== undefined &&
      tombstones.conversationIds.has(inspection.header.conversation));
  if (!named) return undefined;
  return {
    sessionId: inspection.sessionId,
    file: inspection.file,
    directory: inspection.directory,
    verdict: "tombstoned",
    ...(inspection.header === undefined ? {} : { header: inspection.header }),
    entries: inspection.entries,
    records: inspection.records,
    lastGoodOffset: inspection.lastGoodOffset,
    fileSize: inspection.fileSize,
    ...(inspection.tornTail === undefined ? {} : { tornTail: inspection.tornTail }),
  };
}

/** The strict header record's facts, when the first parsed record is one. */
function headerFactsOfRecord(record: JournalRecord | undefined): JournalHeaderFacts | undefined {
  if (record === undefined || record.type === "commit") return undefined;
  return {
    id: record.id,
    conversation: record.conversation,
    createdAt: record.createdAt,
    ...(record.cwd === undefined ? {} : { cwd: record.cwd }),
  };
}

/**
 * Append the non-empty lines of the plain journal's complete prefix, each with its own byte
 * offset (the byte count of everything before it).
 */
function appendLines(
  target: { text: string; offset: number }[],
  text: string,
  offset: number,
): void {
  let byteOffset = offset;
  for (const line of text.split("\n")) {
    if (line.trim().length > 0) target.push({ text: line, offset: byteOffset });
    byteOffset += Buffer.byteLength(line) + 1;
  }
}

/**
 * Append the non-empty lines of the decoded frame concatenation. The store concatenates the
 * decoded frames before splitting, so a frame whose payload does not end in a newline merges
 * with the next one; splitting per frame would invent a record boundary the store never sees.
 * Each line reports the start of the frame it begins in, which is the physical unit.
 */
function appendChunks(
  target: { text: string; offset: number }[],
  chunks: readonly { text: string; offset: number }[],
): void {
  let combined = "";
  const starts: { at: number; offset: number }[] = [];
  for (const chunk of chunks) {
    starts.push({ at: combined.length, offset: chunk.offset });
    combined += chunk.text;
  }
  let boundary = 0;
  let cursor = 0;
  for (const line of combined.split("\n")) {
    while (boundary + 1 < starts.length && starts[boundary + 1]!.at <= cursor) boundary += 1;
    if (line.trim().length > 0) target.push({ text: line, offset: starts[boundary]?.offset ?? 0 });
    cursor += line.length + 1;
  }
}

function textOf(lines: readonly { text: string }[]): string {
  return lines.map((line) => line.text).join("\n");
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === code
  );
}
