import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { CatalogEntry, SettingsPatch, SettingsView } from "@durable-agents/contracts";
import { useWorkDetailsStore } from "@durable-agents/client-chat";

import { GeneralSettingsPage } from "./general-settings-page.tsx";
import {
  assertRenderedFields,
  renderSettingsPage,
  settingsView,
} from "./settings-page-test-support.tsx";

const EXPECTED_GENERAL = [
  "general.defaultModel",
  "general.defaultPermission",
  "general.providerTitles",
];

const CATALOG: readonly CatalogEntry[] = [
  { id: "openrouter/auto", name: "Auto", contextWindow: 200_000, reasoning: false },
  { id: "openrouter/other", name: "Other", contextWindow: 8_000, reasoning: true },
];

const fake = vi.hoisted(() => ({ loadModels: vi.fn() }));

vi.mock("../../../client.tsx", () => ({
  useClient: () => ({ loadModels: fake.loadModels }),
}));

/** Choose one option from one of the page's shared `Select`s. */
function chooseSelectOption(triggerName: string, optionName: string) {
  fireEvent.click(screen.getByRole("combobox", { name: triggerName }));
  const option = screen.getByRole("option", { name: optionName });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
}

function selectText(triggerName: string): string {
  return screen.getByRole("combobox", { name: triggerName }).textContent ?? "";
}

function storedWorkDetails(): unknown {
  const raw = localStorage.getItem("da.work-details");
  return raw === null ? null : (JSON.parse(raw) as unknown);
}

beforeEach(() => {
  localStorage.clear();
  // The browser preferences have no host read: pin the hydrated values so every
  // test starts from the same shape.
  useWorkDetailsStore.setState({
    mode: "detailed",
    collapseTiming: "completion",
    foldedReplies: "all",
    performanceUsage: "detailed",
    hasHydrated: true,
  });
  fake.loadModels.mockReset();
  fake.loadModels.mockResolvedValue(CATALOG);
});

