import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type {
  HostHealthView,
  ScheduleTaskView,
  ScheduleView,
  ScheduleCreateInput,
  SessionSummary,
  WorkspaceState,
} from "@durable-agents/contracts";
import type { ConnectionPhase, LocalClient } from "@durable-agents/client-connection";

const connector = vi.hoisted(() => ({ connectRecovering: vi.fn() }));
vi.mock("@durable-agents/client-connection", async (original) => ({
  ...(await original<typeof import("@durable-agents/client-connection")>()),
  connectRecovering: connector.connectRecovering,
}));
import { ClientProvider, useClient } from "./client.tsx";

function owner() {
  let listener: (
    phase: ConnectionPhase,
    link: LocalClient | null,
    failure: null,
  ) => void = () => {};
  const stop = vi.fn(() => {
    listener = () => {};
  });
  return {
    subscribe: vi.fn((next: typeof listener) => {
      listener = next;
      return stop;
    }),
    emit: (phase: ConnectionPhase, link: LocalClient | null) => listener(phase, link, null),
    setOnline: vi.fn(),
    start: vi.fn(),
    reconnect: vi.fn(),
    close: vi.fn(),
    stop,
  };
}

function link() {
  const generation = "8ca39b75-4ea5-435d-86f6-e847fa39a941";
  let health: HostHealthView = { kind: "ready", generation };
  const healthListeners = new Set<(health: HostHealthView) => void>();
  const listeners = new Set<(view: ScheduleView) => void>();
  const sessionListeners = new Set<(value: readonly SessionSummary[]) => void>();
  const workspaceListeners = new Set<(value: WorkspaceState) => void>();
  const createSchedule = vi.fn(async (input: ScheduleCreateInput) => ({
    status: "ok" as const,
    value: {
      kind: "found" as const,
      requestId: input.requestId,
      taskId: "new-task",
      task: task("new-task"),
    },
  }));
  const lookupScheduleCreation = vi.fn(async (input: { requestId: string }) => ({
    status: "ok" as const,
    value: { kind: "not_found" as const, requestId: input.requestId },
  }));
  let last: ((view: ScheduleView) => void) | undefined;
  const stop = vi.fn(() => {
    if (last !== undefined) listeners.delete(last);
  });
  const runNowSchedule = vi.fn(async (_id: string) => ({ tasks: [] }));
  const removeSchedule = vi.fn(async (_id: string) => ({ tasks: [] }));
  const client = {
    health: () => health,
    generation: () => (health.kind === "ready" ? health.generation : null),
    subscribeHealth: (listener: (health: HostHealthView) => void) => {
      healthListeners.add(listener);
      return () => {
        healthListeners.delete(listener);
      };
    },
    recoverHost: vi.fn(),
    subscribeSessions: (listener: (value: readonly SessionSummary[]) => void) => {
      sessionListeners.add(listener);
      return () => {
        sessionListeners.delete(listener);
      };
    },
    subscribeWorkspaces: (listener: (value: WorkspaceState) => void) => {
      workspaceListeners.add(listener);
      return () => {
        workspaceListeners.delete(listener);
      };
    },
    createSchedule,
    lookupScheduleCreation,
    subscribeSchedules: (listener: (view: ScheduleView) => void) => {
      last = listener;
      listeners.add(listener);
      return stop;
    },
    runNowSchedule,
    removeSchedule,
  } as unknown as LocalClient;
  return {
    client,
    stop,
    runNowSchedule,
    removeSchedule,
    createSchedule,
    lookupScheduleCreation,
    publishSessions: () => {
      for (const listener of sessionListeners) listener([]);
    },
    publishWorkspaces: () => {
      for (const listener of workspaceListeners)
        listener({
          workspaces: [],
          archivedSessionIds: [],
          pinnedSessionIds: [],
          home: "/home/local",
        });
    },
    listenerCount: () => listeners.size,
    healthListenerCount: () => healthListeners.size,
    publishHealth: (next: HostHealthView) => {
      health = next;
      for (const listener of healthListeners) listener(next);
    },
    publish: (tasks: ScheduleTaskView[]) => {
      for (const listener of listeners) listener({ tasks });
    },
    latePublish: (tasks: ScheduleTaskView[]) => last?.({ tasks }),
  };
}

function task(id: string): ScheduleTaskView {
  return {
    id,
    title: id,
    prompt: "Check the workspace.",
    record: { kind: "every", everySeconds: 600, scheduledAt: "2026-11-10T08:00:00.000Z" },
    target: { kind: "session", sessionId: "session-1" },
    status: "active",
    deliveries: [],
    createdAt: 1,
    updatedAt: 1,
  };
}

function Probe() {
  const {
    schedules,
    schedulesListed,
    schedulesCurrent,
    directoryCurrent,
    runNowSchedule,
    removeSchedule,
    createSchedule,
    lookupScheduleCreation,
  } = useClient();
  const [failure, setFailure] = useState("");
  const failed = (cause: unknown) =>
    setFailure(cause instanceof Error ? cause.message : String(cause));
  return (
    <>
      <output aria-label="Hydration">{schedulesListed ? "listed" : "unlisted"}</output>
      <output aria-label="Freshness">{schedulesCurrent ? "current" : "stale"}</output>
      <output aria-label="Directory freshness">{directoryCurrent ? "current" : "stale"}</output>
      <button
        onClick={() =>
          void createSchedule({
            requestId: "ac941ba8-3490-4d34-8374-90efa6143697",
            title: "Manual",
            prompt: "Inspect",
            timing: { kind: "after", afterSeconds: 600 },
            target: { kind: "session", sessionId: "session-1" },
          }).catch(failed)
        }
      >
        Create test task
      </button>
      <button
        onClick={() =>
          void lookupScheduleCreation({ requestId: "ac941ba8-3490-4d34-8374-90efa6143697" }).catch(
            failed,
          )
        }
      >
        Lookup test attempt
      </button>
      <ul aria-label="Tasks">
        {schedules.map((row) => (
          <li key={row.id}>{row.title}</li>
        ))}
      </ul>
      <button onClick={() => void runNowSchedule("task-1").catch(failed)}>Run test task</button>
      <button onClick={() => void removeSchedule("task-1").catch(failed)}>Delete test task</button>
      {failure === "" ? null : <p role="alert">{failure}</p>}
    </>
  );
}

