import { useCallback, useEffect, useRef, useState } from "react";
import type { SkillContent, SkillListItem } from "@durable-agents/contracts";

import type { SessionCall } from "../../client.tsx";
import { errorMessage } from "../../lib/error-message.ts";

/**
 * The two connection wrappers these hooks need, named structurally: the app seam (`client.tsx`)
 * stays the only module that imports the browser connection package, so the hooks take the
 * shape of the connected client the provider already hands the route. The real client the
 * provider exposes satisfies it; the tests' fakes do too.
 */
export type SkillReadLink = {
  loadSkills(sessionId: string): Promise<SessionCall<readonly SkillListItem[]>>;
  loadSkillContent(sessionId: string, name: string): Promise<SessionCall<SkillContent | undefined>>;
};

/** The absent catalog, one identity: no read has landed, or the read failed. */
const NO_SKILLS: readonly SkillListItem[] = [];

/** The one catalog read the cache holds, keyed by the session it was read for. */
type CatalogRead = {
  readonly sessionId: string;
  readonly skills: readonly SkillListItem[];
};

export type SkillCatalog = {
  /**
   * The open session's user-invocable skills. Empty until the first read lands and before a
   * new session's read settles, so the menu draws no Skills group rather than another
   * session's rows. A failed read keeps the last good rows.
   */
  readonly skills: readonly SkillListItem[];
};

/**
 * The composer's user-invocable skill catalog, read through the app-only connection wrapper.
 *
 * Reads follow two triggers: once when a session opens with a ready runtime (the host serves a
 * cold session without activating an agent), and again on every `/` open, so a skill installed
 * or removed while the session stays open appears on the next menu open with no submit. A read
 * waits for the runtime generation: the client publishes its link as soon as health is granted
 * and acquires the runtime handles after, so asking earlier is refused by the connection and
 * would log a normal cold start as a failure. A failed read leaves the group omitted (upstream's
 * own failure tier — no error row) and the next open retries, because a failure never replaces
 * the cached rows.
 *
 * The effects key on primitives (the session id, whether a client exists, and whether its
 * runtime is ready), never on the client object's identity: a provider may hand a fresh object
 * per render, and an effect keyed on that identity would re-run forever. The rows themselves
 * are derived from the read in render (`read.sessionId === sessionId`), so a session switch
 * needs no clearing setState.
 * @param link - the connected client, or null before the socket is up.
 * @param sessionId - the open session; absent draws no group and performs no read.
 * @param menuOpen - the `/` menu is showing, the trigger that re-reads the catalog.
 * @param runtimeReady - the client's runtime generation is granted; false holds every read.
 * @returns the rows for the open session.
 */
export function useSkillCatalog(
  link: SkillReadLink | null,
  sessionId: string | undefined,
  menuOpen: boolean,
  runtimeReady: boolean,
): SkillCatalog {
  const [read, setRead] = useState<CatalogRead | null>(null);
  /** The session read that is in flight, so the session-open and menu-open triggers single-flight. */
  const inFlight = useRef<string | null>(null);
  /** The current transport, read by the fetch without making every render change its identity. */
  const linkRef = useRef<SkillReadLink | null>(link);
  useEffect(() => {
    linkRef.current = link;
  }, [link]);
  /** The session a late read may still answer for; a switch or a lost socket retires it. */
  const activeSession = useRef<string | undefined>(sessionId);
  const linked = link !== null;

  const fetchFor = useCallback((id: string): void => {
    const client = linkRef.current;
    if (client === null || inFlight.current === id) return;
    inFlight.current = id;
    void (async () => {
      const call = await client.loadSkills(id);
      if (inFlight.current === id) inFlight.current = null;
      // A session switch owns the cache now: the late answer must not publish rows for
      // the session it was asked about.
      if (activeSession.current !== id) return;
      if (call.status === "failed") {
        // A failed read is the omitted group, not a page error: it leaves the last good
        // rows in place, and the next menu open retries. The log keeps it observable.
        console.error("[skills] catalog read failed:", call.cause);
        return;
      }
      if (call.status !== "ok") return;
      setRead({ sessionId: id, skills: call.value });
    })();
  }, []);

  // Session open (and a reconnect): the rows belong to the session and the transport
  // generation, so a switch retires the in-flight read and reads once for the new session;
  // the rows derive from the read's session id, so the new session draws none until it lands.
  // The grant is a second dependency, not an early no-op: a cold link publishes before its
  // runtime handles exist, and becoming ready must issue the read that could not run yet.
  useEffect(() => {
    activeSession.current = sessionId;
    inFlight.current = null;
    if (sessionId === undefined || !linked || !runtimeReady) return;
    fetchFor(sessionId);
  }, [fetchFor, linked, runtimeReady, sessionId]);

  // Every `/` open re-reads. The previous rows stay on screen while the read lands, so a
  // catalog that changed on disk shows up on the next open without a submit. A menu opened
  // during a runtime outage waits for the grant instead of logging a refusal.
  useEffect(() => {
    if (!menuOpen || sessionId === undefined || !linked || !runtimeReady) return;
    fetchFor(sessionId);
  }, [fetchFor, linked, menuOpen, runtimeReady, sessionId]);

  return {
    skills: read !== null && read.sessionId === sessionId ? read.skills : NO_SKILLS,
  };
}

