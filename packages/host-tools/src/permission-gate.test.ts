import assert from "node:assert/strict";
import { test } from "node:test";
import type { PermissionPresetKey } from "@durable-agents/contracts";
import { Decisions } from "@durable-agents/host-interaction";
import type { ToolExecutionApi, ToolRegistration } from "@earendil-works/pi-durable";
import { SUBAGENT_APPROVAL_FIXED, withPermissionGate } from "./permission-gate.js";
import { PERMISSION_REFUSAL_CODE } from "./permission.js";
import type { WaitForDecision } from "./types.js";

/** The session every fake api below reports. The broker keys pending waits by string. */
const SESSION_ID = 7;

type Calls = Record<string, unknown>[];

function writeTool(calls: Calls = []): ToolRegistration {
  const registration = {
    name: "write",
    description: "Write a file.",
    parameters: { type: "object", properties: {} },
    async execute(args: Record<string, unknown>) {
      calls.push(args);
      return { output: [{ type: "text", text: "written" }] };
    },
  };
  return registration as unknown as ToolRegistration;
}

/**
 * The slice of `ToolExecutionApi` the gate and `writeSessionStatus` read: a
 * non-creating document snapshot and a commit whose draft is inspected after the
 * change, so the test sees the interrupted → running status writes.
 */
function fakeApi(
  stored: { preset: PermissionPresetKey } | undefined,
  statuses: string[] = [],
): ToolExecutionApi {
  const draft: Record<string, unknown> = {};
  const api = {
    conversationId: SESSION_ID,
    callId: "call-1",
    snapshot: async () => stored,
    commit: async (change: (tx: unknown) => unknown) => {
      const value = await change({ doc: async () => draft });
      if (typeof draft["status"] === "string") statuses.push(draft["status"]);
      return value;
    },
  };
  return api as unknown as ToolExecutionApi;
}

const CONTEXT = {} as never;

const waitForDecision: WaitForDecision = <T>(pending: Promise<T>) => pending;

async function waitFor<T>(read: () => T | undefined): Promise<T> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const value = read();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("waiting for the approval request timed out");
}

test("a session with no document uses the live default: ask parks for approval, then runs", async () => {
  const calls: Calls = [];
  const statuses: string[] = [];
  const decisions = new Decisions();
  const gate = withPermissionGate(writeTool(calls), decisions, waitForDecision, () => "ask");
  const pending = gate.execute(
    { path: "a.txt", content: "hi" },
    fakeApi(undefined, statuses),
    CONTEXT,
  );

  const request = await waitFor(() => decisions.pendingApproval(String(SESSION_ID)));
  assert.equal(request.toolName, "write");
  assert.match(request.summary, /Write a\.txt/);
  // The call is parked as interrupted while the reader decides.
  assert.deepEqual(statuses, ["interrupted"]);

  decisions.resolveApproval(request.id, true);
  const result = await pending;
  assert.equal(result.isError, undefined);
  assert.deepEqual(calls, [{ path: "a.txt", content: "hi" }]);
  // The granted result carries the park: the gate that held it and for how long.
  const facts = result.details as { approvalGate?: string; waitedForApprovalMs?: number };
  assert.equal(facts.approvalGate, "permission");
  assert.equal(typeof facts.waitedForApprovalMs, "number");
  assert.deepEqual(statuses, ["interrupted", "running"]);
});

test("no default getter keeps the absent-document behavior: auto runs with no wait", async () => {
  const calls: Calls = [];
  const statuses: string[] = [];
  const decisions = new Decisions();
  const gate = withPermissionGate(writeTool(calls), decisions, waitForDecision);

  const result = await gate.execute(
    { path: "b.txt", content: "hi" },
    fakeApi(undefined, statuses),
    CONTEXT,
  );
  assert.equal(result.isError, undefined);
  assert.deepEqual(calls, [{ path: "b.txt", content: "hi" }]);
  assert.equal(decisions.pendingApproval(String(SESSION_ID)), undefined);
  assert.deepEqual(statuses, []);
});

