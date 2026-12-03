import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { SessionSummary } from "@durable-agents/contracts";

/** The navigation call a row makes. */
const navigate = vi.hoisted(() => vi.fn());
/** The roster `useClient()` hands the switcher. */
const roster = vi.hoisted(() => ({ sessions: [] as readonly SessionSummary[] }));

vi.mock("react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../../../client.tsx", () => ({ useClient: () => ({ sessions: roster.sessions }) }));

import { ChatSubagentSwitcher } from "./chat-subagent-switcher.tsx";

/** The lineage: a root, its subagent child, and that child's two subagent children. */
const GRANDPARENT = "session-00000000-0000-4000-8000-000000000001";
const PARENT = "session-00000000-0000-4000-8000-000000000002";
const CURRENT = "session-00000000-0000-4000-8000-000000000003";
const SIBLING = "session-00000000-0000-4000-8000-000000000004";

function session(id: string, patch: Partial<SessionSummary> = {}): SessionSummary {
  return { id, role: "session", createdAt: 0, ...patch };
}

function child(id: string, parentId: string, patch: Partial<SessionSummary> = {}): SessionSummary {
  return session(id, { origin: "subagent", parentId, ...patch });
}

/** The parent's two settled children, so their spans come from their own status writes. */
function seed(): void {
  roster.sessions = [
    session(GRANDPARENT, { title: "Release 2.0" }),
    child(PARENT, GRANDPARENT, { title: "Ship the ring" }),
    child(CURRENT, PARENT, {
      title: "Research the registry",
      runStatus: "completed",
      createdAt: 0,
      updatedAt: 65_000,
    }),
    child(SIBLING, PARENT, {
      title: "Read the ledger",
      runStatus: "completed",
      createdAt: 0,
      updatedAt: 3_600_000,
      usageTokens: 6_100_000,
    }),
  ];
}

function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')];
}

beforeEach(() => {
  roster.sessions = [];
  navigate.mockClear();
  // base-ui waits one animation frame before unmounting a closed popup, and jsdom runs none.
  (globalThis as { BASE_UI_ANIMATIONS_DISABLED?: boolean }).BASE_UI_ANIMATIONS_DISABLED = true;
});

