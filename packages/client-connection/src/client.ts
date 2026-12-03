import type {
  BrowseResult,
  CatalogEntry,
  Directory,
  HostHealthView,
  HostRecoveryRequest,
  HostRecoveryResult,
  RecoveredInputPage,
  RecoveredInputSubmitResult,
  FileReferenceCandidate,
  LspLogView,
  LspStatusView,
  ScheduleView,
  ScheduleCreateInput,
  ScheduleCreationLookupInput,
  ScheduleCreationLookupResult,
  ScheduleCreationResult,
  SessionActivity,
  SessionReferenceCandidate,
  SessionSearchResult,
  SessionSummary,
  SessionSummaryPage,
  SessionView,
  SettingsPatch,
  SettingsView,
  SkillContent,
  SkillListItem,
  WorkspaceRowView,
  WorkspaceState,
} from "@durable-agents/contracts";
import { CHORD_PORT } from "@durable-agents/contracts";
import { ChordError, PluginError, type Ctx, type Reference } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import type { Watchable } from "@earendil-works/chord/watch";

import {
  openLocalLink,
  terminalConnectionFailure,
  type LocalLink,
  type RuntimeHandles,
} from "./connect.js";
import { createRecoveringLink, type RecoveringLink } from "./recovery.js";

/** Typed refusal before a runtime grant or after its UUID generation is retired. */
export class RuntimeUnavailableError extends Error {
  readonly code = "HOST_RUNTIME_UNAVAILABLE";
  constructor(readonly health: HostHealthView) {
    super("The shared runtime is not ready for this generation.");
    this.name = "RuntimeUnavailableError";
  }
}

/** One session handle: the thing every per-session call runs through. */
export type SessionHandle = Awaited<ReturnType<LocalLink["session"]>>;

/** The granted local Directory handle. */
export type DirectoryHandle = Reference<typeof Directory>;

/** The Chord call context the wrappers hand a run, so the page never imports Chord. */
export type CallContext = Ctx;

/**
 * What one call through a session handle produced. `skipped` covers both "there is no
 * link yet" and "the host did not grant this browser the local handle": the caller
 * draws nothing for either, which is why they share one case.
 */
export type SessionCall<T> =
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "skipped" }
  | { readonly status: "failed"; readonly cause: unknown };

/**
 * Whether one failure is the host's active-session refusal. Chord's wire error carries
 * code/message/reason but no details, so the gateway marks the refusal with the
 * `invalid/session-active` reason and the page asks `sessionActivity` for the list
 * (the recorded deviation D15). A failure that is not that refusal is not an admission
 * answer: the caller renders it as the host's own words, without a stop dialog.
 */
export function isSessionActiveRefusal(cause: unknown): boolean {
  return cause instanceof PluginError && cause.code === "session-active";
}

/** Only definitive pre-acceptance refusals allow the browser to mint a corrected attempt. */
export function classifyScheduleCreationFailure(
  cause: unknown,
): "refused" | "conflict" | "unknown" {
  if (cause instanceof ChordError && cause.code === "invalid" && cause.reason === "args")
    return "refused";
  if (!(cause instanceof PluginError)) return "unknown";
  switch (cause.code) {
    case "SCHEDULE_CREATION_CONFLICT":
      return "conflict";
    case "SCHEDULE_INVALID_TIMING":
    case "SCHEDULE_INVALID_TARGET":
    case "SCHEDULE_TARGET_ARCHIVED":
    case "input":
      return "refused";
    default:
      // Unknown/future plugin failures are not proof that acceptance never happened.
      return "unknown";
  }
}

/** One call through an opened session handle. */
export type SessionRun<T> = (session: SessionHandle, ctx: CallContext) => Promise<T>;

/** One call through the granted directory handle. */
export type DirectoryRun<T> = (directory: DirectoryHandle, ctx: CallContext) => Promise<T>;

/**
 * The connected browser client: the only surface the page gets from the transport.
 *
 * It owns the socket's lifecycle and every release. A handle released on one path and
 * not another is the leak this prevents, so callers never see a Chord host, a Chord ref
 * or a raw socket: they see a typed call that either answered, found nothing to run on,
 * or failed with the host's own cause.
 */
