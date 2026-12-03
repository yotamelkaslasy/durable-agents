import { MemoryRouter } from "react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ScheduleTaskView, SessionSummary, WorkspaceRowView } from "@durable-agents/contracts";

const state = vi.hoisted(() => ({
  schedules: [] as ScheduleTaskView[],
  schedulesListed: true,
  schedulesCurrent: true,
  connection: "connected",
  sessions: [] as SessionSummary[],
  workspaces: [] as WorkspaceRowView[],
  runNowSchedule: vi.fn(async (_id: string) => {}),
  removeSchedule: vi.fn(async (_id: string) => {}),
}));
vi.mock("../../../client.tsx", () => ({ useClient: () => state }));
import { ChatSchedulesPopover } from "./chat-schedules-popover.tsx";

const NOW = Date.parse("2026-11-10T07:40:00.000Z");
function task(overrides: Partial<ScheduleTaskView> = {}): ScheduleTaskView {
  return {
    id: "task-1",
    title: "Stretch break",
    prompt: "Stand up and stretch.",
    record: { kind: "every", everySeconds: 3_600, scheduledAt: "2026-11-10T08:40:00.000Z" },
    target: { kind: "session", sessionId: "session-1" },
    status: "active",
    nextScheduledAt: "2026-11-10T08:40:00.000Z",
    deliveries: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}
function trigger(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-chat-header-schedules]");
}
function open(): HTMLElement {
  const button = trigger();
  if (button === null) throw new Error("expected the schedules trigger");
  fireEvent.click(button);
  return screen.getByRole("dialog", { name: "Scheduled tasks" });
}
function inactive(status: "paused" | "ended"): ScheduleTaskView {
  const { nextScheduledAt: _next, ...view } = task();
  return { ...view, status };
}

