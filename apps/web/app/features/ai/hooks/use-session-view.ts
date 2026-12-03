import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { SessionView } from "@durable-agents/contracts";

import type { SessionCall, useClient } from "../../../client.tsx";
import { errorMessage } from "../../../lib/error-message.ts";

/** One page-local queued submission: the "Sending…" row the dock echoes until the host
 * carries the returned submission id on the view's queue. */
export type PendingSend = {
  readonly id: string;
  readonly text: string;
  /** The submitted attachment names; the wire carries no preview for a pending row. */
  readonly attachments?: readonly string[];
};

/**
 * An earlier page the page has asked the host for, while its re-presented frame is in
 * flight. The baseline is the loaded entry count at the click, so the busy state ends on
 * the frame that grew the window, not merely on the call's answer. The object is also the
 * call's token: a continuation applies its answer only while this identity still owns the
 * busy state.
 */
type EarlierRequest = {
  readonly sessionId: string;
  readonly baseline: number;
};

/** The absent view: one identity, so `view === EMPTY_SESSION_VIEW` is the pre-open frame. */
export const EMPTY_SESSION_VIEW: SessionView = {
  sessionId: "",
  entries: [],
  running: false,
  usage: null,
  model: null,
  thinkingLevel: "off",
  thinkingLevels: ["off"],
  blank: true,
};

/** The page's one session-handle call, named through the app seam's `useClient`. */
export type CallSession = ReturnType<typeof useClient>["callSession"];
/** The page's error line, as the route's `useState` hands it out. */
export type SetSendError = Dispatch<SetStateAction<string | null>>;
/**
 * The queued-echo setter. Stop parks the captured echoes instead of dropping them, and a failed
 * abort puts back any echo a racing frame settled.
 */
export type SetPendingSends = Dispatch<SetStateAction<readonly PendingSend[]>>;
/** The pending idle-send marker, cleared by the render adjustment or a failed send. */
export type SetTranscriptSubmit = Dispatch<SetStateAction<string | undefined>>;

/**
 * The connected client reads this hook needs, named structurally: the app seam
 * (`client.tsx`) stays the only module that imports the browser connection package, and
 * the real client the provider exposes satisfies this shape.
 */
type SessionViewLink = {
  subscribeSessionView(sessionId: string, listener: (view: SessionView) => void): () => void;
  loadEarlier(sessionId: string): Promise<SessionCall<{ hasMoreEarlier: boolean }>>;
};

/** The shared state the view hook needs from the route. */
type SessionViewOptions = {
  readonly sessionId: string | undefined;
  readonly link: SessionViewLink | null;
  readonly generation?: string | null;
  readonly runtimeReady?: boolean;
  readonly callSession: CallSession;
  readonly setSendError: SetSendError;
};

/** The session frame, the page-local echoes around it, and the earlier-page busy state. */
type SessionViewState = {
  readonly view: SessionView;
  readonly viewStale: boolean;
  readonly pendingSends: readonly PendingSend[];
  readonly setPendingSends: SetPendingSends;
  readonly transcriptSubmit: string | undefined;
  readonly setTranscriptSubmit: SetTranscriptSubmit;
  readonly loadingEarlier: boolean;
  readonly onLoadEarlier: () => Promise<void>;
};

/**
 * The open session's view frame and the page-local state that trails it: the queued-echo
 * rows the host has not carried yet, the pending idle-send marker, and the earlier-page
 * request. The hook owns every effect and render-time adjustment that belongs to the frame,
 * so the route only composes it and renders the facts.
 * @param sessionId - the open session; absent draws the empty frame.
 * @param link - the connected client, or null before the socket is up.
 * @param callSession - the session handle call, used by the acknowledgement.
 * @param setSendError - the page's error line, cleared when the session changes.
 * @returns the frame, the echo state and the earlier-page machinery.
 */
