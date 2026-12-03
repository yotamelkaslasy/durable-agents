import { basename, isAbsolute } from "node:path";
import type { SessionActivity } from "@durable-agents/contracts";
import { defineDoc } from "@earendil-works/pi-durable";

/**
 * The durable Workspace registry: one session-scoped pi-durable document.
 *
 * A session-scoped document is a host-global singleton: no conversation owner, no
 * history and no fork semantics (`defineDoc({ scope: "session" })`). The whole
 * registry is one JSON value, so every mutation is a single atomic
 * read-modify-write commit of the complete document; there is no separate order
 * record to keep in step and therefore no two-write recovery marker.
 *
 * This module owns the stored shape, the pure verb reducers, the invariant check
 * and the one-time adoption grouping. The root session and the Harness are the
 * provider's concern (`registry.ts`); nothing here opens a session or touches the
 * filesystem.
 */

/** The persisted document kind. Surface state, like the other `da.*` kinds. */
export const WORKSPACE_REGISTRY_DOC_KIND = "da.workspaceRegistry";

/** The stored shape version. A new field means a new version and a migrate hook. */
export const WORKSPACE_REGISTRY_DOC_VERSION = 1;

/**
 * One Workspace row. The fields are the document's own mutable JSON shape, as
 * pi-durable documents require; callers treat the value they receive as immutable.
 */
export type WorkspaceRecord = {
  /** Opaque random UUID. Never derived from the path. */
  workspaceId: string;
  /** `fs.realpath`-canonical directory; the workspace identity. */
  path: string;
  /** Stored verbatim; the host layer owns trim/unique-title validation. */
  title: string;
  /** Ordered session account. Display order inside the row. */
  sessionIds: string[];
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch milliseconds of the last accepted mutation. */
  updatedAt: number;
};

/**
 * The whole registry value.
 *
 * `initialized` marks the one-time adoption as done. `defaultWorkspaceId` is the
 * first-use Workspace identity and is retained after that row is deleted, so the
 * default is never created twice. `order` is the authoritative display order;
 * `workspaces` is keyed by the same ids. The archive and pin sets are
 * registry-global display sets layered over the session account, never a second
 * membership: a session keeps its row and position while archived.
 */
export type WorkspaceRegistryState = {
  initialized: boolean;
  defaultWorkspaceId?: string;
  order: string[];
  workspaces: Record<string, WorkspaceRecord>;
  /** Archive order. Disjoint from the pin set. */
  archivedSessionIds: string[];
  /** Most recently pinned first. Disjoint from the archive set. */
  pinnedSessionIds: string[];
};

/** A fresh, uninitialized registry. */
export function initialWorkspaceRegistryState(): WorkspaceRegistryState {
  return {
    initialized: false,
    order: [],
    workspaces: {},
    archivedSessionIds: [],
    pinnedSessionIds: [],
  };
}

/**
 * The registry document. Session scope is the packaged host-global singleton: one
 * value for the whole store, written by one commit and replayed with the journal.
 */
export const WorkspaceRegistryDoc = defineDoc<WorkspaceRegistryState>({
  kind: WORKSPACE_REGISTRY_DOC_KIND,
  version: WORKSPACE_REGISTRY_DOC_VERSION,
  checkpointWhen: () => false,
  scope: "session",
  initial: initialWorkspaceRegistryState,
});

/** A stored registry value that violates the document's own invariants. Fatal at open. */
export class WorkspaceRegistryCorruptionError extends Error {
  constructor(detail: string) {
    super(`Workspace registry is corrupt: ${detail}`);
    this.name = "WorkspaceRegistryCorruptionError";
  }
}

/** A workspace id that is not in the registry. The host refuses the request with it. */
export class UnknownWorkspaceError extends Error {
  constructor(workspaceId: string) {
    super(`Workspace not found: ${workspaceId}`);
    this.name = "UnknownWorkspaceError";
  }
}

/** A session id that is not a member of the workspace the verb targets. */
export class UnknownWorkspaceSessionError extends Error {
  constructor(sessionId: string) {
    super(`Session is not a member of the workspace: ${sessionId}`);
    this.name = "UnknownWorkspaceSessionError";
  }
}

