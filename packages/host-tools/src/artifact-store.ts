import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, realpath, rmdir, unlink } from "node:fs/promises";
import type { Stats } from "node:fs";
import { join, resolve, sep } from "node:path";
import {
  ARTIFACT_ID_PATTERN,
  ARTIFACT_READ_MAX_BYTES,
  ARTIFACT_SEARCH_DEFAULT_MATCHES,
  ARTIFACT_SEARCH_MAX_LINE_BYTES,
  ARTIFACT_SEARCH_MAX_MATCHES,
} from "./constants.js";
import { byteLength, byteWindow } from "./retention.js";

/**
 * The host-local artifact store, ported from the reference's
 * `packages/fs/artifacts/src/store.ts`. One directory per session under the
 * caller's root; artifacts are opaque sixteen-hex names; the filesystem path
 * never leaves the store and no route serves one.
 *
 * A session directory is a storage **namespace, not a boundary**: a fork inherits its
 * parent's seeded log, so an omission marker in a child's transcript names an artifact
 * its parent wrote. A lookup therefore tries the caller's directory first and then one
 * bounded, exact-name sweep over the root's session directories. The provenance sidecar
 * records the writer's session id, and it is still trusted only when its byte count and
 * digest match the content beside it.
 */

/** The caller-visible handle. No filesystem path, ever. */
export interface ArtifactRef {
  readonly artifactId: string;
  readonly bytes: number;
  readonly sha256: string;
}

interface ArtifactProvenance {
  readonly toolName: string;
  readonly callId?: string;
  /**
   * The session that wrote the artifact. Absent on a sidecar written before this field
   * existed, so a lookup must never require it; it names the owner, it does not gate access.
   */
  readonly sessionId?: string;
  readonly bytes: number;
  readonly sha256: string;
}

interface ArtifactDescription {
  readonly artifactId: string;
  readonly bytes: number;
  readonly provenance: ArtifactProvenance | null;
}

/** One byte window of an artifact, as `read_tool_output` reports it. */
interface ArtifactWindow {
  readonly content: string;
  readonly bytes: number;
  readonly totalBytes: number;
  readonly truncated: boolean;
  readonly startBytes: number;
  readonly endBytes: number;
}

interface SaveArtifactInput {
  readonly sessionId: string;
  readonly toolName: string;
  readonly callId: string;
  readonly content: string;
}

interface ReadArtifactInput {
  readonly sessionId: string;
  readonly artifactId: string;
  readonly offsetBytes?: number;
  readonly limitBytes?: number;
}

/** One matching line of an artifact search: its 1-based line number and byte offset. */
interface ArtifactSearchMatch {
  readonly line: number;
  readonly startBytes: number;
  /** The line's text from its start, clipped to the search line bound. */
  readonly text: string;
  /** True when the line continues past `text`. */
  readonly clipped?: true;
}

/** One bounded literal search over an artifact; no path is ever part of it. */
interface ArtifactSearch {
  readonly query: string;
  readonly matches: readonly ArtifactSearchMatch[];
  /** Every matching line, including ones beyond the requested bound. */
  readonly matchCount: number;
  /** True when `matchCount` exceeds the returned `matches`. */
  readonly truncated: boolean;
  readonly totalBytes: number;
}

interface SearchArtifactInput {
  readonly sessionId: string;
  readonly artifactId: string;
  readonly query: string;
  readonly maxMatches?: number;
}

export interface ArtifactStore {
  readonly root: string;
  save(input: SaveArtifactInput): Promise<ArtifactRef>;
  read(input: ReadArtifactInput): Promise<ArtifactWindow | null>;
  /**
   * Search every line for a literal; null when the artifact is not found for this session,
   * after the caller-directory miss and the one bounded sweep.
   */
  search(input: SearchArtifactInput): Promise<ArtifactSearch | null>;
  describe(input: { sessionId: string; artifactId: string }): Promise<ArtifactDescription | null>;
}

