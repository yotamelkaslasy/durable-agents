import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { SessionView } from "@durable-agents/contracts";
import { useComposerParkedStore, type ChatAttachment } from "@durable-agents/client-chat";

import type { SessionCall, SessionRun } from "../../../client.tsx";
import type { PendingSend } from "./use-session-view.ts";
import { EMPTY_SESSION_VIEW } from "./use-session-view.ts";
import { useSessionCommands } from "./use-session-commands.ts";
import { useSessionSubmit } from "./use-session-submit.ts";

const SESSION = "session-1";

const QUEUE: NonNullable<SessionView["queue"]> = [
  { id: "q1", mode: "followUp", text: "first queued" },
  { id: "q2", mode: "followUp", text: "second queued" },
];

const VIEW: SessionView = { ...EMPTY_SESSION_VIEW, running: true, queue: QUEUE };

/** One echo the host already carried (same id as a queue row) and one it has not. */
const ECHOES: readonly PendingSend[] = [
  { id: "q2", text: "echo the host already carried" },
  { id: "echo-only", text: "echo still waiting for the host" },
];

beforeEach(() => {
  useComposerParkedStore.setState({
    parked: Object.create(null) as never,
    withdrawn: Object.create(null) as never,
  });
});

/** The composer's frozen shape, faked so the hook's draft is the test's own. */
type FakeComposer = {
  text: string;
  attachments: readonly ChatAttachment[];
  setText: (value: string) => void;
  setAttachments: (value: ChatAttachment[]) => void;
  removeAttachment: (id: string) => void;
  clear: () => void;
};

function fakeComposer(text = ""): FakeComposer {
  const composer: FakeComposer = {
    text,
    attachments: [],
    setText: (value) => {
      composer.text = value;
    },
    setAttachments: (value) => {
      composer.attachments = value;
    },
    removeAttachment: () => {},
    clear: () => {
      composer.text = "";
    },
  };
  return composer;
}

function setup(options: {
  callSession: ReturnType<typeof vi.fn>;
  view?: SessionView;
  pendingSends?: readonly PendingSend[];
}) {
  const setSendError = vi.fn();
  const setPendingSends = vi.fn();
  const stopEpoch = { current: 0 };
  const composer = fakeComposer();
  const hook = renderHook(() =>
    useSessionCommands({
      sessionId: SESSION,
      callSession: options.callSession as never,
      composer: composer as never,
      view: options.view ?? VIEW,
      pendingSends: options.pendingSends ?? ECHOES,
      setSendError: setSendError as never,
      setPendingSends: setPendingSends as never,
      stopEpoch,
    }),
  );
  return { ...hook, composer, setSendError, setPendingSends, stopEpoch };
}

describe("useSessionCommands.onStop", () => {
  it("reports the disconnected page and parks nothing when the call is skipped", async () => {
    const callSession = vi.fn(async () => ({ status: "skipped" as const }));
    const { result, setSendError, setPendingSends, stopEpoch } = setup({ callSession });

    await act(async () => {
      await result.current.onStop();
    });

    expect(setSendError).toHaveBeenCalledWith("The page is not connected to the host");
    // A skipped call never reached the host: its queue and the echoes still describe it.
    expect(setPendingSends).not.toHaveBeenCalled();
    expect(useComposerParkedStore.getState().parked[SESSION]).toBeUndefined();
    // The reader's local halt still bumps the epoch, so a Resume walk stops here.
    expect(stopEpoch.current).toBe(1);
  });

  it("shows the host's refusal and leaves echoes and parked rows untouched when the call fails", async () => {
    const callSession = vi.fn(async () => ({
      status: "failed" as const,
      cause: new Error("the host refused to stop"),
    }));
    const { result, setSendError, setPendingSends, stopEpoch } = setup({ callSession });

    await act(async () => {
      await result.current.onStop();
    });

    expect(
      setSendError.mock.calls.some(
        ([value]) => typeof value === "string" && value.includes("the host refused to stop"),
      ),
    ).toBe(true);
    expect(setPendingSends).not.toHaveBeenCalled();
    expect(useComposerParkedStore.getState().parked[SESSION]).toBeUndefined();
    expect(useComposerParkedStore.getState().withdrawn[SESSION]).toBeUndefined();
    expect(stopEpoch.current).toBe(1);
  });

  it("clears the echoes and parks the host queue plus only the unclaimed echo when the call is ok", async () => {
    const abort = vi.fn().mockResolvedValue({});
    const callSession = vi.fn(
      async (_sessionId: string, run: SessionRun<unknown>): Promise<SessionCall<unknown>> => ({
        status: "ok",
        value: await run({ abort } as never, {} as never),
      }),
    );
    const { result, setSendError, setPendingSends, stopEpoch } = setup({ callSession });

    await act(async () => {
      await result.current.onStop();
    });

    expect(abort).toHaveBeenCalledTimes(1);
    expect(setPendingSends).toHaveBeenCalledTimes(1);
    expect(setPendingSends).toHaveBeenCalledWith([]);
    expect(useComposerParkedStore.getState().parked[SESSION]).toEqual([
      { id: "q1", text: "first queued" },
      { id: "q2", text: "second queued" },
      { id: "echo-only", text: "echo still waiting for the host" },
    ]);
    // Only the clear, never a refusal line.
    expect(setSendError.mock.calls.every(([value]) => value === null)).toBe(true);
    expect(stopEpoch.current).toBe(1);
  });

  it("keeps a repeated skipped Stop from parking rows a later Resume could resend", async () => {
    const callSession = vi.fn(async () => ({ status: "skipped" as const }));
    const { result, composer, stopEpoch } = setup({ callSession });

    await act(async () => {
      await result.current.onStop();
    });
    // The reconnected page re-presents the same running frame; the reader stops again.
    await act(async () => {
      await result.current.onStop();
    });

    expect(useComposerParkedStore.getState().parked[SESSION]).toBeUndefined();

    const submitCall = vi.fn(async () => ({ status: "ok" as const, value: {} }));
    const submit = renderHook(() =>
      useSessionSubmit({
        sessionId: SESSION,
        callSession: submitCall as never,
        loadModels: vi.fn().mockResolvedValue(null),
        composer: composer as never,
        view: VIEW,
        setSendError: vi.fn() as never,
        setTranscriptSubmit: vi.fn() as never,
        setPendingSends: vi.fn() as never,
        commands: {
          runCompact: vi.fn(),
          reportGoal: vi.fn(),
          onSetPlanMode: vi.fn(),
        },
        skills: [],
        stopEpoch,
      }),
    );

    await act(async () => {
      await submit.result.current.onResumeParked();
    });

    // Nothing was parked, so there is nothing to hand back to the host.
    expect(submitCall).not.toHaveBeenCalled();
  });
});