describe("the provider's global schedule feed", () => {
  beforeEach(() => connector.connectRecovering.mockReset());

  it("releases old subscriptions, rejects late frames and waits for each new link's own frame", () => {
    const recovery = owner();
    const first = link();
    const second = link();
    connector.connectRecovering.mockReturnValue(recovery);
    const view = render(
      <ClientProvider>
        <Probe />
      </ClientProvider>,
    );
    expect(screen.getByLabelText("Hydration").textContent).toBe("unlisted");
    act(() => recovery.emit("connected", first.client));
    expect(first.listenerCount()).toBe(1);
    expect(screen.getByLabelText("Freshness").textContent).toBe("stale");
    act(() => first.publish([task("first")]));
    expect(screen.getByLabelText("Freshness").textContent).toBe("current");
    expect(screen.getByText("first")).toBeTruthy();
    act(() => recovery.emit("reconnecting", null));
    expect(first.listenerCount()).toBe(0);
    expect(screen.getByText("first")).toBeTruthy();
    expect(screen.getByLabelText("Freshness").textContent).toBe("stale");
    act(() => recovery.emit("connected", second.client));
    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(second.listenerCount()).toBe(1);
    act(() => first.latePublish([task("late-old-frame")]));
    expect(screen.queryByText("late-old-frame")).toBeNull();
    expect(screen.getByLabelText("Freshness").textContent).toBe("stale");
    act(() => second.publish([task("second")]));
    expect(screen.queryByText("first")).toBeNull();
    expect(screen.getByText("second")).toBeTruthy();
    expect(screen.getByLabelText("Freshness").textContent).toBe("current");
    view.unmount();
    expect(second.listenerCount()).toBe(0);
    expect(second.stop).toHaveBeenCalledTimes(1);
    expect(recovery.stop).toHaveBeenCalledTimes(1);
    expect(recovery.close).toHaveBeenCalledTimes(1);
  });

  it("keeps directory readiness generation-bound when schedule frames arrive first", () => {
    const recovery = owner();
    const current = link();
    connector.connectRecovering.mockReturnValue(recovery);
    render(
      <ClientProvider>
        <Probe />
      </ClientProvider>,
    );
    act(() => {
      recovery.emit("connected", current.client);
      current.publishSessions();
      current.publishWorkspaces();
      current.publish([]);
    });
    expect(screen.getByLabelText("Directory freshness").textContent).toBe("current");
    act(() =>
      current.publishHealth({ kind: "ready", generation: "273029dd-b5bc-4701-a48b-c100344a095a" }),
    );
    act(() => current.publish([]));
    expect(screen.getByLabelText("Freshness").textContent).toBe("current");
    expect(screen.getByLabelText("Directory freshness").textContent).toBe("stale");
    act(() => current.publishSessions());
    expect(screen.getByLabelText("Directory freshness").textContent).toBe("stale");
    act(() => current.publishWorkspaces());
    expect(screen.getByLabelText("Directory freshness").textContent).toBe("current");
  });

  it("unwraps creation and lookup results without inserting returned tasks", async () => {
    const recovery = owner();
    const current = link();
    connector.connectRecovering.mockReturnValue(recovery);
    render(
      <ClientProvider>
        <Probe />
      </ClientProvider>,
    );
    act(() => {
      recovery.emit("connected", current.client);
      current.publish([]);
    });
    fireEvent.click(screen.getByRole("button", { name: "Create test task" }));
    fireEvent.click(screen.getByRole("button", { name: "Lookup test attempt" }));
    await waitFor(() => expect(current.createSchedule).toHaveBeenCalledTimes(1));
    expect(current.lookupScheduleCreation).toHaveBeenCalledWith({
      requestId: "ac941ba8-3490-4d34-8374-90efa6143697",
    });
    expect(screen.queryByText("new-task")).toBeNull();
    const fault = new Error("durability unknown");
    current.createSchedule.mockRejectedValueOnce(fault);
    fireEvent.click(screen.getByRole("button", { name: "Create test task" }));
    expect((await screen.findByRole("alert")).textContent).toBe("durability unknown");
  });

  it("uses the current action paths, never treats a result as a frame, and refuses disconnected actions", async () => {
    const recovery = owner();
    const current = link();
    connector.connectRecovering.mockReturnValue(recovery);
    render(
      <ClientProvider>
        <Probe />
      </ClientProvider>,
    );
    act(() => {
      recovery.emit("connected", current.client);
      current.publish([task("task-1")]);
    });
    fireEvent.click(screen.getByRole("button", { name: "Run test task" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete test task" }));
    await waitFor(() => expect(current.runNowSchedule).toHaveBeenCalledWith("task-1"));
    expect(current.removeSchedule).toHaveBeenCalledWith("task-1");
    expect(screen.getByText("task-1")).toBeTruthy();
    act(() => current.publish([]));
    expect(screen.queryByText("task-1")).toBeNull();
    act(() => recovery.emit("disconnected", null));
    fireEvent.click(screen.getByRole("button", { name: "Delete test task" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The host is not connected.");
    expect(current.removeSchedule).toHaveBeenCalledTimes(1);
  });
});
