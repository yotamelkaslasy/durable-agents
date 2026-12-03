import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { draftInput, emptyDraft, useCreationDraftStore as store } from "../creation-draft-store.ts";
import { ScheduleCreateForm } from "./schedule-create-form.tsx";
const seam = vi.hoisted(() => ({
  schedulesCurrent: true,
  directoryCurrent: true,
  sessions: [
    { id: "session", title: "Current session" },
    { id: "archived", title: "Archived session" },
  ],
  workspaces: [{ workspaceId: "workspace", title: "Workspace", path: "/workspace" }],
  archivedSessionIds: ["archived"],
  createSchedule: vi.fn(),
  lookupScheduleCreation: vi.fn(),
}));
vi.mock("../../../client.tsx", () => ({
  useClient: () => seam,
  classifyScheduleCreationFailure: () => "unknown",
}));
beforeEach(() => {
  seam.schedulesCurrent = true;
  seam.directoryCurrent = true;
  seam.createSchedule.mockReset();
  seam.lookupScheduleCreation.mockReset();
  sessionStorage.clear();
  store.setState({
    record: { version: 1, revision: 0, draft: emptyDraft(), attempt: null },
    hasHydrated: false,
    corrupt: false,
    storageError: null,
  });
});
describe("manual schedule form", () => {
  it("server-renders without reading or writing browser storage", () => {
    const read = vi.spyOn(Storage.prototype, "getItem");
    const write = vi.spyOn(Storage.prototype, "setItem");
    expect(
      renderToString(
        <MemoryRouter>
          <ScheduleCreateForm />
        </MemoryRouter>,
      ),
    ).toContain("Recovering saved draft");
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    read.mockRestore();
    write.mockRestore();
  });
  it("never preselects target kind or a referent and excludes archived sessions", async () => {
    render(
      <MemoryRouter>
        <ScheduleCreateForm />
      </MemoryRouter>,
    );
    const target = screen.getByRole("combobox", { name: "Delivery target" });
    expect(target.textContent).toBe("Choose a target kind");
    fireEvent.click(target);
    fireEvent.click(await screen.findByRole("option", { name: "Existing session" }));
    const session = screen.getByRole("combobox", { name: "Target session" });
    expect(session.textContent).toBe("Choose a session");
    expect(store.getState().record.draft.sessionId).toBe("");
    fireEvent.click(session);
    expect(await screen.findByRole("option", { name: "Current session" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Archived session" })).toBeNull();
    expect(screen.getByText(/does not cancel/)).toBeTruthy();
    expect(screen.getByText(/closing the tab may lose/)).toBeTruthy();
  });
  it("supports keyboard delivery choices without selecting a workspace implicitly", async () => {
    render(
      <MemoryRouter>
        <ScheduleCreateForm />
      </MemoryRouter>,
    );
    const target = screen.getByRole("combobox", { name: "Delivery target" });
    target.focus();
    fireEvent.keyDown(target, { key: "ArrowDown" });
    const newSession = await screen.findByRole("option", { name: "Create a new session each run" });
    newSession.focus();
    fireEvent.keyDown(newSession, { key: "Enter" });
    fireEvent.keyUp(newSession, { key: "Enter" });
    expect(screen.getByRole("combobox", { name: "Target workspace" }).textContent).toBe(
      "Choose a workspace",
    );
    expect(store.getState().record.draft.workspaceId).toBe("");
  });
  it("keeps a storage-failed draft copyable with visible blocking guidance", () => {
    const record = {
      version: 1 as const,
      revision: 2,
      draft: { ...emptyDraft(), title: "Keep my instruction" },
      attempt: null,
    };
    store.setState({ hasHydrated: true, storageError: "write verification failed", record });
    render(
      <MemoryRouter>
        <ScheduleCreateForm />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "Submission is blocked until checked persistence succeeds",
    );
    const copy = screen.getByRole("textbox", {
      name: "Local draft for copying",
    }) as HTMLTextAreaElement;
    expect(copy.readOnly).toBe(true);
    expect(JSON.parse(copy.value)).toEqual(record);
    expect(screen.getByRole("button", { name: "Discard local draft" })).toBeTruthy();
  });
  it("keeps frozen fields locked and exposes reconciliation and exact retry", async () => {
    const draft = {
      ...emptyDraft(),
      title: "Frozen title",
      prompt: "Frozen instruction",
      targetKind: "session" as const,
      sessionId: "session",
      timing: { ...emptyDraft().timing, kind: "after" as const, seconds: "60" },
    };
    const input = draftInput(draft, "a83d5b6d-7388-4fda-ae90-86b165494e34");
    seam.lookupScheduleCreation.mockResolvedValue({
      kind: "not_found",
      requestId: input.requestId,
    });
    seam.createSchedule.mockRejectedValue(new Error("network interrupted"));
    store.setState({
      hasHydrated: true,
      record: { version: 1, revision: 2, draft, attempt: { phase: "unknown", input } },
    });
    render(
      <MemoryRouter>
        <ScheduleCreateForm />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText(/No accepted creation was found/)).toBeTruthy());
    expect(
      (screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement).matches(":disabled"),
    ).toBe(true);
    expect(
      (screen.getByRole("textbox", { name: "Instruction" }) as HTMLTextAreaElement).matches(
        ":disabled",
      ),
    ).toBe(true);
    expect(
      (screen.getByRole("combobox", { name: "Delivery target" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("combobox", { name: "Timing kind" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(/editing is locked/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create schedule" })).toBeNull();
    expect(screen.getByRole("button", { name: "Check creation outcome" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry frozen creation" }));
    await waitFor(() => expect(seam.createSchedule).toHaveBeenCalledWith(input));
    await waitFor(() => expect(screen.getByText(/Outcome unknown/)).toBeTruthy());
    expect(store.getState().record.attempt?.input).toEqual(input);
  });
  it("retains unavailable recovered selections instead of substituting a workspace", () => {
    store.setState({
      hasHydrated: true,
      record: {
        version: 1,
        revision: 1,
        draft: { ...emptyDraft(), targetKind: "new", workspaceId: "removed" },
        attempt: null,
      },
    });
    render(
      <MemoryRouter>
        <ScheduleCreateForm />
      </MemoryRouter>,
    );
    expect(screen.getByText("Unavailable: removed")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Create schedule" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
