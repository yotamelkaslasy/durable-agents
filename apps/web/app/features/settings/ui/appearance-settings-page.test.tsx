import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { AppearanceSettingsPage } from "./appearance-settings-page.tsx";

afterEach(() => {
  localStorage.removeItem("da-glass");
  localStorage.removeItem("da-theme");
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/dashboard/settings/appearance"]}>
      <AppearanceSettingsPage />
    </MemoryRouter>,
  );
}

function themeRadio(name: RegExp): HTMLElement {
  return screen.getByRole("radio", { name });
}

function glassSwitch(): HTMLElement {
  return screen.getByRole("switch", { name: "Glass effects" });
}

describe("Appearance settings", () => {
  it("stages the theme and glass, and writes them only on Save", () => {
    renderPage();

    expect(themeRadio(/Latte/).getAttribute("aria-checked")).toBe("false");
    expect(themeRadio(/System/).getAttribute("aria-checked")).toBe("true");
    expect(glassSwitch().getAttribute("aria-checked")).toBe("true");

    fireEvent.click(themeRadio(/Frappé/));
    fireEvent.click(glassSwitch());

    expect(themeRadio(/Frappé/).getAttribute("aria-checked")).toBe("true");
    expect(glassSwitch().getAttribute("aria-checked")).toBe("false");
    // Staged only: nothing reaches the browser preference stores before Save.
    expect(localStorage.getItem("da-theme")).toBeNull();
    expect(localStorage.getItem("da-glass")).toBeNull();
    // The page never writes the document's theme attribute; React owns it elsewhere.
    expect(document.documentElement.getAttribute("data-da-glass")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(localStorage.getItem("da-theme")).toBe("catppuccin-frappe");
    expect(localStorage.getItem("da-glass")).toBe("0");
  });

  it("keeps a saved choice on the page after the store accepts it", () => {
    renderPage();

    fireEvent.click(themeRadio(/Latte/));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(themeRadio(/Latte/).getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem("da-theme")).toBe("catppuccin-latte");
  });

  it("describes the page and the theme row", () => {
    renderPage();

    const themeDescription = "Frappé paints dark and Latte paints light; System follows your OS.";
    expect(screen.getByText("Choose the app's palette and window finish.")).toBeTruthy();
    expect(screen.getByText(themeDescription)).toBeTruthy();
  });

  it("returns to the hub without writing the staged draft", () => {
    renderPage();

    fireEvent.click(themeRadio(/Frappé/));
    fireEvent.click(glassSwitch());

    const back = screen.getByRole("link", { name: "Back to settings" });
    expect(back.getAttribute("href")).toBe("/dashboard/settings");

    expect(localStorage.getItem("da-theme")).toBeNull();
    expect(localStorage.getItem("da-glass")).toBeNull();
  });
});
