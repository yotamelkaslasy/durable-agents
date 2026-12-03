import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  CHORD_PORT,
  type CatalogEntry,
  type HostHealthView,
  type HostRecoveryResult,
  type LspLogView,
  type LspStatusView,
  type SessionActivity,
  type SessionSearchResult,
  type SessionSummary,
  type SessionSummaryPage,
  type SettingsPatch,
  type ScheduleTaskView,
  type ScheduleCreateInput,
  type ScheduleCreationResult,
  type ScheduleCreationLookupInput,
  type ScheduleCreationLookupResult,
  type SettingsView,
  type WorkspaceRowView,
  type WorkspaceState,
} from "@durable-agents/contracts";
import {
  connectRecovering,
  type ConnectionFailure,
  type ConnectionPhase,
  type DirectoryRun,
  type LocalClient,
  type SessionCall,
  type SessionRun,
} from "@durable-agents/client-connection";
import { errorMessage } from "./lib/error-message.ts";

/** Re-exported for the route modules: the app names the call result, not the package. */
export type {
  ConnectionFailure,
  ConnectionPhase,
  SessionCall,
  SessionRun,
} from "@durable-agents/client-connection";
/**
 * Re-exported for the rail: the archive admission predicate is a pure function of the
 * caught failure, so it rides the app seam with the call result rather than the client
 * object. Keeping it here preserves the seam rule that only this file imports the
 * connection package.
 */
export {
  isSessionActiveRefusal,
  classifyScheduleCreationFailure,
} from "@durable-agents/client-connection";

/** The empty values a not-yet-hydrated registry hands the page, one identity each. */
const NO_WORKSPACES: readonly WorkspaceRowView[] = [];
const NO_SCHEDULES: readonly ScheduleTaskView[] = [];
const NO_IDS: readonly string[] = [];

/** The refusal every workspace mutation answers before the socket is connected. */
const NOT_CONNECTED = "The host is not connected.";

