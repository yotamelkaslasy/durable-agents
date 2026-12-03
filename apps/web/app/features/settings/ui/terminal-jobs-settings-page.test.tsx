import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { SettingsPatch } from "@durable-agents/contracts";

import {
  assertRenderedFields,
  renderSettingsPage,
  settingsView,
} from "./settings-page-test-support.tsx";
import { TerminalJobsSettingsPage } from "./terminal-jobs-settings-page.tsx";

const EXPECTED_TERMINAL_JOBS = [
  "terminal.scrollbackLines",
  "terminal.maxResultBytes",
  "terminal.sendTimeoutMs",
  "jobs.waitTimeoutMs",
  "jobs.maxWaitTimeoutMs",
];

function saveButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("Terminal & jobs settings", () => {
  it("renders one control per field the record assigns the page", () => {
    const { container } = renderSettingsPage(<TerminalJobsSettingsPage />);

    assertRenderedFields(container, "terminal-jobs", EXPECTED_TERMINAL_JOBS);
  });

  it("states when each group of values applies", () => {
    renderSettingsPage(<TerminalJobsSettingsPage />);

    expect(screen.getByText(/apply to terminals you open after the Save/)).toBeTruthy();
    expect(screen.getByText(/the waits at the next job_output wait/)).toBeTruthy();
    expect(screen.getByText("The default must not exceed the maximum wait.")).toBeTruthy();
  });

  it("saves only the changed fields as one sparse patch", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<TerminalJobsSettingsPage />, { save });

    type("Send timeout", "45000");
    type("Scrollback lines", " 5000 ");
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { terminal: { scrollbackLines: 5000, sendTimeoutMs: 45000 } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("sends nothing when the draft equals the stored view", () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<TerminalJobsSettingsPage />, { save });

    fireEvent.click(saveButton());

    expect(save).not.toHaveBeenCalled();
  });

  it("blocks Save and names the range while a number is out of range", () => {
    renderSettingsPage(<TerminalJobsSettingsPage />);

    type("Scrollback lines", "99");
    expect(screen.getByText("Use a whole number from 100 to 1 000 000.")).toBeTruthy();
    expect(screen.getByLabelText("Scrollback lines").getAttribute("aria-invalid")).toBe("true");
    expect(saveButton().disabled).toBe(true);

    type("Scrollback lines", "100");
    expect(screen.queryByText(/Use a whole number/)).toBeNull();
    expect(saveButton().disabled).toBe(false);

    type("Send timeout", "1.5");
    expect(screen.getByText("Use a whole number from 1 000 to 600 000.")).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it("refuses a default wait above the maximum wait", () => {
    renderSettingsPage(<TerminalJobsSettingsPage />);

    type("Default job wait", "700000");

    expect(screen.getByRole("alert").textContent).toBe(
      "The default wait must not exceed the maximum wait.",
    );
    expect(saveButton().disabled).toBe(true);
  });

  it("accepts a cap and its default raised together in one draft", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<TerminalJobsSettingsPage />, { save });

    type("Maximum job wait", "900000");
    type("Default job wait", "700000");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { jobs: { waitTimeoutMs: 700000, maxWaitTimeoutMs: 900000 } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("resets a row to the shipped default in the draft, and Save persists it", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<TerminalJobsSettingsPage />, {
      view: settingsView({ settings: { terminal: { sendTimeoutMs: 45000 } } }),
      save,
    });

    expect(screen.getAllByText("Overridden")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Reset to default" }));

    expect((screen.getByLabelText("Send timeout") as HTMLInputElement).value).toBe("30000");
    expect(screen.queryByText("Overridden")).toBeNull();
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { terminal: { sendTimeoutMs: 30000 } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("offers reset on all five rows", () => {
    renderSettingsPage(<TerminalJobsSettingsPage />, {
      view: settingsView({
        settings: {
          terminal: { scrollbackLines: 101, maxResultBytes: 65, sendTimeoutMs: 1001 },
          jobs: { waitTimeoutMs: 2, maxWaitTimeoutMs: 3 },
        },
      }),
    });

    expect(screen.getAllByRole("button", { name: "Reset to default" })).toHaveLength(5);
  });

  it("keeps the draft and states the host's refusal verbatim", async () => {
    const refusal = "settings.terminal.sendTimeoutMs must be an integer from 1000 to 600000";
    const save = vi.fn(async () => {
      throw new Error(refusal);
    });
    renderSettingsPage(<TerminalJobsSettingsPage />, { save });

    type("Send timeout", "45000");
    fireEvent.click(saveButton());

    expect((await screen.findByRole("alert")).textContent).toBe(refusal);
    expect((screen.getByLabelText("Send timeout") as HTMLInputElement).value).toBe("45000");
  });
});
