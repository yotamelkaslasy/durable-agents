/**
 * Owner-scoped persistent-PTY registry. Backends own terminal mechanics; this service
 * owns ids, publication, authorization and awaited cleanup.
 *
 * Port of upstream's `packages/terminal/terminal/src/index.ts`.
 * With these named local adaptations:
 *
 * - The owner is the Session's public id string (decision D2=A), not upstream's exact
 *   `Agent` object. Identity comparison is string equality; owner liveness is the
 *   composition's predicate, so this package knows no agent registry.
 * - No Cordis context: `registerBackend`, `spawn` and the service itself hand back
 *   their own disposers, and the composition root owns the instance lifecycle.
 * - The sandbox-mode fence is one service method, {@link TerminalSessionService.applyModeChange}:
 *   the local mode lives in `settings.json`, so the mode write is asynchronous and the
 *   fence must span it. A spawn attempted inside that window is refused with
 *   `SERVICE_BUSY`; a mode change attempted while any owner has terminal activity is
 *   refused with `MODE_CHANGE_REFUSED`. Upstream can check synchronously in a session-event
 *   dispatch; this is the race-free local equivalent.
 * - upstream's owner-scope cleanup is an `Agent` effect. Here `disposeOwner(owner)` and
 *   `close()` are the explicit lifecycle calls (session end and host close).
 *
 * @module @durable-agents/host-terminal/service
 */

import {
  TerminalBackendCleanupError,
  TerminalError,
  terminalSessionId,
  type TerminalBackend,
  type TerminalBackendSession,
  type TerminalReadRequest,
  type TerminalReadResult,
  type TerminalSendOperation,
  type TerminalSendRequest,
  type TerminalSessionId,
  type TerminalSessionSnapshot,
  type TerminalSignal,
  type TerminalSignalResult,
  type TerminalSpawnRequest,
  type TerminalSpawnResult,
} from "./types.js";

/** Service construction options. */
export interface TerminalSessionServiceOptions {
  /**
   * Whether an owner is still live. Omitted, every owner that was not explicitly
   * disposed is live; the composition supplies the session-lifecycle read when one
   * exists.
   */
  readonly isOwnerLive?: (owner: string) => boolean;
  /** The id prefix for minted session ids; default `pty`. */
  readonly idPrefix?: string;
}

/** Options for {@link TerminalSessionService.applyModeChange}. */
export interface ApplyModeChangeOptions {
  /**
   * Evaluated after the fence is entered and before the write: true when the requested
   * mode equals the live mode, so the write changes nothing and is admitted even while a
   * terminal exists.
   */
  readonly isNoChange?: () => boolean;
}

interface SessionRecord {
  readonly id: TerminalSessionId;
  readonly owner: string;
  readonly name: string | undefined;
  readonly type: string;
  readonly session: TerminalBackendSession;
  active: TerminalSendOperation | undefined;
  closing: Promise<void> | undefined;
}

interface PendingSpawn {
  readonly owner: string;
  readonly controller: AbortController;
  readonly settled: Promise<void>;
  cleanupFailure: { error: unknown } | undefined;
}

interface SpawnReservation {
  readonly signal: AbortSignal;
  release(cleanupFailure: { error: unknown } | undefined): void;
}

/** In-process registry for replaceable PTY backends and exact-owner sessions. */
export class TerminalSessionService {
  private readonly backends = new Map<string, TerminalBackend>();
  private readonly sessions = new Map<TerminalSessionId, SessionRecord>();
  private readonly reservedNames = new Map<string, Set<string>>();
  private readonly pendingSpawns = new Map<string, Set<PendingSpawn>>();
  private readonly disposedOwners = new Set<string>();
  private readonly isOwnerLive: (owner: string) => boolean;
  private readonly idPrefix: string;
  private nextId = 0;
  private disposing = false;
  private disposePromise: Promise<void> | undefined;
  private changingMode = false;

  constructor(options: TerminalSessionServiceOptions = {}) {
    this.isOwnerLive = options.isOwnerLive ?? (() => true);
    this.idPrefix = options.idPrefix ?? "pty";
  }

