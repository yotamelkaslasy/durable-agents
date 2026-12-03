import { render, screen } from "@testing-library/react";
import type { GitChangeView, GitSummaryView } from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";

import { ChatChangesPanel } from "./chat-changes-panel.tsx";

function change(
  overrides: Partial<GitChangeView> & Pick<GitChangeView, "path" | "status">,
): GitChangeView {
  return {
    binary: false,
    modeOnly: false,
    ...overrides,
  };
}

function summary(overrides: Partial<GitSummaryView> = {}): GitSummaryView {
  return {
    branch: "main",
    changes: [],
    total: 0,
    omitted: 0,
    truncated: false,
    ...overrides,
  };
}

const CHANGES: readonly GitChangeView[] = [
  change({ path: "src/added.ts", status: "added", added: 12, deleted: 0 }),
  change({ path: "src/modified.ts", status: "modified", added: 3, deleted: 5 }),
  change({ path: "assets/logo.png", status: "modified", binary: true }),
  change({ path: "src/deleted.ts", status: "deleted", added: 0, deleted: 8 }),
  change({ path: "new-file.ts", status: "untracked" }),
  change({ path: "script.sh", status: "modified", modeOnly: true, added: 0, deleted: 0 }),
];

describe("ChatChangesPanel read states", () => {
  it("states an unread working tree instead of inventing a clean one", () => {
    render(<ChatChangesPanel bound git={undefined} />);

    expect(screen.getByText(/has not been read yet/)).toBeTruthy();
    expect(screen.queryByText(/clean/)).toBeNull();
  });

  it("states a session with no workspace, even if a stale read is still in hand", () => {
    render(<ChatChangesPanel bound={false} git={summary({ changes: [...CHANGES] })} />);

    expect(screen.getByText(/has no workspace/)).toBeTruthy();
    expect(screen.queryByText("src/added.ts")).toBeNull();
  });

  it("states the host's own read failure and prints no counts", () => {
    render(<ChatChangesPanel bound gitError="git is unavailable" />);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Could not read this workspace's changes: git is unavailable");
    expect(screen.queryByText(/changed files/)).toBeNull();
  });

  it("states a clean working tree as clean, with no list", () => {
    render(<ChatChangesPanel bound git={summary()} />);

    expect(screen.getByText(/The working tree is clean/)).toBeTruthy();
    expect(screen.queryByRole("heading")).toBeNull();
  });
});

describe("ChatChangesPanel grouped changes", () => {
  const git = summary({ changes: [...CHANGES], total: CHANGES.length });

  it("groups the listed paths by status in the contract's order, with per-group counts", () => {
    const { container } = render(<ChatChangesPanel bound git={git} />);

    const groups = [...container.querySelectorAll("[data-chat-changes-group]")];
    expect(groups.map((group) => group.getAttribute("data-chat-changes-group"))).toEqual([
      "added",
      "modified",
      "deleted",
      "untracked",
    ]);
    expect(screen.getByRole("region", { name: "Added changes" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Modified changes" })).toBeTruthy();
    // Added 1, modified 3 (two modified files plus the mode-only change), deleted 1, untracked 1.
    expect(groups.map((group) => group.textContent)).toEqual([
      "Added1Asrc/added.ts+12 -0",
      "Modified3Msrc/modified.ts+3 -5Massets/logo.pngbinaryMscript.shmode only",
      "Deleted1Dsrc/deleted.ts+0 -8",
      "Untracked1?new-file.tsuntracked",
    ]);
  });

  it("prints each path once as a row, with git's status letter", () => {
    render(<ChatChangesPanel bound git={git} />);

    for (const entry of CHANGES) {
      expect(screen.getByText(entry.path)).toBeTruthy();
    }
    expect(screen.getByText("src/modified.ts").getAttribute("title")).toBe("src/modified.ts");
  });

  it("reuses the chip's summary grammar and carries the chip's 'at least' floor", () => {
    const capped = summary({ changes: [...CHANGES], total: 40, omitted: 34, truncated: true });
    const { container } = render(<ChatChangesPanel bound git={capped} />);

    const scope = container.querySelector("[data-chat-changes-scope]");
    expect(scope?.textContent).toContain("main · 40 changed files");
    expect(scope?.textContent).toContain("at least: the read was capped");
    expect(container.querySelector("[data-chat-changes-readonly]")?.textContent).toBe(
      "Session working tree, not one turn",
    );
  });

  it("says how much of a capped read is shown, and nothing when the read was complete", () => {
    const capped = summary({ changes: [...CHANGES], total: 40, omitted: 34, truncated: true });
    const cappedView = render(<ChatChangesPanel bound git={capped} />);

    expect(cappedView.container.querySelector("[data-chat-changes-truncated]")?.textContent).toBe(
      "Read capped: showing the first 6 of 40 changed files.",
    );
    cappedView.unmount();

    const complete = render(<ChatChangesPanel bound git={git} />);
    expect(complete.container.querySelector("[data-chat-changes-truncated]")).toBeNull();
  });

  it("reads no branch prefix when the host did not report one", () => {
    // No `branch` property at all: the host outside a checked-out branch sends none.
    const withoutBranch: GitSummaryView = {
      changes: [...CHANGES],
      total: 1,
      omitted: 0,
      truncated: false,
    };
    const { container } = render(<ChatChangesPanel bound git={withoutBranch} />);

    expect(container.querySelector("[data-chat-changes-scope]")?.textContent).not.toContain(
      "· main",
    );
    expect(container.querySelector("[data-chat-changes-scope]")?.textContent).toMatch(
      /^1 changed file · /,
    );
  });
});
