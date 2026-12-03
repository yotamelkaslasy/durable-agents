import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { SettingsPatch } from "@durable-agents/contracts";

import { SettingsProvider, useSettings } from "./settings-provider.tsx";
import { settingsView } from "./ui/settings-page-test-support.tsx";

/**
 * The transport seam: the provider is the only settings consumer that reads the
 * client, so the mock hands it one stable link and two spies. A test decides
 * what the host answers and when.
 */
const fake = vi.hoisted(() => ({
  link: { kind: "test-link" } as object,
  read: vi.fn(),
  write: vi.fn(),
  runtimeReady: true,
  generation: "first",
}));

vi.mock("../../client.tsx", () => ({
  useClient: () => ({
    link: fake.link,
    runtimeReady: fake.runtimeReady,
    generation: fake.generation,
    readSettings: fake.read,
    writeSettings: fake.write,
  }),
}));

/** One page inside the provider: the cached model, a write path and a refusal line. */
function Probe() {
  const { view, save } = useSettings();
  return (
    <>
      <span data-testid="model">{view?.settings.general.defaultModel ?? "none"}</span>
      <button
        type="button"
        onClick={() => {
          void save({ general: { defaultModel: "next/model" } }).catch(() => {
            // The page states its own failure; the provider only rejects.
          });
        }}
      >
        Write
      </button>
    </>
  );
}

function renderProvider() {
  return render(
    <SettingsProvider>
      <Probe />
    </SettingsProvider>,
  );
}

beforeEach(() => {
  fake.read.mockReset();
  fake.write.mockReset();
  fake.runtimeReady = true;
  fake.generation = "first";
});

describe("SettingsProvider", () => {
  it("loads once and renders the page only when the host has answered", async () => {
    fake.read.mockResolvedValue(settingsView());

    renderProvider();

    expect(screen.getByRole("status").textContent).toContain("Loading settings…");
    expect(await screen.findByTestId("model")).toBeTruthy();
    expect(fake.read).toHaveBeenCalledTimes(1);
  });

  it("replaces the cached view with the host's answer to a patch", async () => {
    fake.read.mockResolvedValue(settingsView());
    fake.write.mockResolvedValue(settingsView({ defaultModel: "next/model" }));

    renderProvider();
    fireEvent.click(await screen.findByRole("button", { name: "Write" }));

    await waitFor(() => expect(screen.getByTestId("model").textContent).toBe("next/model"));
    const patch: SettingsPatch = { general: { defaultModel: "next/model" } };
    expect(fake.write).toHaveBeenCalledWith(patch);
  });

  it("keeps the last accepted view and rethrows when the host refuses the write", async () => {
    fake.read.mockResolvedValue(settingsView());
    fake.write.mockRejectedValue(new Error("The host refused that model"));

    renderProvider();
    fireEvent.click(await screen.findByRole("button", { name: "Write" }));

    await waitFor(() => expect(fake.write).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("model").textContent).toBe("openrouter/auto");
  });

  it("hides retained forms on health loss and refetches after generation replacement", async () => {
    fake.read.mockResolvedValue(settingsView());
    const view = renderProvider();
    await screen.findByTestId("model");
    fake.runtimeReady = false;
    view.rerender(
      <SettingsProvider>
        <Probe />
      </SettingsProvider>,
    );
    expect(screen.queryByRole("button", { name: "Write" })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("runtime is paused");
    fake.runtimeReady = true;
    fake.generation = "second";
    view.rerender(
      <SettingsProvider>
        <Probe />
      </SettingsProvider>,
    );
    await waitFor(() => expect(fake.read).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId("model")).toBeTruthy();
  });

  it("states an unavailable read and retries it on demand", async () => {
    fake.read.mockRejectedValueOnce(new Error("The host is not connected."));
    fake.read.mockResolvedValue(settingsView());

    renderProvider();

    expect((await screen.findByRole("alert")).textContent).toBe("The host is not connected.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByTestId("model")).toBeTruthy();
    expect(fake.read).toHaveBeenCalledTimes(2);
  });
});
