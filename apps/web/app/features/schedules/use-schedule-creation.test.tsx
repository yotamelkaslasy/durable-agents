import { act, renderHook, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { emptyDraft, useCreationDraftStore as store } from "./creation-draft-store.ts";
import { useScheduleCreation } from "./use-schedule-creation.ts";
const seam = vi.hoisted(() => ({
  createSchedule: vi.fn(),
  lookupScheduleCreation: vi.fn(),
  schedulesCurrent: true,
  directoryCurrent: true,
}));
vi.mock("../../client.tsx", () => ({
  useClient: () => seam,
  classifyScheduleCreationFailure: (error: Error) =>
    error.message === "refused" ? "refused" : error.message === "conflict" ? "conflict" : "unknown",
}));
const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;
const draft = () => ({
  ...emptyDraft(),
  title: "Task",
  prompt: "Instruction",
  targetKind: "new" as const,
  workspaceId: "workspace",
  timing: { ...emptyDraft().timing, kind: "after" as const, seconds: "60" },
});
beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  store.setState({
    record: { version: 1, revision: 0, draft: draft(), attempt: null },
    hasHydrated: false,
    corrupt: false,
    storageError: null,
  });
  seam.schedulesCurrent = true;
  seam.directoryCurrent = true;
});
describe("schedule creation attempts", () => {
  it("blocks sending on persistence failure and reuses that frozen request after recovery", async () => {
    const { result } = renderHook(() => useScheduleCreation(), { wrapper });
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    await act(() => result.current.submit());
    const input = result.current.record.attempt!.input;
    expect(seam.createSchedule).not.toHaveBeenCalled();
    expect(seam.lookupScheduleCreation).not.toHaveBeenCalled();
    expect(result.current.storageError).not.toBeNull();
    write.mockRestore();
    seam.createSchedule.mockRejectedValue(new Error("lost response"));
    await act(() => result.current.submit());
    expect(seam.createSchedule).toHaveBeenCalledWith(input);
  });
  it("keeps exact UUID and request on unknown outcome and retry", async () => {
    seam.createSchedule.mockRejectedValue(new Error("lost response"));
    const { result } = renderHook(() => useScheduleCreation(), { wrapper });
    await act(() => result.current.submit());
    const input = seam.createSchedule.mock.calls[0]![0];
    expect(result.current.record.attempt?.input).toEqual(input);
    await act(() => result.current.submit());
    expect(seam.createSchedule.mock.calls[1]![0]).toEqual(input);
    expect(result.current.message).toContain("Outcome unknown");
    expect(seam.lookupScheduleCreation).not.toHaveBeenCalled();
  });
  it("only classified refusal permits correction; conflict retains identity", async () => {
    seam.createSchedule.mockRejectedValueOnce(new Error("refused"));
    const { result } = renderHook(() => useScheduleCreation(), { wrapper });
    await act(() => result.current.submit());
    expect(result.current.record.attempt).toBeNull();
    seam.createSchedule.mockRejectedValueOnce(new Error("conflict"));
    await act(() => result.current.submit());
    expect(result.current.record.attempt).not.toBeNull();
    expect(result.current.message).toContain("conflict");
  });
  it("fences duplicate submits and late success after explicit discard", async () => {
    let resolve!: (value: unknown) => void;
    seam.createSchedule.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const { result } = renderHook(() => useScheduleCreation(), { wrapper });
    act(() => {
      void result.current.submit();
      void result.current.submit();
    });
    expect(seam.createSchedule).toHaveBeenCalledTimes(1);
    const input = seam.createSchedule.mock.calls[0]![0];
    act(() => {
      result.current.discard();
      store.getState().edit({ ...draft(), title: "New draft" });
    });
    await act(async () => {
      resolve({ kind: "found", requestId: input.requestId, taskId: "task", task: {} });
    });
    expect(result.current.record.draft.title).toBe("New draft");
  });
  it("looks up a recovered frozen attempt before resending", async () => {
    seam.createSchedule.mockRejectedValue(new Error("offline"));
    const first = renderHook(() => useScheduleCreation(), { wrapper });
    await act(() => first.result.current.submit());
    const input = first.result.current.record.attempt!.input;
    first.unmount();
    store.setState({ hasHydrated: false });
    seam.createSchedule.mockClear();
    seam.lookupScheduleCreation.mockResolvedValue({
      kind: "not_found",
      requestId: input.requestId,
    });
    const second = renderHook(() => useScheduleCreation(), { wrapper });
    await waitFor(() => expect(second.result.current.message).toContain("No accepted creation"));
    expect(seam.lookupScheduleCreation).toHaveBeenCalledWith({ requestId: input.requestId });
    expect(seam.createSchedule).not.toHaveBeenCalled();
    await act(() => second.result.current.submit());
    expect(seam.createSchedule).toHaveBeenCalledWith(input);
  });
  it("reports a deleted identity without recreating it", async () => {
    seam.createSchedule.mockImplementation(async (input) => ({
      kind: "deleted",
      requestId: input.requestId,
      taskId: "deleted-task",
    }));
    const { result } = renderHook(() => useScheduleCreation(), { wrapper });
    await act(() => result.current.submit());
    expect(result.current.record.attempt).toBeNull();
    expect(result.current.message).toContain("deleted");
  });
});
