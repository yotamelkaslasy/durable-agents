/**
 * The replay-engine port and its diagnostics vocabulary.
 *
 * The journal store owns authority; an engine is the derived state authoritative commits are staged
 * into and read from. P1 ships the port, the pinned memory adapter and the bounded cache events that
 * the later phases attach a SQLite checkpoint to (docs/designs/2026-11-19-startup-replay.md). No
 * cache path exists yet: `MemoryReplayEngine` is the only adapter, and the journal store still opens
 * exactly as before.
 */
import { MemoryStorage } from "@earendil-works/pi-durable";
import type { Seq, Storage, StorageWrite } from "@earendil-works/pi-durable";

/** The invocation context every pinned Storage call takes, derived from the seam, never chord directly. */
export type ReplayContext = Parameters<Storage["commit"]>[2];

/** Every read an engine serves. Commits, identity minting and close stay with the journal store. */
export type ReadPort = Omit<Storage, "commit" | "mintId" | "close">;

/** One staged batch: applied with its receipt, or deterministically refused and left unapplied. */
export type StageResult =
  | { readonly kind: "accepted"; readonly seq: Seq; readonly writes: readonly StorageWrite[] }
  | { readonly kind: "refused"; readonly error: unknown };

/** The state seam one store serves; a replacement drains and closes the previous engine once. */
export interface ReplayEngine {
  readonly kind: "memory" | "sqlite";
  readonly read: ReadPort;
  stage(seq: Seq, detachedWrites: readonly StorageWrite[]): Promise<StageResult>;
  close(): Promise<void>;
}

/** One measured cache phase. An absent measurement is absent, never zero. */
export type ReplayPhase = "validation" | "admission" | "reload" | "build" | "compare" | "seal";

/** The stable diagnostic codes for a cache attempt. */
export type CacheCode =
  | "SESSION_CACHE_MISS"
  | "SESSION_CACHE_INVALID"
  | "SESSION_CACHE_INCOMPATIBLE"
  | "SESSION_CACHE_BUILD_FAILED"
  | "SESSION_CACHE_SEAL_FAILED"
  | "SESSION_CACHE_DOWNGRADED";

/** One bounded cause: no recursive causes, no unbounded text. */
export interface CacheCause {
  readonly code: CacheCode;
  readonly file: string;
  readonly field?: string;
  readonly reason: string;
}

/** The serializable facts of one failure; original Error causes stay in process. */
export interface CacheDiagnostic {
  readonly code: CacheCode;
  readonly file: string;
  readonly field?: string;
  readonly reason: string;
  readonly causes: readonly CacheCause[];
  readonly omittedCauses: number;
}

/** What one cache attempt did at one lifecycle phase. */
export type CacheOutcome =
  | "hit"
  | "miss"
  | "built"
  | "skipped"
  | "downgraded"
  | "sealed"
  | "unsealed";

/** One open, runtime or close summary; a contained report never becomes runtime health. */
export interface CacheEvent {
  readonly phase: "open" | "runtime" | "close";
  readonly outcome: CacheOutcome;
  readonly diagnostic?: CacheDiagnostic;
  readonly phaseMs?: Partial<Record<ReplayPhase, number>>;
}

/** The design bounds on one diagnostic: reasons, causes and paths. */
export const CACHE_REASON_MAX_CHARS = 1024;
export const CACHE_CAUSE_LIMIT = 3;
export const CACHE_PATH_MAX_CHARS = 4096;

/**
 * SQLite primary result codes that mean the cache is operationally unavailable: BUSY, LOCKED,
 * NOMEM, READONLY, IOERR, CORRUPT, FULL, CANTOPEN and NOTADB. Anything else is a defect.
 */
const OPERATIONAL_SQLITE_PRIMARY_CODES: ReadonlySet<number> = new Set([
  5, 6, 7, 8, 10, 11, 13, 14, 26,
]);

/** A recognized cache operational failure: the only engine error that licenses a downgrade. */
export class CacheOperationalError extends Error {
  readonly code = "SESSION_CACHE_OPERATIONAL";
  /** The SQLite primary result code, low eight bits of the driver errcode. */
  readonly sqliteCode: number;

  constructor(sqliteCode: number, operation: string, options: ErrorOptions) {
    super(`${operation} could not use the cache (SQLite code ${String(sqliteCode)})`, options);
    this.name = "CacheOperationalError";
    this.sqliteCode = sqliteCode;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The driver integer errcode from the error or a bounded cause chain; message text is never parsed. */
export function sqliteErrcode(error: unknown): number | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && isRecord(current); depth += 1) {
    const errcode = current["errcode"];
    if (typeof errcode === "number" && Number.isSafeInteger(errcode)) return errcode;
    current = current["cause"];
  }
  return undefined;
}

/** Recognize one cache operational failure; anything else is a defect, not a retryable refusal. */
export function cacheOperationalFailure(
  error: unknown,
  operation: string,
): CacheOperationalError | undefined {
  const errcode = sqliteErrcode(error);
  if (errcode === undefined) return undefined;
  const primary = errcode & 0xff;
  if (!OPERATIONAL_SQLITE_PRIMARY_CODES.has(primary)) return undefined;
  return new CacheOperationalError(primary, operation, { cause: error });
}

/**
 * The pinned in-memory engine: one hidden MemoryStorage, staged through prepareCommit then apply.
 * A refusal is returned with the batch unapplied; an apply failure is a defect and propagates.
 */
export class MemoryReplayEngine implements ReplayEngine {
  readonly kind = "memory";
  readonly read: ReadPort;
  readonly #memory: MemoryStorage;
  readonly #context: ReplayContext;
  #closed = false;

  constructor(context: ReplayContext) {
    this.#context = context;
    this.#memory = new MemoryStorage();
    this.read = this.#memory;
  }

  async stage(seq: Seq, detachedWrites: readonly StorageWrite[]): Promise<StageResult> {
    if (this.#closed) throw new Error("the replay engine is closed");
    let prepared: ReturnType<MemoryStorage["prepareCommit"]>;
    try {
      prepared = this.#memory.prepareCommit(detachedWrites, seq);
    } catch (error) {
      return { kind: "refused", error };
    }
    prepared.apply();
    return { kind: "accepted", seq, writes: prepared.writes };
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await this.#memory.close(this.#context);
  }
}
