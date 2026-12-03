import { join } from "node:path";

/**
 * The session store is a `sessions` root under the data directory, the reference
 * harness's shape: each session is a directory and each project directory groups
 * sessions by the workspace path they were created in.
 *
 * The project key is deliberately lossy and one-way. It is a human-navigable
 * grouping, never an identity: the session header carries the real cwd, and two
 * different workspace strings that normalize alike share one directory.
 */
export const SESSIONS_DIR_NAME = "sessions";

/** Sessions created without a cwd group here; every real key starts with `--`, so it cannot collide. */
export const NO_CWD_PROJECT_KEY = "_no-cwd";

/**
 * The durable hard-delete ledger at the sessions root. A session named here is never
 * served again: a crashed purge is completed at open, and a catalog record another
 * journal still carries never resurrects the header it named.
 */
export const DELETED_SESSIONS_FILE_NAME = "deleted-sessions.json";

/** The ledger's record format. A different value is refused, never guessed. */
export const DELETED_SESSIONS_FORMAT = 1;

/** The journal generation this build writes and reads. A different generation is refused, never guessed. */
export const JOURNAL_GENERATION = 1;

/** Current physical journal file names, per encoding. The format generation is part of the name. */
const JOURNAL_BASENAME = `session.v${JOURNAL_GENERATION}.jsonl`;
export const ZSTD_JOURNAL_FILE_NAME = `${JOURNAL_BASENAME}.zstd`;
export const PLAIN_JOURNAL_FILE_NAME = JOURNAL_BASENAME;

/** Journal container version written in the header and validated on open. */
export const JOURNAL_FORMAT_VERSION = 1;

export type JournalCompression = "zstd" | "none";

/** One parsed journal file name: the generation it belongs to and its encoding. */
export interface JournalFileName {
  readonly generation: number;
  readonly compression: JournalCompression;
  readonly name: string;
}

const JOURNAL_FILE_NAME = /^session\.v(\d+)\.jsonl(\.zstd)?$/;

/**
 * Parse a `session.v<N>.jsonl[.zstd]` directory entry. Anything else (a temp file, a
 * legacy flat log) is not a journal generation and returns undefined. The generation is
 * what lets open refuse a file a newer build wrote instead of silently dropping it.
 */
export function parseJournalFileName(name: string): JournalFileName | undefined {
  const match = JOURNAL_FILE_NAME.exec(name);
  if (match === null) return undefined;
  const generation = Number(match[1]);
  if (!Number.isSafeInteger(generation) || generation < 1) return undefined;
  return {
    generation,
    compression: match[2] === undefined ? "none" : "zstd",
    name,
  };
}

const SAFE_SEGMENT = /^[A-Za-z0-9._-]$/;

function escapeUnit(code: number): string {
  return `~${code.toString(16).toUpperCase().padStart(4, "0")}`;
}

function encodeUnit(character: string): string {
  return SAFE_SEGMENT.test(character) ? character : escapeUnit(character.charCodeAt(0));
}

/**
 * Encode one arbitrary string as a single filesystem-safe path segment.
 * The encoding is injective: every unsafe UTF-16 code unit becomes `~XXXX`,
 * and `~` itself is escaped too, so no two inputs share an output.
 */
export function encodeSegment(raw: string): string {
  if (raw.length === 0) throw new Error("cannot encode an empty path segment");
  if (raw === ".") return "~002E";
  if (raw === "..") return "~002E~002E";
  let encoded = "";
  for (let index = 0; index < raw.length; index += 1) {
    encoded += encodeUnit(raw[index]!);
  }
  return encoded;
}

const ESCAPED_UNIT = /^~([0-9A-F]{4})/;

/**
 * Decode one path segment this filesystem encoding wrote. Returns undefined for a name
 * that is not the canonical encoding — a hand-made directory, a legacy name, or a
 * non-canonical escape — so a caller never invents an identity from an arbitrary name.
 * The store uses this only to name a session whose journal header cannot be read.
 */
export function decodeSegment(encoded: string): string | undefined {
  if (encoded.length === 0) return undefined;
  // The two whole-segment special cases; neither is a usable path segment, but they are
  // the canonical encodings `encodeSegment` writes for them.
  if (encoded === "~002E") return ".";
  if (encoded === "~002E~002E") return "..";
  let decoded = "";
  let index = 0;
  while (index < encoded.length) {
    const escape = ESCAPED_UNIT.exec(encoded.slice(index));
    if (escape !== null) {
      const character = String.fromCharCode(Number.parseInt(escape[1]!, 16));
      // `encodeUnit` escapes only an unsafe character; an escaped safe one is not canonical.
      if (SAFE_SEGMENT.test(character)) return undefined;
      decoded += character;
      index += 5;
      continue;
    }
    const character = encoded[index]!;
    if (!SAFE_SEGMENT.test(character)) return undefined;
    decoded += character;
    index += 1;
  }
  return decoded === "." || decoded === ".." ? undefined : decoded;
}

/**
 * Build the readable project-directory name for one workspace path.
 * Filesystem separators and drive separators collapse to `-`; unsafe code
 * units use the same `~XXXX` escape as a session id; leading dashes are
 * stripped, an empty slug becomes `root`, and the slug is capped so the whole
 * component stays within a filesystem name limit.
 */
export function projectKey(cwd: string): string {
  if (cwd.length === 0) throw new Error("cannot encode an empty project path");
  let readable = "";
  let afterSeparator = false;
  for (let index = 0; index < cwd.length; index += 1) {
    const character = cwd[index]!;
    if (character === "/" || character === "\\" || character === ":") {
      if (!afterSeparator) readable += "-";
      afterSeparator = true;
      continue;
    }
    afterSeparator = false;
    readable += encodeUnit(character);
  }
  const slug = readable.replace(/^-+/, "") || "root";
  return `--${slug.slice(0, 251)}--`;
}

/** The project directory under the sessions root; `undefined` selects the no-cwd bucket. */
export function projectDir(root: string, cwd: string | undefined): string {
  return join(root, cwd === undefined ? NO_CWD_PROJECT_KEY : projectKey(cwd));
}

/** The directory owned by one session, beneath its project directory. */
export function sessionDir(root: string, cwd: string | undefined, id: string): string {
  return join(projectDir(root, cwd), encodeSegment(id));
}

/** The journal filename for one encoding. */
export function journalFileName(compression: JournalCompression): string {
  return compression === "zstd" ? ZSTD_JOURNAL_FILE_NAME : PLAIN_JOURNAL_FILE_NAME;
}

/** The current journal artifact for one session. */
export function journalPath(
  root: string,
  cwd: string | undefined,
  id: string,
  compression: JournalCompression,
): string {
  return join(sessionDir(root, cwd, id), journalFileName(compression));
}
