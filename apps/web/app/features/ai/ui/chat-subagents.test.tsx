import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { SessionSummary } from "@durable-agents/contracts";

const sheet = readFileSync(join(import.meta.dirname, "chat-subagents.module.css"), "utf8");

/** The navigation call the row paths make; the tree itself renders no links. */
const navigate = vi.hoisted(() => vi.fn());
/** The roster `useClient()` hands the component. */
const roster = vi.hoisted(() => ({ sessions: [] as readonly SessionSummary[] }));

vi.mock("react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../../../client.tsx", () => ({ useClient: () => ({ sessions: roster.sessions }) }));

import { ChatSubagents } from "./chat-subagents.tsx";

/** The conversation the trigger is opened on. */
const ROOT = "session-00000000-0000-4000-8000-000000000001";
const RUNNING_CHILD = "session-00000000-0000-4000-8000-000000000002";
const SETTLED_CHILD = "session-00000000-0000-4000-8000-000000000003";
const GRANDCHILD = "session-00000000-0000-4000-8000-000000000004";

/**
 * The session header's subagent catalog: upstream's descendant-count trigger and its tree
 * (`packages/client/ui-subagent/src/client/SubagentHeaderLineage.tsx`).
 * The suite pins the surface this host can honestly present — the count and the ongoing
 * dot, the child rows and their nested expansion, navigation to the child chat route,
 * the tree's keyboard walk, and the hidden state with no descendants. Upstream's per-row mode
 * column has no producer here, so it stays absent; the metrics column reads the roster's own
 * created-to-status-write span and the host's recorded `pi.usage` total, stacked as upstream
 * draws them.
 */

function session(id: string, patch: Partial<SessionSummary> = {}): SessionSummary {
  return { id, role: "session", createdAt: 0, ...patch };
}

function subagentChild(id: string, patch: Partial<SessionSummary> = {}): SessionSummary {
  return session(id, { origin: "subagent", parentId: ROOT, ...patch });
}

/** One direct running child with a grandchild, and one settled sibling. */
function seedTree(): void {
  roster.sessions = [
    session(ROOT, { title: "Root task" }),
    subagentChild(RUNNING_CHILD, { title: "Research the registry", runStatus: "running" }),
    session(GRANDCHILD, {
      origin: "subagent",
      parentId: RUNNING_CHILD,
      title: "Read the registry note",
      runStatus: "completed",
    }),
    subagentChild(SETTLED_CHILD, {
      runStatus: "completed",
      createdAt: 0,
      updatedAt: 65_000,
      usageTokens: 6_100_000,
    }),
    session("session-00000000-0000-4000-8000-000000000009", { title: "Unrelated" }),
  ];
}

function trigger(): HTMLElement {
  const button = document.querySelector<HTMLElement>("[data-chat-header-subagents]");
  if (button === null) throw new Error("expected the subagent catalog trigger");
  return button;
}

function tree(): HTMLElement | null {
  return screen.queryByRole("tree", { name: "Subagent sessions" });
}

function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')];
}

function open(): void {
  fireEvent.click(trigger());
}

function renderCatalog(sessionId = ROOT) {
  return render(<ChatSubagents sessionId={sessionId} />);
}

beforeEach(() => {
  roster.sessions = [];
  navigate.mockClear();
  // base-ui waits one animation frame before unmounting a closed popup, and jsdom runs none.
  (globalThis as { BASE_UI_ANIMATIONS_DISABLED?: boolean }).BASE_UI_ANIMATIONS_DISABLED = true;
});

describe("ChatSubagents absence", () => {
  it("draws no trigger while the session has no subagent child", () => {
    roster.sessions = [session(ROOT, { title: "Root task" })];

    const { container } = renderCatalog();

    expect(container.firstChild).toBeNull();
  });

  it("counts no ordinary fork or unrelated session as a descendant", () => {
    roster.sessions = [
      session(ROOT, { title: "Root task" }),
      session(SETTLED_CHILD, { parentId: ROOT, title: "Forked conversation" }),
    ];

    const { container } = renderCatalog();

    expect(container.firstChild).toBeNull();
  });
});

