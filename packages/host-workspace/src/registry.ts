import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { Session } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import {
  adoptWorkspaceRegistry,
  archiveSession,
  assertWorkspaceRegistryState,
  attachSession,
  createWorkspace,
  deleteWorkspace,
  findWorkspaceByPath,
  frontSessionInWorkspace,
  initialWorkspaceRegistryState,
  initializeDefaultWorkspace,
  insertSessionBefore,
  insertWorkspaceBefore,
  normalizePinnedOrder,
  pinSession,
  renameWorkspace,
  unarchiveSession,
  unpinSession,
  UnknownWorkspaceError,
  WorkspaceRegistryDoc,
  WorkspaceRegistryCorruptionError,
  WorkspaceSessionMismatchError,
  workspaceTitleFromPath,
  type WorkspaceAdoptionFact,
  type WorkspaceRecord,
  type WorkspaceRegistryState,
} from "./registry-doc.js";
import { resolveWorkspacePath, WorkspacePathError } from "./workspace.js";

/**
 * The invocation context pi-durable's document methods take. Derived from the
 * package's own surface: this package never imports Chord, the composition root
 * passes its background context in.
 */
export type WorkspaceRegistryContext = Parameters<ExecutionEnv["exists"]>[1];

/** The harness surface the registry writes through. `Harness` extends `Session`. */
export type WorkspaceRegistryRuntime = Session;

/** The opened harness and the context every document read and commit takes. */
export interface HostWorkspaceRegistryOptions {
  /** The host's one harness. Its root session already exists: registry commits route there. */
  readonly harness: WorkspaceRegistryRuntime;
  readonly context: WorkspaceRegistryContext;
}

/**
 * One session header fact, as the store's journal records it. Adoption takes these
 * from `sessionHeaders()`; the cwd is the header's, not a live agent read.
 */
export interface WorkspaceSessionFact {
  readonly sessionId: string;
  readonly cwd?: string;
  readonly origin?: string;
  /** Epoch milliseconds, the store's creation order. */
  readonly createdAt: number;
}

/** The registry projection the host publishes: ordered rows plus the two display sets. */
export interface WorkspaceRegistryView {
  readonly workspaces: readonly WorkspaceRecord[];
  readonly archivedSessionIds: readonly string[];
  readonly pinnedSessionIds: readonly string[];
}

/** Optional validation for `create()`: the host data directory is never a workspace. */
export interface CreateWorkspaceOptions {
  readonly denyInside?: string;
}

/** Resolves the first-use Workspace directory. The registry creates it, never the resolver. */
export type DefaultWorkspaceResolver = () => Promise<string> | string;

/** A registry read or mutation before `open()` would run against a phantom registry. */
export class WorkspaceRegistryNotOpenError extends Error {
  constructor() {
    super("Workspace registry is not open");
    this.name = "WorkspaceRegistryNotOpenError";
  }
}

/** One verb's result: the next state and the value the caller gets. */
interface MutationOutcome<R> {
  readonly state: WorkspaceRegistryState;
  readonly result: R;
}

/**
 * The durable Workspace registry provider: one session-scoped document over the
 * host's harness, plus a validated in-memory snapshot.
 *
 * Reads never create the document (`snapshot` is non-creating and resolves
 * `undefined` before the first write). Every accepted mutation is one
 * `harness.commit` read-modify-write of the whole document, so a whole-registry
 * value and its order/display sets can never tear apart. No-op verbs write nothing.
 *
 * Mutations are serialized on an internal promise queue because path validation and
 * the first-use `mkdir -p` happen before the commit. The registry raises no host
 * hint of its own: the host layer owns invalidation (`watchWorkspacesChanged`),
 * matching the other `da.*` writers.
 */
