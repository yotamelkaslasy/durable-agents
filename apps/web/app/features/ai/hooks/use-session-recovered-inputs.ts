import { useLayoutEffect, useRef, useState } from "react";
import type { RecoveredInputPage, SessionView } from "@durable-agents/contracts";

import type { SessionCall } from "../../../client.tsx";
import { errorMessage } from "../../../lib/error-message.ts";

type RecoveryLink = {
  recoveredInputsPage(sessionId: string, cursor?: string): Promise<SessionCall<RecoveredInputPage>>;
  resubmitRecoveredInput(sessionId: string, id: string): Promise<SessionCall<unknown>>;
};

type Options = {
  readonly sessionId: string | undefined;
  readonly generation: string | null;
  readonly runtimeReady: boolean;
  readonly link: RecoveryLink | null;
  readonly view: SessionView;
  readonly setSendError: (message: string | null) => void;
};

/** One bounded page. The host view owns the newest window; older windows never accumulate. */
export function useSessionRecoveredInputs({
  sessionId,
  generation,
  runtimeReady,
  link,
  view,
  setSendError,
}: Options) {
  const firstPage =
    view.recoveredInputs === undefined || view.recoveredInputCount === undefined
      ? undefined
      : {
          items: view.recoveredInputs,
          total: view.recoveredInputCount,
          ...(view.recoveredInputsNextCursor === undefined
            ? {}
            : { nextCursor: view.recoveredInputsNextCursor }),
        };
  const windowKey = `${sessionId ?? ""}:${generation ?? ""}:${firstPage?.total ?? "absent"}:${firstPage?.nextCursor ?? ""}:${firstPage?.items.map((item) => item.id).join(",") ?? ""}`;
  const [state, setState] = useState<{
    key: string;
    page: RecoveredInputPage | undefined;
    busy: string | null;
  }>({
    key: windowKey,
    page: undefined,
    busy: null,
  });
  // A new live window or generation makes the older page and in-flight controls obsolete.
  if (state.key !== windowKey) setState({ key: windowKey, page: undefined, busy: null });
  const current = state.key === windowKey ? state : { key: windowKey, page: undefined, busy: null };
  const lease = useRef({ sessionId, generation, link, windowKey, runtimeReady });
  const request = useRef<object | null>(null);
  useLayoutEffect(() => {
    lease.current = { sessionId, generation, link, windowKey, runtimeReady };
    request.current = null;
    return () => {
      request.current = null;
    };
  }, [sessionId, generation, link, windowKey, runtimeReady]);

  function active(token: object): boolean {
    const latest = lease.current;
    return (
      request.current === token &&
      latest.sessionId === sessionId &&
      latest.generation === generation &&
      latest.link === link &&
      latest.windowKey === windowKey &&
      latest.runtimeReady
    );
  }

  async function loadOlder(): Promise<void> {
    const cursor = (current.page ?? firstPage)?.nextCursor;
    if (
      !runtimeReady ||
      sessionId === undefined ||
      link === null ||
      !cursor ||
      current.busy !== null ||
      request.current !== null
    )
      return;
    const token = {};
    request.current = token;
    setState({ key: windowKey, page: current.page, busy: "page" });
    setSendError(null);
    const answer = await link.recoveredInputsPage(sessionId, cursor);
    if (!active(token)) return;
    request.current = null;
    if (answer.status === "ok") setState({ key: windowKey, page: answer.value, busy: null });
    else {
      // A rejected cursor belongs to the old projection. Return to the newest live window;
      // do not reinterpret it or automatically resubmit an input.
      setState({ key: windowKey, page: undefined, busy: null });
      setSendError(
        answer.status === "failed"
          ? errorMessage(answer.cause, "Could not load stopped inputs")
          : "Stopped inputs are unavailable.",
      );
    }
  }

  async function resubmit(id: string): Promise<void> {
    if (
      !runtimeReady ||
      sessionId === undefined ||
      link === null ||
      current.busy !== null ||
      request.current !== null
    )
      return;
    const token = {};
    request.current = token;
    setState({ key: windowKey, page: current.page, busy: id });
    setSendError(null);
    const answer = await link.resubmitRecoveredInput(sessionId, id);
    if (!active(token)) return;
    request.current = null;
    // A receipt is not the new projection. Keep the row until the host publishes its frame.
    setState({ key: windowKey, page: current.page, busy: null });
    if (answer.status !== "ok")
      setSendError(
        answer.status === "failed"
          ? errorMessage(answer.cause, "Could not resubmit stopped input")
          : "Stopped input could not be resubmitted.",
      );
  }

  return {
    page: current.page ?? firstPage,
    olderPage: current.page !== undefined,
    busy: current.busy,
    disabled: !runtimeReady,
    onLoadOlder: loadOlder,
    onShowNewest: () => setState({ key: windowKey, page: undefined, busy: null }),
    onResubmit: resubmit,
  };
}
