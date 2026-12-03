/**
 * Host-workspace discovery for `@file` completion. The index contains paths only:
 * selected values remain ordinary prompt text and file contents stay behind the
 * model-facing `read` tool.
 *
 * Ported from the reference's `packages/context/file-reference-local/src/search.ts`
 * The bounded indexed traversal, the directory-scoped live
 * listing, the ranking and tie-breaks, the excluded-directory list, the hidden
 * dot-name rule, the stale-while-rebuild invalidation and the caller-scoped
 * cancellation are its behaviour, not this host's invention. Cordis plumbing is
 * replaced by a plain class the host's session registry owns.
 *
 * Two host rules are added on top of the port, both taken from this repo's
 * `packages/host-workspace/src/tree.ts`: every directory-scoped query resolves and
 * checks containment before it reads, and a configured `denyInside` directory (the
 * host's data directory) is neither indexed nor listed. A refused or unreadable path
 * answers no candidates instead of surfacing a raw filesystem error to the wire.
 *
 * @module @durable-agents/host-file-references/search
 */

import { lstat, readdir } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import {
  DEFAULT_FILE_REFERENCE_SETTINGS,
  type FileReferenceCandidate,
  type FileReferenceSettings,
} from "@durable-agents/contracts";

/**
 * Resolved limits and exclusions for one workspace index. The bounds are
 * `settings.fileReferences` (`FileReferenceSettings`): the shipped numbers live in
 * `@durable-agents/contracts` so the settings document and this index cannot drift.
 * The data-directory denial is the host's, supplied by the cache's factory.
 */
export interface FileSearchConfig extends FileReferenceSettings {
  /** A directory whose canonical path is never indexed or listed (the host data dir). */
  readonly denyInside?: string;
}

/** The optional overrides the host's factory fills with the shipped defaults. */
export interface FileSearchOptions extends Partial<FileReferenceSettings> {
  readonly denyInside?: string;
}

interface IndexedPath extends FileReferenceCandidate {}

interface RankedPath {
  candidate: FileReferenceCandidate;
  score: number;
}

interface IndexGeneration {
  controller: AbortController;
  promise: Promise<IndexedPath[]>;
}

/** A completed traversal and the invalidation counter it observed at its start. */
interface SettledIndex {
  entries: IndexedPath[];
  startedAt: number;
}

/** One workspace index with the reference's defaults and the host's data-dir denial. */
export function createWorkspaceFileSearch(
  root: string,
  options: FileSearchOptions = {},
): WorkspaceFileSearch {
  return new WorkspaceFileSearch(root, {
    maxResults: options.maxResults ?? DEFAULT_FILE_REFERENCE_SETTINGS.maxResults,
    maxEntries: options.maxEntries ?? DEFAULT_FILE_REFERENCE_SETTINGS.maxEntries,
    excludedDirectories:
      options.excludedDirectories ?? DEFAULT_FILE_REFERENCE_SETTINGS.excludedDirectories,
    ...(options.denyInside === undefined ? {} : { denyInside: options.denyInside }),
  });
}

/**
 * Cancellable, reusable fuzzy index rooted at one agent working directory.
 * Directory-scoped queries list live state; bare fuzzy queries share one bounded
 * traversal. Only the first query of a workspace waits for that traversal — an
 * invalidated index keeps answering while its replacement builds behind the caret.
 */
export class WorkspaceFileSearch {
  private readonly root: string;
  private readonly denied: string | undefined;
  private readonly maxResults: number;
  private readonly maxEntries: number;
  private readonly excludedDirectories: ReadonlySet<string>;
  private settled: SettledIndex | undefined;
  private generation: IndexGeneration | undefined;
  /** Monotonic invalidation counter; a settled index below it is stale. */
  private invalidations = 0;
  private disposed = false;

