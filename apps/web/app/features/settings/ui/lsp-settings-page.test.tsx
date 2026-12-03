import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type {
  LspLogView,
  LspStatusView,
  LspVtslsSettings,
  SettingsPatch,
  SettingsView,
  WorkspaceRowView,
} from "@durable-agents/contracts";

import { LspSettingsPage, type LspSettingsClient } from "./lsp-settings-page.tsx";
import {
  assertRenderedFields,
  renderSettingsPage,
  settingsView,
} from "./settings-page-test-support.tsx";

const EXPECTED_LSP = [
  "lsp.vtsls.command",
  "lsp.vtsls.extensionToLanguage",
  "lsp.vtsls.args",
  "lsp.vtsls.env",
  "lsp.vtsls.initializationOptions",
  "lsp.vtsls.configuration",
  "lsp.vtsls.maxMessageBytes",
  "lsp.vtsls.maxStderrBytes",
  "lsp.vtsls.maxDocumentBytes",
  "lsp.vtsls.shutdownTimeoutMs",
  "lsp.vtsls.killGraceMs",
];

const SERVER: LspVtslsSettings = { command: "vtsls", extensionToLanguage: { ".ts": "typescript" } };

const STATUS: LspStatusView = {
  server: {
    command: "vtsls",
    state: "idle",
    workspaces: [],
  },
};

const WORKSPACE: WorkspaceRowView = {
  workspaceId: "workspace-1",
  path: "/home/reader/project",
  title: "Project",
  sessionIds: [],
  createdAt: 1,
  updatedAt: 1,
};

function statusAfter(): LspStatusView {
  return {
    server: {
      command: "vtsls",
      state: "ready",
      workspaces: [
        {
          root: "/home/reader/project",
          state: "ready",
          pid: 4321,
        },
      ],
    },
  };
}

function fakeClient(overrides: Partial<LspSettingsClient> = {}): LspSettingsClient {
  return {
    status: vi.fn(async () => STATUS),
    warm: vi.fn(async () => statusAfter()),
    restart: vi.fn(async () => statusAfter()),
    log: vi.fn(async (): Promise<LspLogView> => ({
      entries: [
        { at: 1, level: "info", message: "spawned pid 4321" },
        { at: 2, level: "warn", message: "server is slow" },
      ],
    })),
    ...overrides,
  };
}

function renderPage(client: LspSettingsClient, workspaces: readonly WorkspaceRowView[] = []) {
  return renderSettingsPage(<LspSettingsPage client={client} workspaces={workspaces} />, {
    view: settingsView({ lsp: { vtsls: SERVER } }),
  });
}

describe("the Language server settings page", () => {
  it("renders one control per field the record assigns the page", async () => {
    const { container } = renderPage(fakeClient());

    expect(await screen.findByLabelText("idle")).toBeTruthy();
    assertRenderedFields(container, "lsp", EXPECTED_LSP);
  });

  it("renders the singular title and loads the status", async () => {
    renderPage(fakeClient());

    expect(screen.getByRole("heading", { name: "Language server", level: 1 })).toBeTruthy();
    expect(await screen.findByLabelText("idle")).toBeTruthy();
  });

  it("restarts the one server", async () => {
    const client = fakeClient();
    renderPage(client);

    expect(await screen.findByLabelText("idle")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));

    await waitFor(() => expect(client.restart).toHaveBeenCalledTimes(1));
    expect(client.restart).toHaveBeenCalledWith();
    expect((await screen.findAllByLabelText("ready")).length).toBeGreaterThan(0);
    expect(screen.getByText(/4321/)).toBeTruthy();
  });

  it("warms the selected workspace", async () => {
    const client = fakeClient();
    renderPage(client, [WORKSPACE]);

    expect(await screen.findByLabelText("Warm-up workspace")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Warm-up workspace" }).textContent).toContain(
      "Project",
    );
    fireEvent.click(screen.getByRole("button", { name: "Warm up" }));

    await waitFor(() => expect(client.warm).toHaveBeenCalledWith(WORKSPACE.path));
  });

  it("disables warm-up when no workspace is registered", async () => {
    const client = fakeClient();
    renderPage(client);

    expect(await screen.findByLabelText("idle")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Warm up" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("shows the bounded log tail", async () => {
    const client = fakeClient();
    renderPage(client);

    expect(await screen.findByLabelText("idle")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Log" }));

    await waitFor(() => expect(client.log).toHaveBeenCalledWith(200));
    const log = await screen.findByLabelText("Language server log entries");
    expect(log.textContent).toContain("spawned pid 4321");
    expect(log.textContent).toContain("WARN  server is slow");
  });

  it("provides field guidance and keeps advanced settings collapsed until opened", async () => {
    renderPage(fakeClient());

    expect(screen.getByText("One extension = language ID per line")).toBeTruthy();
    expect(screen.getByText("One argument per line")).toBeTruthy();
    expect(screen.getByText("One KEY=VALUE per line")).toBeTruthy();
    expect(
      screen.getByLabelText("Language server extensions").getAttribute("aria-describedby"),
    ).toBe(screen.getByText("One extension = language ID per line").id);
    const advanced = screen.getByText("Advanced").parentElement as HTMLDetailsElement;
    expect(advanced.open).toBe(false);
    fireEvent.click(screen.getByText("Advanced"));
    expect(advanced.open).toBe(true);
    expect(screen.getByLabelText("Language server initialization options")).toBeTruthy();
  });

  it("names an unreadable extension line and blocks Save", async () => {
    const client = fakeClient();
    renderPage(client);

    expect(await screen.findByLabelText("idle")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Language server extensions"), {
      target: { value: "typescript" },
    });

    expect(screen.getByText(/every extension line needs/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("saves the one parsed server object", async () => {
    const save = vi.fn(async (patch: SettingsPatch): Promise<SettingsView> => {
      return settingsView({ lsp: { vtsls: patch.lsp?.vtsls ?? SERVER } });
    });
    const client = fakeClient();
    renderSettingsPage(<LspSettingsPage client={client} workspaces={[]} />, {
      view: settingsView({ lsp: { vtsls: SERVER } }),
      save,
    });

    expect(await screen.findByLabelText("idle")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Language server command"), {
      target: { value: "vtsls-next" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith({
      lsp: {
        vtsls: {
          command: "vtsls-next",
          extensionToLanguage: { ".ts": "typescript" },
        },
      },
    });
  });

  it("renders the unconfigured state without inventing a server", async () => {
    const client = fakeClient({
      status: vi.fn(async () => ({ server: null })),
    });
    renderSettingsPage(<LspSettingsPage client={client} workspaces={[]} />, {
      view: settingsView({ lsp: {} }),
    });

    expect(await screen.findByText("No language server is configured.")).toBeTruthy();
    expect(screen.getByText(/Save a command to offer the lsp tool/)).toBeTruthy();
    // A pristine blank draft is not an error until the operator types.
    expect(screen.queryByText(/a command is required/)).toBeNull();
    expect((screen.getByRole("button", { name: "Warm up" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
