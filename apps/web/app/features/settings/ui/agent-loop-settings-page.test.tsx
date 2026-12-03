import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { SettingsPatch } from "@durable-agents/contracts";

import { AgentLoopSettingsPage } from "./agent-loop-settings-page.tsx";
import {
  assertRenderedFields,
  renderSettingsPage,
  settingsView,
} from "./settings-page-test-support.tsx";

const EXPECTED_AGENT_LOOP = ["agentLoop.toolExecution"];

function chooseToolExecution(optionName: string) {
  fireEvent.click(screen.getByRole("combobox", { name: "Tool execution" }));
  const option = screen.getByRole("option", { name: optionName });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
}

describe("Agent loop settings", () => {
  it("renders one control per field the record assigns the page", () => {
    const { container } = renderSettingsPage(<AgentLoopSettingsPage />);

    assertRenderedFields(container, "agent-loop", EXPECTED_AGENT_LOOP);
  });

  it("stages Parallel or Sequential and saves the one policy field", async () => {
    const save = vi.fn(async () => settingsView({ toolExecution: "sequential" }));
    renderSettingsPage(<AgentLoopSettingsPage />, { save });

    expect(screen.getByRole("combobox", { name: "Tool execution" }).textContent).toContain(
      "Parallel",
    );

    chooseToolExecution("Sequential");

    expect(screen.getByRole("combobox", { name: "Tool execution" }).textContent).toContain(
      "Sequential",
    );
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { agentLoop: { toolExecution: "sequential" } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("keeps the draft and states the host's refusal", async () => {
    const save = vi.fn(async () => {
      throw new Error("The host refused that setting");
    });
    renderSettingsPage(<AgentLoopSettingsPage />, { save });

    chooseToolExecution("Sequential");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect((await screen.findByRole("alert")).textContent).toBe("The host refused that setting");
    expect(screen.getByRole("combobox", { name: "Tool execution" }).textContent).toContain(
      "Sequential",
    );
  });

  it("keeps Save disabled until the policy changes", () => {
    renderSettingsPage(<AgentLoopSettingsPage />);

    expect(screen.getByRole("button", { name: "Save" }).getAttribute("disabled")).toBeDefined();

    chooseToolExecution("Sequential");
    expect(screen.getByRole("button", { name: "Save" }).getAttribute("disabled")).toBeNull();
  });

  it("marks an overridden policy and resets it to the default", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<AgentLoopSettingsPage />, {
      view: settingsView({ toolExecution: "sequential" }),
      save,
    });

    expect(screen.getByText("Overridden")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reset to default" }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith({ agentLoop: { toolExecution: "parallel" } });
    expect(screen.getByRole("combobox", { name: "Tool execution" }).textContent).toContain(
      "Parallel",
    );
  });
});