/** An attach whose session cwd is not the workspace's canonical path. */
export class WorkspaceSessionMismatchError extends Error {
  constructor(workspaceId: string, sessionId: string, path: string) {
    super(
      `Session cwd does not match the workspace path: session ${sessionId}, workspace ${workspaceId}, path ${path}`,
    );
    this.name = "WorkspaceSessionMismatchError";
  }
}

/** Pinning an archived session: the two display sets are mutually exclusive. */
export class WorkspaceArchivedSessionPinError extends Error {
  constructor(sessionId: string) {
    super(`Archived session cannot be pinned: ${sessionId}`);
    this.name = "WorkspaceArchivedSessionPinError";
  }
}

/**
 * An archive refused because the session still has running work. The host composes the
 * activity from its own providers (turn, running subagent sessions, background jobs);
 * the page names it in the stop-and-archive confirmation.
 */
export class WorkspaceActiveSessionError extends Error {
  constructor(
    readonly sessionId: string,
    readonly activity: readonly SessionActivity[],
  ) {
    super(
      `cannot archive session '${sessionId}': the session is active (${activity
        .map((entry) => entry.kind)
        .join(", ")})`,
    );
    this.name = "WorkspaceActiveSessionError";
  }
}

/**
 * The title a canonical or requested path suggests: its final segment. A root
 * spelling has no final segment, so it keeps its own text as the title.
 */
export function workspaceTitleFromPath(path: string): string {
  return basename(path) || path;
}

/** The record owning a canonical path, or undefined. */
export function findWorkspaceByPath(
  state: WorkspaceRegistryState,
  path: string,
): WorkspaceRecord | undefined {
  for (const workspaceId of state.order) {
    const record = state.workspaces[workspaceId];
    if (record !== undefined && record.path === path) return record;
  }
  return undefined;
}

/**
 * Checks every stored invariant. A registry that fails this is not repaired: the
 * host refuses to open rather than run against a phantom registry.
 */
export function assertWorkspaceRegistryState(state: WorkspaceRegistryState): void {
  if (typeof state.initialized !== "boolean") fail("initialized is not a boolean");
  if (state.defaultWorkspaceId !== undefined && typeof state.defaultWorkspaceId !== "string") {
    fail("defaultWorkspaceId is not a string");
  }
  if (!Array.isArray(state.order)) fail("order is not an array");
  if (!Array.isArray(state.archivedSessionIds)) fail("archivedSessionIds is not an array");
  if (!Array.isArray(state.pinnedSessionIds)) fail("pinnedSessionIds is not an array");
  if (typeof state.workspaces !== "object" || state.workspaces === null) {
    fail("workspaces is not a record");
  }

  const ordered = new Set<string>();
  const paths = new Set<string>();
  const owners = new Map<string, string>();

  for (const workspaceId of state.order) {
    if (typeof workspaceId !== "string") fail("order contains a non-string id");
    if (ordered.has(workspaceId)) fail(`order repeats workspace id ${workspaceId}`);
    ordered.add(workspaceId);
    const record = state.workspaces[workspaceId];
    if (record === undefined) fail(`order names missing workspace ${workspaceId}`);
    checkRecord(record, workspaceId, paths, owners);
  }

  for (const workspaceId of Object.keys(state.workspaces)) {
    if (!ordered.has(workspaceId)) fail(`workspace ${workspaceId} is missing from order`);
    const record = state.workspaces[workspaceId];
    if (record === undefined || record.workspaceId !== workspaceId) {
      fail(`workspace record ${workspaceId} has a mismatched id`);
    }
  }

  checkUniqueStrings(state.archivedSessionIds, "archivedSessionIds");
  checkUniqueStrings(state.pinnedSessionIds, "pinnedSessionIds");

  const archived = new Set(state.archivedSessionIds);
  for (const sessionId of state.pinnedSessionIds) {
    if (archived.has(sessionId)) fail(`session ${sessionId} is both archived and pinned`);
  }
}