export interface LocalClient {
  /** Process-owned health remains available while the shared runtime is stopped. */
  health(): HostHealthView;
  subscribeHealth(listener: (health: HostHealthView) => void): () => void;
  generation(): string | null;
  /** An explicit user action only; no automatic retry or response replay. */
  recoverHost(request: HostRecoveryRequest): Promise<HostRecoveryResult>;
  /** The directory's granted session list: one subscription per page. */
  subscribeSessions(listener: (sessions: readonly SessionSummary[]) => void): () => void;
  /**
   * The workspace registry feed: ordered rows plus the global archive and pin sets.
   * The state arrives as one value, so a row and the sets it belongs to never split.
   */
  subscribeWorkspaces(listener: (state: WorkspaceState) => void): () => void;
  /** Create a session in a registered workspace on the granted directory; answers its UUID. */
  createSession(workspaceId: string): Promise<SessionCall<string>>;
  /** One cursor page of the directory's session list. */
  pageSessions(cursor?: string, limit?: number): Promise<SessionSummaryPage>;
  /** Ranked cross-session full-text matches over the committed logs. */
  searchSessions(query: string, limit?: number): Promise<readonly SessionSearchResult[]>;
  /** Hard-deletes one session and its lineage; an active one is refused or stopped. */
  deleteSession(sessionId: string, stopActivity?: boolean): Promise<readonly string[]>;
  /** Forks one session at its newest visible entry, or at a named visible entry. */
  forkSession(sessionId: string, entryId?: string): Promise<string>;
  /** The host catalog. The model picker asks for this when it opens. */
  loadModels(): Promise<readonly CatalogEntry[] | null>;
  /** One directory read for the workspace picker; rejects with the host's own message. */
  browseDirectory(path?: string): Promise<BrowseResult>;
  /** The one language server's operational status, or null when none is configured. */
  lspStatus(): Promise<LspStatusView>;
  /** Start or reuse one workspace's server instances and await their readiness. */
  lspWarm(workspaceRoot: string): Promise<LspStatusView>;
  /** Tear down the one server's instances. */
  lspRestart(): Promise<LspStatusView>;
  /** The one server's bounded operational log ring, newest optional. */
  lspLog(limit?: number): Promise<LspLogView>;
  /** The host's one settings document, its permission presets and its release facts. */
  readSettings(): Promise<SettingsView>;
  /** Merges one sparse settings patch and answers the complete new view. */
  writeSettings(patch: SettingsPatch): Promise<SettingsView>;
  /** Creates one workspace row from a picked path, or returns the row that path already has. */
  createWorkspace(
    path: string,
  ): Promise<{ readonly workspace: WorkspaceRowView; readonly created: boolean }>;
  /** Runs the host's first-use default when the registry is eligible; otherwise answers nothing. */
  initializeDefaultWorkspace(): Promise<WorkspaceRowView | undefined>;
  /** Renames one workspace row. The host trims and refuses a blank or duplicate title. */
  renameWorkspace(workspaceId: string, title: string): Promise<WorkspaceRowView>;
  /** Removes one workspace row. Files and session logs stay on disk. */
  deleteWorkspace(workspaceId: string): Promise<boolean>;
  /** Moves one workspace row before the anchor; an omitted anchor appends it. */
  moveWorkspace(workspaceId: string, beforeWorkspaceId?: string): Promise<string[]>;
  /** Moves a session inside its workspace before the anchor; an omitted anchor appends it. */
  moveSessionInWorkspace(
    workspaceId: string,
    sessionId: string,
    beforeSessionId?: string,
  ): Promise<WorkspaceRowView>;
  /** The running work that would refuse this session's archive; empty means inactive. */
  sessionActivity(sessionId: string): Promise<readonly SessionActivity[]>;
  /**
   * Archives a session in the registry set and drops its pin in the same write. An
   * active session is refused unless `stopActivity` asks the host to write the archive
   * and then stop its turn, running subagent sessions and background jobs.
   */
  archiveSession(sessionId: string, stopActivity?: boolean): Promise<string[]>;
  /** Removes a session from the registry archive set. */
  unarchiveSession(sessionId: string): Promise<string[]>;
  /** Pins a session and fronts it in its workspace membership; the newest pin is first. */
  pinSession(sessionId: string): Promise<string[]>;
  /** Removes a session from the registry pin set. */
  unpinSession(sessionId: string): Promise<string[]>;
  /** The host's scheduled tasks: the whole schedule as one frame. */
  subscribeSchedules(listener: (view: ScheduleView) => void): () => void;
  createSchedule(input: ScheduleCreateInput): Promise<SessionCall<ScheduleCreationResult>>;
  lookupScheduleCreation(
    input: ScheduleCreationLookupInput,
  ): Promise<SessionCall<ScheduleCreationLookupResult>>;
  /** Removes one task; resolves with the whole handles.schedule. */
  removeSchedule(id: string): Promise<ScheduleView>;
  /** Delivers the task's prompt now, without consuming its committed occurrence. */
  runNowSchedule(id: string): Promise<ScheduleView>;
  /** One call through a session handle, released on every path. */
  callSession<T>(sessionId: string, run: SessionRun<T>): Promise<SessionCall<T>>;
  /**
   * Loads one earlier page of committed entries into the session's window. The
   * window facts themselves arrive on the view feed; the answer only says whether
   * another page still exists.
   */
  loadEarlier(sessionId: string): Promise<SessionCall<{ hasMoreEarlier: boolean }>>;
  /**
   * Path-only ranked `@` candidates for the session's fixed cwd. The host owns the
   * index and the ranking; the trailing signal cancels this call's wait, and the
   * composer's abort of a superseded query reaches the host call through it.
   */
  loadFileReferences(
    sessionId: string,
    query: string,
    signal?: AbortSignal,
  ): Promise<SessionCall<readonly FileReferenceCandidate[]>>;
  /**
   * The other sessions this one may cite as `@session:<id>`, ranked metadata only.
   * The trailing signal cancels this call's wait, so a superseded menu query stops the
   * host read instead of leaving it running.
   */
  loadSessionReferences(
    sessionId: string,
    query: string,
    signal?: AbortSignal,
  ): Promise<SessionCall<readonly SessionReferenceCandidate[]>>;
  /**
   * The session's user-invocable skills for the composer menu. The host resolves them
   * from the session's fixed cwd without activating an agent; sorted by name.
   */
  loadSkills(sessionId: string): Promise<SessionCall<readonly SkillListItem[]>>;
  /**
   * One skill's full body for the preview dialog. A name the host does not know is an
   * ok call with an undefined value; skipped/failed cover the transport cases.
   */
  loadSkillContent(sessionId: string, name: string): Promise<SessionCall<SkillContent | undefined>>;
  recoveredInputsPage(sessionId: string, cursor?: string): Promise<SessionCall<RecoveredInputPage>>;
  resubmitRecoveredInput(
    sessionId: string,
    id: string,
  ): Promise<SessionCall<RecoveredInputSubmitResult>>;
  /** One call through the directory handle. */
  callDirectory<T>(run: DirectoryRun<T>): Promise<SessionCall<T>>;
  /** The session's live view feed, opened and released here so the page never holds a ref. */
  subscribeSessionView(sessionId: string, listener: (view: SessionView) => void): () => void;
  /** The page is going away: release the directory, the chord host and the socket. */
  close(): void;
  /** The socket dropped after the grants were held. Fires once; `close` does not fire it. */
  onLost(listener: () => void): () => void;
}

