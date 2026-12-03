import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { LspStatusView, SettingsView, WorkspaceRowView } from "@durable-agents/contracts";

import { settingsView } from "../../../../features/settings/ui/settings-page-test-support.tsx";
import LspPage from "./index.tsx";

const WORKSPACE: WorkspaceRowView = {
  workspaceId: "workspace-1",
  path: "/home/reader/project",
  title: "Project",
  sessionIds: [],
  createdAt: 1,
  updatedAt: 1,
};

const STATUS: LspStatusView = {
  server: { command: "vtsls", state: "idle", workspaces: [] },
};

const READY: LspStatusView = {
  server: {
    command: "vtsls",
    state: "ready",
    workspaces: [{ root: WORKSPACE.path, state: "ready", pid: 4321 }],
  },
};

const mocks = vi.hoisted(() => ({
  readSettings: vi.fn(),
  lspStatus: vi.fn(),
  lspWarm: vi.fn(),
  lspRestart: vi.fn(),
  lspLog: vi.fn(),
  workspaces: [] as WorkspaceRowView[],
}));

vi.mock("../../../../client.tsx", () => ({
  useClient: () => ({
    link: { kind: "open-test-link" },
    error: null,
    connection: "connected",
    connectionFailure: null,
    readSettings: mocks.readSettings,
    lspStatus: mocks.lspStatus,
    lspWarm: mocks.lspWarm,
    lspRestart: mocks.lspRestart,
    lspLog: mocks.lspLog,
    workspaces: mocks.workspaces,
  }),
}));

/** Render the route, which owns the settings read and the id-free client object. */
function renderRoute() {
  return render(
    <MemoryRouter initialEntries={["/dashboard/settings/lsp"]}>
      <LspPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.readSettings.mockReset().mockResolvedValue(
    settingsView({
      lsp: { vtsls: { command: "vtsls", extensionToLanguage: { ".ts": "typescript" } } },
    }) as SettingsView,
  );
  mocks.lspStatus.mockReset().mockResolvedValue(STATUS);
  mocks.lspWarm.mockReset().mockResolvedValue(READY);
  mocks.lspRestart.mockReset().mockResolvedValue(READY);
  mocks.lspLog.mockReset().mockResolvedValue({
    entries: [{ at: 1, level: "info", message: "spawned pid 4321" }],
  });
  mocks.workspaces = [WORKSPACE];
});

describe("the Language server settings route", () => {
  it("wires the one-server client without ids", async () => {
    renderRoute();

    expect(await screen.findByRole("heading", { level: 1, name: "Language server" })).toBeTruthy();
    expect(await screen.findByLabelText("idle")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Warm up" }));
    await waitFor(() => expect(mocks.lspWarm).toHaveBeenCalledWith(WORKSPACE.path));

    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    await waitFor(() => expect(mocks.lspRestart).toHaveBeenCalledWith());

    fireEvent.click(screen.getByRole("button", { name: "Log" }));
    await waitFor(() => expect(mocks.lspLog).toHaveBeenCalledWith(200));
    expect(await screen.findByLabelText("Language server log entries")).toBeTruthy();
  });
});
