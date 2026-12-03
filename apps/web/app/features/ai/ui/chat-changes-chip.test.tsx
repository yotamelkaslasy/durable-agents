import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import type { GitChangeView, GitSummaryView } from "@durable-agents/contracts";

import { clearRightRailTabRequest, consumeRightRailTabRequest } from "@durable-agents/client-store";
import { ChatChangesChip } from "./chat-changes-chip.tsx";

const sheet = readFileSync(join(import.meta.dirname, "chat-changes-chip.module.css"), "utf8");

function change(partial: Partial<GitChangeView> & { path: string }): GitChangeView {
  return { status: "modified", binary: false, modeOnly: false, ...partial };
}

function summary(partial: Partial<GitSummaryView> = {}): GitSummaryView {
  return { changes: [], total: 0, omitted: 0, truncated: false, ...partial };
}

const changed = summary({
  branch: "main",
  total: 2,
  changes: [
    change({ path: "src/a.ts", added: 3, deleted: 1 }),
    change({ path: "notes.md", status: "untracked", added: 12 }),
  ],
});

describe("ChatChangesChip", () => {
  it("renders nothing while the session is unbound", () => {
    const { container } = render(<ChatChangesChip git={changed} bound={false} />);

    expect(container.firstChild).toBeNull();
  });

  it("renders nothing while the host has not read the tree", () => {
    const { container } = render(<ChatChangesChip git={undefined} bound />);

    expect(container.firstChild).toBeNull();
  });

  it("renders nothing for a clean tree and for a root that is not a repository", () => {
    const clean = render(<ChatChangesChip git={summary({ branch: "main" })} bound />);
    expect(clean.container.firstChild).toBeNull();

    const notARepository = render(<ChatChangesChip git={summary()} bound />);
    expect(notARepository.container.firstChild).toBeNull();
    expect(screen.queryByText(/0 changed files/)).toBeNull();
  });

  it("shows the checkout branch and suffix beside its dirty counts in the existing chip", () => {
    const checkout = { path: "/srv/project/.agents/worktrees/auth-spike", branch: "auth-spike" };
    const { container } = render(
      <ChatChangesChip git={{ ...changed, branch: checkout.branch }} checkout={checkout} bound />,
    );
    expect(container.querySelectorAll("[data-chat-header-changes]")).toHaveLength(1);
    expect(screen.getByText("auth-spike")).toBeTruthy();
    expect(screen.getByText("· worktree")).toBeTruthy();
    expect(screen.getByRole("button").getAttribute("title")).toBe(
      `Checkout auth-spike · ${checkout.path}`,
    );
    expect(screen.getByRole("button").getAttribute("aria-label")).toMatch(/ · worktree$/);
    expect(container.querySelector("[data-chat-header-added]")?.textContent).toBe("3");
    expect(container.querySelector("[data-chat-header-deleted]")?.textContent).toBe("1");
  });

  it("keeps a clean checkout visible without dirty marks or counts and opens Changes", () => {
    const checkout = { path: "/srv/project/.agents/worktrees/manual-dir", branch: "other" };
    const { container } = render(
      <ChatChangesChip git={summary({ branch: "other" })} checkout={checkout} bound />,
    );
    expect(screen.getByText("other")).toBeTruthy();
    expect(screen.getByText("· worktree")).toBeTruthy();
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe(
      "Workspace changes: other · worktree",
    );
    expect(screen.getByRole("button").getAttribute("title")).toBe(
      `Checkout manual-dir · ${checkout.path}`,
    );
    expect(container.querySelector("[data-chat-header-dirty]")).toBeNull();
    expect(container.querySelector("[data-chat-header-added]")).toBeNull();
    expect(container.querySelector("[data-chat-header-deleted]")).toBeNull();
    clearRightRailTabRequest();
    fireEvent.click(screen.getByRole("button"));
    expect(consumeRightRailTabRequest()).toMatchObject({ tabId: "changes" });
  });

  it("removes the checkout suffix and restores the root reading on return", () => {
    const checkout = { path: "/srv/project/.agents/worktrees/spike", branch: "spike" };
    const view = render(
      <ChatChangesChip git={summary({ branch: "spike" })} checkout={checkout} bound />,
    );
    view.rerender(<ChatChangesChip git={changed} bound />);
    expect(screen.queryByText("· worktree")).toBeNull();
    expect(screen.getByText("main")).toBeTruthy();
    expect(screen.getByRole("button").getAttribute("title")).toMatch(/^main · 2 changed files/);
    view.rerender(<ChatChangesChip git={summary({ branch: "main" })} bound />);
    expect(view.container.firstChild).toBeNull();
  });

  it("reads a changed tree's branch and line counts on the reference's own control", () => {
    const { container } = render(<ChatChangesChip git={changed} bound />);

    // The reference's chip is a Button; its box and ghost hover come from there.
    const trigger = screen.getByRole("button");
    expect(trigger.getAttribute("data-chat-header-changes")).toBe("");
    expect(trigger.getAttribute("data-chat-header-changes-error")).toBeNull();
    expect(screen.getByText("main")).toBeTruthy();
    expect(container.querySelector("[data-chat-header-dirty]")).toBeTruthy();
    // The untracked path's own count is not a diff, so the totals read +3 -1.
    expect(container.querySelector("[data-chat-header-added]")?.textContent).toBe("3");
    expect(container.querySelector("[data-chat-header-deleted]")?.textContent).toBe("1");
  });

  it("states the reading, the untracked paths and the scope in its title", () => {
    render(<ChatChangesChip git={changed} bound />);

    expect(screen.getByTitle(/^main · 2 changed files · 3 added, 1 deleted/)).toBeTruthy();
    expect(screen.getByTitle(/1 untracked file \(no diff to show\)/)).toBeTruthy();
    expect(screen.getByTitle(/Session working tree, not one turn/)).toBeTruthy();
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe(
      "Workspace changes: main · 2 changed files · 3 added, 1 deleted · 1 untracked file (no diff to show)",
    );
  });

  it("labels its totals a floor when the read was capped", () => {
    render(<ChatChangesChip git={{ ...changed, truncated: true }} bound />);

    expect(screen.getByTitle(/\(at least: the read was capped\)/)).toBeTruthy();
  });

  it("draws an untracked-only tree with a zero line total and says untracked", () => {
    const untrackedOnly = summary({
      branch: "main",
      total: 1,
      changes: [change({ path: "new.ts", status: "untracked", added: 40 })],
    });
    const { container } = render(<ChatChangesChip git={untrackedOnly} bound />);

    expect(container.querySelector("[data-chat-header-added]")?.textContent).toBe("0");
    expect(container.querySelector("[data-chat-header-deleted]")?.textContent).toBe("0");
    expect(screen.getByTitle(/1 changed file · 0 added, 0 deleted/)).toBeTruthy();
    expect(screen.getByTitle(/1 untracked file/)).toBeTruthy();
  });

  it("draws the destructive mark, and no counts, when the read failed", () => {
    const { container } = render(
      <ChatChangesChip git={undefined} bound error="git is not installed" />,
    );
    const trigger = screen.getByRole("button");

    expect(trigger.getAttribute("data-chat-header-changes-error")).toBe("");
    expect(container.querySelector("[data-chat-header-added]")).toBeNull();
    expect(container.querySelector("[data-chat-header-deleted]")).toBeNull();
    expect(container.querySelector("[data-chat-header-branch]")).toBeNull();
    // The host's own message, verbatim — no fabricated sentence beside it.
    expect(trigger.getAttribute("title")).toBe("git is not installed");
    expect(trigger.getAttribute("aria-label")).toBe(
      "Workspace changes could not be read: git is not installed",
    );
  });

  it("records a request for the rail's Changes tab when clicked", () => {
    clearRightRailTabRequest();
    render(<ChatChangesChip git={changed} bound />);

    fireEvent.click(screen.getByRole("button"));

    expect(consumeRightRailTabRequest()).toMatchObject({ tabId: "changes" });
    // Applied and consumed: a remount must not replay the click.
    expect(consumeRightRailTabRequest()).toBeNull();
  });

  it("lets the read's failure outrank data it did receive", () => {
    const { container } = render(
      <ChatChangesChip git={changed} bound error="the read timed out" />,
    );

    expect(screen.getByRole("button").getAttribute("title")).toBe("the read timed out");
    expect(container.querySelector("[data-chat-header-added]")).toBeNull();
    expect(screen.queryByText("main")).toBeNull();
  });

  it("stays silent for a failed read on an unbound session", () => {
    const { container } = render(
      <ChatChangesChip git={undefined} bound={false} error="git is not installed" />,
    );

    expect(container.firstChild).toBeNull();
  });

  it("stays on the token sheet and speaks only this product", () => {
    expect(sheet).not.toContain("--dc-");
    expect(sheet).not.toContain("data-dc-");
    expect(sheet).not.toContain("dashboard-chat");
    expect(sheet).toMatch(/background-color:\s*var\(--da-warning\)/);
    expect(sheet).toMatch(/color:\s*var\(--da-success\)/);
    expect(sheet).toMatch(/color:\s*var\(--da-destructive\)/);
    expect(sheet).toMatch(/\.alert\s*\{[^}]*color:\s*var\(--da-destructive\)/);
  });

  it("has a consumer for every class its sheet declares", () => {
    const source = readFileSync(join(import.meta.dirname, "chat-changes-chip.tsx"), "utf8");
    const classes = [...sheet.matchAll(/^\.([A-Za-z][A-Za-z0-9]*)/gm)].map((match) => match[1]);

    expect(classes.length).toBeGreaterThan(5);
    for (const name of classes) {
      expect(source.includes(`styles.${name}`), `${name} has no consumer`).toBe(true);
    }
  });
});