  /**
   * Register one backend type.
   * @param backend - provider with a non-empty unique type.
   * @returns A disposer that removes exactly this contribution.
   */
  registerBackend(backend: TerminalBackend): () => void {
    if (backend.type.length === 0) {
      throw new TerminalError("a PTY backend type must be non-empty", "DUPLICATE_BACKEND");
    }
    if (this.backends.has(backend.type)) {
      throw new TerminalError(
        `a PTY backend named "${backend.type}" is already registered`,
        "DUPLICATE_BACKEND",
      );
    }
    this.backends.set(backend.type, backend);
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      if (this.backends.get(backend.type) === backend) this.backends.delete(backend.type);
    };
  }

  /**
   * List registered backend types in registration order.
   * @returns A fresh array of backend type names.
   */
  listBackends(): string[] {
    return [...this.backends.keys()];
  }

  /**
   * Create and publish one owner-scoped session after backend setup succeeds.
   * @param owner - the exact owning Session's public id.
   * @param request - backend type plus optional owner-local name and cwd.
   * @param signal - cancellation of unpublished setup.
   * @returns The published identity, metadata, status and MOTD.
   */
  async spawn(
    owner: string,
    request: TerminalSpawnRequest,
    signal?: AbortSignal,
  ): Promise<TerminalSpawnResult> {
    this.assertActive();
    if (this.changingMode) {
      throw new TerminalError(
        "a sandbox mode change is in flight; wait for it to settle before opening a terminal",
        "SERVICE_BUSY",
      );
    }
    signal?.throwIfAborted();
    this.assertOwnerLive(owner);
    const backend = this.backends.get(request.type);
    if (backend === undefined) {
      throw new TerminalError(`no PTY backend registered for "${request.type}"`, "NO_BACKEND");
    }
    if (request.name !== undefined && request.name.length === 0) {
      throw new Error("a PTY session name must be non-empty");
    }
    const releaseName = this.reserveName(owner, request.name);
    const spawnReservation = this.reserveSpawn(owner);
    const backendSignal =
      signal === undefined
        ? spawnReservation.signal
        : AbortSignal.any([signal, spawnReservation.signal]);
    const sessionId = terminalSessionId(`${this.idPrefix}-${++this.nextId}`);
    let session: TerminalBackendSession | undefined;
    let cleanupFailure: { error: unknown } | undefined;
    try {
      session = await backend.spawn({
        sessionId,
        owner,
        type: request.type,
        ...(request.name !== undefined ? { name: request.name } : {}),
        ...(request.cwd !== undefined ? { cwd: request.cwd } : {}),
        signal: backendSignal,
      });
      signal?.throwIfAborted();
      if (this.disposing) {
        throw new TerminalError("the PTY service is disposing", "SERVICE_DISPOSING");
      }
      if (!this.isLiveOwner(owner)) {
        throw new TerminalError("the PTY owner is no longer live", "OWNER_NOT_LIVE");
      }
      const record: SessionRecord = {
        id: sessionId,
        owner,
        name: request.name,
        type: request.type,
        session,
        active: undefined,
        closing: undefined,
      };
      this.sessions.set(sessionId, record);
      return this.snapshot(record, session.motd);
    } catch (error) {
      if (error instanceof TerminalBackendCleanupError) {
        cleanupFailure = { error: error.cleanupError };
      }
      let rollbackFailure: { error: unknown } | undefined;
      if (session !== undefined && !this.sessions.has(sessionId)) {
        try {
          await session.close("PTY spawn rolled back");
        } catch (closeError: unknown) {
          rollbackFailure = { error: closeError };
          cleanupFailure = rollbackFailure;
        }
      }
      let failure: unknown = error;
      try {
        signal?.throwIfAborted();
        spawnReservation.signal.throwIfAborted();
      } catch (cancellation: unknown) {
        failure = cancellation;
      }
      if (rollbackFailure !== undefined && signal?.aborted !== true) {
        throw new AggregateError(
          [failure, rollbackFailure.error],
          "PTY spawn and rollback both failed",
        );
      }
      throw failure;
    } finally {
      spawnReservation.release(cleanupFailure);
      releaseName();
    }
  }

  /**
   * Test whether an exact owner has a published session or an unpublished spawn.
   * @param owner - the exact owner to inspect.
   * @returns True across the entire spawn-to-close interval, with no publication gap.
   */
  hasOwnerActivity(owner: string): boolean {
    if ((this.pendingSpawns.get(owner)?.size ?? 0) > 0) return true;
    for (const record of this.sessions.values()) {
      if (record.owner === owner) return true;
    }
    return false;
  }

  /**
   * Test whether any owner has a published session or an unpublished spawn.
   * @returns True while any terminal activity exists.
   */
  hasActivity(): boolean {
    if (this.sessions.size > 0) return true;
    for (const pending of this.pendingSpawns.values()) {
      if (pending.size > 0) return true;
    }
    return false;
  }

  /**
   * Run one sandbox-mode write under the mode fence. The change and every spawn are
   * serialized: a spawn attempted while the write runs is refused with `SERVICE_BUSY`,
   * so no terminal can be created against the old mode after a new one committed.
   *
   * The change decision is made *inside* the fenced window, from the live setting: the
   * caller may be a queued settings write whose own pre-check is stale relative to an
   * earlier write. `isNoChange` reports that writing the requested value would change
   * nothing, which is the one write admitted while a terminal exists (upstream keeps
   * same-effective-mode writes valid); any actual change still refuses with
   * `MODE_CHANGE_REFUSED` while the owner has activity.
   * @param change - the settings write the composition performs.
   * @param options - the live no-change test, evaluated after the fence is entered.
   * @returns The change's own result.
   */
  async applyModeChange<T>(
    change: () => Promise<T>,
    options: ApplyModeChangeOptions = {},
  ): Promise<T> {
    this.assertActive();
    if (this.changingMode) {
      throw new TerminalError("a sandbox mode change is already in flight", "SERVICE_BUSY");
    }
    const noChange = options.isNoChange?.() === true;
    if (!noChange && this.hasActivity()) {
      throw new TerminalError(
        "cannot change sandbox mode while persistent terminal sessions are open or being created; " +
          "wait for creation to settle and close them first",
        "MODE_CHANGE_REFUSED",
      );
    }
    this.changingMode = true;
    try {
      return await change();
    } finally {
      this.changingMode = false;
    }
  }

  /**
   * Start one exclusive interactive send.
   * @param owner - the exact session owner.
   * @param id - target PTY identity.
   * @param request - explicit text, submit behavior and cancellation.
   * @returns The live operation handle.
   */
  startSend(
    owner: string,
    id: TerminalSessionId,
    request: TerminalSendRequest,
  ): TerminalSendOperation {
    const record = this.expectOwned(owner, id);
    if (record.closing !== undefined) {
      throw new Error(`PTY session ${id} is closing`);
    }
    if (record.active !== undefined) {
      throw new TerminalError(`PTY session ${id} already has an active send`, "SEND_ACTIVE");
    }
    const operation = record.session.startSend(request);
    record.active = operation;
    void operation.done.then(
      () => {
        record.active = undefined;
      },
      () => {
        record.active = undefined;
      },
    );
    return operation;
  }

  /**
   * Read one bounded scrollback page from an owned session.
   * @param owner - the exact session owner.
   * @param id - target PTY identity.
   * @param request - optional newest-relative offset and line count.
   * @returns The bounded retained text and pagination metadata.
   */
  read(
    owner: string,
    id: TerminalSessionId,
    request: TerminalReadRequest = {},
  ): TerminalReadResult {
    return this.expectOwned(owner, id).session.read(request);
  }

  /**
   * Deliver an allowed signal through an owned backend session.
   * @param owner - the exact session owner.
   * @param id - target PTY identity.
   * @param signal - one allowed POSIX signal name.
   * @returns The delivered foreground process-group identity.
   */
  signal(
    owner: string,
    id: TerminalSessionId,
    signal: TerminalSignal,
  ): Promise<TerminalSignalResult> {
    return this.expectOwned(owner, id).session.signal(signal);
  }

  /**
   * Close one owned session and remove it only after quiescent backend cleanup.
   * @param owner - the exact session owner.
   * @param id - target PTY identity.
   * @param reason - diagnostic cleanup reason.
   * @returns True for a newly closed session, false when the same close is in flight.
   */
  async kill(owner: string, id: TerminalSessionId, reason = "model request"): Promise<boolean> {
    const record = this.expectOwned(owner, id);
    if (record.closing !== undefined) {
      await record.closing;
      return false;
    }
    const closing = record.session.close(reason);
    record.closing = closing;
    try {
      await closing;
      this.sessions.delete(id);
      return true;
    } catch (error) {
      record.closing = undefined;
      throw error;
    }
  }

  /**
   * List fresh snapshots for exactly one owner.
   * @param owner - the exact owner whose sessions are visible.
   * @returns Owner-visible snapshots in publication order.
   */
  list(owner: string): TerminalSessionSnapshot[] {
    const snapshots: TerminalSessionSnapshot[] = [];
    for (const record of this.sessions.values()) {
      if (record.owner === owner) snapshots.push(this.snapshot(record));
    }
    return snapshots;
  }

  /**
   * Owner disposal: abort unpublished setup, close every owned session and release the
   * owner's name reservations. Idempotent; a second call awaits nothing new.
   * @param owner - the owner whose terminals end.
   */
  async disposeOwner(owner: string): Promise<void> {
    if (this.disposedOwners.has(owner)) return;
    this.disposedOwners.add(owner);
    try {
      await this.abortAndClose(
        owner,
        new TerminalError("the PTY owner is no longer live", "OWNER_NOT_LIVE"),
        "PTY owner disposed",
      );
    } finally {
      this.reservedNames.delete(owner);
    }
  }

  /**
   * Service disposal: refuse new sessions and sends, abort unpublished setup, close
   * every session and clear every registry. Idempotent.
   * @returns Resolves after every owned process tree reached quiescence, or rejects
   * with the aggregated failures (all cleanup was still attempted).
   */
  close(): Promise<void> {
    if (this.disposePromise !== undefined) return this.disposePromise;
    this.disposing = true;
    this.disposePromise = this.disposeAll();
    return this.disposePromise;
  }

  private assertActive(): void {
    if (this.disposing) {
      throw new TerminalError("the PTY service is disposing", "SERVICE_DISPOSING");
    }
  }

  private isLiveOwner(owner: string): boolean {
    return !this.disposedOwners.has(owner) && this.isOwnerLive(owner);
  }

  private assertOwnerLive(owner: string): void {
    if (this.isLiveOwner(owner)) return;
    throw new TerminalError(`session "${owner}" is not a live PTY owner`, "OWNER_NOT_LIVE");
  }

  private reserveName(owner: string, name: string | undefined): () => void {
    if (name === undefined) return () => {};
    for (const record of this.sessions.values()) {
      if (record.owner === owner && record.name === name) {
        throw new TerminalError(
          `PTY session name "${name}" already exists for this owner`,
          "DUPLICATE_NAME",
        );
      }
    }
    const reserved = this.reservedNames.get(owner) ?? new Set<string>();
    if (reserved.has(name)) {
      throw new TerminalError(
        `PTY session name "${name}" is already being created`,
        "DUPLICATE_NAME",
      );
    }
    reserved.add(name);
    this.reservedNames.set(owner, reserved);
    return () => {
      reserved.delete(name);
      if (reserved.size === 0) this.reservedNames.delete(owner);
    };
  }

  private reserveSpawn(owner: string): SpawnReservation {
    const controller = new AbortController();
    let resolveSettled!: () => void;
    const settled = new Promise<void>((resolve) => {
      resolveSettled = resolve;
    });
    const pending: PendingSpawn = {
      owner,
      controller,
      settled,
      cleanupFailure: undefined,
    };
    const owned = this.pendingSpawns.get(owner) ?? new Set<PendingSpawn>();
    owned.add(pending);
    this.pendingSpawns.set(owner, owned);
    return {
      signal: controller.signal,
      release: (cleanupFailure) => {
        pending.cleanupFailure = cleanupFailure;
        // A failed cleanup stays tracked as owner activity until owner/service
        // disposal consumes and reports it, so the sandbox-mode fence cannot mistake
        // failed cleanup for quiescence (upstream's rule).
        if (cleanupFailure === undefined) this.removePendingSpawn(pending);
        resolveSettled();
      },
    };
  }

  private removePendingSpawn(pending: PendingSpawn): void {
    const owned = this.pendingSpawns.get(pending.owner);
    if (owned === undefined) return;
    owned.delete(pending);
    if (owned.size === 0) this.pendingSpawns.delete(pending.owner);
  }

  private async abortPendingSpawns(
    owner: string | undefined,
    reason: TerminalError,
  ): Promise<void> {
    const pending: PendingSpawn[] = [];
    if (owner === undefined) {
      for (const owned of this.pendingSpawns.values()) pending.push(...owned);
    } else {
      const owned = this.pendingSpawns.get(owner);
      if (owned !== undefined) pending.push(...owned);
    }
    for (const spawn of pending) spawn.controller.abort(reason);
    await Promise.all(pending.map((spawn) => spawn.settled));
    const failures = pending.flatMap((spawn) =>
      spawn.cleanupFailure === undefined ? [] : [spawn.cleanupFailure.error],
    );
    for (const spawn of pending) this.removePendingSpawn(spawn);
    if (failures.length > 0) {
      throw new AggregateError(failures, "failed to roll back unpublished PTY setup");
    }
  }

  private expectOwned(owner: string, id: TerminalSessionId): SessionRecord {
    const record = this.sessions.get(id);
    if (record === undefined) {
      throw new TerminalError(`unknown PTY session ${id}`, "NO_SESSION");
    }
    if (record.owner !== owner) {
      throw new TerminalError(`PTY session ${id} belongs to another owner`, "FOREIGN_SESSION");
    }
    return record;
  }

  private snapshot(record: SessionRecord): TerminalSessionSnapshot;
  private snapshot(record: SessionRecord, motd: string): TerminalSpawnResult;
  private snapshot(
    record: SessionRecord,
    motd?: string,
  ): TerminalSpawnResult | TerminalSessionSnapshot {
    return {
      sessionId: record.id,
      ...(record.name !== undefined ? { name: record.name } : {}),
      type: record.type,
      ...(record.session.pid !== undefined ? { pid: record.session.pid } : {}),
      status: record.session.status(),
      ...(motd !== undefined ? { motd } : {}),
    };
  }

  private async abortAndClose(
    owner: string | undefined,
    abortReason: TerminalError,
    closeReason: string,
  ): Promise<void> {
    const failures: unknown[] = [];
    try {
      await this.abortPendingSpawns(owner, abortReason);
    } catch (error: unknown) {
      failures.push(error);
    }
    const records: SessionRecord[] = [];
    for (const record of this.sessions.values()) {
      if (owner === undefined || record.owner === owner) records.push(record);
    }
    try {
      await this.closeRecords(records, closeReason);
    } catch (error: unknown) {
      failures.push(error);
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, "failed to clean up the PTY lifecycle");
    }
  }

  private async disposeAll(): Promise<void> {
    try {
      await this.abortAndClose(
        undefined,
        new TerminalError("the PTY service is disposing", "SERVICE_DISPOSING"),
        "PTY service disposed",
      );
    } finally {
      this.backends.clear();
      this.reservedNames.clear();
      this.pendingSpawns.clear();
    }
  }

  private async closeRecords(records: SessionRecord[], reason: string): Promise<void> {
    const results = await Promise.allSettled(
      records.map(async (record) => {
        const closing = record.closing ?? record.session.close(reason);
        record.closing = closing;
        try {
          await closing;
          this.sessions.delete(record.id);
        } catch (error: unknown) {
          // A concurrent retry may already own a newer fence; never clear it.
          if (record.closing === closing) record.closing = undefined;
          throw error;
        }
      }),
    );
    const failures: unknown[] = [];
    for (const result of results) {
      if (result.status === "rejected") failures.push(result.reason);
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, `failed to close ${failures.length} PTY session(s)`);
    }
  }
}