/** The preview dialog's state: the read it owns, the skill it holds, and its failure sentence. */
export type SkillPreview = {
  readonly open: boolean;
  readonly skill: SkillContent | undefined;
  readonly loading: boolean;
  readonly error: string | null;
  /** Opens the dialog for one name and reads the definition through the app-only wrapper. */
  readonly openSkill: (name: string) => void;
  /** The dialog's own open change: closing clears the read it superseded. */
  readonly setOpen: (open: boolean) => void;
};

/** The dialog's whole state, including the session the read belongs to. */
type PreviewState = {
  readonly sessionId: string | undefined;
  readonly open: boolean;
  readonly skill: SkillContent | undefined;
  readonly loading: boolean;
  readonly error: string | null;
};

/** The closed dialog: the resting state and the close reset. */
const CLOSED: PreviewState = {
  sessionId: undefined,
  open: false,
  skill: undefined,
  loading: false,
  error: null,
};

/**
 * The skill preview dialog's state: a chip click reads one full definition and opens the
 * dialog with it. The read is last-click-wins (a second chip supersedes the first), a close
 * supersedes an in-flight read, and the open state is derived from the session and the
 * transport it was opened under — so a session switch or a lost socket closes the dialog in
 * render without an effect that would clear state after the fact.
 * @param link - the connected client, or null before the socket is up.
 * @param sessionId - the session whose cwd resolves the skill; absent reads nothing.
 * @returns the dialog state and its two actions.
 */
export function useSkillPreview(
  link: SkillReadLink | null,
  sessionId: string | undefined,
): SkillPreview {
  const [state, setState] = useState<PreviewState>(CLOSED);
  /** The click generation: only the newest read may settle the dialog. */
  const generation = useRef(0);
  const linked = link !== null;

  const openSkill = useCallback(
    (name: string): void => {
      if (link === null || sessionId === undefined) return;
      const id = ++generation.current;
      setState({ sessionId, open: true, skill: undefined, loading: true, error: null });
      void (async () => {
        const call = await link.loadSkillContent(sessionId, name);
        if (id !== generation.current) return;
        if (call.status === "ok") {
          setState({ sessionId, open: true, skill: call.value, loading: false, error: null });
          return;
        }
        if (call.status === "failed") {
          setState({
            sessionId,
            open: true,
            skill: undefined,
            loading: false,
            error: errorMessage(call.cause, "Could not load the skill"),
          });
          return;
        }
        setState({
          sessionId,
          open: true,
          skill: undefined,
          loading: false,
          error: "The page is not connected to the host.",
        });
      })();
    },
    [link, sessionId],
  );

  const setOpen = useCallback(
    (open: boolean): void => {
      generation.current += 1;
      setState(
        open ? { sessionId, open: true, skill: undefined, loading: false, error: null } : CLOSED,
      );
    },
    [sessionId],
  );

  // The dialog belongs to the session and transport it was opened under: a switch or a lost
  // socket derives it closed in this render instead of clearing state from an effect.
  const visible = linked && state.sessionId === sessionId && state.open;
  return {
    open: visible,
    skill: visible ? state.skill : undefined,
    loading: visible ? state.loading : false,
    error: visible ? state.error : null,
    openSkill,
    setOpen,
  };
}