/**
 * Open the one browser connection. Throws when the backend is not listening or when it
 * did not grant the local directory; the provider paints that on its error line.
 */
export async function connectLocal(port = CHORD_PORT): Promise<LocalClient> {
  const link = await openLocalLink(port);
  const active = (): RuntimeHandles => {
    const handles = link.runtime();
    if (
      handles === null ||
      link.health().kind !== "ready" ||
      handles.generation !== link.health().generation
    ) {
      throw new RuntimeUnavailableError(link.health());
    }
    return handles;
  };

  /**
   * One call in a Chord root scope. The root carries the only cancellation that reaches
   * the host: a caller that aborts a superseded query releases its wait instead of
   * leaving it running.
   */
  async function run<T>(
    fn: (ctx: CallContext, handles: RuntimeHandles) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const handles = active();
    const value = await link.browser.root(
      (ctx) => fn(ctx, handles),
      signal === undefined ? BACKGROUND_CONTEXT : withAbortSignal(signal, BACKGROUND_CONTEXT),
    );
    if (link.runtime() !== handles || link.health().kind !== "ready")
      throw new RuntimeUnavailableError(link.health());
    return value;
  }

  /**
   * One watchable's values: Chord v2's `value` is the current revision and `watch` delivers
   * only later changes, so the first value is read before the watch opens. A revision that
   * landed between the read and the acquisition is delivered once more. The disposer stops
   * the watch, or stops it on arrival when the caller unsubscribed first.
   */
  function subscribe<T>(watchable: Watchable<T>, listener: (value: T) => void): () => void {
    let stopped = false;
    let stop: (() => void) | undefined;
    const current = watchable.value;
    listener(current);
    void watchable
      .watch(BACKGROUND_CONTEXT)
      .then((watch) => {
        if (stopped) {
          void watch.stop();
          return;
        }
        if (watch.value !== current) listener(watch.value);
        stop = () => {
          void watch.stop();
        };
        watch.start(async (call) => {
          if (!stopped && call.kind === "value") listener(call.value);
        });
      })
      .catch(() => {});
    return () => {
      stopped = true;
      stop?.();
    };
  }

  /**
   * One call through a session handle, released on every path. The client's own
   * methods share it so the open/release rule has one home.
   */
  async function throughSession<T>(
    sessionId: string,
    call: SessionRun<T>,
    signal?: AbortSignal,
  ): Promise<SessionCall<T>> {
    let opened: SessionHandle;
    let handles: RuntimeHandles;
    try {
      handles = active();
      opened = await link.session(sessionId);
      if (link.runtime() !== handles) {
        opened.release();
        throw new RuntimeUnavailableError(link.health());
      }
    } catch (cause) {
      return { status: "failed", cause };
    }
    const session = opened;
    try {
      // The root's own signal is what cancels the outbound call: a caller that aborts
      // a superseded `@` query releases its host wait instead of leaving it running.
      const value = await run((ctx) => call(session, ctx), signal);
      return { status: "ok", value };
    } catch (cause) {
      return { status: "failed", cause };
    } finally {
      session.release();
    }
  }

  /** Retire all old watches when the generation changes, then bind fresh handles. */
  function watchRuntime(bind: (handles: RuntimeHandles) => () => void): () => void {
    let stop: (() => void) | undefined;
    const rebind = () => {
      stop?.();
      stop = undefined;
      const handles = link.runtime();
      if (handles !== null && link.health().kind === "ready") stop = bind(handles);
    };
    const stopChanges = link.onChange(rebind);
    rebind();
    return () => {
      stopChanges();
      stop?.();
    };
  }

  return {
    health: () => link.health(),
    subscribeHealth(listener) {
      const stop = link.onChange(() => listener(link.health()));
      listener(link.health());
      return stop;
    },
    generation: () => link.runtime()?.generation ?? null,
    recoverHost(request) {
      return link.browser.root(
        (ctx) => link.healthHandle.recover(request, ctx),
        BACKGROUND_CONTEXT,
      );
    },
    subscribeSessions(listener) {
      return watchRuntime((handles) =>
        subscribe(handles.directory.sessions, (value) => {
          if (link.runtime() === handles) listener(value);
        }),
      );
    },
    subscribeSchedules(listener) {
      return watchRuntime((handles) =>
        subscribe(handles.schedule.tasks, (tasks) => {
          if (link.runtime() === handles) listener({ tasks });
        }),
      );
    },
    async createSchedule(input) {
      try {
        return {
          status: "ok",
          value: await run((ctx, handles) => handles.schedule.create(input, ctx)),
        };
      } catch (cause) {
        return { status: "failed", cause };
      }
    },
    async lookupScheduleCreation(input) {
      try {
        return {
          status: "ok",
          value: await run((ctx, handles) => handles.schedule.lookupCreation(input, ctx)),
        };
      } catch (cause) {
        return { status: "failed", cause };
      }
    },
    removeSchedule(id) {
      return run((ctx, handles) => handles.schedule.remove({ id }, ctx));
    },
    runNowSchedule(id) {
      return run((ctx, handles) => handles.schedule.runNow({ id }, ctx));
    },
    subscribeWorkspaces(listener) {
      return watchRuntime((handles) => {
        let rows: WorkspaceRowView[] | undefined;
        let archived: string[] | undefined;
        let pinned: string[] | undefined;
        let home: string | undefined;
        // The state arrives as four members; a listener sees it only once all of them
        // have a value, so it never renders rows against a set that has not hydrated yet.
        const publish = () => {
          if (
            rows === undefined ||
            archived === undefined ||
            pinned === undefined ||
            home === undefined
          ) {
            return;
          }
          if (link.runtime() !== handles) return;
          listener({
            workspaces: rows,
            archivedSessionIds: archived,
            pinnedSessionIds: pinned,
            home,
          });
        };
        const stops = [
          subscribe(handles.workspaces.workspaces, (value) => {
            rows = value;
            publish();
          }),
          subscribe(handles.workspaces.archivedSessionIds, (value) => {
            archived = value;
            publish();
          }),
          subscribe(handles.workspaces.pinnedSessionIds, (value) => {
            pinned = value;
            publish();
          }),
          subscribe(handles.workspaces.home, (value) => {
            home = value;
            publish();
          }),
        ];
        return () => {
          for (const stop of stops) stop();
        };
      });
    },
    async createSession(workspaceId) {
      try {
        const created = await run((ctx, handles) => handles.directory.create({ workspaceId }, ctx));
        return { status: "ok", value: created.id };
      } catch (cause) {
        return { status: "failed", cause };
      }
    },
    pageSessions(cursor, limit) {
      return run((ctx, handles) =>
        handles.directory.page(
          {
            ...(cursor === undefined ? {} : { cursor }),
            ...(limit === undefined ? {} : { limit }),
          },
          ctx,
        ),
      );
    },
    searchSessions(query, limit) {
      return run(async (ctx, handles) => {
        const searched = await handles.directory.search(
          { query, ...(limit === undefined ? {} : { limit }) },
          ctx,
        );
        return searched.results;
      });
    },
    deleteSession(sessionId, stopActivity) {
      return run(async (ctx, handles) => {
        const deleted = await handles.directory.delete(
          {
            id: sessionId,
            ...(stopActivity === undefined ? {} : { stopActivity }),
          },
          ctx,
        );
        return deleted.deletedSessionIds;
      });
    },
    forkSession(sessionId, entryId) {
      return run(async (ctx, handles) => {
        const forked = await handles.directory.fork(
          { id: sessionId, ...(entryId === undefined ? {} : { entryId }) },
          ctx,
        );
        return forked.id;
      });
    },
    async loadModels() {
      const listed = await run((ctx, handles) => handles.directory.models({}, ctx));
      return listed.models;
    },
    async browseDirectory(path) {
      return run((ctx, handles) =>
        handles.directory.browse({ ...(path === undefined ? {} : { path }) }, ctx),
      );
    },
    lspStatus() {
      return run((ctx, handles) => handles.lsp.readStatus({}, ctx));
    },
    lspWarm(workspaceRoot) {
      return run((ctx, handles) => handles.lsp.warm({ workspaceRoot }, ctx));
    },
    lspRestart() {
      return run((ctx, handles) => handles.lsp.restart({}, ctx));
    },
    lspLog(limit) {
      return run((ctx, handles) =>
        handles.lsp.log({ ...(limit === undefined ? {} : { limit }) }, ctx),
      );
    },
    readSettings() {
      return run((ctx, handles) => handles.settings.read({}, ctx));
    },
    writeSettings(patch) {
      return run((ctx, handles) => handles.settings.write(patch, ctx));
    },
    createWorkspace(path) {
      return run((ctx, handles) => handles.workspaces.create({ path }, ctx));
    },
    initializeDefaultWorkspace() {
      return run(
        async (ctx, handles) => (await handles.workspaces.initializeDefault({}, ctx)).workspace,
      );
    },
    renameWorkspace(workspaceId, title) {
      return run(
        async (ctx, handles) =>
          (await handles.workspaces.rename({ workspaceId, title }, ctx)).workspace,
      );
    },
    deleteWorkspace(workspaceId) {
      return run(
        async (ctx, handles) => (await handles.workspaces.delete({ workspaceId }, ctx)).deleted,
      );
    },
    moveWorkspace(workspaceId, beforeWorkspaceId) {
      return run(async (ctx, handles) => {
        const moved = await handles.workspaces.insertBefore(
          { workspaceId, ...(beforeWorkspaceId === undefined ? {} : { beforeWorkspaceId }) },
          ctx,
        );
        return moved.workspaceIds;
      });
    },
    moveSessionInWorkspace(workspaceId, sessionId, beforeSessionId) {
      return run(async (ctx, handles) => {
        const moved = await handles.workspaces.insertSessionBefore(
          {
            workspaceId,
            sessionId,
            ...(beforeSessionId === undefined ? {} : { beforeSessionId }),
          },
          ctx,
        );
        return moved.workspace;
      });
    },
    sessionActivity(sessionId) {
      return run(
        async (ctx, handles) =>
          (await handles.workspaces.sessionActivity({ sessionId }, ctx)).activity,
      );
    },
    archiveSession(sessionId, stopActivity) {
      return run(
        async (ctx, handles) =>
          (
            await handles.workspaces.archiveSession(
              { sessionId, ...(stopActivity === undefined ? {} : { stopActivity }) },
              ctx,
            )
          ).archivedSessionIds,
      );
    },
    unarchiveSession(sessionId) {
      return run(
        async (ctx, handles) =>
          (await handles.workspaces.unarchiveSession({ sessionId }, ctx)).archivedSessionIds,
      );
    },
    pinSession(sessionId) {
      return run(
        async (ctx, handles) =>
          (await handles.workspaces.pinSession({ sessionId }, ctx)).pinnedSessionIds,
      );
    },
    unpinSession(sessionId) {
      return run(
        async (ctx, handles) =>
          (await handles.workspaces.unpinSession({ sessionId }, ctx)).pinnedSessionIds,
      );
    },
    callSession: (sessionId, call) => throughSession(sessionId, call),
    loadEarlier(sessionId: string) {
      return throughSession(sessionId, (session, ctx) => session.loadEarlier({}, ctx));
    },
    loadFileReferences(sessionId, query, signal) {
      return throughSession(
        sessionId,
        async (session, ctx) => (await session.fileReferences({ query }, ctx)).candidates,
        signal,
      );
    },
    loadSessionReferences(sessionId, query, signal) {
      return throughSession(
        sessionId,
        async (session, ctx) => (await session.sessionReferences({ query }, ctx)).candidates,
        signal,
      );
    },
    loadSkills(sessionId: string) {
      return throughSession(
        sessionId,
        async (session, ctx) => (await session.skills({}, ctx)).skills,
      );
    },
    loadSkillContent(sessionId: string, name: string) {
      return throughSession(sessionId, async (session, ctx) => {
        const value = await session.skillContent({ name }, ctx);
        return value.skill;
      });
    },
    recoveredInputsPage(sessionId, cursor) {
      return throughSession(sessionId, (session, ctx) =>
        session.recoveredInputsPage(cursor === undefined ? {} : { cursor }, ctx),
      );
    },
    resubmitRecoveredInput(sessionId, id) {
      return throughSession(sessionId, (session, ctx) =>
        session.resubmitRecoveredInput({ id }, ctx),
      );
    },
    async callDirectory<T>(call: DirectoryRun<T>) {
      try {
        const value = await run((ctx, handles) => call(handles.directory, ctx));
        return { status: "ok", value };
      } catch (cause) {
        return { status: "failed", cause };
      }
    },
    subscribeSessionView(sessionId, listener) {
      return watchRuntime((handles) => {
        let handle: SessionHandle | null = null;
        let stop: (() => void) | null = null;
        let cancelled = false;
        void link
          .session(sessionId)
          .then((session) => {
            if (cancelled || link.runtime() !== handles) {
              session.release();
              return;
            }
            handle = session;
            stop = subscribe(session.view, (view) => {
              if (link.runtime() === handles) listener(view);
            });
          })
          // A failed open leaves the frame in its empty state; the client error line
          // already reports a backend that is not listening.
          .catch(() => {});
        return () => {
          cancelled = true;
          stop?.();
          handle?.release();
        };
      });
    },
    close() {
      link.close();
    },
    onLost(listener) {
      return link.onLost(listener);
    },
  };
}

/**
 * The page's connection: opens the localhost socket, and when it drops reopens
 * with upstream's backoff. The returned client is null until a grant succeeds, and
 * again while a replacement is in flight. Replacing it is how a held session
 * view re-subscribes.
 *
 * A retryable carrier loss keeps that backoff; a terminal protocol or business
 * refusal (the host's contract changed, or it no longer authorizes this page) latches
 * `failed` instead, and only a page reload clears it.
 */
export function connectRecovering(port = CHORD_PORT): RecoveringLink<LocalClient> {
  return createRecoveringLink({
    open: () => connectLocal(port),
    describeFailure: terminalConnectionFailure,
  });
}