describe("ChatSubagents trigger", () => {
  it("counts direct children and marks a running one with upstream's ongoing dot", () => {
    seedTree();
    renderCatalog();

    const button = trigger();
    expect(button.textContent).toBe("2 subagents");
    // The accessible name reports the running count, upstream's `count.running.*` copy.
    expect(button.getAttribute("aria-label")).toBe("1 subagent running");
    expect(button.querySelector("[data-state='ongoing']")).not.toBeNull();
    expect(button.getAttribute("aria-haspopup")).toBe("tree");
  });

  it("moves an open catalog when the roster reports a child status change", async () => {
    seedTree();
    const { rerender } = renderCatalog();
    open();
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]?.textContent).toContain("running");
    expect(trigger().getAttribute("aria-label")).toBe("1 subagent running");

    roster.sessions = roster.sessions.map((entry) =>
      entry.id === RUNNING_CHILD ? { ...entry, runStatus: "completed" as const } : entry,
    );
    rerender(<ChatSubagents sessionId={ROOT} />);

    // The open menu and its trigger read the same live roster: the row settles and the
    // ongoing dot leaves the trigger without a reopen.
    await waitFor(() => expect(rows()[0]?.textContent).toContain("completed"));
    expect(trigger().getAttribute("aria-label")).toBe("2 subagents");
    expect(trigger().querySelector("[data-state='ongoing']")).toBeNull();
  });

  it("uses the singular copy for one direct child", () => {
    roster.sessions = [
      session(ROOT),
      subagentChild(RUNNING_CHILD, { title: "Research", runStatus: "running" }),
    ];
    renderCatalog();

    expect(trigger().textContent).toBe("1 subagent");
    expect(trigger().getAttribute("aria-label")).toBe("1 subagent running");
  });

  it("toggles the tree on click and never on hover", async () => {
    seedTree();
    renderCatalog();

    // Hovering only washes the trigger: no menu appears, unlike the old hover-open path.
    fireEvent.mouseEnter(trigger());
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(tree()).toBeNull();

    open();
    expect(tree()).not.toBeNull();

    fireEvent.click(trigger());
    await waitFor(() => {
      expect(tree()).toBeNull();
    });
  });

  it("draws no ongoing dot while every child is settled", () => {
    roster.sessions = [session(ROOT), subagentChild(SETTLED_CHILD)];
    renderCatalog();

    expect(trigger().textContent).toBe("1 subagent");
    expect(trigger().querySelector("[data-state]")).toBeNull();
  });
});

describe("ChatSubagents tree", () => {
  it("opens one row per direct child and only nests a grandchild on expansion", () => {
    seedTree();
    renderCatalog();

    expect(tree()).toBeNull();
    open();

    const opened = tree();
    expect(opened).not.toBeNull();
    expect(opened?.textContent).toContain("Research the registry");
    // The grandchild stays hidden until its parent row expands.
    expect(rows()).toHaveLength(2);
    expect(rows()[0]?.getAttribute("aria-level")).toBe("1");
    expect(rows()[0]?.getAttribute("aria-expanded")).toBe("false");
    expect(rows()[1]?.getAttribute("aria-expanded")).toBeNull();
  });

  it("expands a branch with its disclosure and collapses it again", () => {
    seedTree();
    renderCatalog();
    open();

    fireEvent.click(
      screen.getByRole("button", { name: "Expand Research the registry descendants" }),
    );

    expect(rows()).toHaveLength(3);
    expect(document.querySelector('[role="group"]')).not.toBeNull();
    expect(rows()[0]?.getAttribute("aria-expanded")).toBe("true");
    expect(rows()[1]?.getAttribute("aria-level")).toBe("2");
    expect(rows()[1]?.textContent).toContain("Read the registry note");

    fireEvent.click(
      screen.getByRole("button", { name: "Collapse Research the registry descendants" }),
    );

    expect(rows()).toHaveLength(2);
  });

  it("navigates to the child conversation and closes on a row click", async () => {
    seedTree();
    renderCatalog();
    open();

    const row = rows()[1];
    if (row === undefined) throw new Error("expected the settled child row");
    fireEvent.click(row);

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith("/dashboard/chat/" + SETTLED_CHILD);
    });
    await waitFor(() => {
      expect(tree()).toBeNull();
    });
  });

  it("shows a settled child's token total above its own recorded span", () => {
    roster.sessions = [
      session(ROOT),
      subagentChild(SETTLED_CHILD, {
        title: "Research the registry",
        runStatus: "completed",
        createdAt: 0,
        updatedAt: 65_000,
        usageTokens: 6_100_000,
      }),
    ];
    renderCatalog();
    open();

    const row = rows()[0];
    expect(row?.textContent).toContain("Research the registry");
    expect(row?.textContent).toContain("6.1M tok");
    expect(row?.textContent).toContain("1m 5s");
    // Upstream's stack: the token line is row 1, the span row 2.
    expect(row?.textContent).toMatch(/6\.1M tok.*1m 5s/);
    const name = row?.getAttribute("aria-label") ?? "";
    expect(name).toContain("6.1M tok");
    expect(name).toContain("1m 5s");
    expect(name.indexOf("6.1M tok")).toBeLessThan(name.indexOf("1m 5s"));
  });

  it("states no token text for a child without the ledger fact", () => {
    seedTree();
    renderCatalog();
    open();

    // The running child has no recorded ledger total: its duration line renders alone.
    expect(rows()[0]?.textContent).toContain("Research the registry");
    expect(rows()[0]?.textContent).not.toContain("tok");
    expect(rows()[1]?.textContent).toContain("6.1M tok");
  });

  it("renders a tokens-only row and a duration-only row as one line each", () => {
    roster.sessions = [
      session(ROOT),
      // A recorded token total with no recorded status change: the span line stays empty.
      subagentChild(RUNNING_CHILD, {
        title: "Tokens only",
        runStatus: "completed",
        createdAt: 0,
        usageTokens: 2_400,
      }),
      // The mirror: a recorded span and no ledger fact.
      subagentChild(SETTLED_CHILD, {
        title: "Duration only",
        runStatus: "completed",
        createdAt: 0,
        updatedAt: 65_000,
      }),
    ];
    renderCatalog();
    open();

    const tokenRow = rows()[0];
    expect(tokenRow?.textContent).toContain("2.4K tok");
    expect(tokenRow?.textContent).not.toContain("m ");
    const durationRow = rows()[1];
    expect(durationRow?.textContent).toContain("1m 5s");
    expect(durationRow?.textContent).not.toContain("tok");
  });

  it("draws the metrics column as the fixed two-row grid", () => {
    // jsdom computes no stylesheet, so the sheet's declaration is the evidence the repo uses.
    expect(sheet).toMatch(/\.metrics\s*\{[^}]*display: grid;/s);
    expect(sheet).toMatch(/\.metrics\s*\{[^}]*grid-template-rows: 17px 15px;/s);
    expect(sheet).toMatch(/\.metricTokens\s*\{[^}]*grid-row: 1;/s);
    expect(sheet).toMatch(/\.metricDuration\s*\{[^}]*grid-row: 2;/s);
    expect(sheet).toMatch(/\.metrics\s*\{[^}]*font-variant-numeric: tabular-nums;/s);
    expect(sheet).toMatch(/\.metrics\s*\{[^}]*white-space: nowrap;/s);
    expect(sheet).toMatch(/\.checkSlot\s*\{[^}]*width: 14px;/s);
  });

  it("reads an untitled child with this app's New session copy", () => {
    roster.sessions = [session(ROOT), subagentChild(SETTLED_CHILD)];
    renderCatalog();
    open();

    expect(rows()[0]?.textContent).toContain("New session");
    expect(rows()[0]?.getAttribute("aria-label")).toContain("New session");
  });
});

