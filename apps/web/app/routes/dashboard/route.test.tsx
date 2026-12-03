import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { renderToString } from "react-dom/server";

const client = vi.hoisted(() => ({ useClient: vi.fn() }));
vi.mock("../../client.tsx", () => ({ useClient: client.useClient }));
vi.mock("react-router", async (original) => ({
  ...(await original<typeof import("react-router")>()),
  useLocation: () => ({ pathname: "/dashboard/chat" }),
  useMatch: () => null,
  useLoaderData: () => ({
    rail: { open: { sessionId: null, open: false }, width: null },
    sidebar: { open: true, width: null },
    tree: {},
  }),
  Outlet: () => <div>Page content</div>,
}));
vi.mock("../../components/layout/app-frame.tsx", () => ({
  AppFrame: ({ center }: { center: React.ReactNode }) => <main>{center}</main>,
}));
vi.mock("../../components/layout/app-sidebar.tsx", () => ({ AppSidebar: () => null }));
vi.mock("../../components/layout/site-header.tsx", () => ({
  SiteHeader: () => <header>Header</header>,
}));
vi.mock("../../components/layout/sidebar.tsx", () => ({
  SidebarInset: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  clampSidebarWidth: (value: string) => value,
  parseSidebarWidth: () => null,
}));
vi.mock("../../components/layout/document-title.tsx", () => ({ DocumentTitle: () => null }));
vi.mock("../../features/ai/conversation.tsx", () => ({
  ConversationSeat: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../features/ai/ui/session-chrome.tsx", () => ({
  SessionChromeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useSessionChrome: () => ({ chrome: null }),
}));

import { DashboardLayout } from "./route.tsx";

const generation = "8ca39b75-4ea5-435d-86f6-e847fa39a941";
describe("dashboard health shell", () => {
  it("renders health before the page even without a runtime grant and stays SSR-safe", () => {
    client.useClient.mockReturnValue({
      health: {
        kind: "unavailable",
        generation,
        recoveryAllowed: false,
        failure: { code: "HOST_RUNTIME_FAILED", field: "runtime", diagnostic: "Runtime failed." },
      },
      recoverHost: vi.fn(),
    });
    const html = renderToString(<DashboardLayout />);
    expect(html.indexOf("The runtime failed")).toBeLessThan(html.indexOf("Page content"));
    render(<DashboardLayout />);
    expect(screen.getByRole("alert", { name: "Host health" })).toBeTruthy();
    expect(screen.getByText("Page content")).toBeTruthy();
  });
});
