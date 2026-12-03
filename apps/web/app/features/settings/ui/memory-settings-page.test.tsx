import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { hostSettingsDefaults, type SettingsPatch } from "@durable-agents/contracts";

import { MemorySettingsPage } from "./memory-settings-page.tsx";
import {
  assertRenderedFields,
  renderSettingsPage,
  settingsView,
} from "./settings-page-test-support.tsx";

const EXPECTED_MEMORY = ["memory.enabled", "memory.agentNotesCap", "memory.userProfileCap"];

function saveButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("Memory settings", () => {
  it("renders one control per field the record assigns the page", () => {
    const { container } = renderSettingsPage(<MemorySettingsPage />);

    assertRenderedFields(container, "memory", EXPECTED_MEMORY);
  });

  it("says the values apply at the next host start and that the files stay", () => {
    renderSettingsPage(<MemorySettingsPage />);

    expect(screen.getByText(/the next host start changes the running value/)).toBeTruthy();
    expect(screen.getByText(/Save writes the whole document/)).toBeTruthy();
    expect(
      screen.getByText("Disabling installs no tool and leaves <dataDir>/memory/ files in place."),
    ).toBeTruthy();
    expect(screen.getAllByText("Characters; 16–100 000.")).toHaveLength(2);
  });

  it("switches memory off as one ordinary sparse patch", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<MemorySettingsPage />, { save });

    const toggle = screen.getByRole("switch", { name: "Memory tool" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { memory: { enabled: false } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("blocks Save and names the range while a cap is out of range", () => {
    renderSettingsPage(<MemorySettingsPage />);

    type("Agent notes cap", "15");
    expect(screen.getByText("Use a whole number from 16 to 100 000.")).toBeTruthy();
    expect(screen.getByLabelText("Agent notes cap").getAttribute("aria-invalid")).toBe("true");
    expect(saveButton().disabled).toBe(true);

    type("Agent notes cap", "16");
    type("User profile cap", "100001");
    expect(screen.getByText("Use a whole number from 16 to 100 000.")).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it("resets the two caps in the draft and offers no reset on the switch", async () => {
    const defaults = hostSettingsDefaults("openrouter/auto").memory;
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<MemorySettingsPage />, {
      view: settingsView({
        settings: { memory: { enabled: false, agentNotesCap: 500, userProfileCap: 600 } },
      }),
      save,
    });

    const resets = screen.getAllByRole("button", { name: "Reset to default" });
    expect(resets).toHaveLength(2);
    for (const reset of resets) fireEvent.click(reset);

    expect((screen.getByLabelText("Agent notes cap") as HTMLInputElement).value).toBe(
      String(defaults.agentNotesCap),
    );
    expect(screen.queryByRole("button", { name: "Reset to default" })).toBeNull();
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = {
      memory: { agentNotesCap: defaults.agentNotesCap, userProfileCap: defaults.userProfileCap },
    };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("keeps the draft and states the host's refusal verbatim", async () => {
    const refusal = "settings.memory.agentNotesCap must be an integer from 16 to 100000";
    const save = vi.fn(async () => {
      throw new Error(refusal);
    });
    renderSettingsPage(<MemorySettingsPage />, { save });

    type("Agent notes cap", "900");
    fireEvent.click(saveButton());

    expect((await screen.findByRole("alert")).textContent).toBe(refusal);
    expect((screen.getByLabelText("Agent notes cap") as HTMLInputElement).value).toBe("900");
  });
});
