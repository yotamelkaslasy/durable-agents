import { act, renderHook } from "@testing-library/react";
import type { SetStateAction } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { SessionView } from "@durable-agents/contracts";

import type { SessionCall, SessionRun } from "../../../client.tsx";
import { EMPTY_SESSION_VIEW, useSessionView } from "./use-session-view.ts";

const SESSION_A = "session-a";
const SESSION_B = "session-b";

type EarlierAnswer = SessionCall<{ hasMoreEarlier: boolean }>;
type Deferred = { resolve(call: EarlierAnswer): void };

/** The connected-client seam the hook reads, faked with one controllable earlier page per click. */
type FakeLink = {
  readonly loadEarlier: ReturnType<typeof vi.fn>;
  readonly subscribeSessionView: ReturnType<typeof vi.fn>;
  readonly deferred: Deferred[];
  readonly listeners: Map<string, (view: SessionView) => void>;
};

function fakeLink(): FakeLink {
  const deferred: Deferred[] = [];
  const listeners = new Map<string, (view: SessionView) => void>();
  const loadEarlier = vi.fn(
    () =>
      new Promise<EarlierAnswer>((resolve) => {
        deferred.push({ resolve });
      }),
  );
  const subscribeSessionView = vi.fn((sessionId: string, listener: (view: SessionView) => void) => {
    listeners.set(sessionId, listener);
    return () => {
      if (listeners.get(sessionId) === listener) listeners.delete(sessionId);
    };
  });
  return { loadEarlier, subscribeSessionView, deferred, listeners };
}

type Props = {
  readonly sessionId: string;
  readonly link: FakeLink;
  readonly generation?: string;
  readonly runtimeReady?: boolean;
};

function setup(sessionId: string, link: FakeLink) {
  let error: string | null = null;
  const setSendError = vi.fn((next: SetStateAction<string | null>) => {
    error = typeof next === "function" ? next(error) : next;
  });
  // The real seam runs the caller's closure against the opened session handle; the mount
  // acknowledgement is the only call this hook makes, and it must settle.
  const callSession = vi.fn(async (_sessionId: string, run: SessionRun<unknown>) => ({
    status: "ok" as const,
    value: await run({ acknowledgeRun: async () => ({}) } as never, {} as never),
  }));
  const hook = renderHook(
    (props: Props) =>
      useSessionView({
        sessionId: props.sessionId,
        // The seam's link type is private; the fake satisfies it structurally.
        link: props.link as never,
        ...(props.generation === undefined ? {} : { generation: props.generation }),
        ...(props.runtimeReady === undefined ? {} : { runtimeReady: props.runtimeReady }),
        callSession: callSession as never,
        setSendError: setSendError as never,
      }),
    { initialProps: { sessionId, link } as Props },
  );
  return { ...hook, setSendError, error: () => error };
}

type Hook = ReturnType<typeof setup>;

/** Clicks Load earlier and lets the state write land; the host call stays pending. */
async function startLoad(hook: Hook): Promise<void> {
  await act(async () => {
    void hook.result.current.onLoadEarlier();
  });
}

/** Settles one pending earlier-page call with the host's answer. */
async function settle(link: FakeLink, index: number, answer: EarlierAnswer): Promise<void> {
  await act(async () => {
    link.deferred[index]?.resolve(answer);
  });
}

/** Hands the hook a frame through its session subscription, the way the host presents one. */
function showFrame(link: FakeLink, sessionId: string, entries: SessionView["entries"]): void {
  act(() => {
    link.listeners.get(sessionId)?.({
      ...EMPTY_SESSION_VIEW,
      sessionId,
      entries,
    });
  });
}

const FAILED = (message: string): EarlierAnswer => ({
  status: "failed",
  cause: new Error(message),
});

describe("useSessionView runtime generation", () => {
  it("keeps the last received view labelled stale until a new-generation frame lands", () => {
    const link = fakeLink();
    const hook = setup(SESSION_A, link);
    showFrame(link, SESSION_A, [{ id: "old", kind: "pi.user", text: "preserved" }]);
    expect(hook.result.current.viewStale).toBe(false);
    hook.rerender({ sessionId: SESSION_A, link, generation: "next", runtimeReady: false });
    expect(hook.result.current.view.entries[0]?.id).toBe("old");
    expect(hook.result.current.viewStale).toBe(true);
    expect(link.listeners.has(SESSION_A)).toBe(false);
    hook.rerender({ sessionId: SESSION_A, link, generation: "next", runtimeReady: true });
    expect(hook.result.current.viewStale).toBe(true);
    showFrame(link, SESSION_A, [{ id: "new", kind: "pi.user", text: "current" }]);
    expect(hook.result.current.viewStale).toBe(false);
  });
});

