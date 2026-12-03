import assert from "node:assert/strict";
import test from "node:test";

import type { SessionSummary } from "@durable-agents/contracts";

import { rankSessionReferenceCandidates } from "./candidates.js";

/** One session summary row; tests set only the facts they assert. */
function summary(
  id: string,
  options: {
    readonly title?: string;
    readonly cwd?: string;
    readonly createdAt?: number;
    readonly updatedAt?: number;
    readonly origin?: "subagent";
    readonly parentId?: string;
    readonly archived?: boolean;
  } = {},
): SessionSummary {
  return {
    id,
    role: "session",
    createdAt: options.createdAt ?? 1,
    ...(options.title === undefined ? {} : { title: options.title }),
    ...(options.cwd === undefined ? {} : { workspace: { path: options.cwd } }),
    ...(options.updatedAt === undefined ? {} : { updatedAt: options.updatedAt }),
    ...(options.origin === undefined ? {} : { origin: options.origin }),
    ...(options.parentId === undefined ? {} : { parentId: options.parentId }),
    ...(options.archived === undefined ? {} : { archived: options.archived }),
  };
}

test("the target session is never its own candidate", () => {
  const candidates = rankSessionReferenceCandidates({
    sessions: [summary("me"), summary("other")],
    targetSessionId: "me",
    query: "",
  });
  assert.deepEqual(
    candidates.map((candidate) => candidate.sessionId),
    ["other"],
  );
});

test("same-cwd sessions rank first, an unrecorded cwd next, then list order", () => {
  const candidates = rankSessionReferenceCandidates({
    sessions: [
      summary("elsewhere", { cwd: "/other" }),
      summary("same-first", { cwd: "/work" }),
      summary("same-second", { cwd: "/work" }),
      summary("no-cwd"),
      summary("me", { cwd: "/work" }),
    ],
    targetSessionId: "me",
    targetCwd: "/work",
    query: "",
  });
  // Affinity rank, then the host's listing order: recency is not a candidate-ranking
  // fact (the pin sorts by `a.index - b.index` after the rank).
  assert.deepEqual(
    candidates.map((candidate) => candidate.sessionId),
    ["same-first", "same-second", "no-cwd", "elsewhere"],
  );
});

test("labels fall back to the id and the display title mirrors the label", () => {
  const [titled, untitled] = rankSessionReferenceCandidates({
    sessions: [summary("a", { title: "Planning" }), summary("b")],
    targetSessionId: "me",
    query: "",
  });
  assert.equal(titled?.label, "Planning");
  assert.equal(titled?.displayTitle, "Planning");
  assert.equal(untitled?.label, "b");
  assert.equal(untitled?.displayTitle, "b");
});

test("the query filters case-insensitively over id, title and cwd", () => {
  const sessions = [
    summary("session-0", { title: "Planning", cwd: "/work/alpha" }),
    summary("session-1", { title: "Other", cwd: "/work/beta" }),
  ];
  const byCwd = rankSessionReferenceCandidates({
    sessions,
    targetSessionId: "me",
    query: "ALPHA",
  });
  assert.deepEqual(
    byCwd.map((candidate) => candidate.sessionId),
    ["session-0"],
  );
  const byTitle = rankSessionReferenceCandidates({
    sessions,
    targetSessionId: "me",
    query: "plann",
  });
  assert.deepEqual(
    byTitle.map((candidate) => candidate.sessionId),
    ["session-0"],
  );
});

test("a direct subagent is stated by the host, never inferred", () => {
  const candidates = rankSessionReferenceCandidates({
    sessions: [
      summary("child", { origin: "subagent", parentId: "me" }),
      summary("grandchild", { origin: "subagent", parentId: "child" }),
    ],
    targetSessionId: "me",
    query: "",
  });
  const byId = new Map(candidates.map((candidate) => [candidate.sessionId, candidate]));
  assert.equal(byId.get("child")?.directSubagent, true);
  assert.equal(byId.get("grandchild")?.directSubagent, false);
  // Same-workspace is a host fact too: no cwd means it cannot match.
  assert.equal(byId.get("child")?.sameWorkspace, false);
});

test("archived sessions stay listed and the default limit is 50", () => {
  const sessions = Array.from({ length: 60 }, (_value, index) =>
    summary(`session-${String(index).padStart(3, "0")}`, { archived: index === 0 }),
  );
  const candidates = rankSessionReferenceCandidates({
    sessions,
    targetSessionId: "me",
    query: "",
  });
  assert.equal(candidates.length, 50);
  assert.equal(
    candidates.some((candidate) => candidate.sessionId === "session-000"),
    true,
  );
});
