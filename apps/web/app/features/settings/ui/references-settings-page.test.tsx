import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { SettingsPatch } from "@durable-agents/contracts";

import { ReferencesSettingsPage } from "./references-settings-page.tsx";
import {
  assertRenderedFields,
  renderSettingsPage,
  settingsView,
} from "./settings-page-test-support.tsx";

const EXPECTED_REFERENCES = [
  "toolResults.inlineMaxBytes",
  "toolResults.inlineMaxTokens",
  "toolResults.headBytes",
  "toolResults.tailBytes",
  "fileReferences.maxResults",
  "fileReferences.maxEntries",
  "fileReferences.excludedDirectories",
  "sessionReferences.maxReferences",
  "sessionReferences.candidateLimit",
  "sessionReferences.referenceContextFraction",
];

const HEAD_TAIL = "Head plus tail must be between 1 and the inline limit.";

function saveButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function addDirectory(name: string) {
  type("New Excluded directories entry", name);
  fireEvent.click(screen.getByRole("button", { name: "Add Excluded directories entry" }));
}

function newDirectoryInput(): HTMLInputElement {
  return screen.getByLabelText("New Excluded directories entry") as HTMLInputElement;
}

describe("References settings", () => {
  it("renders one control per field the record assigns the page", () => {
    const { container } = renderSettingsPage(<ReferencesSettingsPage />);

    assertRenderedFields(container, "references", EXPECTED_REFERENCES);
  });

  it("states each group's apply rule and what a zero fraction does", () => {
    renderSettingsPage(<ReferencesSettingsPage />);

    const live = screen.getByRole("region", { name: "Tool results" });
    expect(within(live).getByText("These four are read at the next tool result.")).toBeTruthy();
    expect(within(live).getAllByRole("textbox")).toHaveLength(4);
    const nextStart = screen.getByRole("region", { name: "Discovery and session references" });
    expect(within(nextStart).getByText("These six are read at the next host start.")).toBeTruthy();
    expect(screen.getByText(/0 disables session-reference content/)).toBeTruthy();
    expect(screen.getByText(/Save writes the whole document/)).toBeTruthy();
  });

  it("blocks a lowered inline limit until head plus tail fits, then saves both", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<ReferencesSettingsPage />, { save });

    type("Inline tool result limit", "20000");
    expect(screen.getByRole("alert").textContent).toBe(HEAD_TAIL);
    expect(saveButton().disabled).toBe(true);

    type("Head bytes", "14000");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { toolResults: { inlineMaxBytes: 20000, headBytes: 14000 } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("refuses a head and tail that keep nothing", () => {
    renderSettingsPage(<ReferencesSettingsPage />);

    type("Head bytes", "0");
    type("Tail bytes", "0");

    expect(screen.getByRole("alert").textContent).toBe(HEAD_TAIL);
    expect(saveButton().disabled).toBe(true);
  });

  it("names the range of an out-of-range number", () => {
    renderSettingsPage(<ReferencesSettingsPage />);

    type("Inline tool result limit", "4095");
    expect(screen.getByText("Use a whole number from 4 096 to 1 000 000.")).toBeTruthy();
    type("Inline tool result limit", "24000");
    type("Session references", "4");
    expect(screen.getByText("Use a whole number from 1 to 3.")).toBeTruthy();
    type("Session references", "3");
    type("File suggestions", "2147483648");
    expect(screen.getByText("Use a whole number from 1 to 2 147 483 647.")).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it("accepts the fraction grammar and refuses everything else", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<ReferencesSettingsPage />, { save });
    const problem = "Enter a number from 0 to 1 (for example 0.25).";

    for (const text of ["", "1.0000000001", "0,5", "-0.1", "2", "1e-1", "abc"]) {
      type("Reference context fraction", text);
      expect(screen.getByText(problem), text).toBeTruthy();
      expect(saveButton().disabled, text).toBe(true);
    }
    for (const text of ["0", "1", "1.", "1.00", "0.25", ".5"]) {
      type("Reference context fraction", text);
      expect(screen.queryByText(problem), text).toBeNull();
      expect(saveButton().disabled, text).toBe(false);
    }

    fireEvent.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { sessionReferences: { referenceContextFraction: 0.5 } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("adds and removes excluded directories and saves the whole list", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<ReferencesSettingsPage />, {
      view: settingsView({
        settings: { fileReferences: { excludedDirectories: [".git", "dist"] } },
      }),
      save,
    });

    const list = screen.getByRole("group", { name: "Excluded directories" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);

    addDirectory("fixtures");
    expect(newDirectoryInput().value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Remove dist" }));
    fireEvent.click(saveButton());

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { fileReferences: { excludedDirectories: [".git", "fixtures"] } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("refuses a path, a padded name, a blank and a duplicate, keeping the typed text", () => {
    renderSettingsPage(<ReferencesSettingsPage />, {
      view: settingsView({ settings: { fileReferences: { excludedDirectories: [".git"] } } }),
    });
    const list = screen.getByRole("group", { name: "Excluded directories" });

    for (const name of ["src/generated", "src\\generated", " dist", ""]) {
      addDirectory(name);
      expect(screen.getByText("Enter a single directory name with no slash."), name).toBeTruthy();
      expect(newDirectoryInput().value).toBe(name);
      expect(newDirectoryInput().getAttribute("aria-invalid")).toBe("true");
    }
    addDirectory(".git");
    expect(screen.getByText("That directory is already excluded.")).toBeTruthy();
    expect(newDirectoryInput().value).toBe(".git");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  });

  it("resets the nine number rows in the draft and offers none on the list", async () => {
    const save = vi.fn(async () => settingsView());
    renderSettingsPage(<ReferencesSettingsPage />, {
      view: settingsView({
        settings: {
          toolResults: {
            inlineMaxBytes: 30000,
            inlineMaxTokens: 600,
            headBytes: 100,
            tailBytes: 100,
          },
          fileReferences: { maxResults: 5, maxEntries: 6, excludedDirectories: ["only"] },
          sessionReferences: { maxReferences: 1, candidateLimit: 7, referenceContextFraction: 0 },
        },
      }),
      save,
    });

    expect(screen.getAllByRole("button", { name: "Reset to default" })).toHaveLength(9);
    const fractionRow = screen
      .getByLabelText("Reference context fraction")
      .closest("[data-settings-field]") as HTMLElement;
    fireEvent.click(within(fractionRow).getByRole("button", { name: "Reset to default" }));

    expect((screen.getByLabelText("Reference context fraction") as HTMLInputElement).value).toBe(
      "0.2",
    );
    expect(screen.getAllByRole("button", { name: "Reset to default" })).toHaveLength(8);
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const patch: SettingsPatch = { sessionReferences: { referenceContextFraction: 0.2 } };
    expect(save).toHaveBeenCalledWith(patch);
  });

  it("keeps the draft and states the host's refusal verbatim", async () => {
    const refusal = "settings.toolResults.inlineMaxTokens must be an integer from 512 to 1000000";
    const save = vi.fn(async () => {
      throw new Error(refusal);
    });
    renderSettingsPage(<ReferencesSettingsPage />, { save });

    type("Inline token limit", "900");
    fireEvent.click(saveButton());

    expect((await screen.findByRole("alert")).textContent).toBe(refusal);
    expect((screen.getByLabelText("Inline token limit") as HTMLInputElement).value).toBe("900");
  });
});