describe("General settings", () => {
  it("renders one control per host field the record assigns the page", () => {
    const { container } = renderSettingsPage(<GeneralSettingsPage />);

    assertRenderedFields(container, "general", EXPECTED_GENERAL);
  });

  it("shows the defaults, the four chat rows and the host's release facts", async () => {
    renderSettingsPage(<GeneralSettingsPage />);

    expect(await screen.findByRole("button", { name: "Select model, current Auto" })).toBeTruthy();
    expect(selectText("Default permission")).toContain("Auto");
    // The provider-title toggle ships off: the first prompt is the deterministic title.
    expect(
      screen.getByRole("switch", { name: "Provider session titles" }).getAttribute("aria-checked"),
    ).toBe("false");
    expect(selectText("Work details")).toContain("Detailed");
    expect(selectText("When to collapse work details")).toContain("On completion");
    expect(selectText("Replies after collapse")).toContain("All replies");
    expect(selectText("Performance & usage")).toContain("Detailed");
    expect(screen.getByText("Version 1.2.3")).toBeTruthy();
    expect(screen.getByText("Commit abcdef12")).toBeTruthy();
  });

  it("reads the store-wide usage total, and states when nothing is recorded", async () => {
    const usage = {
      total: {
        key: "all",
        input: 150,
        output: 65,
        cacheRead: 20,
        cacheWrite: 4,
        cost: 2.25,
        costFromProvider: false,
      },
      models: [
        {
          key: "openai/gpt-5",
          input: 100,
          output: 40,
          cacheRead: 10,
          cacheWrite: 2,
          cost: 1.5,
          costFromProvider: true,
        },
        {
          key: "local/model",
          input: 50,
          output: 25,
          cacheRead: 10,
          cacheWrite: 2,
          cost: 0.75,
          costFromProvider: false,
        },
      ],
      providers: [],
    };
    renderSettingsPage(<GeneralSettingsPage />, { view: settingsView({ usage }) });
    expect(await screen.findByText("~$2.25 · 215 tokens over 2 models")).toBeTruthy();
    expect(
      screen.getByText(
        "Every session's recorded spend and tokens, by model. A ~ marks a catalog estimate rather than provider-billed spend.",
      ),
    ).toBeTruthy();

    renderSettingsPage(<GeneralSettingsPage />);
    expect(await screen.findAllByText("No recorded usage yet.")).not.toHaveLength(0);
  });

  it("describes every setting", async () => {
    renderSettingsPage(<GeneralSettingsPage />);
    await screen.findByRole("button", { name: "Select model, current Auto" });

    expect(screen.getByText("New sessions start on this model.")).toBeTruthy();
    expect(
      screen.getByText("The permission a session with no stored choice starts from."),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "When off, a new session is named from its first prompt. When on, one small model request per fresh session names it; the first-prompt title stands until that answer arrives.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "The latest turn stays open as tool rows. Older turns fold behind summaries.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Choose when to automatically collapse work details.")).toBeTruthy();
    expect(
      screen.getByText("Choose which assistant replies stay visible when work details collapse."),
    ).toBeTruthy();
    expect(
      screen.getByText("Choose how much performance and usage information to show"),
    ).toBeTruthy();
  });

  it("stages a model pick and writes it only when Save is pressed", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<GeneralSettingsPage />, { save });

    fireEvent.click(await screen.findByRole("button", { name: "Select model, current Auto" }));
    fireEvent.click(screen.getByRole("option", { name: /Other/ }));

    expect(screen.getByRole("button", { name: "Select model, current Other" })).toBeTruthy();
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { general: { defaultModel: "openrouter/other" } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("stages the provider-title switch and writes it only on Save", () => {
    const save = vi.fn(async () => settingsView({ providerTitles: true }));
    renderSettingsPage(<GeneralSettingsPage />, { save });

    fireEvent.click(screen.getByRole("switch", { name: "Provider session titles" }));

    expect(
      screen.getByRole("switch", { name: "Provider session titles" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const patch: SettingsPatch = { general: { providerTitles: true } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("writes the host general fields first and the browser preferences only after it accepts", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const save = vi.fn(async (patch: SettingsPatch): Promise<SettingsView> => {
      await gate;
      return settingsView({
        defaultPermission: patch.general?.defaultPermission ?? "auto",
      });
    });
    renderSettingsPage(<GeneralSettingsPage />, { save });

    chooseSelectOption("Default permission", "Ask");
    chooseSelectOption("Work details", "Verbose");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { general: { defaultPermission: "ask" } };
    expect(save).toHaveBeenCalledWith(patch);
    // Host-first: no browser preference is applied while the host write is open.
    expect(storedWorkDetails()).toBeNull();

    release();
    await waitFor(() =>
      expect(storedWorkDetails()).toEqual({
        mode: "verbose",
        collapseTiming: "completion",
        foldedReplies: "all",
        performanceUsage: "detailed",
      }),
    );
  });

  it("stages each work-details preference and writes all four on Save", () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<GeneralSettingsPage />, { save });

    chooseSelectOption("When to collapse work details", "On next message");
    chooseSelectOption("Replies after collapse", "Final answer only");
    chooseSelectOption("Work details", "Compact");

    expect(selectText("Work details")).toContain("Compact");
    expect(selectText("When to collapse work details")).toContain("On next message");
    expect(selectText("Replies after collapse")).toContain("Final answer only");
    // Staged only: nothing reaches the browser store before Save.
    expect(storedWorkDetails()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // No host field changed, so the browser preferences are the whole write.
    expect(save).not.toHaveBeenCalled();
    expect(storedWorkDetails()).toEqual({
      mode: "compact",
      collapseTiming: "next-input",
      foldedReplies: "final",
      performanceUsage: "detailed",
    });
  });

  it("stages the performance & usage choice and writes it only on Save", () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<GeneralSettingsPage />, { save });

    expect(selectText("Performance & usage")).toContain("Detailed");

    chooseSelectOption("Performance & usage", "Compact");
    expect(selectText("Performance & usage")).toContain("Compact");
    expect(storedWorkDetails()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // No host field changed, so the browser preference is the whole write.
    expect(save).not.toHaveBeenCalled();
    expect(storedWorkDetails()).toEqual({
      mode: "detailed",
      collapseTiming: "completion",
      foldedReplies: "all",
      performanceUsage: "compact",
    });
  });

  it("hides the replies row while work details is Verbose", () => {
    renderSettingsPage(<GeneralSettingsPage />);

    expect(screen.getByRole("combobox", { name: "Replies after collapse" })).toBeTruthy();

    chooseSelectOption("Work details", "Verbose");

    expect(screen.queryByRole("combobox", { name: "Replies after collapse" })).toBeNull();
    // Collapse timing applies to every folding mode, so its row stays.
    expect(screen.getByRole("combobox", { name: "When to collapse work details" })).toBeTruthy();

    chooseSelectOption("Work details", "Detailed");

    expect(screen.getByRole("combobox", { name: "Replies after collapse" })).toBeTruthy();
  });

  it("keeps every draft and applies nothing when the host refuses the save", async () => {
    const save = vi.fn(async () => {
      throw new Error("The host refused that permission");
    });
    renderSettingsPage(<GeneralSettingsPage />, { save });

    chooseSelectOption("Default permission", "Read only");
    chooseSelectOption("Work details", "Compact");
    chooseSelectOption("When to collapse work details", "On next message");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect((await screen.findByRole("alert")).textContent).toBe("The host refused that permission");
    expect(selectText("Default permission")).toContain("Read only");
    expect(selectText("Work details")).toContain("Compact");
    expect(selectText("When to collapse work details")).toContain("On next message");
    expect(storedWorkDetails()).toBeNull();
  });

  it("writes nothing when the draft did not change", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<GeneralSettingsPage />, { save });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(save).not.toHaveBeenCalled();
    expect(storedWorkDetails()).toBeNull();
  });
});
