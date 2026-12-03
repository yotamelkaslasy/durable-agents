import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ChatAttachment } from "@durable-agents/client-chat";
import type { SessionView, SkillListItem } from "@durable-agents/contracts";
import {
  useComposerDraftsStore,
  useComposerHistoryStore,
  useComposerOutboxStore,
  useComposerParkedStore,
} from "@durable-agents/client-chat";

import type { SessionCall, SessionRun } from "../../../client.tsx";
import { EMPTY_SESSION_VIEW } from "./use-session-view.ts";
import { useSessionSubmit } from "./use-session-submit.ts";
import { useComposerOutbox } from "./use-composer-outbox.ts";

const SESSION = "session-1";
const KEY = `da.chat.outbox.${SESSION}`;

/** One externally settled promise, so a test can hold a call open or a run open. */
function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function resetStores(): void {
  localStorage.clear();
  useComposerOutboxStore.setState({
    pending: Object.create(null) as never,
    failed: Object.create(null) as never,
    hasHydrated: false,
  });
  useComposerDraftsStore.setState({
    drafts: Object.create(null) as never,
    attachmentsBySession: Object.create(null) as never,
    hasHydrated: false,
  });
  useComposerParkedStore.setState({
    parked: Object.create(null) as never,
    withdrawn: Object.create(null) as never,
  });
  useComposerHistoryStore.setState({
    histories: Object.create(null) as never,
    hasHydrated: false,
  });
}

