import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ScheduleTaskView, SessionSummary } from "@durable-agents/contracts";
const state = vi.hoisted(() => ({
  schedules: [] as ScheduleTaskView[],
  schedulesListed: true,
  schedulesCurrent: true,
  directoryCurrent: true,
  sessions: [] as SessionSummary[],
  workspaces: [],
  connection: "connected",
  runNowSchedule: vi.fn(async () => {}),
  removeSchedule: vi.fn(async () => {}),
}));
vi.mock("../../../client.tsx", () => ({ useClient: () => state }));
const task: ScheduleTaskView = {
  id: "task-1",
  title: "Morning digest",
  prompt: "Read reports",
  target: { kind: "session", sessionId: "session-1" },
  record: { kind: "every", everySeconds: 60, scheduledAt: "2026-11-21T09:00:00Z" },
  status: "active",
  deliveries: [],
  createdAt: 1,
  updatedAt: 1,
};
import { ScheduleDetails } from "./schedule-details.tsx";
describe("details", () => {
  beforeEach(() => {
    state.schedules = [task];
    state.schedulesListed = true;
    state.schedulesCurrent = true;
    state.directoryCurrent = false;
    state.sessions = [];
    state.runNowSchedule.mockReset().mockResolvedValue(undefined);
    state.removeSchedule.mockReset().mockResolvedValue(undefined);
  });
  it("renders instruction and admission semantics without inventing target absence", () => {
    render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Morning digest" })).toBeTruthy();
    expect(screen.getByText("task-1")).toBeTruthy();
    expect(screen.getByText("active")).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Instruction" })).getByText("Read reports"),
    ).toBeTruthy();
    expect(screen.getByText(/not successful model work/)).toBeTruthy();
    expect(screen.getByText("Loading target directory…")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("button", { name: /edit|pause|end|close|back/i })).toBeNull();
    expect(screen.queryByText(/Target unavailable/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Open target session" })).toBeNull();
  });
  it("distinguishes unavailable tasks from stale unready data", () => {
    state.schedules = [];
    const view = render(
      <MemoryRouter>
        <ScheduleDetails taskId="missing" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("status").textContent).toContain("unavailable");
    state.schedulesCurrent = false;
    view.rerender(
      <MemoryRouter>
        <ScheduleDetails taskId="missing" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("status").textContent).toContain("Refreshing");
  });
  it("retains host floor refusal and warns against blindly repeating a run", async () => {
    state.runNowSchedule.mockRejectedValueOnce(
      new Error("At least one minute must separate deliveries"),
    );
    render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    expect((await screen.findByRole("alert")).textContent).toContain("one minute");
    expect(screen.getByRole("alert").textContent).toContain("Repeating Run now");
    expect(state.runNowSchedule).toHaveBeenCalledTimes(1);
  });
  it("bounds displayed receipts to twenty admissions", () => {
    state.schedules = [
      {
        ...task,
        deliveries: Array.from({ length: 21 }, (_, index) => ({
          messageId: String(index),
          sessionId: "session-1",
          occurrenceAt: "2026-11-21T09:00:00Z",
          deliveredAt: "2026-11-21T09:00:01Z",
          admitted: "placed" as const,
        })),
      },
    ];
    render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    const history = within(screen.getByRole("region", { name: "Delivery receipts" }));
    const receipts = history.getAllByRole("listitem");
    expect(receipts).toHaveLength(20);
    expect(within(receipts[0]!).getByText("placed")).toBeTruthy();
    expect(within(receipts[0]!).getByText("Session")).toBeTruthy();
    expect(within(receipts[0]!).getByText("session-1")).toBeTruthy();
    expect(within(receipts[0]!).getByText("Occurrence")).toBeTruthy();
  });
  it("waits for the committed feed before removing a deleted task", async () => {
    const view = render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete schedule" }));
    await waitFor(() => expect(state.removeSchedule).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("heading", { name: "Morning digest" })).toBeTruthy();
    state.schedules = [];
    view.rerender(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("status").textContent).toContain("unavailable");
  });
  it("requires confirmation before deleting", () => {
    render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(state.removeSchedule).not.toHaveBeenCalled();
  });
  it("renders initial loading without actions or invented task facts", () => {
    state.schedulesListed = false;
    render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("status").textContent).toContain("Loading schedule");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Morning digest" })).toBeNull();
  });
  it("distinguishes an unavailable target from a loading directory", () => {
    state.directoryCurrent = true;
    render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    expect(screen.getByText("Target unavailable")).toBeTruthy();
    expect(screen.queryByText("Loading target directory…")).toBeNull();
    expect(screen.queryByRole("link", { name: "Open target session" })).toBeNull();
  });
  it("links to the target only after the current directory confirms it", () => {
    state.directoryCurrent = true;
    state.sessions = [{ id: "session-1", role: "session", title: "Reports", createdAt: 1 }];
    render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    expect(screen.getByText("Session: Reports")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open target session" }).getAttribute("href")).toBe(
      "/dashboard/chat/session-1",
    );
    expect(screen.queryByText("Target unavailable")).toBeNull();
    expect(screen.queryByText("Loading target directory…")).toBeNull();
  });
  it.each(["paused", "ended"] as const)("does not run a %s task", (status) => {
    state.schedules = [{ ...task, status }];
    render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    const run = screen.getByRole("button", { name: "Run now" });
    expect(run.hasAttribute("disabled")).toBe(true);
    fireEvent.click(run);
    expect(state.runNowSchedule).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Delete" }).hasAttribute("disabled")).toBe(false);
  });
  it("keeps stale facts readable and disables both actions", () => {
    state.schedulesCurrent = false;
    render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Morning digest" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("last known schedule");
    for (const name of ["Run now", "Delete"]) {
      const button = screen.getByRole("button", { name });
      expect(button.hasAttribute("disabled")).toBe(true);
      fireEvent.click(button);
    }
    expect(state.runNowSchedule).not.toHaveBeenCalled();
    expect(state.removeSchedule).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
  it("cancels deletion without calling the host", async () => {
    render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = within(screen.getByRole("alertdialog"));
    expect(dialog.getByText(/Delivered messages and target sessions remain/)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(state.removeSchedule).not.toHaveBeenCalled();
  });
  it("disables an open deletion confirmation if the committed feed becomes stale", () => {
    const view = render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    state.schedulesCurrent = false;
    view.rerender(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    const confirm = within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Delete schedule",
    });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.click(confirm);
    expect(state.removeSchedule).not.toHaveBeenCalled();
  });
  it("admits one run request while pending without optimistic receipts", async () => {
    let finish = () => {};
    state.runNowSchedule.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    const run = screen.getByRole("button", { name: "Run now" });
    fireEvent.click(run);
    fireEvent.click(run);
    expect(state.runNowSchedule).toHaveBeenCalledExactlyOnceWith("task-1");
    expect(run.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Delete" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("No delivery receipts.")).toBeTruthy();
    finish();
    await waitFor(() => expect(run.hasAttribute("disabled")).toBe(false));
    expect(screen.getByText("No delivery receipts.")).toBeTruthy();
  });
  it("reports an unknown delete outcome while retaining committed facts", async () => {
    state.removeSchedule.mockRejectedValueOnce(new Error("Connection interrupted"));
    render(
      <MemoryRouter>
        <ScheduleDetails taskId="task-1" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete schedule" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain("outcome is unknown");
    expect(screen.getByRole("alert").textContent).toContain("Connection interrupted");
    expect(screen.getByRole("heading", { name: "Morning digest" })).toBeTruthy();
    expect(state.removeSchedule).toHaveBeenCalledExactlyOnceWith("task-1");
  });
});
