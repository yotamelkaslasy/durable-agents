import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { SessionView } from "@durable-agents/contracts";
import { PLAN_MODE_INSTRUCTION } from "@durable-agents/host-plan";
import type { Host } from "./host-contract.js";
import { openTestHost } from "./testing/test-host.js";
import { scripted, toolTurn, waitUntil } from "./tools/test-harness.js";

/**
 * Plan mode end to end: the host owns the mode document, and the model-facing policy is
 * the `plan-policy` prompt section derived from it — never a stored agent instruction.
 * Nothing is held back; the reviewed exit is the product lever — approving
 * `exit_plan_mode` turns the mode off, and a denial keeps it on. The mock provider
 * scripts the tool calls, so the tests run the real tool, the real review and the real
 * request path.
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix = "da-plan-mode-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function dataDir(): Promise<string> {
  return tempDir("da-plan-mode-data-");
}

/** The plan-policy text a request's committed prompt carried, if it carried one. */
function planPolicyInPrompt(
  view: Pick<SessionView, "requests" | "promptSnapshots">,
): string | undefined {
  const request = view.requests?.at(-1);
  if (request?.promptVersion === undefined) return undefined;
  const prompt = view.promptSnapshots?.[request.promptVersion];
  return prompt?.sections.find((candidate) => candidate.key === "plan-policy")?.text;
}

/** The current presented view of one session (the root has its own `snapshot`). */
async function viewOf(host: Host, id: string): Promise<SessionView> {
  let current: SessionView | undefined;
  const stop = await host.watchSession(id, (view) => {
    current = view;
  });
  stop();
  if (current === undefined) throw new Error(`no view was presented for session ${id}`);
  return current;
}

test("plan mode guides but holds nothing back, and the mode is in the view and the prompt", async () => {
  const data = await dataDir();
  const workspace = await tempDir();
  const host = await openTestHost({
    dataDir: data,
    workspace,
    reply: scripted([
      toolTurn("read", { path: "guided.txt" }, "guided-read"),
      toolTurn("write", { path: "guided.txt", content: "written while planning" }, "guided-write"),
      "done",
    ]),
  });
  try {
    assert.deepEqual(await host.planMode(host.rootSessionId), { enabled: false });
    assert.deepEqual(await host.setPlanMode(host.rootSessionId, true), { enabled: true });
    assert.deepEqual((await host.snapshot()).planMode, { enabled: true });

    await host.submit("write while planning", "guided-1");
    // Guidance, not enforcement: the write ran.
    assert.equal(await readFile(join(workspace, "guided.txt"), "utf8"), "written while planning");
    const view = await host.snapshot();
    const writeRow = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "write");
    assert.ok(writeRow !== undefined);
    assert.equal(writeRow.rowState, "ok");
    assert.notEqual((writeRow.details as { code?: string } | undefined)?.code, "PLAN_MODE_HELD");
    // The model read the policy as the request's own `plan-policy` section.
    assert.equal(planPolicyInPrompt(view), PLAN_MODE_INSTRUCTION);
  } finally {
    await host.close();
  }
});

test("the mode and its policy survive a reopen", async () => {
  const data = await dataDir();
  const first = await openTestHost({
    dataDir: data,
    reply: scripted(["done"]),
  });
  try {
    await first.setPlanMode(first.rootSessionId, true);
    await first.submit("plan the work", "durable-1");
    assert.equal(planPolicyInPrompt(await first.snapshot()), PLAN_MODE_INSTRUCTION);
  } finally {
    await first.close();
  }
  const reopened = await openTestHost({ dataDir: data, reply: scripted(["done"]) });
  try {
    assert.deepEqual(await reopened.planMode(reopened.rootSessionId), { enabled: true });
    assert.deepEqual((await reopened.snapshot()).planMode, { enabled: true });
    // The open-time reconcile primes the projection before the resumed request; a new
    // request after the reopen shows the section was rendered from the mode document.
    await reopened.submit("plan the work with what you learned", "durable-2");
    const view = await reopened.snapshot();
    assert.equal(planPolicyInPrompt(view), PLAN_MODE_INSTRUCTION);
  } finally {
    await reopened.close();
  }
});