test("the default getter is read on every call, not captured at wrap time", async () => {
  const calls: Calls = [];
  const decisions = new Decisions();
  let preset: PermissionPresetKey = "auto";
  const gate = withPermissionGate(writeTool(calls), decisions, waitForDecision, () => preset);
  preset = "ask";
  const pending = gate.execute({ path: "c.txt", content: "hi" }, fakeApi(undefined), CONTEXT);
  const request = await waitFor(() => decisions.pendingApproval(String(SESSION_ID)));
  // Deny it: the live default really did turn this call into an approval request.
  decisions.resolveApproval(request.id, false);
  const result = await pending;
  assert.equal(result.isError, true);
  const details = result.details as {
    code?: string;
    approvalGate?: string;
    waitedForApprovalMs?: number;
  };
  assert.equal(details.code, "approval_denied");
  // A refusal names the gate that parked it, not only the reader's words.
  assert.equal(details.approvalGate, "permission");
  assert.equal(typeof details.waitedForApprovalMs, "number");
  const text = (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
  assert.match(text, /permission gate/);
  assert.deepEqual(calls, []);
});

test("an ask gate on a subagent session refuses with the fixed-scope reason instead of waiting", async () => {
  const calls: Calls = [];
  const decisions = new Decisions();
  const seen: string[] = [];
  const gate = withPermissionGate(
    writeTool(calls),
    decisions,
    waitForDecision,
    () => "ask",
    (conversationId) => {
      seen.push(conversationId);
      return conversationId === String(SESSION_ID);
    },
  );

  const result = await gate.execute(
    { path: "child.txt", content: "hi" },
    fakeApi({ preset: "ask" }),
    CONTEXT,
  );

  // The predicate receives the conversation id as the string the manager and host use.
  assert.deepEqual(seen, [String(SESSION_ID)]);
  assert.equal(result.isError, true);
  assert.equal((result.details as { code?: string }).code, PERMISSION_REFUSAL_CODE);
  assert.equal(
    ((result.details as { error?: string } | undefined) ?? {}).error,
    `Cannot write: ${SUBAGENT_APPROVAL_FIXED}`,
  );
  // No wait was added and the tool never ran.
  assert.equal(decisions.pendingApproval(String(SESSION_ID)), undefined);
  assert.deepEqual(calls, []);
});

test("the same ask parks normally when the predicate says the session is not a subagent", async () => {
  const calls: Calls = [];
  const decisions = new Decisions();
  const gate = withPermissionGate(
    writeTool(calls),
    decisions,
    waitForDecision,
    () => "ask",
    () => false,
  );

  const pending = gate.execute(
    { path: "top.txt", content: "hi" },
    fakeApi({ preset: "ask" }),
    CONTEXT,
  );
  const request = await waitFor(() => decisions.pendingApproval(String(SESSION_ID)));
  decisions.resolveApproval(request.id, true);
  const result = await pending;

  assert.equal(result.isError, undefined);
  assert.deepEqual(calls, [{ path: "top.txt", content: "hi" }]);
});

test("auto and read-only decide before the subagent predicate is consulted", async () => {
  let consulted = 0;
  const count = () => {
    consulted += 1;
    return true;
  };

  const autoCalls: Calls = [];
  const auto = withPermissionGate(
    writeTool(autoCalls),
    new Decisions(),
    waitForDecision,
    () => "auto",
    count,
  );
  const ran = await auto.execute({ path: "a.txt", content: "hi" }, fakeApi(undefined), CONTEXT);
  assert.equal(ran.isError, undefined);
  assert.deepEqual(autoCalls, [{ path: "a.txt", content: "hi" }]);

  const readOnly = withPermissionGate(
    writeTool(),
    new Decisions(),
    waitForDecision,
    () => "read-only",
    count,
  );
  const refused = await readOnly.execute(
    { path: "b.txt", content: "hi" },
    fakeApi(undefined),
    CONTEXT,
  );
  assert.match(
    ((refused.details as { error?: string } | undefined) ?? {}).error ?? "",
    /Cannot write: this session is read-only/,
  );
  assert.equal(consulted, 0);
});

test("a failed document read uses the shared default without executing a refused tool", async () => {
  const calls: Calls = [];
  const api = fakeApi(undefined);
  api.snapshot = async () => {
    throw new Error("document unavailable");
  };
  const gate = withPermissionGate(
    writeTool(calls),
    new Decisions(),
    waitForDecision,
    () => "read-only",
  );
  const result = await gate.execute({}, api, CONTEXT);
  assert.equal(result.isError, true);
  assert.deepEqual(calls, []);
});

test("a stored session document wins over the host default", async () => {
  const calls: Calls = [];
  const decisions = new Decisions();
  const gate = withPermissionGate(writeTool(calls), decisions, waitForDecision, () => "ask");
  const result = await gate.execute(
    { path: "d.txt", content: "no" },
    fakeApi({ preset: "read-only" }),
    CONTEXT,
  );
  assert.equal(result.isError, true);
  assert.match(
    ((result.details as { error?: string } | undefined) ?? {}).error ?? "",
    /Cannot write: this session is read-only/,
  );
  assert.equal(decisions.pendingApproval(String(SESSION_ID)), undefined);
  assert.deepEqual(calls, []);
});
