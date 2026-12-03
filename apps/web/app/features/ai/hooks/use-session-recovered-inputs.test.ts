import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { RecoveredInputPage, SessionView } from "@durable-agents/contracts";
import { EMPTY_SESSION_VIEW } from "./use-session-view.ts";
import { useSessionRecoveredInputs } from "./use-session-recovered-inputs.ts";

const item = { id: "7", text: "preserved words", attachmentCount: 2, source: "recovery" };
const newest: SessionView = {
  ...EMPTY_SESSION_VIEW,
  sessionId: "session-a",
  recoveredInputs: [item],
  recoveredInputCount: 2,
  recoveredInputsNextCursor: "cursor-a",
};
const older: RecoveredInputPage = { items: [{ ...item, id: "6" }], total: 2 };

type Props = { view: SessionView; generation: string; sessionId: string; runtimeReady: boolean };
function setup() {
  let settlePage: ((value: { status: "ok"; value: RecoveredInputPage }) => void) | undefined;
  let settleSubmit:
    | ((value: { status: "ok"; value: { submissionId: string; status: "queued" } }) => void)
    | undefined;
  const link = {
    recoveredInputsPage: vi.fn(
      () =>
        new Promise<{ status: "ok"; value: RecoveredInputPage }>((resolve) => {
          settlePage = resolve;
        }),
    ),
    resubmitRecoveredInput: vi.fn(
      () =>
        new Promise<{ status: "ok"; value: { submissionId: string; status: "queued" } }>(
          (resolve) => {
            settleSubmit = resolve;
          },
        ),
    ),
  };
  const setSendError = vi.fn();
  const initialProps: Props = {
    view: newest,
    generation: "gen-a",
    sessionId: "session-a",
    runtimeReady: true,
  };
  const hook = renderHook(
    (props: Props) => useSessionRecoveredInputs({ ...props, link, setSendError }),
    { initialProps },
  );
  return {
    ...hook,
    link,
    setSendError,
    settlePage: (page: RecoveredInputPage) => settlePage?.({ status: "ok", value: page }),
    settleSubmit: () =>
      settleSubmit?.({ status: "ok", value: { submissionId: "receipt", status: "queued" } }),
  };
}

describe("useSessionRecoveredInputs", () => {
  it("loads a single bounded older page and resets on a new live window", async () => {
    const hook = setup();
    await act(async () => {
      void hook.result.current.onLoadOlder();
    });
    expect(hook.link.recoveredInputsPage).toHaveBeenCalledWith("session-a", "cursor-a");
    await act(async () => {
      hook.settlePage(older);
    });
    expect(hook.result.current.page?.items[0]?.id).toBe("6");
    hook.rerender({
      view: { ...newest, recoveredInputs: [{ ...item, id: "8" }] },
      generation: "gen-a",
      sessionId: "session-a",
      runtimeReady: true,
    });
    expect(hook.result.current.page?.items[0]?.id).toBe("8");
  });

  it("fences late older results after a generation change", async () => {
    const hook = setup();
    await act(async () => {
      void hook.result.current.onLoadOlder();
    });
    hook.rerender({
      view: newest,
      generation: "gen-b",
      sessionId: "session-a",
      runtimeReady: true,
    });
    await act(async () => {
      hook.settlePage(older);
    });
    expect(hook.result.current.page?.items[0]?.id).toBe("7");
    expect(hook.setSendError).not.toHaveBeenCalledWith(expect.stringContaining("failed"));
  });

  it("resubmits by archive id only on click and keeps the preview until a host frame", async () => {
    const hook = setup();
    expect(hook.link.resubmitRecoveredInput).not.toHaveBeenCalled();
    await act(async () => {
      void hook.result.current.onResubmit("7");
    });
    expect(hook.link.resubmitRecoveredInput).toHaveBeenCalledWith("session-a", "7");
    expect(hook.result.current.busy).toBe("7");
    await act(async () => {
      hook.settleSubmit();
    });
    expect(hook.result.current.page?.items).toEqual([item]);
    expect(hook.result.current.busy).toBeNull();
    hook.rerender({
      view: { ...newest, recoveredInputs: [], recoveredInputCount: 0 },
      generation: "gen-a",
      sessionId: "session-a",
      runtimeReady: true,
    });
    expect(hook.result.current.page?.items).toEqual([]);
  });

  it("refuses stopped mutations while the runtime is unavailable", async () => {
    const hook = setup();
    hook.rerender({
      view: newest,
      generation: "gen-a",
      sessionId: "session-a",
      runtimeReady: false,
    });
    await act(async () => {
      await hook.result.current.onResubmit("7");
      await hook.result.current.onLoadOlder();
    });
    expect(hook.link.resubmitRecoveredInput).not.toHaveBeenCalled();
    expect(hook.link.recoveredInputsPage).not.toHaveBeenCalled();
  });
});