  constructor(root: string, config: FileSearchConfig) {
    if (!Number.isSafeInteger(config.maxResults) || config.maxResults <= 0) {
      throw new Error("file search maxResults must be a positive safe integer");
    }
    if (!Number.isSafeInteger(config.maxEntries) || config.maxEntries <= 0) {
      throw new Error("file search maxEntries must be a positive safe integer");
    }
    if (
      config.excludedDirectories.some(
        (name) => name.length === 0 || name.includes("/") || name.includes("\\"),
      )
    ) {
      throw new Error(
        "file search excludedDirectories entries must be non-empty directory basenames",
      );
    }
    // The root is compared canonically so a symlinked temp directory or checkout does
    // not read as a different workspace; the denied root likewise.
    this.root = canonicalBestEffort(root);
    this.denied =
      config.denyInside === undefined ? undefined : canonicalBestEffort(config.denyInside);
    this.maxResults = config.maxResults;
    this.maxEntries = config.maxEntries;
    this.excludedDirectories = new Set(config.excludedDirectories);
  }

  /**
   * Return ranked path candidates for the current token.
   * @param rawQuery - path text following `@` or `@"`.
   * @param signal - cancels this caller's wait without killing an index shared by a
   * newer query.
   * @returns at most `maxResults` deterministic candidates; a path outside the root,
   * inside the denied directory, or unreadable answers no candidates.
   */
  async list(
    rawQuery: string,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<FileReferenceCandidate[]> {
    signal.throwIfAborted();
    if (this.disposed) return [];
    // A workspace that is itself inside the host's data directory is never advertised,
    // the same rule the tree applies rather than trusting the binding alone.
    if (this.denied !== undefined && isInsideRoot(this.denied, this.root)) return [];
    const query = rawQuery.replaceAll("\\", "/");
    const slash = query.lastIndexOf("/");
    if (query === "" || slash >= 0) {
      const directory = slash < 0 ? "" : query.slice(0, slash + 1);
      const fragment = slash < 0 ? "" : query.slice(slash + 1);
      return this.listDirectory(directory, fragment, signal);
    }
    let indexed: readonly IndexedPath[];
    try {
      indexed = await this.indexFor(signal);
    } catch (error) {
      // The caller's own cancellation is not an advisory miss. Anything else — an
      // unreadable root, a walked-away mount — answers no candidates: autocomplete is
      // advisory and the wire never carries a raw filesystem error.
      if (signal.aborted) throw error;
      return [];
    }
    return rankCandidates(
      indexed.filter((candidate) => visibleForGlobalQuery(candidate.path, query)),
      query,
      this.maxResults,
    );
  }

  /**
   * Mark the index stale so a later bare query observes a fresh tree.
   *
   * The stale entries are kept and keep answering: a rebuild costs one traversal of
   * the whole workspace, and putting that in front of the caret is what a caller
   * invalidating on every tool result would otherwise pay.
   */
  invalidate(): void {
    this.invalidations += 1;
  }

  /** Abort traversal and make later queries return no candidates. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation?.controller.abort(new Error("file search index disposed"));
    this.generation = undefined;
    this.settled = undefined;
  }

  /**
   * The entries a bare fuzzy query ranks. Only the first query of a workspace waits
   * for a traversal; afterwards a stale index answers immediately and its replacement
   * builds in the background.
   * @param signal - cancels this caller's wait without killing a shared traversal.
   * @returns indexed paths, at most one invalidation behind the tree.
   */
  private async indexFor(signal: AbortSignal): Promise<readonly IndexedPath[]> {
    const settled = this.settled;
    if (settled === undefined) return waitForPromise(this.ensureIndex(), signal);
    if (settled.startedAt < this.invalidations) {
      void this.ensureIndex().catch(() => {
        // A background refresh failure is not this caller's error: the stale entries
        // still answer and `settled.startedAt` stays behind, so the next bare query
        // starts a fresh attempt.
      });
    }
    return settled.entries;
  }

  private ensureIndex(): Promise<IndexedPath[]> {
    if (this.generation !== undefined) return this.generation.promise;
    const controller = new AbortController();
    const startedAt = this.invalidations;
    const generation = {
      controller,
      promise: Promise.resolve([] as IndexedPath[]),
    } satisfies IndexGeneration;
    generation.promise = this.scanWorkspace(controller.signal).then(
      (entries) => {
        // Disposal aborts this traversal, so it reaches the rejection handler instead;
        // the guard only covers a scan that finished its last directory in the instant
        // before the abort landed, and must not hand a disposed index its entries back.
        if (this.disposed) return entries;
        this.generation = undefined;
        this.settled = { entries, startedAt };
        return entries;
      },
      (error: unknown) => {
        // dispose clears `generation` synchronously; this only protects an unexpected
        // scan failure and leaves the last good `settled` entries answering.
        if (this.generation === generation) this.generation = undefined;
        throw error;
      },
    );
    this.generation = generation;
    return generation.promise;
  }

  private async scanWorkspace(signal: AbortSignal): Promise<IndexedPath[]> {
    const indexed: IndexedPath[] = [];
    const directories: { absolute: string; relative: string }[] = [
      { absolute: this.root, relative: "" },
    ];
    for (
      let cursor = 0;
      cursor < directories.length && indexed.length < this.maxEntries;
      cursor += 1
    ) {
      signal.throwIfAborted();
      const directory = directories[cursor];
      if (directory === undefined) throw new Error("file search selected a missing directory");
      // The root is not a subtree: an unreadable branch costs its own candidates, but
      // an unreadable root means the traversal learned nothing. Letting that settle
      // would publish an empty index over entries that are still good and leave no
      // invalidation to retry from.
      const entries =
        cursor === 0
          ? await readWorkspaceRoot(directory.absolute, signal)
          : await readDirectory(directory.absolute, signal);
      for (const entry of entries) {
        signal.throwIfAborted();
        const path = directory.relative === "" ? entry.name : `${directory.relative}/${entry.name}`;
        if (entry.isDirectory()) {
          if (this.excludedDirectories.has(entry.name)) continue;
          const absolute = join(directory.absolute, entry.name);
          // The host's data directory is not a subtree to offer either. Every walked
          // component is a real directory (symlinks are skipped), so the joined path is
          // canonical and a plain containment test is the tree's own rule.
          if (this.denied !== undefined && isInsideRoot(this.denied, absolute)) continue;
          indexed.push({ path, kind: "directory" });
          directories.push({ absolute, relative: path });
        } else if (entry.isFile()) {
          indexed.push({ path, kind: "file" });
        }
        if (indexed.length >= this.maxEntries) break;
      }
    }
    return indexed;
  }

  private async listDirectory(
    displayDirectory: string,
    fragment: string,
    signal: AbortSignal,
  ): Promise<FileReferenceCandidate[]> {
    if (displayDirectory.split("/").some((segment) => this.excludedDirectories.has(segment))) {
      return [];
    }
    const absolute = await resolveDisplayDirectory(this.root, displayDirectory, signal);
    if (absolute === undefined) return [];
    if (this.denied !== undefined && isInsideRoot(this.denied, absolute)) return [];
    const entries = await readDirectory(absolute, signal);
    const candidates: FileReferenceCandidate[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith(".") && !fragment.startsWith(".")) continue;
      if (entry.isDirectory()) {
        if (this.excludedDirectories.has(entry.name)) continue;
        const child = join(absolute, entry.name);
        if (this.denied !== undefined && isInsideRoot(this.denied, child)) continue;
        candidates.push({ path: `${displayDirectory}${entry.name}`, kind: "directory" });
      } else if (entry.isFile()) {
        candidates.push({ path: `${displayDirectory}${entry.name}`, kind: "file" });
      }
    }
    return rankCandidates(candidates, fragment, this.maxResults);
  }
}