export class HostWorkspaceRegistry {
  readonly #harness: WorkspaceRegistryRuntime;
  readonly #context: WorkspaceRegistryContext;
  #state: WorkspaceRegistryState | undefined;
  #opened = false;
  /** The document the last `open()` read, or one a mutation has written since. */
  #documentPresent = false;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: HostWorkspaceRegistryOptions) {
    this.#harness = options.harness;
    this.#context = options.context;
  }

  /**
   * Reads the registry document without creating it and validates the stored
   * invariants. An absent document is the empty registry (the host decides between
   * one-time adoption and first-use initialization). A corrupt value fails `open`
   * and therefore the host open.
   */
  async open(): Promise<void> {
    return this.#enqueue(async () => {
      const stored = await this.#harness.snapshot(WorkspaceRegistryDoc, this.#context);
      if (stored === undefined) {
        this.#state = undefined;
        this.#documentPresent = false;
      } else {
        const state = detachState(stored);
        assertWorkspaceRegistryState(state);
        this.#state = state;
        this.#documentPresent = true;
      }
      this.#opened = true;
    });
  }

  /** Ordered rows for the rail. A fresh array and record copies: callers cannot mutate the snapshot. */
  list(): readonly WorkspaceRecord[] {
    const state = this.#requireOpen();
    return state.order.map((workspaceId) => cloneRecord(state.workspaces[workspaceId]));
  }

  /** Ordered rows plus the registry-global archive and pin sets. */
  view(): WorkspaceRegistryView {
    const state = this.#requireOpen();
    return {
      workspaces: state.order.map((workspaceId) => cloneRecord(state.workspaces[workspaceId])),
      archivedSessionIds: [...state.archivedSessionIds],
      pinnedSessionIds: [...state.pinnedSessionIds],
    };
  }

  /**
   * Whether the registry document exists: true when `open()` found it, or after
   * any write since. A false value is the first-use/adoption case; a present but
   * empty registry (the user deleted every workspace) is a deliberate empty state,
   * not a fresh store.
   */
  hasDocument(): boolean {
    this.#requireOpen();
    return this.#documentPresent;
  }

  /**
   * One-time adoption of the sessions already in the store, in one commit. Only
   * runs when no registry document existed at `open`; a second call is a no-op on
   * the adopted state. Each fact's cwd is canonicalized here (a missing directory
   * is skipped for membership); the grouping itself is the pure function in
   * `registry-doc.ts`.
   */
  async adopt(
    facts: readonly WorkspaceSessionFact[],
    archivedFlags: ReadonlyMap<string, boolean> = new Map(),
  ): Promise<WorkspaceRegistryView> {
    return this.#enqueue(async () => {
      this.#requireOpen();
      if (this.#state !== undefined) return this.#viewNow();
      const adoptionFacts: WorkspaceAdoptionFact[] = [];
      for (const fact of facts) {
        const cwd =
          fact.origin === "subagent" || fact.cwd === undefined
            ? undefined
            : await this.#canonicalExistingDirectory(fact.cwd);
        adoptionFacts.push({
          sessionId: fact.sessionId,
          ...(cwd === undefined ? {} : { cwd }),
          ...(fact.origin === undefined ? {} : { origin: fact.origin }),
          createdAt: fact.createdAt,
          ...(archivedFlags.get(fact.sessionId) === true ? { archived: true } : {}),
        });
      }
      const next = adoptWorkspaceRegistry(adoptionFacts, {
        now: Date.now(),
        newWorkspaceId: randomUUID,
      });
      assertWorkspaceRegistryState(next);
      await this.#harness.commit(async (tx) => {
        const draft = await tx.doc(WorkspaceRegistryDoc);
        const stored = detachState(draft);
        if (stored.initialized || stored.order.length > 0) {
          throw new WorkspaceRegistryCorruptionError("adoption found a stored registry document");
        }
        writeRegistryDraft(draft, next);
      }, this.#context);
      this.#state = next;
      this.#documentPresent = true;
      return this.#viewNow();
    });
  }

  /**
   * Resolves the first-use directory, creates it, then records it as the retained
   * default Workspace in one commit.
   *
   * Only a document absent at `open()` is eligible: an existing registry is never
   * auto-initialized, even when it is empty with no `defaultWorkspaceId` (the user
   * deleted every workspace, or adoption grouped no rows) — adoption is a separate
   * call. Within that first-use case a retained `defaultWorkspaceId` (its row
   * deleted) returns/refuses without resolving, so the default is never recreated.
   */
  async initializeDefault(
    resolveDirectory: DefaultWorkspaceResolver,
  ): Promise<WorkspaceRecord | undefined> {
    this.#requireOpen();
    const documentPresent = this.#documentPresent;
    let created: WorkspaceRecord | undefined;
    let skipped = false;
    return this.#mutate(
      (state) => {
        const defaultWorkspaceId = state.defaultWorkspaceId;
        if (defaultWorkspaceId !== undefined) {
          const record = state.workspaces[defaultWorkspaceId];
          return { state, result: record === undefined ? undefined : cloneRecord(record) };
        }
        if (documentPresent || skipped || state.initialized || state.order.length > 0) {
          return { state, result: undefined };
        }
        if (created === undefined) {
          throw new WorkspaceRegistryCorruptionError("default workspace was not prepared");
        }
        const next = initializeDefaultWorkspace(state, {
          workspaceId: created.workspaceId,
          path: created.path,
          title: created.title,
          now: created.createdAt,
        });
        return { state: next, result: cloneRecord(created) };
      },
      async () => {
        const current = this.#requireOpen();
        if (
          documentPresent ||
          current.defaultWorkspaceId !== undefined ||
          current.initialized ||
          current.order.length > 0
        ) {
          skipped = true;
          return;
        }
        const requested = (await resolveDirectory()).trim();
        if (!isAbsolute(requested)) {
          throw new WorkspacePathError("Workspace path must be absolute");
        }
        await mkdir(requested, { recursive: true });
        const path = await resolveWorkspacePath(requested);
        const now = Date.now();
        created = {
          workspaceId: randomUUID(),
          path,
          title: workspaceTitleFromPath(requested),
          sessionIds: [],
          createdAt: now,
          updatedAt: now,
        };
      },
    );
  }

  /**
   * Creates a Workspace for a requested directory: validated and canonicalized in
   * the reference's order and words, then one commit. An already-owned canonical
   * path returns the existing record without retitling.
   */
  async create(path: string, options: CreateWorkspaceOptions = {}): Promise<WorkspaceRecord> {
    let input:
      | { readonly workspaceId: string; readonly path: string; readonly title: string }
      | undefined;
    return this.#mutate(
      (state) => {
        if (input === undefined) {
          throw new WorkspaceRegistryCorruptionError("workspace create was not prepared");
        }
        const existing = findWorkspaceByPath(state, input.path);
        if (existing !== undefined) return { state, result: cloneRecord(existing) };
        const next = createWorkspace(state, {
          workspaceId: input.workspaceId,
          path: input.path,
          title: input.title,
          now: Date.now(),
        });
        const record = next.workspaces[input.workspaceId];
        if (record === undefined) {
          throw new WorkspaceRegistryCorruptionError("workspace create produced no record");
        }
        return { state: next, result: cloneRecord(record) };
      },
      async () => {
        this.#requireOpen();
        const requested = path.trim();
        const canonical = await resolveWorkspacePath(
          requested,
          options.denyInside === undefined ? undefined : { denyInside: options.denyInside },
        );
        input = {
          workspaceId: randomUUID(),
          path: canonical,
          title: workspaceTitleFromPath(requested),
        };
      },
    );
  }

  /** Replaces one title verbatim. Unknown ids are refused; no-op renames write nothing. */
  async rename(workspaceId: string, title: string): Promise<WorkspaceRecord> {
    return this.#mutate((state) => {
      const next = renameWorkspace(state, { workspaceId, title, now: Date.now() });
      const record = next.workspaces[workspaceId];
      if (record === undefined) throw new UnknownWorkspaceError(workspaceId);
      return { state: next, result: cloneRecord(record) };
    });
  }

  /** Removes a registration only: the directory, its journals and its sessions stay. */
  async delete(workspaceId: string): Promise<void> {
    return this.#mutate((state) => {
      const next = deleteWorkspace(state, workspaceId);
      return { state: next, result: undefined };
    });
  }

  /** DOM-`insertBefore` workspace order. A no-anchor move appends; unknown ids are refused. */
  async insertBefore(workspaceId: string, beforeWorkspaceId?: string): Promise<readonly string[]> {
    return this.#mutate((state) => {
      const next = insertWorkspaceBefore(
        state,
        beforeWorkspaceId === undefined ? { workspaceId } : { workspaceId, beforeWorkspaceId },
      );
      return { state: next, result: [...next.order] };
    });
  }

  /** Reorders one accounted session inside its workspace. */
  async insertSessionBefore(
    workspaceId: string,
    sessionId: string,
    beforeSessionId?: string,
  ): Promise<WorkspaceRecord> {
    return this.#mutate((state) => {
      const now = Date.now();
      const moved = insertSessionBefore(state, {
        workspaceId,
        sessionId,
        ...(beforeSessionId === undefined ? {} : { beforeSessionId }),
        now,
      });
      const next = normalizePinnedOrder(moved, now);
      const record = next.workspaces[workspaceId];
      if (record === undefined) throw new UnknownWorkspaceError(workspaceId);
      return { state: next, result: cloneRecord(record) };
    });
  }

  /**
   * Appends a session to a workspace after its creating commit landed. The passed
   * cwd is canonicalized and must equal the record path; a mismatch or an
   * unresolvable cwd refuses without writing.
   */
  async attach(workspaceId: string, sessionId: string, cwd: string): Promise<WorkspaceRecord> {
    let path: string | undefined;
    return this.#mutate(
      (state) => {
        if (path === undefined) {
          throw new WorkspaceSessionMismatchError(workspaceId, sessionId, cwd);
        }
        const now = Date.now();
        const attached = attachSession(state, { workspaceId, sessionId, path, now });
        // A reattached session (an open reconcile, or a crash-window repair) may be
        // pinned; the durable order keeps pinned ids at the front so the rail's
        // displayed order and the stored order stay the same thing.
        const next = normalizePinnedOrder(attached, now);
        const record = next.workspaces[workspaceId];
        if (record === undefined) throw new UnknownWorkspaceError(workspaceId);
        return { state: next, result: cloneRecord(record) };
      },
      async () => {
        this.#requireOpen();
        try {
          path = await resolveWorkspacePath(cwd);
        } catch (error) {
          if (error instanceof WorkspacePathError) {
            throw new WorkspaceSessionMismatchError(workspaceId, sessionId, cwd);
          }
          throw error;
        }
      },
    );
  }

  /**
   * Forgets hard-deleted sessions: their membership slots and both display sets go in
   * one commit. The journals are already gone; this is the registry's own ghost removal,
   * not a soft archive and not a workspace delete.
   */
  async forgetSessions(sessionIds: readonly string[]): Promise<void> {
    const removed = new Set(sessionIds);
    if (removed.size === 0) return;
    await this.#mutate((state) => {
      const now = Date.now();
      let changed = false;
      const workspaces: Record<string, WorkspaceRecord> = {};
      for (const [workspaceId, record] of Object.entries(state.workspaces)) {
        const kept = record.sessionIds.filter((sessionId) => !removed.has(sessionId));
        if (kept.length === record.sessionIds.length) {
          workspaces[workspaceId] = record;
          continue;
        }
        changed = true;
        workspaces[workspaceId] = { ...record, sessionIds: kept, updatedAt: now };
      }
      const archivedSessionIds = state.archivedSessionIds.filter(
        (sessionId) => !removed.has(sessionId),
      );
      const pinnedSessionIds = state.pinnedSessionIds.filter(
        (sessionId) => !removed.has(sessionId),
      );
      if (
        !changed &&
        archivedSessionIds.length === state.archivedSessionIds.length &&
        pinnedSessionIds.length === state.pinnedSessionIds.length
      ) {
        return { state, result: undefined };
      }
      return {
        state: { ...state, workspaces, archivedSessionIds, pinnedSessionIds },
        result: undefined,
      };
    });
  }

  /**
   * Archives a session in the registry-global set and drops its pin in the same write.
   * Dropping a pin from the membership prefix moves that row into the unpinned block,
   * so the same commit normalizes the order.
   */
  async archiveSession(sessionId: string): Promise<readonly string[]> {
    return this.#mutate((state) => {
      const now = Date.now();
      const next = normalizePinnedOrder(archiveSession(state, sessionId), now);
      return { state: next, result: [...next.archivedSessionIds] };
    });
  }

  /** Removes a session from the archive set; its accounting slot never moved. */
  async unarchiveSession(sessionId: string): Promise<readonly string[]> {
    return this.#mutate((state) => {
      const next = unarchiveSession(state, sessionId);
      return { state: next, result: [...next.archivedSessionIds] };
    });
  }

  /**
   * Pins a session first in the pin set and fronts it in its workspace's membership,
   * so the pinned block leads the group in the membership order the rail renders.
   * An archived session cannot be pinned; an already-pinned session writes nothing.
   */
  async pinSession(sessionId: string): Promise<readonly string[]> {
    return this.#mutate((state) => {
      const pinned = pinSession(state, sessionId);
      // Already pinned: the pin set did not move, so no fronting write either.
      if (pinned === state) return { state, result: [...state.pinnedSessionIds] };
      const now = Date.now();
      const next = normalizePinnedOrder(frontSessionInWorkspace(pinned, sessionId, now), now);
      return { state: next, result: [...next.pinnedSessionIds] };
    });
  }

  /** Removes a session from the pin set; the same commit restores the pinned prefix. */
  async unpinSession(sessionId: string): Promise<readonly string[]> {
    return this.#mutate((state) => {
      const now = Date.now();
      const next = normalizePinnedOrder(unpinSession(state, sessionId), now);
      return { state: next, result: [...next.pinnedSessionIds] };
    });
  }

  /**
   * Normalizes stored membership so pinned ids form a prefix. The host calls it after
   * an open's reconcile: a pre-phase-2 registry (or a reconcile that attached rows
   * before this rule existed) can hold a pinned id behind an unpinned one, and the
   * rail's displayed order would then differ from the durable order. A no-op write
   * when every row is already normalized.
   */
  async normalizePinnedMembershipOrder(): Promise<void> {
    return this.#mutate((state) => {
      const next = normalizePinnedOrder(state, Date.now());
      return { state: next, result: undefined };
    });
  }

  /**
   * Runs one verb: an optional async preparation (path validation, `mkdir -p`,
   * canonicalization) and a pure state reduction. A no-op verb returns without a
   * commit; an accepted one commits the whole document once, re-applying the same
   * reduction to the value read inside the transaction.
   */
  async #mutate<R>(
    apply: (state: WorkspaceRegistryState) => MutationOutcome<R>,
    prepare?: () => Promise<void>,
  ): Promise<R> {
    return this.#enqueue(async () => {
      const opened = this.#requireOpen();
      if (prepare !== undefined) await prepare();
      const probe = apply(opened);
      if (probe.state === opened) return probe.result;
      let result: R | undefined;
      let written: WorkspaceRegistryState | undefined;
      await this.#harness.commit(async (tx) => {
        const draft = await tx.doc(WorkspaceRegistryDoc);
        const current = detachState(draft);
        const outcome = apply(current);
        result = outcome.result;
        if (outcome.state === current) return;
        assertWorkspaceRegistryState(outcome.state);
        writeRegistryDraft(draft, outcome.state);
        written = outcome.state;
      }, this.#context);
      if (written !== undefined) {
        this.#state = written;
        this.#documentPresent = true;
      }
      return result as R;
    });
  }

  #requireOpen(): WorkspaceRegistryState {
    if (!this.#opened) throw new WorkspaceRegistryNotOpenError();
    return this.#state ?? initialWorkspaceRegistryState();
  }

  #viewNow(): WorkspaceRegistryView {
    const state = this.#requireOpen();
    return {
      workspaces: state.order.map((workspaceId) => cloneRecord(state.workspaces[workspaceId])),
      archivedSessionIds: [...state.archivedSessionIds],
      pinnedSessionIds: [...state.pinnedSessionIds],
    };
  }

  async #canonicalExistingDirectory(path: string): Promise<string | undefined> {
    try {
      return await resolveWorkspacePath(path);
    } catch {
      return undefined;
    }
  }

  #enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(work, work);
    this.#queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

