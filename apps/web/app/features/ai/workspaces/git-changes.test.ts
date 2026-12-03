import { describe, expect, it } from "vite-plus/test";
import type { GitChangeView, GitSummaryView } from "@durable-agents/contracts";

import { changesChipLabel, changesReadState, lineTotals } from "./git-changes.ts";

function change(partial: Partial<GitChangeView> & { path: string }): GitChangeView {
  return { status: "modified", binary: false, modeOnly: false, ...partial };
}

function summary(partial: Partial<GitSummaryView> = {}): GitSummaryView {
  return { changes: [], total: 0, omitted: 0, truncated: false, ...partial };
}

describe("changesReadState", () => {
  it("is unbound without a binding, even when a stale summary is present", () => {
    expect(
      changesReadState(summary({ changes: [change({ path: "a.ts" })], total: 1 }), false),
    ).toEqual({ kind: "unbound" });
    expect(changesReadState(undefined, false)).toEqual({ kind: "unbound" });
  });

  it("is pending while the host has not read the tree", () => {
    expect(changesReadState(undefined, true)).toEqual({ kind: "pending" });
  });

  it("is none for a clean tree and for a root that is not a repository", () => {
    // Both arrive as the empty summary: a clean repository carries a branch, a root
    // that is not a repository carries none, and neither draws a chip.
    expect(changesReadState(summary({ branch: "main" }), true)).toEqual({ kind: "none" });
    expect(changesReadState(summary(), true)).toEqual({ kind: "none" });
  });

  it("keeps a clean checkout readable without changing the root clean state", () => {
    const git = summary({ branch: "other" });
    const checkout = { path: "/srv/project/.agents/worktrees/manual", branch: "other" };
    expect(changesReadState(git, true, undefined, checkout)).toEqual({ kind: "changes", git });
    expect(changesReadState(git, true)).toEqual({ kind: "none" });
    expect(changesReadState(undefined, true, undefined, checkout)).toEqual({ kind: "pending" });
    expect(changesReadState(git, false, undefined, checkout)).toEqual({ kind: "unbound" });
    expect(changesReadState(git, true, "failed", checkout)).toEqual({
      kind: "failed",
      message: "failed",
    });
  });

  it("is changes when the tree has something to read", () => {
    const git = summary({ branch: "main", changes: [change({ path: "a.ts" })], total: 1 });

    expect(changesReadState(git, true)).toEqual({ kind: "changes", git });
  });

  it("is failed when the host reported a read error, carrying its own message", () => {
    expect(changesReadState(undefined, true, "git is not installed")).toEqual({
      kind: "failed",
      message: "git is not installed",
    });
  });

  it("lets the read's failure outrank absent and empty data", () => {
    // A failure is not a clean tree, and it is not the pending state either.
    expect(changesReadState(summary(), true, "the read timed out")).toEqual({
      kind: "failed",
      message: "the read timed out",
    });
    expect(
      changesReadState(
        summary({ branch: "main", changes: [change({ path: "a.ts" })], total: 1 }),
        true,
        "the read timed out",
      ),
    ).toEqual({ kind: "failed", message: "the read timed out" });
  });

  it("keeps the three silent kinds silent, an error included, for an unbound session", () => {
    expect(changesReadState(undefined, false, "git is not installed")).toEqual({
      kind: "unbound",
    });
  });
});

describe("lineTotals", () => {
  it("sums the counts each change carries", () => {
    expect(
      lineTotals([
        change({ path: "a.ts", added: 3, deleted: 1 }),
        change({ path: "b.ts", status: "added", added: 5 }),
      ]),
    ).toEqual({ added: 8, deleted: 1 });
  });

  it("treats an absent count as zero, which is what binary and mode-only changes carry", () => {
    expect(
      lineTotals([
        change({ path: "img.png", binary: true }),
        change({ path: "x.sh", modeOnly: true }),
      ]),
    ).toEqual({ added: 0, deleted: 0 });
  });

  it("never counts an untracked path, even when the host sent counts for it", () => {
    expect(
      lineTotals([
        change({ path: "new.ts", status: "untracked", added: 40, deleted: 0 }),
        change({ path: "b.ts", added: 2, deleted: 1 }),
      ]),
    ).toEqual({ added: 2, deleted: 1 });
  });

  it("is zero for no changes", () => {
    expect(lineTotals([])).toEqual({ added: 0, deleted: 0 });
  });
});

describe("changesChipLabel", () => {
  const totals = { added: 3, deleted: 1 };

  it("names one changed file in the singular", () => {
    expect(
      changesChipLabel(
        summary({ branch: "main", total: 1, changes: [change({ path: "a.ts" })] }),
        totals,
      ),
    ).toBe("main · 1 changed file · 3 added, 1 deleted");
  });

  it("names several changed files in the plural", () => {
    expect(changesChipLabel(summary({ branch: "main", total: 4 }), totals)).toBe(
      "main · 4 changed files · 3 added, 1 deleted",
    );
  });

  it("leaves no branch prefix when the host sent no branch", () => {
    expect(changesChipLabel(summary({ total: 2 }), totals)).toBe(
      "2 changed files · 3 added, 1 deleted",
    );
  });

  it("labels the totals a floor when the read was capped", () => {
    expect(changesChipLabel(summary({ branch: "main", total: 2, truncated: true }), totals)).toBe(
      "main · 2 changed files · 3 added, 1 deleted (at least: the read was capped)",
    );
    expect(changesChipLabel(summary({ branch: "main", total: 2, omitted: 7 }), totals)).toBe(
      "main · 2 changed files · 3 added, 1 deleted (at least: the read was capped)",
    );
  });

  it("prints a zero rather than hiding an untracked-only tree's totals", () => {
    expect(changesChipLabel(summary({ branch: "main", total: 1 }), { added: 0, deleted: 0 })).toBe(
      "main · 1 changed file · 0 added, 0 deleted",
    );
  });
});