describe("ChatSubagents keyboard", () => {
  it("opens from the trigger ArrowDown and walks the visible rows", async () => {
    seedTree();
    renderCatalog();
    trigger().focus();

    fireEvent.keyDown(trigger(), { key: "ArrowDown" });

    await waitFor(() => {
      expect(tree()).not.toBeNull();
    });
    expect(document.activeElement).toBe(rows()[0]);

    fireEvent.keyDown(rows()[0] as HTMLElement, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[1]);
    fireEvent.keyDown(rows()[1] as HTMLElement, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[0]);
    fireEvent.keyDown(rows()[0] as HTMLElement, { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows()[1]);
    fireEvent.keyDown(rows()[1] as HTMLElement, { key: "Home" });
    expect(document.activeElement).toBe(rows()[0]);
    fireEvent.keyDown(rows()[0] as HTMLElement, { key: "End" });
    expect(document.activeElement).toBe(rows()[1]);
  });

  it("expands and collapses a branch with the branch keys", async () => {
    seedTree();
    renderCatalog();
    trigger().focus();
    fireEvent.keyDown(trigger(), { key: "ArrowDown" });
    await waitFor(() => {
      expect(rows()).toHaveLength(2);
    });

    fireEvent.keyDown(rows()[0] as HTMLElement, { key: "ArrowRight" });
    expect(rows()).toHaveLength(3);
    expect(rows()[0]?.getAttribute("aria-expanded")).toBe("true");

    fireEvent.keyDown(rows()[0] as HTMLElement, { key: "ArrowLeft" });
    expect(rows()).toHaveLength(2);
    expect(rows()[0]?.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the focused row with Enter or Space", async () => {
    seedTree();
    renderCatalog();
    trigger().focus();
    fireEvent.keyDown(trigger(), { key: "ArrowDown" });
    await waitFor(() => {
      expect(rows()).toHaveLength(2);
    });

    fireEvent.keyDown(rows()[0] as HTMLElement, { key: "Enter" });
    expect(navigate).toHaveBeenCalledWith("/dashboard/chat/" + RUNNING_CHILD);
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    seedTree();
    renderCatalog();
    open();
    await waitFor(() => {
      expect(rows()).toHaveLength(2);
    });

    fireEvent.keyDown(rows()[0] as HTMLElement, { key: "Escape" });

    await waitFor(() => {
      expect(tree()).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger());
    });
  });
});
