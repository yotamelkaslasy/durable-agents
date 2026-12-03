import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { SettingsPatch } from "@durable-agents/contracts";

import { ShellSettingsPage } from "./shell-settings-page.tsx";
import {
  assertRenderedFields,
  renderSettingsPage,
  settingsView,
} from "./settings-page-test-support.tsx";

const EXPECTED_SHELL = ["shell.timeoutSeconds", "shell.maxTimeoutSeconds", "shell.maxOutputBytes"];

function timeoutInput(): HTMLElement {
  return screen.getByLabelText("Command timeout in seconds");
}

function outputInput(): HTMLElement {
  return screen.getByLabelText("Output cap in bytes");
}

function capInput(): HTMLElement {
  return screen.getByLabelText("Timeout cap in seconds");
}

function saveButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
}

describe("Shell settings", () => {
  it("renders one control per field the record assigns the page", () => {
    const { container } = renderSettingsPage(<ShellSettingsPage />);

    assertRenderedFields(container, "shell", EXPECTED_SHELL);
  });

  it("blocks Save while any number is outside the host's range", () => {
    renderSettingsPage(<ShellSettingsPage />);

    expect((timeoutInput() as HTMLInputElement).value).toBe("120");
    expect((capInput() as HTMLInputElement).value).toBe("600");
    // No field changed yet, so Save is disabled until the draft is dirty.
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(timeoutInput(), { target: { value: "0" } });
    expect(screen.getByText(/Use a whole number from 1 to 3600/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(timeoutInput(), { target: { value: "60" } });
    expect(screen.queryByText(/Use a whole number from 1 to 3600/)).toBeNull();
    expect(saveButton().disabled).toBe(false);

    fireEvent.change(capInput(), { target: { value: "0" } });
    expect(screen.getByText(/Use a whole number from 1 to 86400/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(capInput(), { target: { value: "86401" } });
    expect(screen.getByText(/Use a whole number from 1 to 86400/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(capInput(), { target: { value: "" } });
    expect(screen.getByText(/Use a whole number from 1 to 86400/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(capInput(), { target: { value: "600" } });
    expect(screen.queryByText(/Use a whole number from 1 to 86400/)).toBeNull();
    expect(saveButton().disabled).toBe(false);

    fireEvent.change(outputInput(), { target: { value: "12" } });
    expect(screen.getByText(/Use a whole number from 1024 to 1000000/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it("renders the timeout cap row with its copy", () => {
    renderSettingsPage(<ShellSettingsPage />);

    expect(screen.getByText("Timeout cap")).toBeTruthy();
    expect(
      screen.getByText(/The longest a command may run, even when the model asks for longer\./),
    ).toBeTruthy();
    expect(screen.getByText(/Also caps the default timeout above\./)).toBeTruthy();
  });

  it("saves only the fields that changed", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<ShellSettingsPage />, { save });

    fireEvent.change(timeoutInput(), { target: { value: "60" } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { shell: { timeoutSeconds: 60 } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("saves a changed timeout cap", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<ShellSettingsPage />, { save });

    fireEvent.change(capInput(), { target: { value: "900" } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { shell: { maxTimeoutSeconds: 900 } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("saves a blank timeout as no default", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<ShellSettingsPage />, { save });

    fireEvent.change(timeoutInput(), { target: { value: "" } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { shell: { timeoutSeconds: null } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("states that the tool-result boundary still applies", () => {
    renderSettingsPage(<ShellSettingsPage />);

    expect(screen.getByText(/24KB tool-result boundary/)).toBeTruthy();
    expect(screen.getByText(/Blank means no default/)).toBeTruthy();
  });

  it("keeps the draft and states the host's refusal", async () => {
    const save = vi.fn(async () => {
      throw new Error("The host refused that cap");
    });
    renderSettingsPage(<ShellSettingsPage />, { save });

    fireEvent.change(outputInput(), { target: { value: "2048" } });
    fireEvent.click(saveButton());

    expect((await screen.findByRole("alert")).textContent).toBe("The host refused that cap");
    expect((outputInput() as HTMLInputElement).value).toBe("2048");
  });

  it("keeps Save disabled until a field changes", () => {
    renderSettingsPage(<ShellSettingsPage />);

    expect(saveButton().disabled).toBe(true);

    fireEvent.change(timeoutInput(), { target: { value: "60" } });
    expect(saveButton().disabled).toBe(false);

    fireEvent.change(timeoutInput(), { target: { value: "120" } });
    expect(saveButton().disabled).toBe(true);
  });

  it("marks an overridden field and resets it to the default", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<ShellSettingsPage />, {
      view: settingsView({ shell: { maxTimeoutSeconds: 900 } }),
      save,
    });

    // Only the cap differs from the 600 s default, so it alone carries the badge.
    expect(screen.getByText("Overridden")).toBeTruthy();
    expect((capInput() as HTMLInputElement).value).toBe("900");

    fireEvent.click(screen.getByRole("button", { name: "Reset to default" }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith({ shell: { maxTimeoutSeconds: 600 } });
    // The local draft follows the reset.
    expect((capInput() as HTMLInputElement).value).toBe("600");
  });
});
