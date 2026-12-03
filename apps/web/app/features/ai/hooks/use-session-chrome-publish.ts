import { useCallback, useEffect, useRef } from "react";
import type { JobOutputView, SessionView } from "@durable-agents/contracts";

import { errorMessage } from "../../../lib/error-message.ts";
import type { SessionChrome } from "../ui/session-chrome.tsx";
import type { CallSession, SetSendError } from "./use-session-view.ts";

/** The shared state the chrome publish hook needs from the route. */
type SessionChromePublishOptions = {
  readonly sessionId: string | undefined;
  readonly view: SessionView;
  readonly callSession: CallSession;
  readonly setSendError: SetSendError;
  /** The shell seat's publisher, from `useSessionChrome`. */
  readonly setChrome: (chrome: SessionChrome | null) => void;
};

/**
 * Publishes the open session's shell facts — title, workspace, git, jobs and todos — to the
 * chrome context the site header and the right rail read, together with the page's two job
 * paths the header's jobs popover calls. The provider dedupes by the facts themselves, so
 * the publish is keyed on the facts rather than on objects: a polled frame hands fresh
 * `workspace`/`git` objects and a republish with unchanged facts is a no-op.
 * @param sessionId - the open session; absent publishes nothing.
 * @param view - the current frame; only a frame for the open session is published.
 * @param callSession - the session handle call the job paths run through.
 * @param setSendError - the page's error line, for a refused Stop.
 * @param setChrome - the shell seat's publisher.
 */
export function useSessionChromePublish({
  sessionId,
  view,
  callSession,
  setSendError,
  setChrome,
}: SessionChromePublishOptions): void {
  // The site header is a shell seat, but stopping a job is this page's write: the page owns the
  // Chord session handle and the refusal copy. The handler is published through the chrome
  // context the header and the page share, and stays one identity per session so the chrome's
  // fact-dedupe can never keep a stale one; the ref keeps it calling the current handle, which
  // arrives only after the first connect. Ref sync happens in an effect, never during render.
  const callSessionRef = useRef(callSession);
  useEffect(() => {
    callSessionRef.current = callSession;
  }, [callSession]);

  const onStopJob = useCallback(
    async (jobId: string): Promise<boolean> => {
      // No session means no handle to send the request on: the popover's row keeps its
      // state and the answer is "not admitted", exactly like a refused call.
      if (sessionId === undefined) return false;
      setSendError(null);
      const call = await callSessionRef.current(sessionId, (session, ctx) =>
        session.cancelJob({ jobId }, ctx),
      );
      if (call.status === "ok") return true;
      // A failure states the host's own words on the page's error line and reads as not
      // admitted, so the popover shows its brief "Stop failed" hint instead of pending
      // forever. A skipped call (no transport) is the same answer with nothing to report.
      if (call.status === "failed") {
        setSendError(errorMessage(call.cause, "Could not stop the job"));
      }
      return false;
    },
    [sessionId, setSendError],
  );
  // The popover's output disclosure reads the host's non-consuming coordinate read; the
  // page owns the handle, so it publishes the read path beside the stop path and hands
  // the rejection's own words to the popover. The host's consuming `job_output` is the
  // model's read and is never called here. The coordinate is omitted when the page has
  // none, so the host anchors at the oldest retained byte itself.
  const onReadJobOutput = useCallback(
    async (jobId: string, from?: number): Promise<JobOutputView> => {
      if (sessionId === undefined) throw new Error("No session is open");
      const call = await callSessionRef.current(sessionId, (session, ctx) =>
        session.jobOutput(from === undefined ? { jobId } : { jobId, from }, ctx),
      );
      if (call.status === "skipped") throw new Error("The page is not connected to the host");
      if (call.status === "failed") {
        throw new Error(errorMessage(call.cause, "Could not read the job output"));
      }
      return call.value;
    },
    [sessionId],
  );

  // The provider dedupes by the facts themselves, so this effect states its real
  // dependencies: a polled frame hands us fresh `workspace`/`git` objects, and the
  // publish is a no-op unless something in them actually changed.
  useEffect(() => {
    if (sessionId === undefined || view.sessionId !== sessionId) return;
    setChrome({
      id: sessionId,
      blank: view.blank,
      ...(view.title === undefined ? {} : { title: view.title }),
      ...(view.workspace === undefined ? {} : { workspace: view.workspace }),
      ...(view.checkout === undefined ? {} : { checkout: view.checkout }),
      ...(view.git === undefined ? {} : { git: view.git }),
      ...(view.gitError === undefined ? {} : { gitError: view.gitError }),
      ...(view.jobs === undefined ? {} : { jobs: view.jobs }),
      ...(view.todos === undefined ? {} : { todos: view.todos }),
      onStopJob,
      onReadJobOutput,
    });
  }, [
    sessionId,
    setChrome,
    view.sessionId,
    view.blank,
    view.title,
    view.workspace,
    view.checkout,
    view.git,
    view.gitError,
    view.jobs,
    view.todos,
    onStopJob,
    onReadJobOutput,
  ]);

  useEffect(() => () => setChrome(null), [setChrome]);
}
