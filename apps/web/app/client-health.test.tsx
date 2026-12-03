import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { HostHealthView, ScheduleTaskView, ScheduleView } from "@durable-agents/contracts";
import type { ConnectionPhase, LocalClient } from "@durable-agents/client-connection";

const connector = vi.hoisted(() => ({ connectRecovering: vi.fn() }));
vi.mock("@durable-agents/client-connection", async (original) => ({
  ...(await original<typeof import("@durable-agents/client-connection")>()),
  connectRecovering: connector.connectRecovering,
}));
import { ClientProvider, useClient } from "./client.tsx";

const first = "8ca39b75-4ea5-435d-86f6-e847fa39a941";
const second = "8ca39b75-4ea5-435d-86f6-e847fa39a942";
const token = "8ca39b75-4ea5-435d-86f6-e847fa39a943";
const unavailable: HostHealthView = {
  kind: "unavailable",
  generation: first,
  recoveryAllowed: true,
  recoveryToken: token,
  failure: { code: "HOST_UNCLEAN_SHUTDOWN", file: "owner.lock", diagnostic: "Unclean shutdown." },
};

function fixture() {
  let ownerListener: (
    phase: ConnectionPhase,
    client: LocalClient | null,
    failure: null,
  ) => void = () => {};
  let health: HostHealthView = { kind: "ready", generation: first };
  const healthListeners = new Set<(value: HostHealthView) => void>();
  const scheduleListeners = new Set<(value: ScheduleView) => void>();
  const createSession = vi.fn(async () => ({ status: "ok", value: "created" }) as const);
  const runNowSchedule = vi.fn(async () => ({ tasks: [] }));
  const recoverHost = vi.fn(
    async () => ({ kind: "accepted", fromGeneration: first, recoveryToken: token }) as const,
  );
  const client = {
    health: () => health,
    generation: () => (health.kind === "ready" ? health.generation : null),
    subscribeHealth: (listener: (value: HostHealthView) => void) => {
      healthListeners.add(listener);
      return () => {
        healthListeners.delete(listener);
      };
    },
    subscribeSessions: () => () => {},
    subscribeWorkspaces: () => () => {},
    subscribeSchedules: (listener: (value: ScheduleView) => void) => {
      scheduleListeners.add(listener);
      return () => {
        scheduleListeners.delete(listener);
      };
    },
    createSession,
    runNowSchedule,
    recoverHost,
  } as unknown as LocalClient;
  return {
    client,
    createSession,
    runNowSchedule,
    recoverHost,
    connectRecovering: {
      subscribe: (listener: typeof ownerListener) => {
        ownerListener = listener;
        return () => {
          ownerListener = () => {};
        };
      },
      setOnline: vi.fn(),
      start: vi.fn(),
      reconnect: vi.fn(),
      close: vi.fn(),
    },
    connect: () => ownerListener("connected", client, null),
    publishHealth: (value: HostHealthView) => {
      health = value;
      for (const listener of healthListeners) listener(value);
    },
    publishSchedule: (tasks: readonly ScheduleTaskView[]) => {
      for (const listener of scheduleListeners) listener({ tasks: [...tasks] });
    },
    listeners: () => healthListeners.size,
  };
}

function Probe() {
  const client = useClient();
  return (
    <>
      <output aria-label="Runtime">{client.runtimeReady ? "ready" : "paused"}</output>
      <output aria-label="Schedules">{client.schedulesCurrent ? "current" : "stale"}</output>
      <output aria-label="Generation">{client.generation ?? "none"}</output>
      <button onClick={() => void client.createSession("workspace")}>Create</button>
      <button onClick={() => void client.runNowSchedule("task").catch(() => {})}>Run task</button>
      <button onClick={() => void client.recoverHost()}>Recover</button>
    </>
  );
}

describe("health-first client provider", () => {
  beforeEach(() => connector.connectRecovering.mockReset());

  it("refuses runtime work on health loss and requires a new-generation schedule frame", async () => {
    const owner = fixture();
    connector.connectRecovering.mockReturnValue(owner.connectRecovering);
    const view = render(
      <ClientProvider>
        <Probe />
      </ClientProvider>,
    );
    act(() => owner.connect());
    expect(screen.getByLabelText("Runtime").textContent).toBe("ready");
    act(() => owner.publishSchedule([]));
    expect(screen.getByLabelText("Schedules").textContent).toBe("current");
    act(() => owner.publishHealth(unavailable));
    expect(screen.getByLabelText("Runtime").textContent).toBe("paused");
    expect(screen.getByLabelText("Schedules").textContent).toBe("stale");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    fireEvent.click(screen.getByRole("button", { name: "Run task" }));
    expect(owner.createSession).not.toHaveBeenCalled();
    expect(owner.runNowSchedule).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Recover" }));
    await waitFor(() =>
      expect(owner.recoverHost).toHaveBeenCalledWith({
        expectedGeneration: first,
        recoveryToken: token,
      }),
    );
    act(() => owner.publishHealth({ kind: "ready", generation: second }));
    expect(screen.getByLabelText("Schedules").textContent).toBe("stale");
    expect(screen.getByLabelText("Generation").textContent).toBe(second);
    act(() => owner.publishSchedule([]));
    expect(screen.getByLabelText("Schedules").textContent).toBe("current");
    view.unmount();
    expect(owner.listeners()).toBe(0);
  });
});
