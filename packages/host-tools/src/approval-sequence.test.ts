import assert from "node:assert/strict";
import { test } from "node:test";
import { Decisions } from "@durable-agents/host-interaction";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { formatApprovalWait, requestApproval } from "./approval-sequence.js";
import type { WaitForDecision } from "./types.js";

/**
 * The shared approval sequence owns the one wait both gates park on. These tests pin the
 * fact the tool results now carry: how long the reader held the call, and that the
 * request is forgotten whatever the answer. Failure injection covers every point after
 * registration — the initial status write, the first publish, and the wait helper — so a
 * setup failure cannot leave a card for a call that never ran.
 */

const SESSION_ID = 11;
const CONTEXT = {} as never;

const waitForDecision: WaitForDecision = <T>(pending: Promise<T>) => pending;

/** A wait helper that throws before returning its promise, as a broken wrapper would. */
const throwingWait: WaitForDecision = () => {
  throw new Error("the wait helper threw before returning a promise");
};

/** A wait helper whose wait is cancelled before the reader answers. */
const abortingWait: WaitForDecision = () => Promise.reject(new Error("the wait was aborted"));

/** A broker whose presentation refresh fails, proving cleanup does not depend on publish. */
class RejectingPublish extends Decisions {
  override async publish(): Promise<void> {
    throw new Error("the publish failed");
  }
}

/** The slice of `ToolExecutionApi` the sequence and `writeSessionStatus` read. */
function fakeApi(
  statuses: string[] = [],
  options: { readonly failCommit?: number } = {},
): ToolExecutionApi {
  let commits = 0;
  const draft: Record<string, unknown> = {};
  const api = {
    conversationId: SESSION_ID,
    callId: "call-approval-1",
    commit: async (change: (tx: unknown) => unknown) => {
      commits += 1;
      if (commits === options.failCommit) throw new Error("the status write failed");
      const value = await change({ doc: async () => draft });
      if (typeof draft["status"] === "string") statuses.push(draft["status"]);
      return value;
    },
  };
  return api as unknown as ToolExecutionApi;
}

async function waitFor<T>(read: () => T | undefined): Promise<T> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const value = read();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("waiting for the approval request timed out");
}

test("a granted approval carries the reader's wait and forgets the request", async () => {
  const decisions = new Decisions();
  const statuses: string[] = [];
  const pending = requestApproval(fakeApi(statuses), CONTEXT, {
    decisions,
    waitForDecision,
    toolName: "bash",
    callId: "call-approval-1",
    summary: "escalate sandbox to danger-full-access: commit the worktree's index",
  });
  const request = await waitFor(() => decisions.pendingApproval(String(SESSION_ID)));
  assert.equal(decisions.pendingApproval(String(SESSION_ID))?.id, request.id);

  // Hold the call across two turns of the loop so the measured wait is not zero.
  await new Promise((resolve) => setTimeout(resolve, 25));
  decisions.resolveApproval(request.id, true);
  const outcome = await pending;

  assert.equal(outcome.approved, true);
  assert.ok(outcome.waitedMs >= 20, `the wait was ${outcome.waitedMs} ms`);
  assert.equal(decisions.pendingApproval(String(SESSION_ID)), undefined);
  assert.deepEqual(statuses, ["interrupted", "running"]);
});

test("a refused approval keeps the reader's words and the wait", async () => {
  const decisions = new Decisions();
  const pending = requestApproval(fakeApi(), CONTEXT, {
    decisions,
    waitForDecision,
    toolName: "write",
    callId: "call-approval-2",
    summary: "Write a.txt",
  });
  const request = await waitFor(() => decisions.pendingApproval(String(SESSION_ID)));
  await new Promise((resolve) => setTimeout(resolve, 15));
  decisions.resolveApproval(request.id, false, "not this file");
  const outcome = await pending;

  assert.equal(outcome.approved, false);
  assert.equal(outcome.feedback, "not this file");
  assert.ok(outcome.waitedMs >= 10, `the wait was ${outcome.waitedMs} ms`);
  assert.equal(decisions.pendingApproval(String(SESSION_ID)), undefined);
});

/** What the caller does after approval: it must stay unrun on every failed setup or wait. */
interface CallerState {
  ran: boolean;
}

/** Run one approval wait as the gates do; `state.ran` records whether the call was released. */
async function callAfterApproval(
  api: ToolExecutionApi,
  decisions: Decisions,
  state: CallerState,
  wait: WaitForDecision = waitForDecision,
): Promise<void> {
  await requestApproval(api, CONTEXT, {
    decisions,
    waitForDecision: wait,
    toolName: "bash",
    callId: "call-approval-failure",
    summary: "escalate sandbox to danger-full-access: run the command",
  });
  state.ran = true;
}

test("a failed initial status write forgets the request and never reaches the caller", async () => {
  const decisions = new Decisions();
  const statuses: string[] = [];
  const caller: CallerState = { ran: false };

  await assert.rejects(
    callAfterApproval(fakeApi(statuses, { failCommit: 1 }), decisions, caller),
    /the status write failed/,
  );

  assert.equal(decisions.pendingApproval(String(SESSION_ID)), undefined);
  assert.deepEqual(statuses, []);
  assert.equal(caller.ran, false);
});

test("a failed publish forgets the request and writes no running status", async () => {
  const decisions = new RejectingPublish();
  const statuses: string[] = [];
  const caller: CallerState = { ran: false };

  await assert.rejects(
    callAfterApproval(fakeApi(statuses), decisions, caller),
    /the publish failed/,
  );

  assert.equal(decisions.pendingApproval(String(SESSION_ID)), undefined);
  assert.deepEqual(statuses, ["interrupted"]);
  assert.equal(caller.ran, false);
});

test("a wait helper that throws synchronously still forgets the request", async () => {
  const decisions = new Decisions();
  const statuses: string[] = [];
  const caller: CallerState = { ran: false };

  await assert.rejects(
    callAfterApproval(fakeApi(statuses), decisions, caller, throwingWait),
    /the wait helper threw before returning a promise/,
  );

  assert.equal(decisions.pendingApproval(String(SESSION_ID)), undefined);
  assert.deepEqual(statuses, ["interrupted"]);
  assert.equal(caller.ran, false);
});

test("an aborted wait forgets the request and writes no running status", async () => {
  const decisions = new Decisions();
  const statuses: string[] = [];
  const caller: CallerState = { ran: false };

  await assert.rejects(
    callAfterApproval(fakeApi(statuses), decisions, caller, abortingWait),
    /the wait was aborted/,
  );

  assert.equal(decisions.pendingApproval(String(SESSION_ID)), undefined);
  assert.deepEqual(statuses, ["interrupted"]);
  assert.equal(caller.ran, false);
});

test("a wait reads in the unit a person would use", () => {
  assert.equal(formatApprovalWait(50), "50 ms");
  assert.equal(formatApprovalWait(9_400), "9 s");
  assert.equal(formatApprovalWait(668_412), "11 min 8 s");
});
