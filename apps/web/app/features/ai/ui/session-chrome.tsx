import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  CheckoutView,
  GitSummaryView,
  JobOutputView,
  JobView,
  TodoItemView,
  WorkspaceView,
} from "@durable-agents/contracts";

export interface SessionChrome {
  readonly id: string;
  /**
   * The host's blank fact: the session has had no first turn. The header hides the
   * conversation tabs while it holds, because a centered hero has no transcript to switch.
   */
  readonly blank: boolean;
  /** Absent until the host title document exists. */
  readonly title?: string;
  /**
   * The directory this session's tools run in, fixed when the session was created.
   * Absent only for a session the host recorded without a cwd (a root/headless
   * conversation); the header renders that absence, never an invented path.
   */
  readonly workspace?: WorkspaceView;
  /** The effective directory’s observed checkout of the bound repository. */
  readonly checkout?: CheckoutView;
  /**
   * The effective checkout's working tree as the host last read it. Absent means the host
   * read nothing, and the changes chip renders nothing.
   */
  readonly git?: GitSummaryView;
  /**
   * Set when the host's git read failed for a reason other than "not a repository".
   * The header's chip states the failure instead of rendering nothing.
   */
  readonly gitError?: string;
  /**
   * The session's background jobs, from `SessionView.jobs`: the live registry's
   * background/promoted rows plus the settled durable facts a restarted host reads
   * from the session log. Absent means the session never had background work; the
   * header's jobs popover then renders nothing.
   */
  readonly jobs?: JobView[];
  /**
   * The session's durable plan, from `SessionView.todos`. Absent means the session has
   * no plan document; the right rail's Plan tab states that absence.
   */
  readonly todos?: TodoItemView[];
  /**
   * The page's stop path for the header's jobs popover.
   *
   * The header is a shell seat (the site header renders outside the chat page), but the Chord
   * session handle belongs to the chat page, and only the page owns the refusal copy. So the
   * page publishes this write path with the facts. It resolves `true` when the host admitted
   * the request (requested or already-finished) and `false` on a refused, failed or skipped
   * call; the row itself converges through the watch frames, never through this answer. It is
   * a callback, not a fact: `chromeKey` ignores it, and the page keeps one stable identity per
   * session so a deduped republish can never keep a stale handler. A store would be the other
   * seam; this is the smaller one because the provider above both the frame and the page
   * already exists.
   */
  readonly onStopJob: (jobId: string) => Promise<boolean>;
  /**
   * The page's read path for the header's jobs popover output disclosure.
   *
   * Same seam as `onStopJob`: the handle belongs to the page, so the page publishes the
   * callback with the facts. The read takes an absolute byte offset (`from`, defaulting to
   * the oldest retained byte) and is non-consuming, so a disclosure can never move the
   * cursor the model's `job_output` consumes. Not part of `chromeKey` for the same reason the
   * stop path is not: a write/read path is not a fact.
   */
  readonly onReadJobOutput: (jobId: string, from?: number) => Promise<JobOutputView>;
}

interface SessionChromeValue {
  chrome: SessionChrome | null;
  setChrome: (chrome: SessionChrome | null) => void;
}

const SessionChromeContext = createContext<SessionChromeValue | null>(null);

/** The facts the header and the right rail draw, as one comparable string. */
function chromeKey(chrome: SessionChrome | null): string {
  if (chrome === null) return "";
  return [
    chrome.id,
    chrome.blank ? "blank" : "started",
    chrome.title ?? "",
    chrome.workspace?.path ?? "",
    chrome.workspace?.name ?? "",
    chrome.git === undefined ? "" : JSON.stringify(chrome.git),
    chrome.gitError ?? "",
    chrome.checkout === undefined ? "" : JSON.stringify(chrome.checkout),
    chrome.jobs === undefined ? "" : JSON.stringify(chrome.jobs),
    chrome.todos === undefined ? "" : JSON.stringify(chrome.todos),
    // The callbacks are deliberately not part of the key: they are write/read paths, not
    // facts, and any change to their identity is either impossible within one session (the
    // page pins them) or arrives together with an `id` change, which is in the key.
  ].join("\u0001");
}

/**
 * The open session's title and the facts its shell seats draw — the header's chips and the
 * right rail — published by the session route.
 *
 * The dedupe lives here rather than at the publish site: the route reads a polled
 * view, so it hands over fresh objects on every frame, and a context whose value
 * changed identity every frame would re-render every consumer of the header for no
 * new information. Re-publishing a value whose facts are unchanged is a no-op.
 */
export function SessionChromeProvider({ children }: { children: ReactNode }) {
  const [chrome, setChromeState] = useState<SessionChrome | null>(null);
  const published = useRef("");
  const setChrome = useCallback((next: SessionChrome | null) => {
    const key = chromeKey(next);
    if (key === published.current) return;
    published.current = key;
    setChromeState(next);
  }, []);
  const value = useMemo(() => ({ chrome, setChrome }), [chrome, setChrome]);
  return <SessionChromeContext.Provider value={value}>{children}</SessionChromeContext.Provider>;
}

export function useSessionChrome(): SessionChromeValue {
  const value = useContext(SessionChromeContext);
  if (value === null) throw new Error("useSessionChrome must be used inside SessionChromeProvider");
  return value;
}