function checkRecord(
  record: WorkspaceRecord,
  workspaceId: string,
  paths: Set<string>,
  owners: Map<string, string>,
): void {
  if (typeof record.workspaceId !== "string" || record.workspaceId !== workspaceId) {
    fail(`workspace record ${workspaceId} has a mismatched id`);
  }
  if (typeof record.path !== "string" || !isAbsolute(record.path)) {
    fail(`workspace ${workspaceId} has a non-absolute path`);
  }
  if (paths.has(record.path)) fail(`path ${record.path} is owned by two workspaces`);
  paths.add(record.path);
  if (typeof record.title !== "string") fail(`workspace ${workspaceId} has a non-string title`);
  if (typeof record.createdAt !== "number" || Number.isNaN(record.createdAt)) {
    fail(`workspace ${workspaceId} has a non-numeric createdAt`);
  }
  if (typeof record.updatedAt !== "number" || Number.isNaN(record.updatedAt)) {
    fail(`workspace ${workspaceId} has a non-numeric updatedAt`);
  }
  if (!Array.isArray(record.sessionIds)) fail(`workspace ${workspaceId} has no sessionIds array`);
  checkUniqueStrings(record.sessionIds, `sessionIds of workspace ${workspaceId}`);
  for (const sessionId of record.sessionIds) {
    const owner = owners.get(sessionId);
    if (owner !== undefined) fail(`session ${sessionId} is owned by ${owner} and ${workspaceId}`);
    owners.set(sessionId, workspaceId);
  }
}

function checkUniqueStrings(values: readonly string[], label: string): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (typeof value !== "string") fail(`${label} contains a non-string value`);
    if (seen.has(value)) fail(`${label} contains duplicate ${value}`);
    seen.add(value);
  }
}

function fail(detail: string): never {
  throw new WorkspaceRegistryCorruptionError(detail);
}

/** One workspace creation. The path must already be canonical. */
export interface CreateWorkspaceInput {
  readonly workspaceId: string;
  readonly path: string;
  readonly title: string;
  readonly now: number;
}

/**
 * Adds a workspace at the head of the order. Idempotent by canonical path: an
 * already-owned path returns the same state, never a retitled duplicate.
 */
export function createWorkspace(
  state: WorkspaceRegistryState,
  input: CreateWorkspaceInput,
): WorkspaceRegistryState {
  if (findWorkspaceByPath(state, input.path) !== undefined) return state;
  const record: WorkspaceRecord = {
    workspaceId: input.workspaceId,
    path: input.path,
    title: input.title,
    sessionIds: [],
    createdAt: input.now,
    updatedAt: input.now,
  };
  return {
    ...state,
    initialized: true,
    order: [record.workspaceId, ...state.order],
    workspaces: { ...state.workspaces, [record.workspaceId]: record },
  };
}

/** One rename. The title is stored verbatim. */
export interface RenameWorkspaceInput {
  readonly workspaceId: string;
  readonly title: string;
  readonly now: number;
}

/** Replaces a workspace title. A delete or rename of an unknown id is refused. */
export function renameWorkspace(
  state: WorkspaceRegistryState,
  input: RenameWorkspaceInput,
): WorkspaceRegistryState {
  const record = state.workspaces[input.workspaceId];
  if (record === undefined) throw new UnknownWorkspaceError(input.workspaceId);
  if (record.title === input.title) return state;
  return {
    ...state,
    workspaces: {
      ...state.workspaces,
      [input.workspaceId]: { ...record, title: input.title, updatedAt: input.now },
    },
  };
}

/**
 * Removes one workspace registration. Its directory and session journals stay;
 * its sessions become ungrouped. The default workspace id is retained, so the
 * first-use record is never recreated.
 */
export function deleteWorkspace(
  state: WorkspaceRegistryState,
  workspaceId: string,
): WorkspaceRegistryState {
  if (state.workspaces[workspaceId] === undefined) throw new UnknownWorkspaceError(workspaceId);
  const workspaces = { ...state.workspaces };
  delete workspaces[workspaceId];
  return {
    ...state,
    order: state.order.filter((id) => id !== workspaceId),
    workspaces,
  };
}