test("an approved exit ends plan mode and the next step implements", async () => {
  const data = await dataDir();
  const workspace = await tempDir();
  const host = await openTestHost({
    dataDir: data,
    workspace,
    reply: scripted([
      toolTurn("exit_plan_mode", { plan: "# Plan\n\nScope: write one file." }, "plan-call"),
      toolTurn("read", { path: "after-approval.txt" }, "read-granted"),
      toolTurn("write", { path: "after-approval.txt", content: "approved" }, "granted-write"),
      "done",
    ]),
  });
  try {
    await host.setPlanMode(host.rootSessionId, true);
    const run = host.submit("plan the work", "exit-1");
    await waitUntil(async () => (await host.snapshot()).planReview?.status === "pending");
    const pending = (await host.snapshot()).planReview;
    assert.ok(pending !== undefined);
    assert.equal((await host.snapshot()).runStatus, "interrupted");
    await host.reviewPlan(host.rootSessionId, pending.id, "approve");
    await run;

    const view = await host.snapshot();
    assert.equal(view.planReview?.status, "approved");
    // The reviewed exit turned the mode off before the implementing step.
    assert.deepEqual(view.planMode, { enabled: false });
    assert.equal(await readFile(join(workspace, "after-approval.txt"), "utf8"), "approved");
    const planRow = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "exit_plan_mode");
    assert.ok(planRow !== undefined);
    const details = planRow.details as { status?: string; grantExpiresAt?: unknown } | undefined;
    assert.equal(details?.status, "approved");
    assert.equal(details?.grantExpiresAt, undefined);
    // The request that implemented the plan carried no plan policy.
    assert.notEqual(planPolicyInPrompt(view), PLAN_MODE_INSTRUCTION);
  } finally {
    await host.close();
  }
});

test("a denied exit stays in plan mode and is a failed call carrying the reader's words", async () => {
  const data = await dataDir();
  const workspace = await tempDir();
  const host = await openTestHost({
    dataDir: data,
    workspace,
    reply: scripted([
      toolTurn("exit_plan_mode", { plan: "# Plan\n\nDo the thing." }, "deny-plan"),
      "done",
    ]),
  });
  try {
    await host.setPlanMode(host.rootSessionId, true);
    const run = host.submit("plan it", "deny-1");
    await waitUntil(async () => (await host.snapshot()).planReview?.status === "pending");
    const pending = (await host.snapshot()).planReview;
    assert.ok(pending !== undefined);
    await host.reviewPlan(host.rootSessionId, pending.id, "deny", "too broad");
    await run;

    const view = await host.snapshot();
    assert.deepEqual(view.planMode, { enabled: true });
    const row = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "exit_plan_mode");
    assert.ok(row !== undefined);
    assert.equal(row.rowState, "error");
    const details = row.details as { status?: string; feedback?: string } | undefined;
    assert.equal(details?.status, "rejected");
    assert.equal(details?.feedback, "too broad");
  } finally {
    await host.close();
  }
});

test("exit_plan_mode fails while plan mode is off and parks nothing", async () => {
  const data = await dataDir();
  const host = await openTestHost({
    dataDir: data,
    reply: scripted([
      toolTurn("exit_plan_mode", { plan: "# Plan\n\nNothing." }, "off-plan"),
      "done",
    ]),
  });
  try {
    await host.submit("not planning", "off-1");
    const view = await host.snapshot();
    assert.notEqual(view.runStatus, "interrupted");
    assert.equal(view.planReview, undefined);
    // The off session's request carries no plan-policy section at all.
    assert.notEqual(planPolicyInPrompt(view), PLAN_MODE_INSTRUCTION);
    const row = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "exit_plan_mode");
    assert.ok(row !== undefined);
    assert.equal(row.rowState, "error");
    assert.equal((row.details as { code?: string } | undefined)?.code, "PLAN_MODE_OFF");
  } finally {
    await host.close();
  }
});