describe("useSessionView.onLoadEarlier", () => {
  it("ignores a session A failure after the page moved to session B", async () => {
    const link = fakeLink();
    const hook = setup(SESSION_A, link);

    await startLoad(hook);
    expect(hook.result.current.loadingEarlier).toBe(true);

    hook.rerender({ sessionId: SESSION_B, link });
    expect(hook.result.current.loadingEarlier).toBe(false);
    expect(hook.error()).toBeNull();

    await settle(link, 0, FAILED("A refused the earlier page"));

    expect(hook.result.current.loadingEarlier).toBe(false);
    expect(hook.error()).toBeNull();
  });

  it("keeps session B loading while session A's request settles", async () => {
    const link = fakeLink();
    const hook = setup(SESSION_A, link);

    await startLoad(hook);
    hook.rerender({ sessionId: SESSION_B, link });
    await startLoad(hook);
    expect(hook.result.current.loadingEarlier).toBe(true);

    await settle(link, 0, FAILED("A refused the earlier page"));
    expect(hook.result.current.loadingEarlier).toBe(true);
    expect(hook.error()).toBeNull();

    await settle(link, 1, FAILED("B refused the earlier page"));
    expect(hook.result.current.loadingEarlier).toBe(false);
    expect(hook.error()).toContain("B refused the earlier page");
  });

  it("lets only the newest session A request settle after A to B to A", async () => {
    const link = fakeLink();
    const hook = setup(SESSION_A, link);

    await startLoad(hook);
    hook.rerender({ sessionId: SESSION_B, link });
    await startLoad(hook);
    hook.rerender({ sessionId: SESSION_A, link });
    await startLoad(hook);

    await settle(link, 0, FAILED("first A call"));
    expect(hook.result.current.loadingEarlier).toBe(true);
    expect(hook.error()).toBeNull();

    await settle(link, 1, { status: "skipped" });
    expect(hook.result.current.loadingEarlier).toBe(true);
    expect(hook.error()).toBeNull();

    await settle(link, 2, FAILED("second A call"));
    expect(hook.result.current.loadingEarlier).toBe(false);
    expect(hook.error()).toContain("second A call");
  });

  it("ignores the previous link's answer after a reconnect", async () => {
    const first = fakeLink();
    const second = fakeLink();
    const hook = setup(SESSION_A, first);

    await startLoad(hook);
    hook.rerender({ sessionId: SESSION_A, link: second });
    const loadingAfterReconnect = hook.result.current.loadingEarlier;

    await settle(first, 0, FAILED("old link"));

    // The stale completion settles nothing: the new link's state is what it already was.
    expect(hook.result.current.loadingEarlier).toBe(loadingAfterReconnect);
    expect(hook.error()).toBeNull();
    expect(second.loadEarlier).not.toHaveBeenCalled();
  });

  it("writes nothing when a pending earlier page settles after unmount", async () => {
    const link = fakeLink();
    const hook = setup(SESSION_A, link);

    await startLoad(hook);
    hook.unmount();
    hook.setSendError.mockClear();

    await settle(link, 0, FAILED("late answer"));

    expect(hook.setSendError).not.toHaveBeenCalled();
    expect(hook.error()).toBeNull();
  });

  it("keeps the busy state after ok until the grown frame lands", async () => {
    const link = fakeLink();
    const hook = setup(SESSION_A, link);

    await startLoad(hook);
    await settle(link, 0, { status: "ok", value: { hasMoreEarlier: true } });

    // The call's answer only says another page exists; the older page is the frame.
    expect(hook.result.current.loadingEarlier).toBe(true);

    showFrame(link, SESSION_A, [{ id: "older", kind: "pi.user", text: "older prompt" }]);

    expect(hook.result.current.loadingEarlier).toBe(false);
  });

  it("ignores a failure once the grown frame already settled the request", async () => {
    const link = fakeLink();
    const hook = setup(SESSION_A, link);

    await startLoad(hook);
    showFrame(link, SESSION_A, [{ id: "older", kind: "pi.user", text: "older prompt" }]);
    expect(hook.result.current.loadingEarlier).toBe(false);

    await settle(link, 0, FAILED("too late"));

    expect(hook.result.current.loadingEarlier).toBe(false);
    expect(hook.error()).toBeNull();
  });
});