/** One DOM-`insertBefore`-style workspace order move. No anchor appends. */
export interface MoveWorkspaceInput {
  readonly workspaceId: string;
  readonly beforeWorkspaceId?: string;
}

/**
 * Moves a workspace in the display order. The moved id is the only id that
 * changes position; an unknown source or anchor is refused. A same-position move
 * is a no-write no-op (the same state object is returned).
 */
export function insertWorkspaceBefore(
  state: WorkspaceRegistryState,
  input: MoveWorkspaceInput,
): WorkspaceRegistryState {
  if (state.workspaces[input.workspaceId] === undefined) {
    throw new UnknownWorkspaceError(input.workspaceId);
  }
  if (input.beforeWorkspaceId === input.workspaceId) return state;
  if (
    input.beforeWorkspaceId !== undefined &&
    state.workspaces[input.beforeWorkspaceId] === undefined
  ) {
    throw new UnknownWorkspaceError(input.beforeWorkspaceId);
  }
  const order = state.order.filter((id) => id !== input.workspaceId);
  if (input.beforeWorkspaceId === undefined) {
    order.push(input.workspaceId);
  } else {
    order.splice(order.indexOf(input.beforeWorkspaceId), 0, input.workspaceId);
  }
  if (sameOrder(order, state.order)) return state;
  return { ...state, order };
}

/** One ordered-session move inside a workspace. */
export interface MoveSessionInput {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly beforeSessionId?: string;
  readonly now: number;
}

/**
 * Reorders one accounted session inside its workspace. Both ids must be members of
 * that workspace; a no-anchor move appends. A same-position move is a no-write
 * no-op.
 */
export function insertSessionBefore(
  state: WorkspaceRegistryState,
  input: MoveSessionInput,
): WorkspaceRegistryState {
  const record = state.workspaces[input.workspaceId];
  if (record === undefined) throw new UnknownWorkspaceError(input.workspaceId);
  if (!record.sessionIds.includes(input.sessionId)) {
    throw new UnknownWorkspaceSessionError(input.sessionId);
  }
  if (input.beforeSessionId === input.sessionId) return state;
  if (input.beforeSessionId !== undefined && !record.sessionIds.includes(input.beforeSessionId)) {
    throw new UnknownWorkspaceSessionError(input.beforeSessionId);
  }
  const sessionIds = record.sessionIds.filter((id) => id !== input.sessionId);
  if (input.beforeSessionId === undefined) {
    sessionIds.push(input.sessionId);
  } else {
    sessionIds.splice(sessionIds.indexOf(input.beforeSessionId), 0, input.sessionId);
  }
  if (sameOrder(sessionIds, record.sessionIds)) return state;
  return withRecord(state, input.workspaceId, {
    ...record,
    sessionIds,
    updatedAt: input.now,
  });
}

/** One accounting write: the session header's canonical cwd equals the workspace path. */
export interface AttachSessionInput {
  readonly workspaceId: string;
  readonly sessionId: string;
  /** Canonical cwd of the session header. */
  readonly path: string;
  readonly now: number;
}

/**
 * Appends one session to a workspace account after its creating commit landed.
 * The header cwd must be exactly the workspace's canonical path; an already
 * accounted session resolves without a write.
 */
export function attachSession(
  state: WorkspaceRegistryState,
  input: AttachSessionInput,
): WorkspaceRegistryState {
  const record = state.workspaces[input.workspaceId];
  if (record === undefined) throw new UnknownWorkspaceError(input.workspaceId);
  if (record.path !== input.path) {
    throw new WorkspaceSessionMismatchError(input.workspaceId, input.sessionId, input.path);
  }
  if (record.sessionIds.includes(input.sessionId)) return state;
  return withRecord(state, input.workspaceId, {
    ...record,
    sessionIds: [...record.sessionIds, input.sessionId],
    updatedAt: input.now,
  });
}

/**
 * Archives one session in the registry-global set and drops its pin in the same
 * state change. Archiving never touches the session account, so unarchiving
 * restores the recorded position. Idempotent.
 */