const PROVENANCE_SUFFIX = ".json";
const PROVENANCE_MAX_BYTES = 4_096;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const SESSION_DIR_PATTERN = /^[a-f0-9]{12}$/;
const ARTIFACT_FILE_PATTERN = /^[a-f0-9]{16}(?:\.json)?$/;
export const DEFAULT_ARTIFACT_RETENTION_DAYS = 30;

/**
 * The ceiling on one fallback artifact lookup's exact-name sweep: at most this many
 * session directories, in sorted-name order, after the caller's own directory missed.
 * The sweep is one level deep and matches the id exactly; past the bound the answer is
 * "not found", never a guess or an unbounded scan. The artifact root keeps one directory
 * per session that ever spilled and retention removes an aged one, so this bounds the
 * work a stale marker can cost.
 */
export const ARTIFACT_LOOKUP_MAX_SESSION_DIRS = 64;

/** One artifact file resolved inside the store: the directory, its path and its lstat. */
interface ResolvedArtifact {
  /** The session directory holding the artifact, as a real path inside the artifact root. */
  readonly sessionReal: string;
  /** The artifact file path. It never leaves this module. */
  readonly path: string;
  /** The file's `lstat` facts: a regular file, never a symlink. */
  readonly info: Stats;
}

export interface ArtifactSweepSummary {
  readonly removedFiles: number;
  readonly removedSessionDirectories: number;
}

interface ArtifactSweepOptions {
  readonly root: string;
  readonly retentionDays?: number;
  readonly now?: number;
  readonly onError?: (error: Error) => void;
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function sweepError(path: string, error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  return new Error(`artifact retention sweep failed for ${path}: ${detail}`);
}

/**
 * Removes aged artifact payloads and provenance sidecars without following
 * symlinks. Errors are reported per path; one unreadable artifact never prevents
 * the host from starting.
 */
export async function sweepArtifactStore(
  options: ArtifactSweepOptions,
): Promise<ArtifactSweepSummary> {
  const retentionDays = options.retentionDays ?? DEFAULT_ARTIFACT_RETENTION_DAYS;
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 0) {
    throw new RangeError("artifact retention days must be a non-negative safe integer");
  }
  if (retentionDays === 0) return { removedFiles: 0, removedSessionDirectories: 0 };

  const now = options.now ?? Date.now();
  if (!Number.isFinite(now)) throw new RangeError("artifact retention clock must be finite");
  const cutoff = now - retentionDays * 24 * 60 * 60 * 1_000;
  const report = options.onError ?? ((error: Error) => console.error("[durable-agents]", error));
  const root = resolve(options.root);
  let rootInfo: Stats;
  try {
    rootInfo = await lstat(root);
  } catch (error) {
    if (isErrno(error, "ENOENT")) return { removedFiles: 0, removedSessionDirectories: 0 };
    report(sweepError(root, error));
    return { removedFiles: 0, removedSessionDirectories: 0 };
  }
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    report(new Error(`artifact retention sweep skipped non-directory root: ${root}`));
    return { removedFiles: 0, removedSessionDirectories: 0 };
  }

  let sessionEntries;
  try {
    sessionEntries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    report(sweepError(root, error));
    return { removedFiles: 0, removedSessionDirectories: 0 };
  }

  let removedFiles = 0;
  let removedSessionDirectories = 0;
  for (const entry of sessionEntries) {
    if (!SESSION_DIR_PATTERN.test(entry.name)) continue;
    const sessionPath = join(root, entry.name);
    let sessionInfo: Stats;
    try {
      sessionInfo = await lstat(sessionPath);
    } catch (error) {
      if (!isErrno(error, "ENOENT")) report(sweepError(sessionPath, error));
      continue;
    }
    if (!sessionInfo.isDirectory() || sessionInfo.isSymbolicLink()) continue;

    let files;
    try {
      files = await readdir(sessionPath, { withFileTypes: true });
    } catch (error) {
      if (!isErrno(error, "ENOENT")) report(sweepError(sessionPath, error));
      continue;
    }
    for (const file of files) {
      if (!ARTIFACT_FILE_PATTERN.test(file.name)) continue;
      const filePath = join(sessionPath, file.name);
      let fileInfo: Stats;
      try {
        fileInfo = await lstat(filePath);
      } catch (error) {
        if (!isErrno(error, "ENOENT")) report(sweepError(filePath, error));
        continue;
      }
      if (!fileInfo.isFile() || fileInfo.isSymbolicLink() || fileInfo.mtimeMs > cutoff) continue;
      try {
        await unlink(filePath);
        removedFiles += 1;
      } catch (error) {
        if (!isErrno(error, "ENOENT")) report(sweepError(filePath, error));
      }
    }

    try {
      await rmdir(sessionPath);
      removedSessionDirectories += 1;
    } catch (error) {
      if (!isErrno(error, "ENOENT") && !isErrno(error, "ENOTEMPTY")) {
        report(sweepError(sessionPath, error));
      }
    }
  }
  return { removedFiles, removedSessionDirectories };
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function sha256Bytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** A session directory name is a digest prefix, so no session id reaches the filesystem raw. */
function sessionDirName(sessionId: string): string {
  return sha256Hex(sessionId).slice(0, 12);
}

