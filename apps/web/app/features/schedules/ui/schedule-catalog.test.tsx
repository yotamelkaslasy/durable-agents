import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { HostHealthView, ScheduleTaskView } from "@durable-agents/contracts";
const state = vi.hoisted(() => ({
  schedules: [] as ScheduleTaskView[],
  schedulesListed: true,
  schedulesCurrent: true,
  directoryCurrent: true,
  sessions: [],
  workspaces: [],
  connection: "connected",
  connectionFailure: null as { code: string; message: string } | null,
  health: null as HostHealthView | null,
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
import { ScheduleCatalog } from "./schedule-catalog.tsx";
function LocationProbe() {
  const location = useLocation();
  return <output aria-label="Catalog location">{location.pathname + location.search}</output>;
}

describe("catalog", () => {
  beforeEach(() => {
    state.schedules = [];
    state.schedulesListed = true;
    state.schedulesCurrent = true;
    state.connection = "connected";
    state.connectionFailure = null;
    state.health = null;
  });
  it("distinguishes an initial connection failure and disconnect from loading or confirmed empty", () => {
    state.schedulesListed = false;
    state.connection = "failed";
    state.connectionFailure = { code: "CONTRACT_FAILED", message: "Contract mismatch" };
    const view = render(
      <MemoryRouter>
        <ScheduleCatalog />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert").textContent).toContain("Contract mismatch");
    expect(screen.queryByText(/No schedules yet/)).toBeNull();
    expect(screen.getByRole("link", { name: "New schedule" })).toBeTruthy();
    state.connection = "disconnected";
    state.connectionFailure = null;
    view.rerender(
      <MemoryRouter>
        <ScheduleCatalog />
      </MemoryRouter>,
    );
    expect(screen.getByRole("status").textContent).toContain("have not loaded");
  });
  it("labels an initially unavailable host and stale empty snapshot honestly", () => {
    state.schedulesListed = false;
    state.health = { kind: "closing", generation: "generation" };
    const view = render(
      <MemoryRouter>
        <ScheduleCatalog />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert").textContent).toContain("host is closing");
    state.health = null;
    state.schedulesListed = true;
    state.schedulesCurrent = false;
    view.rerender(
      <MemoryRouter>
        <ScheduleCatalog />
      </MemoryRouter>,
    );
    expect(screen.getByText(/last known catalog was empty/)).toBeTruthy();
    expect(screen.queryByText(/No schedules yet/)).toBeNull();
  });
  it("offers creation before any task exists", () => {
    render(
      <MemoryRouter>
        <ScheduleCatalog />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Schedule" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "New schedule" })).toBeTruthy();
    expect(screen.getByText(/No schedules yet/)).toBeTruthy();
  });
  it("keeps selection and filter URLs while using primitive status controls and search", () => {
    state.schedules = [task];
    render(
      <MemoryRouter initialEntries={["/dashboard/schedule/task-1?q=Morning&status=active"]}>
        <LocationProbe />
        <Routes>
          <Route
            path="/dashboard/schedule"
            element={
              <>
                <ScheduleCatalog />
                <Outlet />
              </>
            }
          >
            <Route path=":taskId" element={<p>Task pane</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole("radiogroup", { name: "Schedule status" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Active" }).getAttribute("aria-checked")).toBe("true");
    const row = screen.getByRole("link", { name: "Morning digest" });
    expect(row.getAttribute("aria-current")).toBe("page");
    expect(row.getAttribute("href")).toBe("/dashboard/schedule/task-1?q=Morning&status=active");
    fireEvent.click(screen.getByRole("button", { name: "Clear schedule search" }));
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
    expect(screen.getByLabelText("Catalog location").textContent).toBe(
      "/dashboard/schedule/task-1?status=active",
    );
    fireEvent.click(screen.getByRole("radio", { name: "Ended" }));
    expect(screen.getByText(/No schedules match/)).toBeTruthy();
    expect(screen.getByText("Task pane")).toBeTruthy();
    expect(screen.getByLabelText("Catalog location").textContent).toBe(
      "/dashboard/schedule/task-1?status=ended",
    );
    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(screen.getByRole("link", { name: "Morning digest" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("distinguishes initial load, filter misses and stale data", () => {
    state.schedulesListed = false;
    const view = render(
      <MemoryRouter>
        <ScheduleCatalog />
      </MemoryRouter>,
    );
    expect(screen.getByRole("status").textContent).toContain("Loading");
    state.schedulesListed = true;
    state.schedules = [task];
    state.schedulesCurrent = false;
    view.rerender(
      <MemoryRouter>
        <ScheduleCatalog />
      </MemoryRouter>,
    );
    expect(screen.getByRole("status").textContent).toContain("last known");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "missing" } });
    expect(screen.getByText(/No schedules match/)).toBeTruthy();
  });
});