/** The canonical form of a path, or its resolved form when it does not exist yet. */
function canonicalBestEffort(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch {
    return absolute;
  }
}

/** Whether `candidate` is `root` or nested under it, by resolved-path comparison. */
function isInsideRoot(root: string, candidate: string): boolean {
  const nested = relative(root, candidate);
  return (
    nested === "" || (!isAbsolute(nested) && nested !== ".." && !nested.startsWith(`..${sep}`))
  );
}

/**
 * Resolve one directory-scoped query against the root. A path that resolves outside
 * the root, or whose every segment is not a real directory (a symlink refuses the
 * whole query), answers no directory.
 */
async function resolveDisplayDirectory(
  root: string,
  displayDirectory: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  const absolute = resolve(root, displayDirectory === "" ? "." : displayDirectory);
  const fromRoot = relative(root, absolute);
  if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`)) return undefined;
  if (isAbsolute(fromRoot)) return undefined;
  let current = root;
  for (const segment of fromRoot.split(sep).filter(Boolean)) {
    signal.throwIfAborted();
    current = join(current, segment);
    try {
      const status = await lstat(current);
      signal.throwIfAborted();
      if (status.isSymbolicLink() || !status.isDirectory()) return undefined;
    } catch {
      // A missing or unreadable segment refuses the directory query; the caller reads
      // no candidates and the wire never sees a filesystem error.
      signal.throwIfAborted();
      return undefined;
    }
  }
  return absolute;
}

async function readWorkspaceRoot(absolute: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const entries = await readdir(absolute, { withFileTypes: true });
  signal.throwIfAborted();
  return entries.sort((left, right) => compareText(left.name, right.name));
}

async function readDirectory(absolute: string, signal: AbortSignal) {
  signal.throwIfAborted();
  try {
    const entries = await readdir(absolute, { withFileTypes: true });
    signal.throwIfAborted();
    return entries.sort((left, right) => compareText(left.name, right.name));
  } catch {
    signal.throwIfAborted();
    // An unreadable/missing subtree contributes no candidates; other readable branches
    // remain useful and autocomplete is advisory.
    return [];
  }
}

function visibleForGlobalQuery(path: string, query: string): boolean {
  if (query.startsWith(".") || query.includes("/.")) return true;
  return !path.split("/").some((segment) => segment.startsWith("."));
}

function rankCandidates(
  candidates: readonly FileReferenceCandidate[],
  query: string,
  limit: number,
): FileReferenceCandidate[] {
  const ranked: RankedPath[] = [];
  for (const candidate of candidates) {
    const score = scoreCandidate(candidate, query);
    if (score !== undefined) ranked.push({ candidate, score });
  }
  ranked.sort(
    (left, right) =>
      right.score - left.score ||
      kindRank(left.candidate.kind) - kindRank(right.candidate.kind) ||
      (query === "" ? 0 : left.candidate.path.length - right.candidate.path.length) ||
      compareText(left.candidate.path, right.candidate.path),
  );
  return ranked.slice(0, limit).map((entry) => entry.candidate);
}

function scoreCandidate(candidate: FileReferenceCandidate, query: string): number | undefined {
  if (query === "") return 0;
  const path = candidate.path.toLowerCase();
  const name = path.slice(path.lastIndexOf("/") + 1);
  const needle = query.toLowerCase();
  const directoryBonus = candidate.kind === "directory" ? 25 : 0;
  if (name === needle) return 1_000 + directoryBonus;
  if (name.startsWith(needle)) return 900 + directoryBonus;
  if (name.includes(needle)) return 700 + directoryBonus;
  if (path.includes(needle)) return 500 + directoryBonus;
  const subsequence = subsequenceScore(path, needle);
  return subsequence === undefined ? undefined : 300 + subsequence + directoryBonus;
}

function subsequenceScore(target: string, query: string): number | undefined {
  let targetIndex = 0;
  let gap = 0;
  for (const character of query) {
    const found = target.indexOf(character, targetIndex);
    if (found < 0) return undefined;
    gap += found - targetIndex;
    targetIndex = found + 1;
  }
  return Math.max(0, 100 - gap);
}

function kindRank(kind: FileReferenceCandidate["kind"]): number {
  return kind === "directory" ? 0 : 1;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function waitForPromise<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(errorReason(signal.reason, "file search aborted"));
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const onAbort = (): void => {
      rejectPromise(errorReason(signal.reason, "file search aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolvePromise(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        rejectPromise(errorReason(error, "file search index failed"));
      },
    );
  });
}

function errorReason(reason: unknown, fallback: string): Error {
  return reason instanceof Error ? reason : new Error(fallback, { cause: reason });
}