function scheduleCallValue<T>(result: SessionCall<T>): T {
  switch (result.status) {
    case "ok":
      return result.value;
    case "failed":
      throw result.cause;
    case "skipped":
      throw new Error("Schedule outcome is unknown. Keep the saved attempt for reconciliation.");
    default:
      return assertNever(result);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected schedule call outcome: ${String(value)}`);
}

interface ClientValue {
  /** The connected client, or null until the socket is up. The transport never leaves it. */
  link: LocalClient | null;
  health: HostHealthView | null;
  generation: string | null;
  runtimeReady: boolean;
  recoverHost: () => Promise<HostRecoveryResult>;
  sessions: readonly SessionSummary[];
  listed: boolean;
  error: string | null;
  port: number;
  /** The registry's ordered rows. Empty until `workspacesListed`; the page then renders again. */
  workspaces: readonly WorkspaceRowView[];
  /** True once the whole workspace state (rows plus both sets) has arrived. */
  workspacesListed: boolean;
  /** Both directory feeds belong to the live connection and runtime generation. */
  directoryCurrent: boolean;
  /** Archived session ids, from the registry's own set — the archive truth after adoption. */
  archivedSessionIds: readonly string[];
  /** Pinned session ids, most recently pinned first; the rail fronts these rows. */
  pinnedSessionIds: readonly string[];
  /** The host account's home directory, for the workspace card's path abbreviation. */
  home: string;
  /**
   * Creates one session in a registered workspace. The workspace is chosen before
   * creation because a session's cwd never moves; `null` means the host refused it and
   * this provider painted the cause on its error line.
   */
  createSession: (workspaceId: string) => Promise<string | null>;
  /** One cursor page of the session list, in the host's stable order. */
  pageSessions: (cursor?: string, limit?: number) => Promise<SessionSummaryPage>;
  /** Ranked cross-session full-text matches over the committed logs. */
  searchSessions: (query: string, limit?: number) => Promise<readonly SessionSearchResult[]>;
  /** Hard-deletes one session lineage; an active lineage is refused or stopped first. */
  deleteSession: (sessionId: string, stopActivity?: boolean) => Promise<readonly string[]>;
  /** Forks one session at its newest visible entry, or at a named visible entry. */
  forkSession: (sessionId: string, entryId?: string) => Promise<string>;
  /** Creates one registry row from a picked path, or answers the row that path already has. */
  createWorkspace: (path: string) => Promise<{ workspace: WorkspaceRowView; created: boolean }>;
  /** Renames one workspace row; the host trims and refuses a blank or duplicate title. */
  renameWorkspace: (workspaceId: string, title: string) => Promise<WorkspaceRowView>;
  /** Removes one workspace row. Files and session logs stay on disk. */
  deleteWorkspace: (workspaceId: string) => Promise<boolean>;
  /** Moves one workspace row before the anchor; an omitted anchor appends it. */
  moveWorkspace: (workspaceId: string, beforeWorkspaceId?: string) => Promise<string[]>;
  /** Moves one session inside its workspace before the anchor; an omitted anchor appends it. */
  moveSessionInWorkspace: (
    workspaceId: string,
    sessionId: string,
    beforeSessionId?: string,
  ) => Promise<WorkspaceRowView>;
  /** The running work that would refuse this session's archive; empty means inactive. */
  sessionActivity: (sessionId: string) => Promise<readonly SessionActivity[]>;
  /**
   * Archives a session in the registry set and drops its pin in the same write. An
   * active session is refused unless `stopActivity` asks the host to stop its turn,
   * running subagent sessions and background jobs first.
   */
  archiveSession: (sessionId: string, stopActivity?: boolean) => Promise<string[]>;
  /** Removes a session from the registry archive set. */
  unarchiveSession: (sessionId: string) => Promise<string[]>;
  /** Pins a session and fronts it in its workspace membership; the newest pin is first. */
  pinSession: (sessionId: string) => Promise<string[]>;
  /** Removes a session from the registry pin set. */
  unpinSession: (sessionId: string) => Promise<string[]>;
  /** The host's scheduled tasks, oldest first; empty until the frame arrives. */
  schedules: readonly ScheduleTaskView[];
  /** True once any schedule state frame has arrived; a disconnect keeps the last known list. */
  schedulesListed: boolean;
  /** The list belongs to the connected link; false while it is stale or awaiting a new frame. */
  schedulesCurrent: boolean;
  /** Idempotent browser creation; the committed feed remains the only task store. */
  createSchedule: (input: ScheduleCreateInput) => Promise<ScheduleCreationResult>;
  lookupScheduleCreation: (
    input: ScheduleCreationLookupInput,
  ) => Promise<ScheduleCreationLookupResult>;
  /** Delivers one task's prompt now, without consuming its occurrence. */
  runNowSchedule: (id: string) => Promise<void>;
  /** Removes one scheduled task. */
  removeSchedule: (id: string) => Promise<void>;
  /** Host catalog. The model picker asks for this when it opens. */
  loadModels: () => Promise<readonly CatalogEntry[] | null>;
  /** The one language server's operational status, or null when none is configured. */
  lspStatus: () => Promise<LspStatusView>;
  /** Start or reuse one workspace's server instances and await their readiness. */
  lspWarm: (workspaceRoot: string) => Promise<LspStatusView>;
  /** Tear down the one server's language-server processes. */
  lspRestart: () => Promise<LspStatusView>;
  /** The one server's bounded operational log ring. */
  lspLog: (limit?: number) => Promise<LspLogView>;
  /** The host's resolved settings and release facts. */
  readSettings: () => Promise<SettingsView>;
  /** Merge one settings patch and return the full view. */
  writeSettings: (patch: SettingsPatch) => Promise<SettingsView>;
  /**
   * One call through a session handle. The open guard, the local-kind check, the root
   * the call runs in and the `release` all live in the connection package rather than at
   * each call site: a handle released on one path and not another is the leak this
   * prevents.
   */
  callSession: <T>(sessionId: string, run: SessionRun<T>) => Promise<SessionCall<T>>;
  /** One call through the directory handle; the socket never leaves the connection package. */
  callDirectory: <T>(run: DirectoryRun<T>) => Promise<SessionCall<T>>;
  /** The socket's recovery phase. The shell's status dot is the only reader. */
  connection: ConnectionPhase;
  /**
   * Why the connection is terminal, or null. A terminal refusal is never retried: the
   * shell's only outcome is a reload, which loads code matching the host again.
   */
  connectionFailure: ConnectionFailure | null;
  /** Drop the current socket and open again immediately; a terminal failure ignores it. */
  reconnect: () => void;
}

const ClientContext = createContext<ClientValue | null>(null);

export function useClient(): ClientValue {
  const value = useContext(ClientContext);
  if (value === null) throw new Error("useClient must be used inside ClientProvider");
  return value;
}

/**
 * The React provider over the one connection package: it owns the connect effect, the
 * session-list and workspace-registry feeds and the page's error line. It never opens a
 * socket and never touches a Chord ref — `connectRecovering` does both, and reopens the
 * socket when it drops.
 *
 * Workspace mutations throw the host's own cause: the rail and the chip render a refusal
 * in the host's words, and a `null`/boolean the caller could not tell from "nothing to do"
 * would lose it. Session creation keeps its `null` answer because that wrapper already
 * paints a session-creation failure on this provider's line.
 */
export function ClientProvider({ children }: { children: ReactNode }) {
  const [link, setLink] = useState<LocalClient | null>(null);
  const [sessions, setSessions] = useState<readonly SessionSummary[]>([]);
  const [listed, setListed] = useState(false);
  const [workspaceState, setWorkspaceState] = useState<WorkspaceState | null>(null);
  const [workspacesListed, setWorkspacesListed] = useState(false);
  const [sessionStamp, setSessionStamp] = useState<{
    link: LocalClient;
    generation: string;
  } | null>(null);
  const [workspaceStamp, setWorkspaceStamp] = useState<{
    link: LocalClient;
    generation: string;
  } | null>(null);
  const [scheduleState, setScheduleState] = useState<{
    readonly link: LocalClient;
    readonly generation: string;
    readonly tasks: readonly ScheduleTaskView[];
  } | null>(null);
  const [health, setHealth] = useState<HostHealthView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connection, setConnection] = useState<ConnectionPhase>("reconnecting");
  const [connectionFailure, setConnectionFailure] = useState<ConnectionFailure | null>(null);
  const reconnectRef = useRef<(() => void) | null>(null);
  const currentRef = useRef<LocalClient | null>(null);
  const connectionRef = useRef<ConnectionPhase>("reconnecting");
  const stopSessionsRef = useRef<() => void>(() => {});
  const stopWorkspacesRef = useRef<() => void>(() => {});
  const stopSchedulesRef = useRef<() => void>(() => {});
  const stopHealthRef = useRef<() => void>(() => {});

  useEffect(() => {
    const owner = connectRecovering();
    reconnectRef.current = () => owner.reconnect();
    const stopOwner = owner.subscribe((phase, next, failure) => {
      connectionRef.current = phase;
      setConnection(phase);
      setConnectionFailure(failure);
      if (next === currentRef.current) return;
      stopSessionsRef.current();
      stopWorkspacesRef.current();
      stopSchedulesRef.current();
      stopHealthRef.current();
      stopSchedulesRef.current = () => {};
      stopHealthRef.current = () => {};
      currentRef.current = next;
      setLink(next);
      setHealth(next?.health() ?? null);
      if (next === null) return;
      stopHealthRef.current = next.subscribeHealth((value) => {
        if (currentRef.current !== next) return;
        setHealth(value);
      });
      setError(null);
      stopSessionsRef.current = next.subscribeSessions((value) => {
        const current = next.health();
        if (
          currentRef.current !== next ||
          current.kind !== "ready" ||
          next.generation() !== current.generation
        )
          return;
        setSessions(value);
        setListed(true);
        setSessionStamp({ link: next, generation: current.generation });
      });
      // The registry state arrives whole, so the rail never draws rows against a set
      // that has not hydrated: the caller waits on `workspacesListed`.
      stopWorkspacesRef.current = next.subscribeWorkspaces((value) => {
        const current = next.health();
        if (
          currentRef.current !== next ||
          current.kind !== "ready" ||
          next.generation() !== current.generation
        )
          return;
        setWorkspaceState(value);
        setWorkspacesListed(true);
        setWorkspaceStamp({ link: next, generation: current.generation });
      });
      // The schedule is host-global, not per session: one frame, replaced as it changes.
      stopSchedulesRef.current = next.subscribeSchedules((value) => {
        // An old connection cannot replace the new link's facts after its release.
        if (currentRef.current !== next) return;
        const current = next.health();
        if (current.kind !== "ready" || next.generation() !== current.generation) return;
        setScheduleState({ link: next, generation: current.generation, tasks: value.tasks });
      });
    });
    const onOnline = () => owner.setOnline(true);
    const onOffline = () => owner.setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    owner.setOnline(window.navigator.onLine);
    owner.start();
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      stopOwner();
      stopSessionsRef.current();
      stopWorkspacesRef.current();
      stopSchedulesRef.current();
      stopHealthRef.current();
      currentRef.current = null;
      reconnectRef.current = null;
      owner.close();
    };
  }, []);

  const runtimeReady =
    connection === "connected" &&
    link !== null &&
    health?.kind === "ready" &&
    link.generation() === health.generation;
  const generation = runtimeReady && health.kind === "ready" ? health.generation : null;
  const requireReady = useCallback((): LocalClient => {
    const current = currentRef.current;
    if (current === null || current !== link || connectionRef.current !== "connected")
      throw new Error(NOT_CONNECTED);
    const state = current.health();
    if (state.kind !== "ready" || current.generation() !== state.generation) {
      throw new Error("The host runtime is unavailable. Last received views may be stale.");
    }
    return current;
  }, [link]);
  const recoverHost = useCallback(async (): Promise<HostRecoveryResult> => {
    const current = currentRef.current;
    if (current === null) throw new Error(NOT_CONNECTED);
    const observed = current.health();
    if (observed.kind !== "unavailable" || !observed.recoveryAllowed) {
      throw new Error("Recovery is not available from the current host health.");
    }
    return current.recoverHost({
      expectedGeneration: observed.generation,
      recoveryToken: observed.recoveryToken,
    });
  }, []);

  const createSession = useCallback(
    async (workspaceId: string) => {
      if (!runtimeReady || link === null || currentRef.current !== link) return null;
      setError(null);
      const created = await requireReady().createSession(workspaceId);
      if (created.status === "ok") return created.value;
      if (created.status === "failed") {
        setError(errorMessage(created.cause, "Could not create a session"));
      }
      return null;
    },
    [link, runtimeReady, requireReady],
  );

  const pageSessions = useCallback(
    async (cursor?: string, limit?: number) => {
      return requireReady().pageSessions(cursor, limit);
    },
    [requireReady],
  );

  const searchSessions = useCallback(
    async (query: string, limit?: number) => {
      if (!runtimeReady || link === null) return [];
      return requireReady().searchSessions(query, limit);
    },
    [link, runtimeReady, requireReady],
  );

  const deleteSession = useCallback(
    async (sessionId: string, stopActivity?: boolean) => {
      return requireReady().deleteSession(sessionId, stopActivity);
    },
    [requireReady],
  );

  const forkSession = useCallback(
    async (sessionId: string, entryId?: string) => {
      return requireReady().forkSession(sessionId, entryId);
    },
    [requireReady],
  );

  const createWorkspace = useCallback(
    async (path: string) => {
      return requireReady().createWorkspace(path);
    },
    [requireReady],
  );

  const renameWorkspace = useCallback(
    async (workspaceId: string, title: string) => {
      return requireReady().renameWorkspace(workspaceId, title);
    },
    [requireReady],
  );

  const deleteWorkspace = useCallback(
    async (workspaceId: string) => {
      return requireReady().deleteWorkspace(workspaceId);
    },
    [requireReady],
  );

  const moveWorkspace = useCallback(
    async (workspaceId: string, beforeWorkspaceId?: string) => {
      return requireReady().moveWorkspace(workspaceId, beforeWorkspaceId);
    },
    [requireReady],
  );

  const moveSessionInWorkspace = useCallback(
    async (workspaceId: string, sessionId: string, beforeSessionId?: string) => {
      return requireReady().moveSessionInWorkspace(workspaceId, sessionId, beforeSessionId);
    },
    [requireReady],
  );

  const sessionActivity = useCallback(
    async (sessionId: string) => {
      return requireReady().sessionActivity(sessionId);
    },
    [requireReady],
  );

  const archiveSession = useCallback(
    async (sessionId: string, stopActivity?: boolean) => {
      return requireReady().archiveSession(sessionId, stopActivity);
    },
    [requireReady],
  );

  const unarchiveSession = useCallback(
    async (sessionId: string) => {
      return requireReady().unarchiveSession(sessionId);
    },
    [requireReady],
  );

  const pinSession = useCallback(
    async (sessionId: string) => {
      return requireReady().pinSession(sessionId);
    },
    [requireReady],
  );

  const unpinSession = useCallback(
    async (sessionId: string) => {
      return requireReady().unpinSession(sessionId);
    },
    [requireReady],
  );

  const loadModels = useCallback(
    async () => (!runtimeReady || link === null ? null : requireReady().loadModels()),
    [link, runtimeReady, requireReady],
  );

  const lspStatus = useCallback(async () => {
    return requireReady().lspStatus();
  }, [requireReady]);

  const lspWarm = useCallback(
    async (workspaceRoot: string) => {
      return requireReady().lspWarm(workspaceRoot);
    },
    [requireReady],
  );

  const lspRestart = useCallback(async () => {
    return requireReady().lspRestart();
  }, [requireReady]);

  const lspLog = useCallback(
    async (limit?: number) => {
      return requireReady().lspLog(limit);
    },
    [requireReady],
  );

  const readSettings = useCallback(async () => {
    return requireReady().readSettings();
  }, [requireReady]);

  const writeSettings = useCallback(
    async (patch: SettingsPatch) => {
      return requireReady().writeSettings(patch);
    },
    [requireReady],
  );

  const createSchedule = useCallback(
    async (input: ScheduleCreateInput): Promise<ScheduleCreationResult> => {
      return scheduleCallValue(await requireReady().createSchedule(input));
    },
    [requireReady],
  );

  const lookupScheduleCreation = useCallback(
    async (input: ScheduleCreationLookupInput): Promise<ScheduleCreationLookupResult> => {
      return scheduleCallValue(await requireReady().lookupScheduleCreation(input));
    },
    [requireReady],
  );

  const runNowSchedule = useCallback(
    async (id: string) => {
      await requireReady().runNowSchedule(id);
    },
    [requireReady],
  );

  const removeSchedule = useCallback(
    async (id: string) => {
      await requireReady().removeSchedule(id);
    },
    [requireReady],
  );

  const callSession = useCallback(
    async <T,>(sessionId: string, run: SessionRun<T>): Promise<SessionCall<T>> =>
      !runtimeReady ||
      link === null ||
      currentRef.current !== link ||
      connectionRef.current !== "connected" ||
      link.health().kind !== "ready"
        ? { status: "skipped" }
        : link.callSession(sessionId, run),
    [link, runtimeReady],
  );

  const callDirectory = useCallback(
    async <T,>(run: DirectoryRun<T>): Promise<SessionCall<T>> =>
      !runtimeReady ||
      link === null ||
      currentRef.current !== link ||
      connectionRef.current !== "connected" ||
      link.health().kind !== "ready"
        ? { status: "skipped" }
        : link.callDirectory(run),
    [link, runtimeReady],
  );

  return (
    <ClientContext.Provider
      value={{
        link,
        health,
        generation,
        runtimeReady,
        recoverHost,
        sessions,
        listed,
        error,
        port: CHORD_PORT,
        workspaces: workspaceState?.workspaces ?? NO_WORKSPACES,
        workspacesListed,
        directoryCurrent:
          runtimeReady &&
          sessionStamp?.link === link &&
          workspaceStamp?.link === link &&
          sessionStamp.generation === generation &&
          workspaceStamp.generation === generation,
        archivedSessionIds: workspaceState?.archivedSessionIds ?? NO_IDS,
        pinnedSessionIds: workspaceState?.pinnedSessionIds ?? NO_IDS,
        home: workspaceState?.home ?? "",
        createSession,
        pageSessions,
        searchSessions,
        deleteSession,
        forkSession,
        createWorkspace,
        renameWorkspace,
        deleteWorkspace,
        moveWorkspace,
        moveSessionInWorkspace,
        sessionActivity,
        archiveSession,
        unarchiveSession,
        pinSession,
        unpinSession,
        schedules: scheduleState?.tasks ?? NO_SCHEDULES,
        schedulesListed: scheduleState !== null,
        schedulesCurrent:
          runtimeReady && scheduleState?.link === link && scheduleState.generation === generation,
        createSchedule,
        lookupScheduleCreation,
        runNowSchedule,
        removeSchedule,
        loadModels,
        lspStatus,
        lspWarm,
        lspRestart,
        lspLog,
        readSettings,
        writeSettings,
        callSession,
        callDirectory,
        connection,
        connectionFailure,
        reconnect: () => reconnectRef.current?.(),
      }}
    >
      {children}
    </ClientContext.Provider>
  );
}
