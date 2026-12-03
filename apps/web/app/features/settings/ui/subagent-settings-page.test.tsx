import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { SettingsPatch } from "@durable-agents/contracts";

import { SubagentSettingsPage } from "./subagent-settings-page.tsx";
import {
  assertRenderedFields,
  renderSettingsPage,
  settingsView,
} from "./settings-page-test-support.tsx";

const EXPECTED_SUBAGENTS = ["subagent.maxDepth", "subagent.maxActiveSubagents"];

function depthInput(): HTMLElement {
  return screen.getByLabelText("Maximum recursion depth");
}

function activeInput(): HTMLElement {
  return screen.getByLabelText("Subagent parallelism limit");
}

function saveButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
}

describe("Subagents settings", () => {
  it("renders one control per field the record assigns the page", () => {
    const { container } = renderSettingsPage(<SubagentSettingsPage />);

    assertRenderedFields(container, "subagents", EXPECTED_SUBAGENTS);
  });

  it("starts from the host's delegation defaults", () => {
    renderSettingsPage(<SubagentSettingsPage />);

    expect((depthInput() as HTMLInputElement).value).toBe("1");
    expect((activeInput() as HTMLInputElement).value).toBe("8");
  });

  it("states both delegation rules in upstream's copy", () => {
    renderSettingsPage(<SubagentSettingsPage />);

    expect(screen.getByText("Maximum recursion depth")).toBeTruthy();
    expect(
      screen.getByText(/Limits how many levels of Subagents an Agent can create\./),
    ).toBeTruthy();
    expect(
      screen.getByText(/0 disables Subagents; 1 lets only the main Agent create Subagents\./),
    ).toBeTruthy();
    expect(screen.getByText("Subagent parallelism limit")).toBeTruthy();
    expect(
      screen.getByText(
        /Total live Subagents under the same main Agent, across all recursion levels\./,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/New start requests are rejected/)).toBeTruthy();
  });

  it("blocks Save while a number is outside the host's range", () => {
    renderSettingsPage(<SubagentSettingsPage />);

    expect(saveButton().disabled).toBe(false);

    fireEvent.change(depthInput(), { target: { value: "65" } });
    expect(screen.getByText(/Use a whole number from 0 to 64\./)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(depthInput(), { target: { value: "-1" } });
    expect(screen.getByText(/Use a whole number from 0 to 64\./)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(depthInput(), { target: { value: "0" } });
    expect(screen.queryByText(/Use a whole number from 0 to 64\./)).toBeNull();
    expect(saveButton().disabled).toBe(false);

    fireEvent.change(activeInput(), { target: { value: "0" } });
    expect(screen.getByText(/Use a whole number from 1 to 64\./)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(activeInput(), { target: { value: "" } });
    expect(screen.getByText(/Use a whole number from 1 to 64\./)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it("saves only the delegation fields that changed", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<SubagentSettingsPage />, { save });

    fireEvent.change(depthInput(), { target: { value: "3" } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { subagent: { maxDepth: 3 } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("saves a changed parallelism limit", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<SubagentSettingsPage />, { save });

    fireEvent.change(activeInput(), { target: { value: "16" } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { subagent: { maxActiveSubagents: 16 } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("keeps the draft and states the host's refusal", async () => {
    const save = vi.fn(async () => {
      throw new Error("The host refused that cap");
    });
    renderSettingsPage(<SubagentSettingsPage />, { save });

    fireEvent.change(depthInput(), { target: { value: "4" } });
    fireEvent.click(saveButton());

    expect((await screen.findByRole("alert")).textContent).toBe("The host refused that cap");
    expect((depthInput() as HTMLInputElement).value).toBe("4");
  });
});