function isInside(parent: string, child: string): boolean {
  return child === parent || child.startsWith(parent + sep);
}

function provenanceName(artifactId: string): string {
  return `${artifactId}${PROVENANCE_SUFFIX}`;
}

async function lstatOrNull(target: string): Promise<Stats | null> {
  try {
    return await lstat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function writeUniqueFile(
  sessionDir: string,
  content: string,
): Promise<{ artifactId: string; bytes: number }> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const artifactId = randomBytes(8).toString("hex");
    try {
      const handle = await open(join(sessionDir, artifactId), "wx", 0o600);
      try {
        await handle.writeFile(content, "utf8");
      } finally {
        await handle.close();
      }
      return { artifactId, bytes: Buffer.byteLength(content, "utf8") };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new Error("artifacts: could not allocate a unique artifact id");
}

/** Best-effort: a provenance sidecar that fails to write never fails the spill. */
async function writeProvenance(
  sessionDir: string,
  artifactId: string,
  provenance: ArtifactProvenance,
): Promise<void> {
  try {
    const handle = await open(join(sessionDir, provenanceName(artifactId)), "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify(provenance), "utf8");
    } finally {
      await handle.close();
    }
  } catch {
    // The artifact itself is what the model can read; provenance is a nicety.
  }
}

function parseProvenance(raw: string): ArtifactProvenance | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const { toolName, callId, sessionId, bytes, sha256 } = record;
  if (typeof toolName !== "string" || toolName.length === 0) return null;
  if (typeof bytes !== "number" || !Number.isInteger(bytes) || bytes < 0) return null;
  if (typeof sha256 !== "string" || !SHA256_HEX.test(sha256)) return null;
  if (callId !== undefined && typeof callId !== "string") return null;
  // Additive: a sidecar written before `sessionId` existed is still a valid sidecar.
  if (sessionId !== undefined && typeof sessionId !== "string") return null;
  return {
    toolName,
    ...(typeof callId === "string" && callId.length > 0 ? { callId } : {}),
    ...(typeof sessionId === "string" && sessionId.length > 0 ? { sessionId } : {}),
    bytes,
    sha256,
  };
}

/**
 * A provenance record is trusted only when its byte count **and** digest match the
 * content beside it, so a stale sidecar can never misattribute an artifact.
 */
async function readProvenance(
  sessionReal: string,
  artifactId: string,
  contentBytes: number,
): Promise<ArtifactProvenance | null> {
  const sidecarPath = join(sessionReal, provenanceName(artifactId));
  const sidecar = await lstatOrNull(sidecarPath);
  if (sidecar === null || !sidecar.isFile() || sidecar.size > PROVENANCE_MAX_BYTES) return null;
  let raw: string;
  try {
    raw = await readFile(sidecarPath, "utf8");
  } catch {
    return null;
  }
  const provenance = parseProvenance(raw);
  if (provenance === null || provenance.bytes !== contentBytes) return null;
  try {
    const bytes = await readFile(join(sessionReal, artifactId));
    return sha256Bytes(bytes) === provenance.sha256 ? provenance : null;
  } catch {
    return null;
  }
}

/**
 * Search one artifact text line by line for a literal. Line numbers are 1-based and
 * byte offsets are the line start's UTF-8 offset; a line over the search bound is
 * clipped and flags itself. Counting continues past the returned bound, so the caller
 * learns whether more matches exist.
 */
function searchText(
  text: string,
  query: string,
  maxMatches: number,
): Omit<ArtifactSearch, "query" | "totalBytes"> {
  const matches: ArtifactSearchMatch[] = [];
  let matchCount = 0;
  let lineNumber = 1;
  let lineStart = 0;
  let lineStartBytes = 0;
  for (;;) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? text.length : newline;
    const line = text.slice(lineStart, lineEnd);
    if (line.includes(query)) {
      matchCount += 1;
      if (matches.length < maxMatches) {
        const window = byteWindow(line, 0, ARTIFACT_SEARCH_MAX_LINE_BYTES);
        matches.push({
          line: lineNumber,
          startBytes: lineStartBytes,
          text: window.content,
          ...(window.endBytes < byteLength(line) ? { clipped: true as const } : {}),
        });
      }
    }
    if (newline === -1) break;
    lineStartBytes += byteLength(line) + 1;
    lineStart = newline + 1;
    lineNumber += 1;
  }
  return { matches, matchCount, truncated: matchCount > matches.length };
}

