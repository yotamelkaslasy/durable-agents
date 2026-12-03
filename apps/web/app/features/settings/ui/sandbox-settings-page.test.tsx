import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { SandboxMode, SettingsPatch } from "@durable-agents/contracts";

import { SandboxSettingsPage } from "./sandbox-settings-page.tsx";
import {
  assertRenderedFields,
  renderSettingsPage,
  settingsView,
} from "./settings-page-test-support.tsx";

const EXPECTED_SANDBOX = ["sandbox.additionalWritableRoots", "sandbox.defaultMode"];

function saveButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
}

function modeSelect(): HTMLElement {
  return screen.getByRole("combobox", { name: "Default mode" });
}

function pickMode(label: string) {
  fireEvent.click(modeSelect());
  const option = screen.getByRole("option", { name: label });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
}

function addRoot(path: string) {
  fireEvent.change(screen.getByLabelText("New Extra writable directories entry"), {
    target: { value: path },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add Extra writable directories entry" }));
}

/** base-ui keeps the popup mounted in jsdom; the published state attribute is the read. */
function confirmationOpen(): boolean {
  const content = document.querySelector('[data-slot="alert-dialog-content"]');
  return content !== null && content.hasAttribute("data-open");
}

function sandboxView(defaultMode: SandboxMode, additionalWritableRoots: string[] = []) {
  return settingsView({ settings: { sandbox: { defaultMode, additionalWritableRoots } } });
}

describe("Sandbox settings", () => {
  it("renders one control per field the record assigns the page, the mode last", () => {
    const { container } = renderSettingsPage(<SandboxSettingsPage />);

    assertRenderedFields(container, "sandbox", EXPECTED_SANDBOX);
    const rendered = [...container.querySelectorAll("[data-settings-field]")].map((element) =>
      element.getAttribute("data-settings-field"),
    );
    expect(rendered).toEqual(EXPECTED_SANDBOX);
  });

  it("names the fence, its recovery, and the inert roots", () => {
    renderSettingsPage(<SandboxSettingsPage />);

    expect(screen.getByText(/a change is refused while a terminal is open/)).toBeTruthy();
    expect(screen.getByText(/close your terminals and Save again/)).toBeTruthy();
    expect(
      screen.getByText(/a mode change already in progress and a document changed on disk/),
    ).toBeTruthy();
    expect(screen.getByText(/read-only makes the extra roots inert/)).toBeTruthy();
    expect(screen.getByText(/stop the host and remove the entry in settings.json/)).toBeTruthy();
  });

  it("does not call the provider for a widening until the reader confirms", async () => {
    const save = vi.fn(async () => sandboxView("danger-full-access"));
    renderSettingsPage(<SandboxSettingsPage />, { view: sandboxView("workspace-write"), save });

    pickMode("Danger full access");
    expect(confirmationOpen()).toBe(false);
    fireEvent.click(saveButton());

    expect(confirmationOpen()).toBe(true);
    expect(screen.getByText("Widen the sandbox mode?")).toBeTruthy();
    expect(
      screen.getByText(
        "Every future command and every file write may touch anything on this machine. Continue?",
      ),
    ).toBeTruthy();
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Widen" }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { sandbox: { defaultMode: "danger-full-access" } };
    expect(save).toHaveBeenCalledWith(patch);
    expect(confirmationOpen()).toBe(false);
  });

  it("confirms a widening from read-only to workspace-write too", () => {
    const save = vi.fn(async () => sandboxView("workspace-write"));
    renderSettingsPage(<SandboxSettingsPage />, { view: sandboxView("read-only"), save });

    pickMode("Workspace write");
    fireEvent.click(saveButton());

    expect(confirmationOpen()).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("saves a narrowing without a confirmation", async () => {
    const save = vi.fn(async () => sandboxView("read-only"));
    renderSettingsPage(<SandboxSettingsPage />, { view: sandboxView("workspace-write"), save });

    pickMode("Read-only");
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { sandbox: { defaultMode: "read-only" } };
    expect(save).toHaveBeenCalledWith(patch);
    expect(confirmationOpen()).toBe(false);
  });

  it("returns to the stored mode on decline, keeps the roots draft, and saves roots only", async () => {
    const save = vi.fn(async () => sandboxView("workspace-write", ["/srv/extra"]));
    renderSettingsPage(<SandboxSettingsPage />, { view: sandboxView("workspace-write"), save });

    addRoot("/srv/extra");
    pickMode("Danger full access");
    fireEvent.click(saveButton());
    fireEvent.click(screen.getByRole("button", { name: "Keep the current mode" }));

    expect(confirmationOpen()).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(modeSelect().textContent).toContain("Workspace write");
    expect(screen.getByRole("button", { name: "Remove /srv/extra" })).toBeTruthy();

    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { sandbox: { additionalWritableRoots: ["/srv/extra"] } };
    expect(save).toHaveBeenCalledWith(patch);
    expect(confirmationOpen()).toBe(false);
  });

  it("refuses a relative path, a blank and a duplicate, keeping the typed text", () => {
    renderSettingsPage(<SandboxSettingsPage />, {
      view: sandboxView("workspace-write", ["/srv/extra"]),
    });
    const list = screen.getByRole("group", { name: "Extra writable directories" });
    const input = screen.getByLabelText("New Extra writable directories entry") as HTMLInputElement;

    for (const path of ["relative/dir", ""]) {
      addRoot(path);
      expect(screen.getByText("Use an absolute path."), path).toBeTruthy();
      expect(input.value).toBe(path);
      expect(input.getAttribute("aria-invalid")).toBe("true");
    }
    addRoot("/srv/extra");
    expect(screen.getByText("That directory is already listed.")).toBeTruthy();
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  });

  it("repaints the list from the host's canonical paths after a Save", async () => {
    const save = vi.fn(async () => sandboxView("workspace-write", ["/srv/real"]));
    renderSettingsPage(<SandboxSettingsPage />, { view: sandboxView("workspace-write"), save });

    addRoot("/srv/link");
    fireEvent.click(saveButton());

    expect(await screen.findByRole("button", { name: "Remove /srv/real" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove /srv/link" })).toBeNull();
  });

  it("removes a root and treats a reordered list as unchanged", async () => {
    const save = vi.fn(async () => sandboxView("workspace-write", ["/b"]));
    renderSettingsPage(<SandboxSettingsPage />, {
      view: sandboxView("workspace-write", ["/a", "/b"]),
      save,
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove /a" }));
    addRoot("/a");
    fireEvent.click(saveButton());
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Remove /a" }));
    fireEvent.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { sandbox: { additionalWritableRoots: ["/b"] } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("keeps the whole draft and states the host's refusal verbatim", async () => {
    const refusal = "settings.sandbox.additionalWritableRoots[0] does not exist: /srv/missing";
    const save = vi.fn(async () => {
      throw new Error(refusal);
    });
    renderSettingsPage(<SandboxSettingsPage />, { view: sandboxView("workspace-write"), save });

    addRoot("/srv/missing");
    pickMode("Read-only");
    fireEvent.click(saveButton());

    expect((await screen.findByRole("alert")).textContent).toBe(refusal);
    expect(screen.getByRole("button", { name: "Remove /srv/missing" })).toBeTruthy();
    expect(modeSelect().textContent).toContain("Read-only");
  });

  it("offers no reset on either row", () => {
    renderSettingsPage(<SandboxSettingsPage />, {
      view: sandboxView("danger-full-access", ["/srv/extra"]),
    });

    expect(screen.queryByRole("button", { name: "Reset to default" })).toBeNull();
  });
});