describe("ChatSubagentSwitcher current crumb", () => {
  it("opens the parent's catalog with the current conversation marked and checked", async () => {
    seed();
    render(
      <ChatSubagentSwitcher
        variant="current"
        sessionId={CURRENT}
        parentSessionId={PARENT}
        title="Research the registry"
      />,
    );

    const trigger = screen.getByRole("button", { name: "Research the registry" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("tree");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(trigger);

    const tree = await screen.findByRole("tree", { name: "Subagent sessions" });
    expect(tree.textContent).toContain("Read the ledger");
    const current = tree.querySelector('[aria-current="true"]');
    expect(current?.textContent).toContain("Research the registry");
    // The decorative check mirrors aria-current; the sibling row carries none.
    expect(current?.querySelector("svg")).not.toBeNull();
    expect(rows()[1]?.querySelector("svg")).toBeNull();
  });

  it("moves an open catalog when the roster reports a sibling status change", async () => {
    seed();
    const { rerender } = render(
      <ChatSubagentSwitcher
        variant="current"
        sessionId={CURRENT}
        parentSessionId={PARENT}
        title="Research the registry"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Research the registry" }));
    await waitFor(() => {
      expect(rows()).toHaveLength(2);
    });
    const sibling = () => rows().find((row) => row.textContent?.includes("Read the ledger"));
    expect(sibling()?.textContent).toContain("completed");

    roster.sessions = roster.sessions.map((entry) =>
      entry.id === SIBLING ? { ...entry, runStatus: "running" as const } : entry,
    );
    rerender(
      <ChatSubagentSwitcher
        variant="current"
        sessionId={CURRENT}
        parentSessionId={PARENT}
        title="Research the registry"
      />,
    );

    // The open catalog renders the live roster, so a status change reaches it without
    // reopening; a stale row here would mean a client render gap, not a missing hint.
    await waitFor(() => expect(sibling()?.textContent).toContain("running"));
  });

  it("states each row's own token total above its wall-clock span", async () => {
    seed();
    render(
      <ChatSubagentSwitcher
        variant="current"
        sessionId={CURRENT}
        parentSessionId={PARENT}
        title="Research the registry"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Research the registry" }));
    await waitFor(() => {
      expect(rows()).toHaveLength(2);
    });

    expect(rows()[0]?.textContent).toContain("1m 5s");
    expect(rows()[1]?.textContent).toContain("1h 0m");
    // The recorded ledger total is the row's line above its span, and a row without the
    // fact states no token text at all.
    expect(rows()[1]?.textContent).toContain("6.1M tok");
    expect(rows()[1]?.textContent).toMatch(/6\.1M tok.*1h 0m/);
    expect(rows()[0]?.textContent).not.toContain("tok");
    // The accessible name reports the same figures the row paints, in the same order.
    expect(rows()[0]?.getAttribute("aria-label")).toContain("1m 5s");
    const siblingName = rows()[1]?.getAttribute("aria-label") ?? "";
    expect(siblingName).toContain("6.1M tok");
    expect(siblingName).toContain("1h 0m");
    expect(siblingName.indexOf("6.1M tok")).toBeLessThan(siblingName.indexOf("1h 0m"));
  });

  it("navigates to a sibling and closes its menu", async () => {
    seed();
    render(
      <ChatSubagentSwitcher
        variant="current"
        sessionId={CURRENT}
        parentSessionId={PARENT}
        title="Research the registry"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Research the registry" }));
    await waitFor(() => {
      expect(rows()).toHaveLength(2);
    });

    const sibling = rows()[1];
    if (sibling === undefined) throw new Error("expected the sibling row");
    fireEvent.click(sibling);

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith("/dashboard/chat/" + SIBLING);
    });
    await waitFor(() => {
      expect(screen.queryByRole("tree")).toBeNull();
    });
  });

  it("names itself when its parent recorded no catalog", () => {
    roster.sessions = [session(PARENT)];
    render(
      <ChatSubagentSwitcher
        variant="current"
        sessionId={CURRENT}
        parentSessionId={PARENT}
        title="Orphan crumb"
      />,
    );

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Orphan crumb")).toBeTruthy();
  });

  it("opens from the trigger's ArrowDown and restores focus on Escape", async () => {
    seed();
    render(
      <ChatSubagentSwitcher
        variant="current"
        sessionId={CURRENT}
        parentSessionId={PARENT}
        title="Research the registry"
      />,
    );

    const trigger = screen.getByRole("button", { name: "Research the registry" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    await waitFor(() => {
      expect(rows()).toHaveLength(2);
    });
    expect(document.activeElement).toBe(rows()[0]);

    fireEvent.keyDown(rows()[0] as HTMLElement, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("tree")).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });
  });
});

describe("ChatSubagentSwitcher ancestor crumb", () => {
  it("is an icon-only menu button that opens the ancestor's own siblings", async () => {
    seed();
    render(
      <ChatSubagentSwitcher
        variant="ancestor"
        sessionId={PARENT}
        parentSessionId={GRANDPARENT}
        title="Ship the ring"
      />,
    );

    const trigger = screen.getByRole("button", { name: "Switch subagent: Ship the ring" });
    // No title text in the ancestor's own hit area: the header's link carries the words.
    expect(trigger.textContent).toBe("");

    fireEvent.click(trigger);

    const tree = await screen.findByRole("tree", { name: "Subagent sessions" });
    expect(tree.querySelector('[aria-current="true"]')?.textContent).toContain("Ship the ring");
  });

  it("draws nothing for the lineage's outermost ancestor", () => {
    seed();
    const { container } = render(
      <ChatSubagentSwitcher variant="ancestor" sessionId={GRANDPARENT} title="Release 2.0" />,
    );

    expect(container.firstChild).toBeNull();
  });
});