/**
 * One store over `root`. Every session directory is resolved through the root
 * containment check and every artifact is found by `lstat` as a regular file, so neither a
 * symlinked directory nor a symlinked file can disclose bytes outside the store.
 */
export function createArtifactStore(options: { root: string }): ArtifactStore {
  const root = resolve(options.root);
  let rootRealPromise: Promise<string> | null = null;

  function ensureRootReal(): Promise<string> {
    rootRealPromise ??= (async () => {
      await mkdir(root, { recursive: true, mode: 0o700 });
      return realpath(root);
    })();
    return rootRealPromise;
  }

  async function sessionDirReal(sessionId: string): Promise<string | null> {
    const rootReal = await ensureRootReal();
    try {
      const sessionReal = await realpath(join(root, sessionDirName(sessionId)));
      return isInside(rootReal, sessionReal) ? sessionReal : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  /** The exact artifact file in one session directory, or null for absent, special or symlink. */
  async function artifactIn(
    sessionReal: string,
    artifactId: string,
  ): Promise<ResolvedArtifact | null> {
    const path = join(sessionReal, artifactId);
    const info = await lstatOrNull(path);
    // `lstat` does not follow the final link, and `isFile()` is already false for one;
    // the explicit check records the rule that a planted symlink never resolves an id.
    if (info === null || !info.isFile() || info.isSymbolicLink()) return null;
    return { sessionReal, path, info };
  }

  /**
   * The bounded fallback: one level below the root, only directory names with the session
   * digest shape, sorted so the bound is deterministic, at most
   * {@link ARTIFACT_LOOKUP_MAX_SESSION_DIRS} of them. A symlinked, unreadable or escaping
   * directory is a miss; past the bound the answer stays null rather than growing the scan.
   */
  async function sweepForArtifact(artifactId: string): Promise<ResolvedArtifact | null> {
    const rootReal = await ensureRootReal();
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const names = entries
      .filter((entry) => SESSION_DIR_PATTERN.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .slice(0, ARTIFACT_LOOKUP_MAX_SESSION_DIRS);
    for (const name of names) {
      const candidate = join(root, name);
      try {
        const info = await lstat(candidate);
        // One level only, and a symlinked directory is never followed.
        if (!info.isDirectory() || info.isSymbolicLink()) continue;
        const sessionReal = await realpath(candidate);
        if (!isInside(rootReal, sessionReal)) continue;
        const found = await artifactIn(sessionReal, artifactId);
        if (found !== null) return found;
      } catch {
        // One unreadable candidate is a miss; another session may still hold the artifact.
        continue;
      }
    }
    return null;
  }

  /** Caller directory first, then the one shared bounded sweep. The path stays inside the store. */
  async function resolveArtifact(
    sessionId: string,
    artifactId: string,
  ): Promise<ResolvedArtifact | null> {
    if (!ARTIFACT_ID_PATTERN.test(artifactId)) return null;
    const callerReal = await sessionDirReal(sessionId);
    if (callerReal !== null) {
      const found = await artifactIn(callerReal, artifactId);
      if (found !== null) return found;
    }
    return sweepForArtifact(artifactId);
  }

  return {
    root,

    async save(input: SaveArtifactInput): Promise<ArtifactRef> {
      await ensureRootReal();
      const sessionDir = join(root, sessionDirName(input.sessionId));
      await mkdir(sessionDir, { recursive: true, mode: 0o700 });
      const rootReal = await ensureRootReal();
      const sessionReal = await realpath(sessionDir);
      if (!isInside(rootReal, sessionReal)) {
        throw new Error("artifacts: session directory escapes the artifact root");
      }
      const { artifactId, bytes } = await writeUniqueFile(sessionDir, input.content);
      const sha256 = sha256Hex(input.content);
      await writeProvenance(sessionDir, artifactId, {
        toolName: input.toolName,
        ...(input.callId.length > 0 ? { callId: input.callId } : {}),
        sessionId: input.sessionId,
        bytes,
        sha256,
      });
      return { artifactId, bytes, sha256 };
    },

    async read(input: ReadArtifactInput): Promise<ArtifactWindow | null> {
      const resolved = await resolveArtifact(input.sessionId, input.artifactId);
      if (resolved === null) return null;
      const buffer = await readFile(resolved.path);
      const offsetBytes = Math.max(0, Math.floor(input.offsetBytes ?? 0));
      const limitBytes = Math.min(
        ARTIFACT_READ_MAX_BYTES,
        Math.max(1, Math.floor(input.limitBytes ?? ARTIFACT_READ_MAX_BYTES)),
      );
      const window = byteWindow(buffer.toString("utf8"), offsetBytes, limitBytes);
      return {
        content: window.content,
        bytes: window.endBytes - window.startBytes,
        totalBytes: buffer.length,
        truncated: window.endBytes < buffer.length,
        startBytes: window.startBytes,
        endBytes: window.endBytes,
      };
    },

    async search(input: SearchArtifactInput): Promise<ArtifactSearch | null> {
      if (typeof input.query !== "string" || input.query.length === 0) {
        throw new RangeError("artifacts: search query must be a non-empty string");
      }
      const maxMatches = input.maxMatches ?? ARTIFACT_SEARCH_DEFAULT_MATCHES;
      if (
        !Number.isSafeInteger(maxMatches) ||
        maxMatches < 1 ||
        maxMatches > ARTIFACT_SEARCH_MAX_MATCHES
      ) {
        throw new RangeError(
          `artifacts: maxMatches must be an integer from 1 through ${String(ARTIFACT_SEARCH_MAX_MATCHES)}`,
        );
      }
      const resolved = await resolveArtifact(input.sessionId, input.artifactId);
      if (resolved === null) return null;
      const buffer = await readFile(resolved.path);
      return {
        query: input.query,
        ...searchText(buffer.toString("utf8"), input.query, maxMatches),
        totalBytes: buffer.length,
      };
    },

    async describe(input: {
      sessionId: string;
      artifactId: string;
    }): Promise<ArtifactDescription | null> {
      const resolved = await resolveArtifact(input.sessionId, input.artifactId);
      if (resolved === null) return null;
      const bytes = resolved.info.size;
      return {
        artifactId: input.artifactId,
        bytes,
        provenance: await readProvenance(resolved.sessionReal, input.artifactId, bytes),
      };
    },
  };
}