describe("the schedules popover", () => {
  beforeEach(() => {
    state.schedules = [];
    state.schedulesListed = true;
    state.schedulesCurrent = true;
    state.connection = "connected";
    state.sessions = [];
    state.workspaces = [];
    state.runNowSchedule.mockReset().mockResolvedValue(undefined);
    state.removeSchedule.mockReset().mockResolvedValue(undefined);
  });

  it("draws nothing before a frame arrives or when the host confirms no tasks", () => {
    state.schedules = [task()];
    state.schedulesListed = false;
    const view = render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    expect(trigger()).toBeNull();
    state.schedulesListed = true;
    state.schedules = [];
    view.rerender(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    expect(trigger()).toBeNull();
  });

  it("hides unrelated tasks and includes reserved fixed targets across statuses", () => {
    state.schedules = [task({ target: { kind: "new", workspaceId: "workspace-1" } })];
    const view = render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    expect(trigger()).toBeNull();
    state.schedules = [
      task({
        status: "ended",
        target: { kind: "new_once", workspaceId: "workspace-1", sessionId: "session-1" },
      }),
      task({ id: "other", target: { kind: "session", sessionId: "other" } }),
    ];
    view.rerender(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    expect(trigger()?.getAttribute("aria-label")).toBe("1 scheduled task");
    open();
    expect(screen.getByRole("link", { name: "Stretch break" }).getAttribute("href")).toBe(
      "/dashboard/schedule/task-1",
    );
  });

  it("marks the trigger with the schedule clock, not a running spinner", () => {
    state.schedules = [task()];
    render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    const button = trigger()!;
    expect(button.getAttribute("data-chat-schedule-mark")).toBe("scheduled");
    expect(button.querySelector("[data-state='ongoing']")).toBeNull();
  });

  it("groups destinations using existing metadata and falls back to real ids", () => {
    state.sessions = [
      { id: "session-1", role: "session", title: "Project review", createdAt: NOW },
    ];
    state.workspaces = [
      {
        workspaceId: "workspace-1",
        path: "/work/project",
        title: "Project",
        sessionIds: [],
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];
    state.schedules = [
      task(),
      task({ id: "task-2", title: "Second reminder" }),
      task({
        id: "task-3",
        title: "Fresh run",
        target: { kind: "new", workspaceId: "workspace-1" },
      }),
      task({
        id: "task-4",
        title: "Once",
        target: { kind: "new_once", workspaceId: "workspace-missing" },
      }),
      task({
        id: "task-5",
        title: "Reserved",
        target: { kind: "new_once", workspaceId: "workspace-1", sessionId: "session-missing" },
      }),
      task({
        id: "task-6",
        title: "Missing metadata",
        target: { kind: "session", sessionId: "session-other" },
      }),
    ];
    render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    open();
    const sessionGroup = screen.getByRole("list", { name: "Session: Project review" });
    expect(within(sessionGroup).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("heading", { name: "New session each run · Project" })).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "New session once · workspace-missing" }),
    ).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "Created session: session-missing · Project" }),
    ).toBeNull();
    expect(screen.queryByRole("heading", { name: "Session: session-other" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Create|Edit)/ })).toBeNull();
  });

  it("renders committed next runs and explicit placed, queued and already-admitted receipts", () => {
    state.schedules = ["placed", "queued", "already-admitted"].map((admitted, index) =>
      task({
        id: `task-${String(index)}`,
        lastDelivery: {
          occurrenceAt: "2026-11-10T07:40:00.000Z",
          deliveredAt: "2026-11-10T07:40:05.000Z",
          messageId: "message-1",
          sessionId: "session-1",
          admitted: admitted as "placed" | "queued" | "already-admitted",
        },
      }),
    );
    render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    expect(trigger()?.getAttribute("aria-label")).toBe("3 scheduled tasks");
    open();
    expect(screen.getAllByText(/^Next /)).toHaveLength(3);
    for (const label of ["Placed", "Queued", "Already admitted"])
      expect(screen.getByText(new RegExp(`Last delivery .* · ${label}$`))).toBeTruthy();
  });

  it("shows absent delivery and ended/paused states without fabricating a next run", () => {
    state.schedules = [inactive("paused"), { ...inactive("ended"), id: "ended" }];
    render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    open();
    expect(screen.getByText("Paused")).toBeTruthy();
    expect(screen.getByText("Ended")).toBeTruthy();
    expect(screen.queryByText(/^Next /)).toBeNull();
    expect(screen.getAllByText("Not delivered yet")).toHaveLength(2);
    expect(
      screen
        .getAllByRole<HTMLButtonElement>("button", { name: "Run now" })
        .every((button) => button.disabled),
    ).toBe(true);
    expect(
      screen
        .getAllByRole<HTMLButtonElement>("button", { name: "Delete" })
        .every((button) => !button.disabled),
    ).toBe(true);
  });

  it("runs one task through the host action and waits for the host frame after deletion", async () => {
    state.schedules = [task()];
    const view = render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    open();
    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(state.runNowSchedule).toHaveBeenCalledWith("task-1"));
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "Delete" }).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(state.removeSchedule).toHaveBeenCalledWith("task-1"));
    expect(screen.getByText("Stretch break")).toBeTruthy();
    state.schedules = [];
    view.rerender(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    expect(trigger()).toBeNull();
  });

  it("disables all row actions while one action is pending", async () => {
    let finish = () => {};
    state.runNowSchedule.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    state.schedules = [task(), task({ id: "task-2", title: "Another task" })];
    render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    open();
    fireEvent.click(screen.getAllByRole("button", { name: "Run now" })[0]!);
    const actions = screen.getAllByRole<HTMLButtonElement>("button", {
      name: /^(Run now|Delete)$/,
    });
    expect(actions.every((button) => button.disabled)).toBe(true);
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[1]!);
    expect(state.removeSchedule).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("Updating schedule");
    await act(async () => {
      finish();
    });
    await waitFor(() => expect(actions.every((button) => !button.disabled)).toBe(true));
  });

  it("switches the mark to the running ring only while a run is in flight", async () => {
    let finish = () => {};
    state.runNowSchedule.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    state.schedules = [task()];
    render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    const button = trigger()!;
    open();
    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    expect(button.getAttribute("data-chat-schedule-mark")).toBe("running");
    expect(button.querySelector("[data-state='ongoing']")).not.toBeNull();
    await act(async () => {
      finish();
    });
    await waitFor(() => expect(button.getAttribute("data-chat-schedule-mark")).toBe("scheduled"));
    expect(button.querySelector("[data-state='ongoing']")).toBeNull();
  });

  it("keeps the schedule clock while a delete is in flight", async () => {
    let finish = () => {};
    state.removeSchedule.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    state.schedules = [task()];
    render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    const button = trigger()!;
    open();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(button.getAttribute("data-chat-schedule-mark")).toBe("scheduled");
    expect(button.querySelector("[data-state='ongoing']")).toBeNull();
    await act(async () => {
      finish();
    });
    await waitFor(() => expect(state.removeSchedule).toHaveBeenCalledWith("task-1"));
  });

  it("keeps a stale list honest and inert until the reconnected host supplies its frame", () => {
    state.schedules = [task()];
    state.schedulesCurrent = false;
    state.connection = "reconnecting";
    const view = render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    expect(trigger()?.getAttribute("aria-label")).toContain("last known");
    open();
    expect(screen.getByRole("status").textContent).toContain(
      "Host disconnected. Showing last known tasks.",
    );
    const actions = screen.getAllByRole<HTMLButtonElement>("button", {
      name: /^(Run now|Delete)$/,
    });
    expect(actions.every((button) => button.disabled)).toBe(true);
    fireEvent.click(actions[0]!);
    expect(state.runNowSchedule).not.toHaveBeenCalled();
    state.connection = "connected";
    view.rerender(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("status").textContent).toContain("Refreshing schedules");
    state.schedulesCurrent = true;
    view.rerender(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(actions.every((button) => !button.disabled)).toBe(true);
  });

  it("paints a refused action in the host's own words without removing its task", async () => {
    state.schedules = [task()];
    state.removeSchedule.mockRejectedValueOnce(new Error("task task-1 could not be persisted"));
    render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    open();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect((await screen.findByRole("alert")).textContent).toContain("could not be persisted");
    expect(screen.getByText("Stretch break")).toBeTruthy();
  });

  it("bridges Tab into the portal, skips disabled actions, and returns to the trigger", () => {
    state.schedules = [inactive("paused"), task({ id: "task-2" })];
    render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    open();
    const button = trigger()!;
    const deletes = screen.getAllByRole("button", { name: "Delete" });
    button.focus();
    fireEvent.keyDown(button, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getAllByRole("link", { name: "Stretch break" })[0]);
    fireEvent.keyDown(screen.getAllByRole("link", { name: "Stretch break" })[0]!, {
      key: "Tab",
      shiftKey: true,
    });
    expect(document.activeElement).toBe(button);
    deletes[1]!.focus();
    fireEvent.keyDown(deletes[1]!, { key: "Tab" });
    expect(document.activeElement).toBe(button);
  });

  it("closes on Escape and restores trigger focus", async () => {
    state.schedules = [task()];
    render(
      <MemoryRouter>
        <ChatSchedulesPopover sessionId="session-1" />
      </MemoryRouter>,
    );
    const dialog = open();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Scheduled tasks" })).toBeNull(),
    );
    expect(document.activeElement).toBe(trigger());
  });
});
