import { createElement, StrictMode, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { SessionView } from "@durable-agents/contracts";
import { useComposerDraftsStore, useComposerOutboxStore } from "@durable-agents/client-chat";
import { useComposerOutbox } from "./use-composer-outbox.ts";

const SESSION = "session-1";
const KEY = `da.chat.outbox.${SESSION}`;
const RECEIPT = { requestId: "req-1", submissionId: "submission-1" };
const ENTRY = { requestId: "req-1", text: "saved words", at: 1, sent: true };
const outbox = () => useComposerOutboxStore.getState();
const drafts = () => useComposerDraftsStore.getState();

beforeEach(() => {
  vi.restoreAllMocks();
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
});

function setup(submission?: SessionView["submission"], strict = false) {
  const onRetry = vi.fn().mockResolvedValue(undefined);
  const rendered = renderHook(
    ({ receipt }) => useComposerOutbox({ sessionId: SESSION, submission: receipt, onRetry }),
    {
      initialProps: { receipt: submission },
      ...(strict
        ? {
            wrapper: ({ children }: { children: ReactNode }) =>
              createElement(StrictMode, {}, children),
          }
        : {}),
    },
  );
  return { ...rendered, onRetry };
}

function seedRestored(): void {
  localStorage.setItem(KEY, JSON.stringify(ENTRY));
}

describe("useComposerOutbox receipt retirement", () => {
  it("restores dispatched words without resending and offers the original request id", () => {
    seedRestored();
    const { result, onRetry } = setup();
    expect(drafts().drafts[SESSION]?.text).toBe(ENTRY.text);
    expect(outbox().pending[SESSION]).toMatchObject({ ...ENTRY, restored: true });
    expect(result.current?.text).toBe("Not sent — no host receipt has arrived for “saved words”.");
    expect(onRetry).not.toHaveBeenCalled();
    act(() => result.current?.onRetry());
    expect(onRetry).toHaveBeenCalledExactlyOnceWith(ENTRY.text, ENTRY.requestId);
  });

  it("retires on the first matching frame without restoring stale text", () => {
    seedRestored();
    const { result } = setup(RECEIPT);
    expect(result.current).toBeUndefined();
    expect(outbox().pending[SESSION]).toBeUndefined();
    expect(drafts().drafts[SESSION]).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("clears only the restored draft when its receipt arrives later", () => {
    seedRestored();
    const { result, rerender } = setup();
    expect(drafts().drafts[SESSION]?.text).toBe(ENTRY.text);
    rerender({ receipt: RECEIPT });
    expect(result.current).toBeUndefined();
    expect(drafts().drafts[SESSION]).toBeUndefined();
    expect(localStorage.getItem(`da.chat.draft.${SESSION}`)).toBeNull();
  });

  it("does not retire a different request", () => {
    seedRestored();
    const { result } = setup({ requestId: "other", submissionId: "submission-2" });
    expect(result.current).toBeDefined();
    expect(outbox().pending[SESSION]?.requestId).toBe(ENTRY.requestId);
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  it("retires a live dispatched entry without showing a restored notice", () => {
    outbox().journal(SESSION, ENTRY);
    const { result, rerender } = setup();
    expect(result.current).toBeUndefined();
    expect(localStorage.getItem(KEY)).not.toBeNull();
    rerender({ receipt: RECEIPT });
    expect(outbox().pending[SESSION]).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("retires a failed entry and clears its unchanged restored draft", () => {
    outbox().journal(SESSION, ENTRY);
    outbox().fail(SESSION, ENTRY.requestId);
    drafts().setText(SESSION, ENTRY.text);
    const { result, rerender } = setup();
    expect(result.current).toBeUndefined();
    expect(outbox().failed[SESSION]).toBeDefined();
    rerender({ receipt: RECEIPT });
    expect(outbox().failed[SESSION]).toBeUndefined();
    expect(drafts().drafts[SESSION]).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("never clears a newer draft or its attachments on an old receipt", () => {
    outbox().journal(SESSION, ENTRY);
    outbox().fail(SESSION, ENTRY.requestId);
    drafts().setText(SESSION, "newer words");
    const attachment = { id: "new", name: "new.txt" } as never;
    drafts().setAttachments(SESSION, [attachment]);
    setup(RECEIPT);
    expect(outbox().failed[SESSION]).toBeUndefined();
    expect(drafts().drafts[SESSION]?.text).toBe("newer words");
    expect(drafts().attachmentsBySession[SESSION]).toEqual([attachment]);
  });

  it("checks failed after a nonmatching pending slot and preserves the newer entry", () => {
    outbox().journal(SESSION, { requestId: "req-2", text: "newer send", at: 2 });
    useComposerOutboxStore.setState({ failed: { [SESSION]: ENTRY } });
    setup(RECEIPT);
    expect(outbox().failed[SESSION]).toBeUndefined();
    expect(outbox().pending[SESSION]?.requestId).toBe("req-2");
    expect(localStorage.getItem(KEY)).toContain("req-2");
  });

  it("acknowledges once under StrictMode and does not clear subsequent typing", () => {
    outbox().journal(SESSION, ENTRY);
    const acknowledge = vi.spyOn(outbox(), "acknowledge");
    const { rerender } = setup(RECEIPT, true);
    expect(acknowledge).toHaveBeenCalledExactlyOnceWith(SESSION, ENTRY.requestId);
    drafts().setText(SESSION, "typed after retirement");
    rerender({ receipt: { ...RECEIPT } });
    expect(acknowledge).toHaveBeenCalledTimes(1);
    expect(drafts().drafts[SESSION]?.text).toBe("typed after retirement");
  });

  it("dismisses the notice without dropping the current draft", () => {
    seedRestored();
    const { result } = setup();
    act(() => result.current?.onDismiss());
    expect(result.current).toBeUndefined();
    expect(drafts().drafts[SESSION]?.text).toBe(ENTRY.text);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("offers a live failure only after reload and keeps the lost attachment names", () => {
    outbox().journal(SESSION, { ...ENTRY, attachments: ["notes.txt"] });
    outbox().fail(SESSION, ENTRY.requestId);
    const live = setup();
    expect(live.result.current).toBeUndefined();
    live.unmount();
    useComposerOutboxStore.setState({
      pending: Object.create(null) as never,
      failed: Object.create(null) as never,
      hasHydrated: false,
    });
    const restored = setup();
    expect(restored.result.current?.text).toContain("Its 1 attachment was not kept.");
    expect(outbox().pending[SESSION]?.restored).toBe(true);
  });
});
