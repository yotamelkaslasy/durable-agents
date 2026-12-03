import { fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Routes, Route, useNavigate } from "react-router";
import { expect, it, vi } from "vite-plus/test";
vi.mock("../../../features/schedules/ui/schedule-catalog.tsx", () => ({
  ScheduleCatalog: () => (
    <>
      <h1 id="schedule-heading" tabIndex={-1}>
        Schedule
      </h1>
      <Link to="task-1?q=digest">Open digest</Link>
    </>
  ),
}));
import ScheduleRoute from "./route.tsx";
import { ScheduleDetails } from "../../../features/schedules/ui/schedule-details.tsx";
import type { ScheduleTaskView } from "@durable-agents/contracts";
const client = vi.hoisted(() => ({
  schedules: [] as ScheduleTaskView[],
  schedulesListed: true,
  schedulesCurrent: true,
  directoryCurrent: false,
  sessions: [],
  workspaces: [],
  removeSchedule: vi.fn(async () => {}),
  runNowSchedule: vi.fn(async () => {}),
}));
vi.mock("../../../client.tsx", () => ({ useClient: () => client }));
it.each(["task-1", "new"])("Back from direct %s restores catalog URL and filter", (segment) => {
  render(
    <MemoryRouter
      initialEntries={["/dashboard/schedule?q=digest", `/dashboard/schedule/${segment}?q=digest`]}
      initialIndex={1}
    >
      <BackControl />
      <Routes>
        <Route path="/dashboard/schedule" element={<ScheduleRoute />}>
          <Route index element={<p>Choose task</p>} />
          <Route path="new" element={<p>Create task</p>} />
          <Route path=":taskId" element={<p>Selected task</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByRole("link", { name: "Close pane" }).getAttribute("href")).toBe(
    "/dashboard/schedule?q=digest",
  );
  fireEvent.click(screen.getByRole("button", { name: "Browser Back" }));
  expect(screen.getByText("Choose task")).toBeTruthy();
});
it("committed selected deletion leaves catalog context and filter while showing unavailable details", () => {
  client.schedules = [
    {
      id: "task-1",
      title: "Digest",
      prompt: "Read reports",
      target: { kind: "session", sessionId: "session-1" },
      record: { kind: "every", everySeconds: 60, scheduledAt: "2026-11-21T09:00:00Z" },
      status: "active",
      deliveries: [],
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  const tree = (
    <MemoryRouter initialEntries={["/dashboard/schedule/task-1?q=digest"]}>
      <Routes>
        <Route path="/dashboard/schedule" element={<ScheduleRoute />}>
          <Route path=":taskId" element={<ScheduleDetails taskId="task-1" />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
  const view = render(tree);
  expect(screen.getByText("Read reports")).toBeTruthy();
  client.schedules = [];
  view.rerender(
    <MemoryRouter initialEntries={["/dashboard/schedule/task-1?q=digest"]}>
      <Routes>
        <Route path="/dashboard/schedule" element={<ScheduleRoute />}>
          <Route path=":taskId" element={<ScheduleDetails taskId="task-1" />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByRole("status").textContent).toContain("unavailable");
  expect(screen.getByRole("link", { name: "Open digest" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Close pane" }).getAttribute("href")).toBe(
    "/dashboard/schedule?q=digest",
  );
});
function BackControl() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => void navigate(-1)}>
      Browser Back
    </button>
  );
}
it("browser Back restores the opening control and catalog selection", () => {
  render(
    <MemoryRouter initialEntries={["/dashboard/schedule?q=digest"]}>
      <BackControl />
      <Routes>
        <Route path="/dashboard/schedule" element={<ScheduleRoute />}>
          <Route index element={<p>Choose task</p>} />
          <Route path=":taskId" element={<p>Selected task</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  const opener = screen.getByRole("link", { name: "Open digest" });
  opener.focus();
  fireEvent.click(opener);
  expect(screen.getByText("Selected task")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("link", { name: "Close pane" }));
  fireEvent.click(screen.getByRole("button", { name: "Browser Back" }));
  expect(screen.getByText("Choose task")).toBeTruthy();
  expect(document.activeElement).toBe(opener);
});
it("direct details links close to the catalog without losing filters", () => {
  render(
    <MemoryRouter initialEntries={["/dashboard/schedule/task-1?q=digest"]}>
      <Routes>
        <Route path="/dashboard/schedule" element={<ScheduleRoute />}>
          <Route index element={<p>Choose task</p>} />
          <Route path=":taskId" element={<p>Selected task</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByText("Selected task")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Close pane" }).getAttribute("href")).toContain(
    "?q=digest",
  );
  fireEvent.click(screen.getByRole("link", { name: "Close pane" }));
  expect(screen.getByText("Choose task")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Schedule" }));
});
