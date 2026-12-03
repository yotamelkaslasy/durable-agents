import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vite-plus/test";

import { SettingsPageHeader } from "./settings-page-header.tsx";

/** Stub the async clipboard the primitives' `writeClipboard` prefers. */
function clipboardSpy(): { writeText: ReturnType<typeof vi.fn> } {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  return { writeText };
}

function renderHeader(path?: string) {
  return render(
    <MemoryRouter initialEntries={["/dashboard/settings"]}>
      <SettingsPageHeader title="Shell" {...(path === undefined ? {} : { path })} />
    </MemoryRouter>,
  );
}

describe("Settings page header", () => {
  it("shows the settings.json path and the copy action", () => {
    renderHeader("/home/user/.durable-agents/settings.json");

    expect(screen.getByText("/home/user/.durable-agents/settings.json")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy path" })).toBeTruthy();
  });

  it("hides the action when no path is supplied", () => {
    renderHeader();

    expect(screen.queryByRole("button", { name: "Copy path" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to settings" })).toBeTruthy();
  });

  it("copies the path and confirms it", async () => {
    const { writeText } = clipboardSpy();
    renderHeader("/data/settings.json");

    fireEvent.click(screen.getByRole("button", { name: "Copy path" }));

    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("/data/settings.json");
  });
});
