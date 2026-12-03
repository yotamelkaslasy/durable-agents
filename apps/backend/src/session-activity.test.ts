import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionSummary } from "@durable-agents/contracts";
import { deriveSessionActivity } from "./session-activity.js";

/**
 * The archive-admission composition, read from the same facts the host serves: session
 * summaries (recorded run status plus lineage) and the job roster. These are the unit
 * cases for the real-host acceptance in `workspace-registry.test.ts`; the `subagent`
 * family has no cheap real-host producer, so its lineage rules are pinned here.
 */

function session(id: string, patch: Partial<SessionSummary> = {}): SessionSummary {
  return { id, role: "session", createdAt: 1, ...patch };
}

function worker(id: string, parentId: string, patch: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id,
    role: "worker",
    createdAt: 1,
    parentId,
    origin: "subagent",
    ...patch,
  };
}

const NOBODY = new Set<string>();
const IDLE = deriveSessionActivity("session-root", [session("session-root")], [], NOBODY);

test("an idle session has no activity", () => {
  assert.deepEqual(IDLE, []);
});

test("the live-run set, not the persisted status, decides the turn family", () => {
  // Liveness comes from the live run the host reads; the summary's recorded status is
  // deliberately not consulted (a crash can leave it saying running until repaired).
  assert.deepEqual(deriveSessionActivity("s", [session("s")], [], new Set(["s"])), [
    { kind: "turn" },
  ]);
  assert.deepEqual(
    deriveSessionActivity("s", [session("s", { runStatus: "running" })], [], NOBODY),
    [],
  );
  assert.deepEqual(
    deriveSessionActivity("s", [session("s", { runStatus: "completed" })], [], new Set(["s"])),
    [{ kind: "turn" }],
  );
});

test("running subagent descendants are named at any depth; forks and settled children are not", () => {
  const summaries = [
    session("root"),
    worker("child", "root", { runStatus: "running", title: "explore the repo" }),
    worker("grandchild", "child", { runStatus: "interrupted" }),
    worker("settled", "root", { runStatus: "completed" }),
    // A fork shares the lineage field without the origin: an independent conversation.
    session("fork", { parentId: "root", runStatus: "running" }),
    // Another parent's child is not this session's descendant.
    worker("stranger", "elsewhere", { runStatus: "running" }),
  ];
  assert.deepEqual(deriveSessionActivity("root", summaries, [], new Set(["child", "grandchild"])), [
    {
      kind: "subagent",
      items: [{ id: "child", label: "explore the repo" }, { id: "grandchild" }],
    },
  ]);
});

test("unsettled jobs are named; settled and stopping jobs follow their status", () => {
  const jobs = [
    { id: "job-1", label: "sleep 0.6", status: "running" as const },
    { id: "job-2", label: "npm test", status: "stopping" as const },
    { id: "job-3", label: "echo done", status: "completed" as const },
    { id: "job-4", label: "false", status: "killed" as const },
  ];
  assert.deepEqual(deriveSessionActivity("s", [session("s")], jobs, NOBODY), [
    {
      kind: "job",
      items: [
        { id: "job-1", label: "sleep 0.6" },
        { id: "job-2", label: "npm test" },
      ],
    },
  ]);
});

test("families compose in the reference order: turn, subagent, job", () => {
  const summaries = [
    session("s", { runStatus: "running" }),
    worker("child", "s", { runStatus: "running" }),
  ];
  const jobs = [{ id: "job-1", label: "build", status: "running" as const }];
  assert.deepEqual(
    deriveSessionActivity("s", summaries, jobs, new Set(["s", "child"])).map((entry) => entry.kind),
    ["turn", "subagent", "job"],
  );
});

test("a subagent-only session reports only its own family, never an ancestor's turn", () => {
  const summaries = [
    session("root", { runStatus: "running" }),
    worker("child", "root", { runStatus: "running" }),
  ];
  assert.deepEqual(
    deriveSessionActivity("child", summaries, [], new Set(["root", "child"])).map(
      (entry) => entry.kind,
    ),
    ["turn"],
  );
});
