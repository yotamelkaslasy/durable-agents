import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { TooltipProvider } from "@durable-agents/ui-primitives";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { DEFAULT_VIEW_OPTIONS } from "../../features/ai/ui/view-options.ts";
import { NavMain } from "./nav-main.tsx";
import { SidebarProvider } from "./sidebar.tsx";
import type { TreeFirstPaint } from "./tree-first-paint.ts";

// The session tree is its own suite; here only the Settings row and the `topRow`
// seat it takes in the list are under test.
vi.mock("../../features/ai/ui/chat-session-list.tsx", () => ({
  ChatSessionList: ({ topRow }: { readonly topRow?: ReactNode }) => (
    <div data-testid="session-list">{topRow}</div>
  ),
}));

function treeFirstPaint(): TreeFirstPaint {
  return {
    foldersClosed: [],
    archivedFilter: "default",
    viewOptions: DEFAULT_VIEW_OPTIONS,
    source: "cookie",
  };
}

function renderNav(
  route = "/dashboard/chat",
  { open = true, firstPaint }: { open?: boolean; firstPaint?: TreeFirstPaint } = {},
) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <TooltipProvider delay={0}>
        <SidebarProvider open={open}>
          {firstPaint === undefined ? <NavMain /> : <NavMain firstPaint={firstPaint} />}
        </SidebarProvider>
      </TooltipProvider>
    </MemoryRouter>,
  );
}

function settingsLink(): HTMLElement {
  return screen.getByRole("link", { name: "Settings" });
}

beforeEach(() => {
  localStorage.clear();
  document.cookie = "settings_expanded=; path=/; max-age=0";
});

afterEach(() => {
  localStorage.clear();
  document.cookie = "settings_expanded=; path=/; max-age=0";
});

describe("the sidebar's Settings seat", () => {
  it("seats Schedule above Settings and marks nested selection active", () => {
    renderNav("/dashboard/schedule/new");
    const schedule = screen.getByRole("link", { name: "Schedule" });
    expect(schedule.getAttribute("href")).toBe("/dashboard/schedule");
    expect(schedule.getAttribute("aria-current")).toBe("page");
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("aria-label"))).toEqual([
      "Schedule",
      "Settings",
    ]);
  });
  it("is one whole-row link to the settings hub", () => {
    renderNav();

    expect(screen.getByTestId("session-list")).toBeTruthy();
    expect(settingsLink().getAttribute("href")).toBe("/dashboard/settings");
    expect(settingsLink().getAttribute("aria-current")).toBeNull();
  });

  it("marks the row active on a nested settings page", () => {
    renderNav("/dashboard/settings/appearance");

    expect(settingsLink().getAttribute("aria-current")).toBe("page");
  });

  it("is not an accordion: no trigger and no account/AI/appearance sub-links", () => {
    renderNav("/dashboard/settings/general");

    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Account" })).toBeNull();
    expect(screen.queryByRole("link", { name: "AI" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Appearance" })).toBeNull();
    expect(document.querySelector("[data-slot='sidebar-menu-sub']")).toBeNull();
  });

  it("does not read or write the retired settings_expanded first-paint record", () => {
    localStorage.setItem("da-settings-expanded", "false");

    renderNav("/dashboard/chat", { firstPaint: treeFirstPaint() });

    expect(localStorage.getItem("da-settings-expanded")).toBe("false");
    expect(document.cookie).not.toContain("settings_expanded");
  });

  it("keeps the gear and its tooltip in the collapsed rail", () => {
    renderNav("/dashboard/settings/general", { open: false });

    expect(settingsLink()).toBeTruthy();
    expect(settingsLink().querySelector("svg")).toBeTruthy();
    expect(screen.queryByText("Settings")).toBeNull();
    // The row keeps its tooltip wiring: the link is the tooltip trigger, and the
    // collapsed state is what unhides the popup.
    // The row keeps its tooltip wiring; the collapsed rail is what unhides it.
    expect(settingsLink().hasAttribute("data-base-ui-tooltip-trigger")).toBe(true);
  });
});
