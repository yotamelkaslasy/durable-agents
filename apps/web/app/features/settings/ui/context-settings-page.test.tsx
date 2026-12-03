import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { SettingsPatch } from "@durable-agents/contracts";

import { ContextSettingsPage } from "./context-settings-page.tsx";
import {
  assertRenderedFields,
  renderSettingsPage,
  settingsView,
} from "./settings-page-test-support.tsx";

const EXPECTED_CONTEXT = [
  "compaction.enabled",
  "compaction.reserveTokens",
  "compaction.keepRecentTokens",
  "compaction.backgroundTokens",
  "retention.artifactDays",
  "stream.cacheRetention",
  "progress.partialIntervalMs",
  "progress.outputIntervalMs",
];

function saveButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
}

describe("Context settings", () => {
  it("renders one control per field the record assigns the page", () => {
    const { container } = renderSettingsPage(<ContextSettingsPage />);

    assertRenderedFields(container, "context", EXPECTED_CONTEXT);
  });

  it("stages compaction and retention fields and saves them together", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<ContextSettingsPage />, { save });

    expect(
      screen.getByRole("switch", { name: "Automatic compaction" }).getAttribute("aria-checked"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("switch", { name: "Automatic compaction" }));
    fireEvent.change(screen.getByLabelText("Reserve tokens"), { target: { value: "1024" } });
    fireEvent.change(screen.getByLabelText("Artifact retention days"), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText("Partial answer interval"), {
      target: { value: "250" },
    });
    fireEvent.change(screen.getByLabelText("Tool output interval"), { target: { value: "16" } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = {
      compaction: { enabled: false, reserveTokens: 1024 },
      retention: { artifactDays: 0 },
      progress: { partialIntervalMs: 250, outputIntervalMs: 16 },
    };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("blocks Save while a token figure or the retention window is not a whole number", () => {
    renderSettingsPage(<ContextSettingsPage />);

    fireEvent.change(screen.getByLabelText("Background tokens"), { target: { value: "many" } });
    expect(screen.getByText(/Use a whole number of tokens/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Background tokens"), { target: { value: "0" } });
    expect(screen.queryByText(/Use a whole number of tokens/)).toBeNull();
    expect(saveButton().disabled).toBe(false);

    fireEvent.change(screen.getByLabelText("Artifact retention days"), {
      target: { value: "-1" },
    });
    expect(screen.getByText(/Use a whole number of days/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it("names the consequences: next compaction, next host start, and 0 keeps", () => {
    renderSettingsPage(<ContextSettingsPage />);

    expect(screen.getByText(/The next compaction runs/)).toBeTruthy();
    expect(screen.getByText(/The sweep runs on the next host start/)).toBeTruthy();
    expect(screen.getByText(/0 keeps background compaction off/)).toBeTruthy();
    expect(screen.getByText(/0 keeps artifacts forever/)).toBeTruthy();
    expect(screen.getAllByText("Applies to the next generation.")).toHaveLength(2);
    expect(screen.getByText(/They change nothing the model sees/)).toBeTruthy();
  });

  it("blocks Save while a progress interval is outside 16 to 1 000", () => {
    renderSettingsPage(<ContextSettingsPage />);

    fireEvent.change(screen.getByLabelText("Partial answer interval"), { target: { value: "15" } });
    expect(screen.getByText("Use a whole number from 16 to 1 000.")).toBeTruthy();
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Partial answer interval"), { target: { value: "16" } });
    expect(saveButton().disabled).toBe(false);

    fireEvent.change(screen.getByLabelText("Tool output interval"), { target: { value: "1001" } });
    expect(screen.getByText("Use a whole number from 16 to 1 000.")).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it("resets the two progress rows in the draft, and Save persists the default", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<ContextSettingsPage />, {
      view: settingsView({
        settings: { progress: { partialIntervalMs: 500, outputIntervalMs: 600 } },
      }),
      save,
    });

    const resets = screen.getAllByRole("button", { name: "Reset to default" });
    expect(resets).toHaveLength(2);
    fireEvent.click(resets[0]!);

    expect((screen.getByLabelText("Partial answer interval") as HTMLInputElement).value).toBe(
      "100",
    );
    expect(screen.getAllByRole("button", { name: "Reset to default" })).toHaveLength(1);
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { progress: { partialIntervalMs: 100 } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("keeps the draft and states the host's refusal", async () => {
    const save = vi.fn(async () => {
      throw new Error("The host refused that policy");
    });
    renderSettingsPage(<ContextSettingsPage />, { save });

    fireEvent.change(screen.getByLabelText("Keep recent tokens"), { target: { value: "5000" } });
    fireEvent.click(saveButton());

    expect((await screen.findByRole("alert")).textContent).toBe("The host refused that policy");
    expect((screen.getByLabelText("Keep recent tokens") as HTMLInputElement).value).toBe("5000");
  });

  it("renders prompt cache retention and saves it with the patch", async () => {
    const save = vi.fn(async () => settingsView({ stream: { cacheRetention: "long" } }));
    renderSettingsPage(<ContextSettingsPage />, { save });

    expect(screen.getByRole("combobox", { name: "Prompt cache retention" })).toBeTruthy();

    fireEvent.click(screen.getByRole("combobox", { name: "Prompt cache retention" }));
    const option = screen.getByRole("option", { name: "Long" });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { stream: { cacheRetention: "long" } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("uses the initial value as the Select's current value", () => {
    renderSettingsPage(<ContextSettingsPage />, {
      view: settingsView({ stream: { cacheRetention: "long" } }),
    });
    expect(screen.getByRole("combobox", { name: "Prompt cache retention" }).textContent).toContain(
      "Long",
    );
  });
});