beforeEach(() => {
  resetStores();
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
  useComposerDraftsStore.getState().setText(SESSION, text);
  const composer: FakeComposer = {
    text,
    attachments: [],
    setText: (value) => {
      composer.text = value;
      useComposerDraftsStore.getState().setText(SESSION, value);
    },
    setAttachments: (value) => {
      composer.attachments = value;
      useComposerDraftsStore.getState().setAttachments(SESSION, value);
    },
    removeAttachment: () => {},
    clear: () => {
      composer.text = "";
      composer.attachments = [];
      useComposerDraftsStore.getState().clearSession(SESSION);
    },
  };
  return composer;
}

/** One controllable callSession: the call stays pending and the run is captured. */
type ControlledCall = {
  readonly call: ReturnType<typeof vi.fn>;
  readonly run: () => SessionRun<unknown> | undefined;
  readonly resolve: (value: SessionCall<unknown>) => void;
};

function controlledCall(): ControlledCall {
  const pending = deferred<SessionCall<unknown>>();
  let captured: SessionRun<unknown> | undefined;
  const call = vi.fn((_sessionId: string, run: SessionRun<unknown>) => {
    captured = run;
    return pending.promise;
  });
  return {
    call,
    run: () => captured,
    resolve: pending.resolve,
  };
}

function setup(options: {
  composer: FakeComposer;
  callSession: ControlledCall["call"];
  skills?: readonly SkillListItem[];
  checkout?: boolean;
  view?: SessionView;
  setSendError?: Parameters<typeof useSessionSubmit>[0]["setSendError"];
  commands?: Parameters<typeof useSessionSubmit>[0]["commands"];
}): ReturnType<typeof renderHook<ReturnType<typeof useSessionSubmit>, unknown>> {
  return renderHook(() =>
    useSessionSubmit({
      sessionId: SESSION,
      callSession: options.callSession as never,
      loadModels: vi.fn().mockResolvedValue(null),
      composer: options.composer as never,
      view: options.view ?? EMPTY_SESSION_VIEW,
      ...(options.checkout === undefined ? {} : { checkout: options.checkout }),
      setSendError: options.setSendError ?? vi.fn(),
      setTranscriptSubmit: vi.fn(),
      setPendingSends: vi.fn(),
      commands: options.commands ?? {
        runCompact: vi.fn(),
        reportGoal: vi.fn(),
        onSetPlanMode: vi.fn(),
      },
      skills: options.skills ?? [],
      stopEpoch: { current: 0 },
    }),
  );
}

/** The submit event the hook reads; preventDefault is the only member it touches. */
function submitEvent(): { preventDefault: () => void } {
  return { preventDefault: () => {} };
}

describe("useSessionSubmit", () => {
  it("keeps the journal durable while the session handle is still being acquired", async () => {
    const composer = fakeComposer("hello host");
    const call = controlledCall();
    const { result } = setup({ composer, callSession: call.call });

    void result.current.onSubmit(submitEvent() as never);

    // The composer is already empty, but the journal still holds the words.
    expect(composer.text).toBe("");
    expect(call.call).toHaveBeenCalledTimes(1);
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "null") as {
      text: string;
      requestId: string;
    } | null;
    expect(stored).not.toBeNull();
    expect(stored?.text).toBe("hello host");
    expect(stored?.requestId).toMatch(/^[0-9a-f-]{36}$/);

    // A reload resets the store and reads the journal back: the same words, restored.
    useComposerOutboxStore.setState({
      pending: Object.create(null) as never,
      failed: Object.create(null) as never,
      hasHydrated: false,
    });
    useComposerOutboxStore.getState().hydrate();
    const entry = useComposerOutboxStore.getState().pending[SESSION];
    expect(entry?.restored).toBe(true);
    expect(entry?.text).toBe("hello host");
    expect(entry?.requestId).toBe(stored?.requestId);

    // The run callback never ran, so the submission never reached the host.
    expect(call.run()).toBeDefined();
  });

  it("sends a leading token that names a user-invocable session skill", () => {
    const text = "/egm-review docs/designs/example.md";
    const composer = fakeComposer(text);
    const call = controlledCall();
    const { result } = setup({
      composer,
      callSession: call.call,
      skills: [{ name: "egm-review", description: "Review a design.", modelInvocable: false }],
    });

    void result.current.onSubmit(submitEvent() as never);
    const submit = vi.fn();
    call.run()?.({ submit, release: vi.fn() } as never, {} as never);

    // The skill gesture is the host's to resolve; the refusal path would keep the draft, and
    // the wire carries the token verbatim even though the transcript draws it as a chip.
    expect(call.call).toHaveBeenCalledTimes(1);
    expect(composer.text).toBe("");
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ text });
  });

  it("forwards a markdown-looking prompt to the host exactly as typed", () => {
    // The transcript renders prompts as markdown, but rendering is presentation-only: the
    // host must receive the sender's own words, markers and newlines included.
    const text = "# Release plan\n\n- **first**: `pnpm test`\n- [docs](https://example.com/docs)";
    const composer = fakeComposer(text);
    const call = controlledCall();
    const { result } = setup({ composer, callSession: call.call });

    void result.current.onSubmit(submitEvent() as never);
    const submit = vi.fn();
    call.run()?.({ submit, release: vi.fn() } as never, {} as never);

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ text });
    expect(useComposerOutboxStore.getState().pending[SESSION]?.text).toBe(text);
  });

  it("keeps dispatch durable and admits the next live Enter", async () => {
    const composer = fakeComposer("hello host");
    const call = controlledCall();
    const submit = deferred<unknown>();
    const session = { submit: vi.fn(() => submit.promise), release: vi.fn() };
    const { result } = setup({ composer, callSession: call.call });

    void result.current.onSubmit(submitEvent() as never);
    expect(localStorage.getItem(KEY)).not.toBeNull();

    // Invoke the captured run callback: the handle is open, so the dispatch runs first.
    const run = call.run();
    expect(run).toBeDefined();
    const runResult = run?.(session as never, {} as never);
    expect(runResult).toBeDefined();

    // Dispatch is durable, but a live sent entry allows another prompt during the run.
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toMatchObject({ sent: true });
    expect(useComposerOutboxStore.getState().pending[SESSION]?.sent).toBe(true);
    expect(
      useComposerOutboxStore.getState().journal(SESSION, {
        requestId: "req-2",
        text: "next",
        at: 1_760_000_000_000,
      }),
    ).toBe(true);
    expect(submit.promise).toBeDefined();
  });

  it.each([
    ["failed", { status: "failed" as const, cause: new Error("refused") }],
    ["skipped", { status: "skipped" as const }],
  ])(
    "restores the draft and retains the journal when the call is %s",
    async (_name, callResult) => {
      const composer = fakeComposer("hello host");
      const call = vi.fn((_sessionId: string, _run: SessionRun<unknown>) =>
        Promise.resolve(callResult as SessionCall<unknown>),
      );
      const { result } = setup({ composer, callSession: call });

      void result.current.onSubmit(submitEvent() as never);

      await waitFor(() => expect(composer.text).toBe("hello host"));
      expect(localStorage.getItem(KEY)).not.toBeNull();
      expect(useComposerOutboxStore.getState().failed[SESSION]?.text).toBe("hello host");

      // The failure is not a receipt: reload keeps the original words recoverable.
      useComposerOutboxStore.setState({
        pending: Object.create(null) as never,
        failed: Object.create(null) as never,
        hasHydrated: false,
      });
      useComposerOutboxStore.getState().hydrate();
      expect(useComposerOutboxStore.getState().pending[SESSION]).toMatchObject({
        text: "hello host",
        restored: true,
      });
    },
  );

  it.each([
    [true, true, true],
    [true, false, false],
    [false, true, false],
  ])("checkout option %s with blank %s sends intent %s", (checkout, blank, expected) => {
    const composer = fakeComposer("first message");
    const call = controlledCall();
    const { result } = setup({
      composer,
      callSession: call.call,
      checkout,
      view: { ...EMPTY_SESSION_VIEW, blank },
    });
    void result.current.onSubmit(submitEvent() as never);
    const submit = vi.fn();
    call.run()?.({ submit } as never, {} as never);
    expect(submit.mock.calls[0]?.[0]?.checkout).toBe(expected ? true : undefined);
  });

  it.each(["/plan", "/compact", "/goal"])(
    "intercepts %s without submitting checkout intent",
    async (text) => {
      const composer = fakeComposer(text);
      const call = controlledCall();
      const commands = { runCompact: vi.fn(), reportGoal: vi.fn(), onSetPlanMode: vi.fn() };
      const { result } = setup({ composer, callSession: call.call, checkout: true, commands });
      await result.current.onSubmit(submitEvent() as never);
      expect(call.call).not.toHaveBeenCalled();
      expect(composer.text).toBe("");
      expect(localStorage.getItem(KEY)).toBeNull();
    },
  );

  it("retries at the existing directory under the original request id without checkout", () => {
    const composer = fakeComposer("retry words");
    useComposerOutboxStore.getState().journal(SESSION, {
      requestId: "original",
      text: "retry words",
      at: 1,
      restored: true,
      sent: true,
    });
    const call = controlledCall();
    const { result } = setup({ composer, callSession: call.call, checkout: true });
    void result.current.onRetryOutbox("retry words", "original");
    const submit = vi.fn();
    call.run()?.({ submit } as never, {} as never);
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ text: "retry words", requestId: "original" });
    expect(submit.mock.calls[0]?.[0]?.checkout).toBeUndefined();
    expect(composer.text).toBe("");
    expect(useComposerOutboxStore.getState().pending[SESSION]?.requestId).toBe("original");
  });

  it("does not clear a newer draft when Retry sends older words", () => {
    const composer = fakeComposer("newer draft");
    useComposerOutboxStore
      .getState()
      .journal(SESSION, { requestId: "original", text: "older words", at: 1, restored: true });
    const call = controlledCall();
    const { result } = setup({ composer, callSession: call.call });
    void result.current.onRetryOutbox("older words", "original");
    expect(composer.text).toBe("newer draft");
    expect(useComposerDraftsStore.getState().drafts[SESSION]?.text).toBe("newer draft");
  });

  it("preserves newly staged attachments when Retry clears matching restored text", () => {
    const composer = fakeComposer("older words");
    const attachment = { id: "new", name: "new.txt" } as never;
    composer.setAttachments([attachment]);
    useComposerOutboxStore
      .getState()
      .journal(SESSION, { requestId: "original", text: "older words", at: 1, restored: true });
    const call = controlledCall();
    const { result } = setup({ composer, callSession: call.call });
    void result.current.onRetryOutbox("older words", "original");
    expect(composer.text).toBe("");
    expect(composer.attachments).toEqual([attachment]);
    expect(useComposerDraftsStore.getState().attachmentsBySession[SESSION]).toEqual([attachment]);
  });

  it("preserves attachments staged after Send when a late refusal restores text", async () => {
    const composer = fakeComposer("refused words");
    const call = controlledCall();
    const { result } = setup({ composer, callSession: call.call });
    const sending = result.current.onSubmit(submitEvent() as never);
    const attachment = { id: "new", name: "new.txt" } as never;
    composer.setAttachments([attachment]);
    call.resolve({ status: "failed", cause: new Error("refused") });
    await sending;
    expect(composer.text).toBe("refused words");
    expect(composer.attachments).toEqual([attachment]);
    expect(useComposerDraftsStore.getState().attachmentsBySession[SESSION]).toEqual([attachment]);
  });

  it("does not let a stale Retry discard a newer outbox entry", () => {
    const composer = fakeComposer("newer draft");
    useComposerOutboxStore
      .getState()
      .journal(SESSION, { requestId: "newer", text: "newer send", at: 2 });
    const call = controlledCall();
    const { result } = setup({ composer, callSession: call.call });
    void result.current.onRetryOutbox("older words", "original");
    expect(call.call).not.toHaveBeenCalled();
    expect(useComposerOutboxStore.getState().pending[SESSION]?.requestId).toBe("newer");
    expect(composer.text).toBe("newer draft");
  });

  it("resumes parked words without checkout intent", () => {
    const composer = fakeComposer();
    useComposerParkedStore.getState().park(SESSION, [{ id: "parked-1", text: "parked words" }]);
    const call = controlledCall();
    const { result } = setup({ composer, callSession: call.call, checkout: true });
    void result.current.onResumeParked();
    const submit = vi.fn();
    call.run()?.({ submit } as never, {} as never);
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ text: "parked words" });
    expect(submit.mock.calls[0]?.[0]?.checkout).toBeUndefined();
  });

  it("renders the host checkout refusal and leaves the draft and durable failed entry", async () => {
    const composer = fakeComposer("isolate this");
    const sentence = 'Cannot create a worktree: the session permission preset is "read-only".';
    const callSession = vi.fn().mockResolvedValue({ status: "failed", cause: new Error(sentence) });
    const setSendError = vi.fn();
    const { result } = setup({ composer, callSession, checkout: true, setSendError });
    await result.current.onSubmit(submitEvent() as never);
    expect(setSendError).toHaveBeenLastCalledWith(sentence);
    expect(composer.text).toBe("isolate this");
    expect(useComposerOutboxStore.getState().failed[SESSION]?.text).toBe("isolate this");
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  it("uses the checkout fallback sentence when a failed cause has no words", async () => {
    const composer = fakeComposer("isolate this");
    const callSession = vi.fn().mockResolvedValue({ status: "failed", cause: undefined });
    const setSendError = vi.fn();
    const { result } = setup({ composer, callSession, checkout: true, setSendError });
    await result.current.onSubmit(submitEvent() as never);
    expect(setSendError).toHaveBeenLastCalledWith("Could not create the worktree.");
  });

  it("does not acknowledge a successful call before its view receipt", async () => {
    const composer = fakeComposer("hello host");
    const call = controlledCall();
    const { result } = setup({ composer, callSession: call.call });
    const sending = result.current.onSubmit(submitEvent() as never);
    call.run()?.({ submit: vi.fn() } as never, {} as never);
    const entry = useComposerOutboxStore.getState().pending[SESSION];
    call.resolve({ status: "ok", value: { submissionId: "sub-1", status: "done" } });
    await sending;
    expect(useComposerOutboxStore.getState().pending[SESSION]?.requestId).toBe(entry?.requestId);
    expect(localStorage.getItem(KEY)).not.toBeNull();
    renderHook(() =>
      useComposerOutbox({
        sessionId: SESSION,
        submission: { requestId: entry?.requestId ?? "missing", submissionId: "sub-1" },
        onRetry: result.current.onRetryOutbox,
      }),
    );
    expect(useComposerOutboxStore.getState().pending[SESSION]).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("does not resurrect text when the receipt arrives before a late call failure", async () => {
    const composer = fakeComposer("already admitted");
    const call = controlledCall();
    const { result } = setup({ composer, callSession: call.call });
    const sending = result.current.onSubmit(submitEvent() as never);
    call.run()?.({ submit: vi.fn() } as never, {} as never);
    const entry = useComposerOutboxStore.getState().pending[SESSION];
    renderHook(() =>
      useComposerOutbox({
        sessionId: SESSION,
        submission: { requestId: entry?.requestId ?? "missing", submissionId: "sub-1" },
        onRetry: result.current.onRetryOutbox,
      }),
    );
    await act(async () => {
      call.resolve({ status: "failed", cause: new Error("connection closed") });
      await sending;
    });
    expect(composer.text).toBe("");
    expect(useComposerDraftsStore.getState().drafts[SESSION]).toBeUndefined();
    expect(useComposerOutboxStore.getState().failed[SESSION]).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
