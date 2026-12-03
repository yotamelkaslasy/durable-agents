import assert from "node:assert/strict";
import { test } from "node:test";
import { JobRegistry } from "@durable-agents/host-jobs";
import type { SubagentChild } from "@durable-agents/host-subagent";
import { createSubagentPorts, type SubagentPortsOptions } from "./subagents.js";

/**
 * J4 owner disposal at a subagent activation's end: the child's run has ended, so its
 * background jobs have no reader left. `awaitIdle` disposes the child session's jobs
 * (cancel as teardown, await settlement, drop the records) and reports a disposal
 * failure instead of failing the activation.
 */

const CHILD: SubagentChild = { sessionId: "session-child", conversationId: "7" };

function ports(
  jobs: SubagentPortsOptions["jobs"],
  onReport?: (error: unknown) => void,
): SubagentPortsOptions {
  return {
    harness: { conversation: async () => ({ waitForIdle: async () => {} }) },
    context: {},
    storage: {
      sessionIdFor: () => undefined,
      conversationIdFor: () => undefined,
      sessionHeaders: () => [],
    },
    sessions: {},
    hostSettings: () => ({}) as never,
    presentation: { readTranscript: async () => [], refreshSession() {}, refreshSessions() {} },
    conversationContext: {
      admitNotice: async () => undefined,
      ensureSessionContext: async () => {},
    },
    plan: {} as never,
    goal: {} as never,
    jobs,
    // The same activation-end owns the child's PTYs; this suite only exercises jobs.
    terminals: { disposeOwner: async () => {} },
    childExcludedTools: [],
    hasLiveRun: async () => false,
    liveInputEntryIds: async () => [],
    ...(onReport === undefined ? {} : { onReport }),
  } as unknown as SubagentPortsOptions;
}

test("a child's background jobs are disposed when its activation goes idle", async () => {
  const jobs = new JobRegistry();
  const live = jobs.register({ sessionId: "7", kind: "bash", label: "bg", origin: "background" });
  let cancelled = 0;
  live.onKill(() => {
    cancelled += 1;
    jobs.settle(live.id, "killed", "Command aborted");
  });
  jobs.register({ sessionId: "8", kind: "bash", label: "parent job", origin: "background" });

  await createSubagentPorts(ports(jobs)).awaitIdle(CHILD);
  assert.equal(cancelled, 1);
  assert.deepEqual(jobs.list("7"), []);
  assert.equal(jobs.list("8").length, 1);
});

test("a disposal failure is reported and never fails the idle wait", async () => {
  const reported: unknown[] = [];
  const failing = {
    list: () => [],
    disposeSession: async () => {
      throw new Error("disposal failed");
    },
  } as unknown as SubagentPortsOptions["jobs"];
  await assert.doesNotReject(() =>
    createSubagentPorts(ports(failing, (error) => reported.push(error))).awaitIdle(CHILD),
  );
  assert.equal(reported.length, 1);
  assert.match(String(reported[0]), /disposal failed/);
});