test("a pending review whose wait died with the host resolves as stale on reopen", async () => {
  const data = await dataDir();
  const workspace = await tempDir();
  const host = await openTestHost({
    dataDir: data,
    workspace,
    reply: scripted([toolTurn("exit_plan_mode", { plan: "# Plan\n\nStale." }, "stale-plan")]),
  });
  let pending: { readonly id: string; readonly status: string } | undefined;
  try {
    await host.setPlanMode(host.rootSessionId, true);
    void host.submit("plan it", "stale-1").catch(() => {});
    await waitUntil(async () => (await host.snapshot()).planReview?.status === "pending");
    pending = (await host.snapshot()).planReview;
  } finally {
    await host.close();
  }
  assert.ok(pending !== undefined);

  const reopened = await openTestHost({ dataDir: data, workspace, reply: scripted([]) });
  try {
    const view = await reopened.snapshot();
    assert.equal(view.planReview?.status, "rejected");
    assert.equal(view.planReview?.id, pending.id);
    assert.equal(
      view.planReview?.feedback,
      "The review ended before the reader decided; the plan was not approved.",
    );
  } finally {
    await reopened.close();
  }
});

test("aborting the run resolves its pending review instead of leaving the card up", async () => {
  const data = await dataDir();
  const workspace = await tempDir();
  const host = await openTestHost({
    dataDir: data,
    workspace,
    reply: scripted([toolTurn("exit_plan_mode", { plan: "# Plan\n\nAborted." }, "abort-plan")]),
  });
  try {
    await host.setPlanMode(host.rootSessionId, true);
    const run = host.submit("plan it", "abort-1").catch(() => {});
    await waitUntil(async () => (await host.snapshot()).planReview?.status === "pending");
    await host.abort(host.rootSessionId);
    await run;
    await waitUntil(async () => (await host.snapshot()).planReview?.status === "rejected");
    assert.equal(
      (await host.snapshot()).planReview?.feedback,
      "The review ended before the reader decided; the plan was not approved.",
    );
  } finally {
    await host.close();
  }
});

test("a fork created while plan mode is on reads its own mode document, with no same-process repair", async () => {
  let parentStep = 0;
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir(),
    reply: (prompt: string) => {
      if (prompt.includes("FORK_PLAN_MARKER")) return "child done";
      parentStep += 1;
      if (parentStep === 1) {
        return toolTurn(
          "subagent_fork",
          { description: "planning fork", prompt: "do FORK_PLAN_MARKER please" },
          "plan-fork-1",
        );
      }
      return "parent done";
    },
  });
  let childId: string | undefined;
  try {
    await host.setPlanMode(host.rootSessionId, true);
    await host.submit("plan the delegated review", "plan-fork-submit");
    await waitUntil(
      async () => (await host.listSessions()).some((summary) => summary.origin === "subagent"),
      10_000,
    );
    const child = (await host.listSessions()).find((summary) => summary.origin === "subagent");
    assert.ok(child !== undefined);
    childId = child.id;
    // The fork's own mode document — copied from the parent's current selection — is
    // reset by the child factory, so the child's first request must carry no policy
    // even though the parent's mode is on. No open-time repair stands between them.
    await waitUntil(async () => {
      const view = await viewOf(host, child.id);
      return view.runStatus === "completed" && view.requests !== undefined;
    }, 10_000);
    const forkedView = await viewOf(host, child.id);
    assert.equal(forkedView.planMode?.enabled, false);
    assert.notEqual(planPolicyInPrompt(forkedView), PLAN_MODE_INSTRUCTION);
    assert.equal((await host.snapshot()).planMode?.enabled, true);

    // The same fork session, turned on through its own document in this process, renders
    // the policy on its next request: the projection follows the session's document.
    await host.setPlanMode(child.id, true);
    await host.submitSession(child.id, "continue planning here", "plan-fork-child-2");
    const planningView = await viewOf(host, child.id);
    assert.equal(planningView.planMode?.enabled, true);
    assert.equal(planPolicyInPrompt(planningView), PLAN_MODE_INSTRUCTION);
  } finally {
    // A pending notice or a live child must not keep the host open.
    if (childId !== undefined) await host.abort(childId).catch(() => {});
    await host.close();
  }
});
