import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import { GitSummaryViewSchema, type GitSummaryView } from "./index.js";

const empty: GitSummaryView = { changes: [], total: 0, omitted: 0, truncated: false };

test("the git facts are independently optional, including legacy summaries", () => {
  const summaries: GitSummaryView[] = [
    empty,
    { ...empty, repository: true },
    { ...empty, workspaceIsRoot: true },
    { ...empty, head: "attached" },
  ];
  for (const summary of summaries) {
    assert.equal(Value.Check(GitSummaryViewSchema, summary), true);
  }
});

test("not a repository is a recorded false, while an unavailable fallback records no facts", () => {
  const notRepository: GitSummaryView = { ...empty, repository: false };
  assert.equal(Value.Check(GitSummaryViewSchema, notRepository), true);
  assert.equal(notRepository.repository, false);
  assert.equal("repository" in empty, false);
  assert.equal("workspaceIsRoot" in notRepository, false);
  assert.equal("head" in notRepository, false);
  assert.equal(Value.Check(GitSummaryViewSchema, empty), true);
});

test("the HEAD state preserves the observed attached, detached and unborn branch labels", () => {
  const states = [
    { head: "attached", branch: "main" },
    { head: "detached", branch: "HEAD" },
    { head: "unborn", branch: "new-branch" },
  ] satisfies Pick<GitSummaryView, "head" | "branch">[];
  for (const state of states) {
    assert.equal(
      Value.Check(GitSummaryViewSchema, {
        ...empty,
        ...state,
        repository: true,
        workspaceIsRoot: true,
      }),
      true,
    );
  }
});

test("an unreadable toplevel omits only its fact without losing the other summary facts", () => {
  // The producer owns failure precedence; the wire must accept its partial success unchanged.
  const summary: GitSummaryView = {
    branch: "main",
    repository: true,
    head: "attached",
    changes: [{ path: "file.ts", status: "modified", added: 1, binary: false, modeOnly: false }],
    total: 1,
    omitted: 0,
    truncated: false,
  };
  assert.equal(Value.Check(GitSummaryViewSchema, summary), true);
  assert.equal("workspaceIsRoot" in summary, false);
  assert.equal(Value.Check(GitSummaryViewSchema, { ...summary, workspaceIsRoot: false }), true);
});

test("malformed repository facts and unknown HEAD states are refused rather than defaulted", () => {
  for (const facts of [
    { repository: "false" },
    { repository: null },
    { workspaceIsRoot: "true" },
    { workspaceIsRoot: null },
    { head: "HEAD" },
    { head: "unknown" },
    { head: null },
  ]) {
    assert.equal(Value.Check(GitSummaryViewSchema, { ...empty, ...facts }), false);
  }
});