/** A detached copy of one record. */
function cloneRecord(record: WorkspaceRecord | undefined): WorkspaceRecord {
  if (record === undefined) throw new WorkspaceRegistryCorruptionError("record is missing");
  return { ...record, sessionIds: [...record.sessionIds] };
}

/**
 * A plain, detached copy of a stored or drafted state. The provider never hands out
 * (or reduces in place) the tracker-backed draft or the committed snapshot.
 */
function detachState(source: Readonly<WorkspaceRegistryState>): WorkspaceRegistryState {
  const workspaces: Record<string, WorkspaceRecord> = {};
  for (const [workspaceId, record] of Object.entries(source.workspaces)) {
    workspaces[workspaceId] = {
      workspaceId: record.workspaceId,
      path: record.path,
      title: record.title,
      sessionIds: [...record.sessionIds],
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }
  return {
    initialized: source.initialized,
    ...(source.defaultWorkspaceId === undefined
      ? {}
      : { defaultWorkspaceId: source.defaultWorkspaceId }),
    order: [...source.order],
    workspaces,
    archivedSessionIds: [...source.archivedSessionIds],
    pinnedSessionIds: [...source.pinnedSessionIds],
  };
}

/** Writes a whole detached state into one transaction's document draft. */
function writeRegistryDraft(draft: WorkspaceRegistryState, state: WorkspaceRegistryState): void {
  const workspaces: Record<string, WorkspaceRecord> = {};
  for (const [workspaceId, record] of Object.entries(state.workspaces)) {
    workspaces[workspaceId] = {
      workspaceId: record.workspaceId,
      path: record.path,
      title: record.title,
      sessionIds: [...record.sessionIds],
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }
  draft.initialized = state.initialized;
  if (state.defaultWorkspaceId === undefined) {
    delete draft.defaultWorkspaceId;
  } else {
    draft.defaultWorkspaceId = state.defaultWorkspaceId;
  }
  draft.order = [...state.order];
  draft.workspaces = workspaces;
  draft.archivedSessionIds = [...state.archivedSessionIds];
  draft.pinnedSessionIds = [...state.pinnedSessionIds];
}
