import { fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { SettingsView } from "@durable-agents/contracts";

import { settingsView } from "../../../features/settings/ui/settings-page-test-support.tsx";
import SettingsIndexPage from "./index.tsx";
import SettingsLayout from "./route.tsx";
import ShellPage from "./shell/index.tsx";

/**
 * Inject only method-level settings results at the app's client seam. The link
 * stays open; the actual layout, route pages and SettingsProvider are not mocked.
 * This is component integration coverage, not a live Chord/host failure test.
 */
const client = vi.hoisted(() => ({
  link: { kind: "open-test-link" },
  readSettings: vi.fn<() => Promise<SettingsView>>(),
  writeSettings: vi.fn(),
}));

vi.mock("../../../client.tsx", () => ({
  useClient: () => ({
    ...client,
    error: null,
    connection: "connected",
    connectionFailure: null,
  }),
}));

const READ_REFUSED = "The settings read was refused for this test.";

/** Only shell navigation is supplied by the harness; the settings modules are real. */
function renderSettingsRoutes(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Link to="/dashboard/settings">Settings hub</Link>
      <Routes>
        <Route path="/dashboard/settings" element={<SettingsLayout />}>
          <Route index element={<SettingsIndexPage />} />
          <Route path="shell" element={<ShellPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  client.readSettings.mockReset().mockRejectedValue(new Error(READ_REFUSED));
  client.writeSettings.mockReset();
});

describe("the settings hub route", () => {
  it("renders eleven cards and reads no settings", () => {
    renderSettingsRoutes("/dashboard/settings");

    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    const cards = screen
      .getAllByRole("link")
      .filter((link) => link.getAttribute("href")?.startsWith("/dashboard/settings/"));
    expect(cards).toHaveLength(11);
    expect(screen.queryByRole("link", { name: /^Advanced/ })).toBeNull();
    expect(client.readSettings).not.toHaveBeenCalled();
  });

  it("opens the Shell page from its card with one settings read", async () => {
    client.readSettings.mockResolvedValue(settingsView());
    renderSettingsRoutes("/dashboard/settings");

    fireEvent.click(screen.getByRole("link", { name: /^Shell/ }));

    expect(await screen.findByRole("heading", { level: 1, name: "Shell" })).toBeTruthy();
    expect(client.readSettings).toHaveBeenCalledTimes(1);
    expect(client.writeSettings).not.toHaveBeenCalled();
  });

  it("states a refused read with Retry and stays reachable from the hub", async () => {
    renderSettingsRoutes("/dashboard/settings/shell");

    expect((await screen.findByRole("alert")).textContent).toBe(READ_REFUSED);
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(client.readSettings).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("link", { name: "Settings hub" }));
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(client.writeSettings).not.toHaveBeenCalled();
  });
});