export function archiveSession(
  state: WorkspaceRegistryState,
  sessionId: string,
): WorkspaceRegistryState {
  const archived = state.archivedSessionIds.includes(sessionId);
  const pinned = state.pinnedSessionIds.includes(sessionId);
  if (archived && !pinned) return state;
  return {
    ...state,
    archivedSessionIds: archived
      ? state.archivedSessionIds
      : [...state.archivedSessionIds, sessionId],
    pinnedSessionIds: pinned
      ? state.pinnedSessionIds.filter((id) => id !== sessionId)
      : state.pinnedSessionIds,
  };
}

/** Removes one session from the archive set. Idempotent. */
export function unarchiveSession(
  state: WorkspaceRegistryState,
  sessionId: string,
): WorkspaceRegistryState {
  if (!state.archivedSessionIds.includes(sessionId)) return state;
  return {
    ...state,
    archivedSessionIds: state.archivedSessionIds.filter((id) => id !== sessionId),
  };
}

/**
 * Pins one session at the head of the pin set (most recent first). Archived
 * sessions cannot be pinned: the two sets are disjoint by invariant. Idempotent.
 */
export function pinSession(
  state: WorkspaceRegistryState,
  sessionId: string,
): WorkspaceRegistryState {
  if (state.archivedSessionIds.includes(sessionId)) {
    throw new WorkspaceArchivedSessionPinError(sessionId);
  }
  if (state.pinnedSessionIds.includes(sessionId)) return state;
  return { ...state, pinnedSessionIds: [sessionId, ...state.pinnedSessionIds] };
}

/** Removes one session from the pin set. Idempotent. */
export function unpinSession(
  state: WorkspaceRegistryState,
  sessionId: string,
): WorkspaceRegistryState {
  if (!state.pinnedSessionIds.includes(sessionId)) return state;
  return {
    ...state,
    pinnedSessionIds: state.pinnedSessionIds.filter((id) => id !== sessionId),
  };
}

/**
 * Reorders every workspace membership so its pinned ids form a prefix, in their
 * current order. The rail renders the pinned partition first; keeping the durable
 * order equal to that displayed order is what makes a drag anchor (computed in
 * displayed order) mean the same thing in durable order. Run after any pin-set change
 * that can leave a pinned id behind an unpinned one (unpin, archive, a reattached
 * session) and after a session-order move; a new pin is fronted first, so it already
 * leads. `updatedAt` moves only for a row whose order changed.
 */
export function normalizePinnedOrder(
  state: WorkspaceRegistryState,
  now: number,
): WorkspaceRegistryState {
  const pinned = new Set(state.pinnedSessionIds);
  let changed = false;
  const workspaces: Record<string, WorkspaceRecord> = { ...state.workspaces };
  for (const workspaceId of state.order) {
    const record = state.workspaces[workspaceId];
    if (record === undefined) continue;
    const sessionIds = [
      ...record.sessionIds.filter((id) => pinned.has(id)),
      ...record.sessionIds.filter((id) => !pinned.has(id)),
    ];
    if (sameOrder(sessionIds, record.sessionIds)) continue;
    workspaces[workspaceId] = { ...record, sessionIds, updatedAt: now };
    changed = true;
  }
  return changed ? { ...state, workspaces } : state;
}

/**
 * Moves one accounted session to the head of its workspace's membership. Pinning runs
 * this in the same commit: the reference fronts a pinned Session in the order its rail
 * reads, and our membership order is host-durable (deviation D6), so the fronting is
 * one durable write rather than a browser-local one. A stray session (no row) is left
 * alone; a session already first is a no-op.
 */
export function frontSessionInWorkspace(
  state: WorkspaceRegistryState,
  sessionId: string,
  now: number,
): WorkspaceRegistryState {
  for (const workspaceId of state.order) {
    const record = state.workspaces[workspaceId];
    if (record === undefined || !record.sessionIds.includes(sessionId)) continue;
    if (record.sessionIds[0] === sessionId) return state;
    const sessionIds = [sessionId, ...record.sessionIds.filter((id) => id !== sessionId)];
    return withRecord(state, workspaceId, { ...record, sessionIds, updatedAt: now });
  }
  return state;
}