export function useSessionView({
  sessionId,
  link,
  generation,
  runtimeReady = true,
  callSession,
  setSendError,
}: SessionViewOptions): SessionViewState {
  const [view, setView] = useState<SessionView>(EMPTY_SESSION_VIEW);
  const [frameOwner, setFrameOwner] = useState<{
    sessionId: string;
    generation: string | null | undefined;
  } | null>(null);
  /**
   * The queued submissions this page sent and the host has not carried on the view's
   * queue yet. Page state by design: the host row takes over the moment the view carries
   * its id, and Stop withdrawing the queue clears these with it.
   */
  const [pendingSends, setPendingSends] = useState<readonly PendingSend[]>([]);
  /**
   * An idle ordinary Send that has not committed its user row. Ends the On next
   * message exemption. A queued admission never sets it.
   */
  const [transcriptSubmit, setTranscriptSubmit] = useState<string | undefined>();
  const [earlierRequest, setEarlierRequest] = useState<EarlierRequest | null>(null);
  const loadingEarlier = earlierRequest !== null;
  /**
   * The request that owns the busy state after the latest commit: the continuation compares
   * the identity it minted against this ref. A request cleared in render (a session switch,
   * a grown window) or by unmount leaves the ref null, so its answer is ignored rather than
   * settling a page it no longer belongs to.
   */
  const requestToken = useRef<EarlierRequest | null>(null);
  /**
   * The page and transport the latest commit rendered, for a continuation that settles after
   * the render that issued it. Synced in a layout effect, not during render (the ref lint rule
   * forbids render access), and a layout effect runs synchronously with the commit.
   */
  const latest = useRef<{
    sessionId: string | undefined;
    link: SessionViewLink | null;
    generation: string | null | undefined;
    runtimeReady: boolean;
  }>({
    sessionId,
    link,
    generation,
    runtimeReady,
  });
  useLayoutEffect(() => {
    latest.current = { sessionId, link, generation, runtimeReady };
    requestToken.current = earlierRequest;
    return () => {
      requestToken.current = null;
    };
  });

  // Opening a session acknowledges the completed run its rail row has been marking
  // unread (decision #13): the host clears the reminder and records when it was seen,
  // so the row's green done mark goes back to its empty seat and an acknowledged
  // completion does not return on reload. Fire-and-forget by design — a refused ack
  // must not paint an error line over the conversation; the reminder simply stays,
  // the host remains its owner, and the next open retries. The ref guards the write
  // to one per opened session: `callSession`'s identity may settle after the first
  // render (and a page under test may hand a fresh one each render), while the
  // session id is the actual "this session was opened" edge.
  const acknowledgedRun = useRef<string | null>(null);
  useEffect(() => {
    if (sessionId === undefined || link === null || !runtimeReady) return;
    const key = `${generation ?? ""}:${sessionId}`;
    if (acknowledgedRun.current === key) return;
    acknowledgedRun.current = key;
    void callSession(sessionId, (session, ctx) => session.acknowledgeRun({}, ctx));
  }, [sessionId, link, generation, runtimeReady, callSession]);

  // A different conversation is a different page: the frame and the refusal belong
  // to the session that produced them, so they are dropped during the render that
  // first sees the new id rather than one effect later. Adjusting state during
  // render is React's own pattern for a prop change (react.dev: "Adjusting some
  // state when a prop changes"), and it is what keeps this out of an effect.
  const [renderedSession, setRenderedSession] = useState(sessionId);
  if (renderedSession !== sessionId) {
    setRenderedSession(sessionId);
    setView(EMPTY_SESSION_VIEW);
    setFrameOwner(null);
    setSendError(null);
    // A request belongs to the session that issued it: the new session starts settled.
    setEarlierRequest(null);
    // A pending echo belongs to the submission the old session admitted.
    setPendingSends([]);
  }

  const [renderedLease, setRenderedLease] = useState({ generation, runtimeReady });
  if (renderedLease.generation !== generation || renderedLease.runtimeReady !== runtimeReady) {
    setRenderedLease({ generation, runtimeReady });
    setEarlierRequest(null);
    setPendingSends([]);
    setTranscriptSubmit(undefined);
    // Keep the last received frame visible; the route labels it stale until a frame from
    // this generation arrives. Never synthesize an empty transcript on runtime loss.
  }

  useEffect(() => {
    if (link === null || sessionId === undefined || !runtimeReady) return;
    let active = true;
    const release = link.subscribeSessionView(sessionId, (value) => {
      if (active) {
        setView(value);
        setFrameOwner({ sessionId, generation });
      }
    });
    return () => {
      active = false;
      release();
    };
  }, [link, sessionId, generation, runtimeReady]);

  // The host re-presents the view after it loads an earlier page; the call's own answer
  // only says whether another page exists. The busy state therefore ends in the render
  // that first sees the grown entry list — that frame is the page itself — through
  // React's adjust-state-during-render pattern, not an effect that would re-render once
  // more just to clear a flag. A request from another session is dropped here too, so a
  // stored baseline can never be compared against a different window.
  if (
    earlierRequest !== null &&
    (earlierRequest.sessionId !== sessionId || view.entries.length > earlierRequest.baseline)
  ) {
    setEarlierRequest(null);
  }

  // A pending echo is only the admission the host has not re-presented yet: the frame that
  // carries the row's id hands it over to the host row, and a settle without it means the
  // input was placed or withdrawn, so the echo must never outlive the run.
  if (pendingSends.length > 0) {
    const queued = new Set(view.queue?.map((row) => row.id) ?? []);
    const next = view.running ? pendingSends.filter((row) => !queued.has(row.id)) : [];
    if (next.length !== pendingSends.length) setPendingSends(next);
  }
  if (transcriptSubmit !== undefined) {
    const lastUser = [...view.entries].reverse().find((entry) => entry.kind === "pi.user");
    if (lastUser !== undefined && lastUser.id !== transcriptSubmit) setTranscriptSubmit(undefined);
  }

  /**
   * Loads one earlier page through the client's own wrapper, which owns the session
   * handle and its release. A refusal lands on the page's error line with the host's
   * own words, like every other session command; on success the render check above
   * clears the busy state once the older page is actually in the transcript.
   *
   * The continuation owns only the request, session and link that issued it: a newer
   * click, a session switch or a reconnected transport retires that request, and its
   * stale skipped/failed answer is ignored instead of settling another page.
   */
  async function onLoadEarlier(): Promise<void> {
    if (sessionId === undefined || link === null || !runtimeReady || earlierRequest !== null)
      return;
    const requestedSessionId = sessionId;
    const requestedLink = link;
    const request: EarlierRequest = { sessionId, baseline: view.entries.length };
    requestToken.current = request;
    setSendError(null);
    setEarlierRequest(request);
    const call = await requestedLink.loadEarlier(requestedSessionId);
    if (
      requestToken.current !== request ||
      latest.current.sessionId !== requestedSessionId ||
      latest.current.link !== requestedLink ||
      latest.current.generation !== generation ||
      !latest.current.runtimeReady
    ) {
      return;
    }
    if (call.status === "skipped") {
      setEarlierRequest(null);
      return;
    }
    if (call.status === "failed") {
      setEarlierRequest(null);
      setSendError(errorMessage(call.cause, "Could not load earlier messages"));
    }
  }

  return {
    view,
    viewStale:
      view !== EMPTY_SESSION_VIEW &&
      (!runtimeReady ||
        frameOwner?.sessionId !== sessionId ||
        frameOwner?.generation !== generation),
    pendingSends,
    setPendingSends,
    transcriptSubmit,
    setTranscriptSubmit,
    loadingEarlier,
    onLoadEarlier,
  };
}
