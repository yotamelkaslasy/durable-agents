import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import type { GitSummaryView, SessionSummary, SessionView } from "@durable-agents/contracts";
import { EMPTY_SESSION_VIEW } from "./use-session-view.ts";
import { useSessionWorktree } from "./use-session-worktree.ts";

const GIT: GitSummaryView = {
  changes: [],
  total: 0,
  omitted: 0,
  truncated: false,
  repository: true,
  workspaceIsRoot: true,
  head: "attached",
  branch: "main",
};
const VIEW: SessionView = {
  ...EMPTY_SESSION_VIEW,
  sessionId: "session-a",
  blank: true,
  git: GIT,
  permission: { preset: "auto", presets: [], source: "default" },
};
const ROW: SessionSummary = { id: "session-a", role: "session", createdAt: 1 };

function withoutGitFact(key: "repository" | "workspaceIsRoot" | "head"): SessionView {
  const { [key]: _fact, ...git } = GIT;
  return { ...VIEW, git };
}

const ABSENT: [string, SessionView, SessionSummary | undefined][] = [
  ["no listed row", VIEW, undefined],
  ["not blank", { ...VIEW, blank: false }, ROW],
  [
    "checkout present",
    { ...VIEW, checkout: { path: "/repo/.agents/worktrees/own", branch: "own" } },
    ROW,
  ],
  ["subagent row", VIEW, { ...ROW, origin: "subagent" }],
  ["repository false", { ...VIEW, git: { ...GIT, repository: false } }, ROW],
  ["repository absent", withoutGitFact("repository"), ROW],
  ["git error", { ...VIEW, gitError: "git is unavailable" }, ROW],
  ["head absent", withoutGitFact("head"), ROW],
  ["workspace root absent", withoutGitFact("workspaceIsRoot"), ROW],
  ["preset absent", { ...EMPTY_SESSION_VIEW, sessionId: "session-a", blank: true, git: GIT }, ROW],
  [
    "git absent",
    { ...EMPTY_SESSION_VIEW, sessionId: "session-a", blank: true, permission: VIEW.permission! },
    ROW,
  ],
];

const DISABLED: [string, SessionView, string][] = [
  [
    "subdirectory",
    { ...VIEW, git: { ...GIT, workspaceIsRoot: false } },
    "This workspace is inside a repository but is not its root.",
  ],
  ["unborn", { ...VIEW, git: { ...GIT, head: "unborn" } }, "The branch has no commit yet."],
  [
    "read-only",
    { ...VIEW, permission: { preset: "read-only", presets: [], source: "session" } },
    "A read-only session cannot create a worktree.",
  ],
];

describe("useSessionWorktree offer", () => {
  for (const head of ["attached", "detached"] as const) {
    it(`is ready for ${head} HEAD`, () => {
      const { result } = renderHook(() =>
        useSessionWorktree({ view: { ...VIEW, git: { ...GIT, head } }, row: ROW }),
      );
      expect(result.current.offer).toEqual({ kind: "ready" });
      expect(result.current.checked).toBe(false);
      act(() => result.current.setChecked(true));
      expect(result.current.checked).toBe(true);
    });
  }
  it("is ready under ask", () => {
    const { result } = renderHook(() =>
      useSessionWorktree({
        view: { ...VIEW, permission: { preset: "ask", presets: [], source: "session" } },
        row: ROW,
      }),
    );
    expect(result.current.offer).toEqual({ kind: "ready" });
  });
  it.each(ABSENT)("is absent with %s", (_name, view, row) => {
    const { result } = renderHook(() => useSessionWorktree({ view, row }));
    expect(result.current.offer).toEqual({ kind: "absent" });
    act(() => result.current.setChecked(true));
    expect(result.current.checked).toBe(false);
  });
  it.each(DISABLED)("is disabled for %s", (_name, view, reason) => {
    const { result } = renderHook(() => useSessionWorktree({ view, row: ROW }));
    expect(result.current.offer).toEqual({ kind: "disabled", reason });
    expect(result.current.checked).toBe(false);
  });
  it("uses subdirectory then unborn then read-only reason precedence", () => {
    const { result } = renderHook(() =>
      useSessionWorktree({
        view: {
          ...VIEW,
          git: { ...GIT, workspaceIsRoot: false, head: "unborn" },
          permission: { preset: "read-only", presets: [], source: "session" },
        },
        row: ROW,
      }),
    );
    expect(result.current.offer).toEqual({ kind: "disabled", reason: DISABLED[0]![2] });
  });
  it.each([false, undefined])(
    "resets checked when root readiness becomes %s",
    (workspaceIsRoot) => {
      const { result, rerender } = renderHook(
        (view: SessionView) => useSessionWorktree({ view, row: ROW }),
        { initialProps: VIEW },
      );
      act(() => result.current.setChecked(true));
      rerender(
        workspaceIsRoot === undefined
          ? withoutGitFact("workspaceIsRoot")
          : { ...VIEW, git: { ...GIT, workspaceIsRoot } },
      );
      expect(result.current.checked).toBe(false);
      rerender(VIEW);
      expect(result.current.checked).toBe(false);
    },
  );
  it("does not carry checked intent between two ready session identities", () => {
    const { result, rerender } = renderHook(
      (view: SessionView) => useSessionWorktree({ view, row: { ...ROW, id: view.sessionId } }),
      { initialProps: VIEW },
    );
    act(() => result.current.setChecked(true));
    rerender({ ...VIEW, sessionId: "session-b" });
    expect(result.current.offer).toEqual({ kind: "ready" });
    expect(result.current.checked).toBe(false);
    rerender(VIEW);
    expect(result.current.checked).toBe(false);
  });
});