/** The first-use Workspace record. The path must already be canonical and created. */
export interface InitializeDefaultWorkspaceInput {
  readonly workspaceId: string;
  readonly path: string;
  readonly title: string;
  readonly now: number;
}

/**
 * Records the first-use default Workspace and initializes the registry. The id is
 * retained as `defaultWorkspaceId` even after the row is deleted, so this runs at
 * most once for a store.
 */
export function initializeDefaultWorkspace(
  state: WorkspaceRegistryState,
  input: InitializeDefaultWorkspaceInput,
): WorkspaceRegistryState {
  if (state.defaultWorkspaceId !== undefined) return state;
  const record: WorkspaceRecord = {
    workspaceId: input.workspaceId,
    path: input.path,
    title: input.title,
    sessionIds: [],
    createdAt: input.now,
    updatedAt: input.now,
  };
  return {
    ...state,
    initialized: true,
    defaultWorkspaceId: record.workspaceId,
    order: [record.workspaceId, ...state.order],
    workspaces: { ...state.workspaces, [record.workspaceId]: record },
  };
}

/**
 * One session header as adoption sees it. `cwd` is the canonical, existing
 * directory the provider resolved; a missing or unusable cwd is absent, so the
 * session is adopted without membership. Subagent origins are never members.
 */
export interface WorkspaceAdoptionFact {
  readonly sessionId: string;
  readonly cwd?: string;
  readonly origin?: string;
  readonly createdAt: number;
  readonly archived?: boolean;
}

/** Observable facts and identity minting for one adoption grouping. */
export interface AdoptWorkspaceRegistryOptions {
  readonly now: number;
  readonly newWorkspaceId: () => string;
}

/**
 * The one-time adoption grouping: top-level session facts with a canonical cwd,
 * in creation order, grouped by canonical path. Each group becomes a Workspace
 * titled by the path's final segment, with its sessions in creation order; the
 * root is an ordinary fact. Sessions without a usable cwd and subagent origins are
 * skipped for membership, while their archived flags are still imported. The
 * pinned set starts empty.
 */
export function adoptWorkspaceRegistry(
  facts: readonly WorkspaceAdoptionFact[],
  options: AdoptWorkspaceRegistryOptions,
): WorkspaceRegistryState {
  const ordered = [...facts].sort(
    (left, right) =>
      left.createdAt - right.createdAt || compareIds(left.sessionId, right.sessionId),
  );
  const workspaces: Record<string, WorkspaceRecord> = {};
  const order: string[] = [];
  const byPath = new Map<string, WorkspaceRecord>();

  for (const fact of ordered) {
    const cwd = fact.cwd;
    if (cwd === undefined || cwd.length === 0 || fact.origin === "subagent") continue;
    const existing = byPath.get(cwd);
    if (existing !== undefined) {
      existing.sessionIds.push(fact.sessionId);
      continue;
    }
    const record: WorkspaceRecord = {
      workspaceId: options.newWorkspaceId(),
      path: cwd,
      title: workspaceTitleFromPath(cwd),
      sessionIds: [fact.sessionId],
      createdAt: options.now,
      updatedAt: options.now,
    };
    byPath.set(cwd, record);
    workspaces[record.workspaceId] = record;
    order.push(record.workspaceId);
  }

  const archivedSessionIds: string[] = [];
  const archivedSeen = new Set<string>();
  for (const fact of ordered) {
    if (fact.archived !== true || archivedSeen.has(fact.sessionId)) continue;
    archivedSeen.add(fact.sessionId);
    archivedSessionIds.push(fact.sessionId);
  }

  return {
    initialized: true,
    order,
    workspaces,
    archivedSessionIds,
    pinnedSessionIds: [],
  };
}

function withRecord(
  state: WorkspaceRegistryState,
  workspaceId: string,
  record: WorkspaceRecord,
): WorkspaceRegistryState {
  return { ...state, workspaces: { ...state.workspaces, [workspaceId]: record } };
}

function sameOrder(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function compareIds(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
