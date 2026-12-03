import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Decisions } from "@durable-agents/host-interaction";
import { PermissionDoc, PlanReviewDoc } from "@durable-agents/host-tools";
import {
  cleanupTempDirs,
  detailsOf,
  openToolHarness,
  scripted,
  textOf,
  toolTurn,
  waitUntil,
} from "./test-harness.js";

/**
 * The waiting-decision tools, exercised through a real harness and the host's own
 * broker: a test resolves the wait the way `session.approve`/`session.answerQuestion`
 * does, and the run continues to its next model request.
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  await cleanupTempDirs();
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "da-interrupts-"));
  dirs.push(dir);
  return dir;
}

test("ask_user_question parks the run and returns the selected labels", async () => {
  const decisions = new Decisions();
  const host = await openToolHarness({
    decisions,
    reply: scripted([
      toolTurn(
        "ask_user_question",
        {
          questions: [
            {
              id: "mode",
              question: "Which mode should I use?",
              detail: "Fast skips the review pass; Careful runs it before the answer.",
              options: [{ label: "Fast" }, { label: "Careful" }],
            },
          ],
        },
        "call-ask",
      ),
    ]),
  });
  try {
    const run = host.run("ask me", "ask-1");
    await waitUntil(() => decisions.pendingQuestion(String(host.conversationId)) !== undefined);
    const question = decisions.pendingQuestion(String(host.conversationId));
    assert.ok(question !== undefined);
    assert.equal(question.prompt, "Which mode should I use?");
    assert.deepEqual(
      question.options.map((option) => option.label),
      ["Fast", "Careful"],
    );
    assert.equal(question.multiple, false);
    assert.equal(question.index, 1);
    assert.equal(question.total, 1);
    // The supporting text rides the pending view and is not part of an option label.
    assert.equal(question.detail, "Fast skips the review pass; Careful runs it before the answer.");
    assert.deepEqual(
      question.options.map((option) => option.label),
      ["Fast", "Careful"],
    );
    const answered = decisions.answerQuestion(question.id, {
      optionIds: [question.options[0]?.id ?? ""],
    });
    assert.equal(answered, true);
    await run;

    const [result] = await host.toolResults();
    assert.ok(result !== undefined);
    assert.equal(result.isError, false);
    assert.deepEqual(detailsOf(result), { answers: [{ id: "mode", selected: ["Fast"] }] });
    assert.equal(textOf(result), JSON.stringify({ answers: [{ id: "mode", selected: ["Fast"] }] }));
  } finally {
    await host.close();
  }
});

test("skipping a question answers it with no selection and an error the model sees", async () => {
  const decisions = new Decisions();
  const host = await openToolHarness({
    decisions,
    reply: scripted([
      toolTurn(
        "ask_user_question",
        {
          questions: [
            { id: "mode", question: "Which?", options: [{ label: "A" }, { label: "B" }] },
            { id: "size", question: "How big?", options: [{ label: "S" }, { label: "L" }] },
          ],
        },
        "call-skip",
      ),
    ]),
  });
  try {
    const run = host.run("ask", "ask-skip");
    await waitUntil(() => decisions.pendingQuestion(String(host.conversationId)) !== undefined);
    const question = decisions.pendingQuestion(String(host.conversationId));
    assert.ok(question !== undefined);
    assert.equal(question.index, 1);
    assert.equal(question.total, 2);
    // A question without supporting text carries no field, not an empty one.
    assert.equal(question.detail, undefined);
    decisions.answerQuestion(question.id, { optionIds: [] });
    await run;
    const [result] = await host.toolResults();
    assert.ok(result !== undefined);
    assert.equal(result.isError, true);
    assert.deepEqual(detailsOf(result), {
      answers: [
        { id: "mode", selected: [] },
        { id: "size", selected: [] },
      ],
      error: "The reader did not answer the question.",
    });
  } finally {
    await host.close();
  }
});

test("a malformed ask is refused as ordinary tool input before anything is asked", async () => {
  const decisions = new Decisions();
  const host = await openToolHarness({
    decisions,
    reply: scripted([
      toolTurn(
        "ask_user_question",
        {
          questions: [
            { id: "mode", question: "Which?", options: [{ label: "A" }, { label: "B" }] },
            { id: "mode", question: "Again?", options: [{ label: "C" }, { label: "D" }] },
          ],
        },
        "call-bad",
      ),
    ]),
  });
  try {
    await host.run("ask badly", "ask-bad");
    const [result] = await host.toolResults();
    assert.ok(result !== undefined);
    assert.equal(result.isError, true);
    assert.equal(textOf(result).includes("invalid ask_user_question input"), true);
    assert.equal(decisions.pendingQuestion(String(host.conversationId)), undefined);
  } finally {
    await host.close();
  }
});

test("exit_plan_mode records a durable pending review and ends plan mode on approval", async () => {
  const decisions = new Decisions();
  const host = await openToolHarness({
    decisions,
    reply: scripted([
      toolTurn("exit_plan_mode", { plan: "# Plan\n\nScope: only the store." }, "call-plan"),
    ]),
  });
  try {
    const conversation = await host.harness.conversation(host.conversationId, BACKGROUND_CONTEXT);
    assert.ok(conversation !== undefined);
    await host.plan.setMode(conversation, true, BACKGROUND_CONTEXT);
    const run = host.run("plan it", "plan-1");
    await waitUntil(async () => {
      const stored = await host.harness.snapshot(
        PlanReviewDoc,
        host.conversationId,
        BACKGROUND_CONTEXT,
      );
      return stored?.status === "pending";
    });
    const stored = await host.harness.snapshot(
      PlanReviewDoc,
      host.conversationId,
      BACKGROUND_CONTEXT,
    );
    assert.ok(stored !== undefined);
    assert.equal(stored.markdown, "# Plan\n\nScope: only the store.");
    assert.equal(decisions.resolvePlan(stored.id, "approve"), true);
    await run;

    const decided = await host.harness.snapshot(
      PlanReviewDoc,
      host.conversationId,
      BACKGROUND_CONTEXT,
    );
    assert.equal(decided?.status, "approved");
    const [result] = await host.toolResults();
    assert.ok(result !== undefined);
    assert.equal(result.isError, false);
    assert.equal(textOf(result).includes("approved the plan"), true);
    // The reviewed exit turned plan mode off; the decision value carries no grant.
    assert.deepEqual(await host.plan.view(host.conversationId, BACKGROUND_CONTEXT), {
      enabled: false,
    });
    assert.deepEqual(detailsOf(result), { id: stored.id, status: "approved" });
  } finally {
    await host.close();
  }
});

test("a denied plan is a failed call, keeps the reader's words and stays in plan mode", async () => {
  const decisions = new Decisions();
  const host = await openToolHarness({
    decisions,
    reply: scripted([
      toolTurn("exit_plan_mode", { plan: "# Plan\n\nDo the thing." }, "call-plan-deny"),
    ]),
  });
  try {
    const conversation = await host.harness.conversation(host.conversationId, BACKGROUND_CONTEXT);
    assert.ok(conversation !== undefined);
    await host.plan.setMode(conversation, true, BACKGROUND_CONTEXT);
    const run = host.run("plan it", "plan-deny");
    await waitUntil(async () => {
      const stored = await host.harness.snapshot(
        PlanReviewDoc,
        host.conversationId,
        BACKGROUND_CONTEXT,
      );
      return stored?.status === "pending";
    });
    const stored = await host.harness.snapshot(
      PlanReviewDoc,
      host.conversationId,
      BACKGROUND_CONTEXT,
    );
    assert.ok(stored !== undefined);
    decisions.resolvePlan(stored.id, "deny", "too broad");
    await run;
    const decided = await host.harness.snapshot(
      PlanReviewDoc,
      host.conversationId,
      BACKGROUND_CONTEXT,
    );
    assert.equal(decided?.status, "rejected");
    assert.equal(decided?.feedback, "too broad");
    const [result] = await host.toolResults();
    assert.ok(result !== undefined);
    // The model reads the denial as a failure, with the reader's words in the result.
    assert.equal(result.isError, true);
    assert.equal(textOf(result).includes("too broad"), true);
    const details = detailsOf(result) as { status?: string; feedback?: string };
    assert.equal(details.status, "rejected");
    assert.equal(details.feedback, "too broad");
    // A denial is not an exit.
    assert.deepEqual(await host.plan.view(host.conversationId, BACKGROUND_CONTEXT), {
      enabled: true,
    });
  } finally {
    await host.close();
  }
});

test("the permission gate refuses and approves the mutating tools", async () => {
  const workspace = await tempDir();
  const decisions = new Decisions();
  const host = await openToolHarness({
    workspace,
    decisions,
    reply: scripted([
      // The observation the file gate requires before the write-class call lands.
      toolTurn("read", { path: "a.txt" }, "read-a"),
      toolTurn("write", { path: "a.txt", content: "hello" }, "call-write"),
    ]),
  });
  try {
    // Default auto: the write runs with no wait.
    await host.run("write it", "perm-auto");
    assert.equal(await readFile(join(workspace, "a.txt"), "utf8"), "hello");
    const autoResult = (await host.toolResults()).at(-1);
    assert.equal(autoResult?.isError, false);
    assert.equal(decisions.pendingApproval(String(host.conversationId)), undefined);
  } finally {
    await host.close();
  }

  // Read-only refuses the same call with the host's own words and writes nothing.
  await writeFile(join(workspace, "b.txt"), "", "utf8");
  const readOnly = await openToolHarness({
    workspace,
    decisions,
    reply: scripted([toolTurn("write", { path: "c.txt", content: "no" }, "call-refused")]),
  });
  try {
    await readOnly.harness.commit(async (tx) => {
      const draft = await tx.doc(PermissionDoc, readOnly.conversationId);
      draft.preset = "read-only";
    }, BACKGROUND_CONTEXT);
    await readOnly.run("write it", "perm-read-only");
    const [result] = await readOnly.toolResults();
    assert.ok(result !== undefined);
    assert.equal(result.isError, true);
    assert.equal(textOf(result), "Cannot write: this session is read-only");
    await assert.rejects(() => readFile(join(workspace, "c.txt"), "utf8"));
  } finally {
    await readOnly.close();
  }
});

test("ask waits for the reader's decision and then runs or denies the call", async () => {
  const workspace = await tempDir();
  const decisions = new Decisions();
  const host = await openToolHarness({
    workspace,
    decisions,
    reply: scripted([
      // Observe first: the approval parks before the file gate runs, so the write
      // only reaches that gate after the reader approves it.
      toolTurn("read", { path: "approved.txt" }, "read-approve"),
      toolTurn("write", { path: "approved.txt", content: "yes" }, "call-approve"),
    ]),
  });
  const setAsk = async (target: typeof host) => {
    await target.harness.commit(async (tx) => {
      const draft = await tx.doc(PermissionDoc, target.conversationId);
      draft.preset = "ask";
    }, BACKGROUND_CONTEXT);
  };
  try {
    await setAsk(host);
    const run = host.run("write it", "perm-ask");
    await waitUntil(() => decisions.pendingApproval(String(host.conversationId)) !== undefined);
    const approval = decisions.pendingApproval(String(host.conversationId));
    assert.ok(approval !== undefined);
    assert.equal(approval.toolName, "write");
    assert.equal(approval.summary, "Write approved.txt");
    assert.equal(decisions.resolveApproval(approval.id, true), true);
    await run;
    assert.equal(await readFile(join(workspace, "approved.txt"), "utf8"), "yes");
  } finally {
    await host.close();
  }

  // A denial leaves the file unwritten and returns the reader's words to the model.
  const denial = await openToolHarness({
    workspace,
    decisions,
    reply: scripted([
      toolTurn("read", { path: "denied.txt" }, "read-deny"),
      toolTurn("write", { path: "denied.txt", content: "no" }, "call-deny"),
    ]),
  });
  try {
    await setAsk(denial);
    const run = denial.run("write it", "perm-deny");
    await waitUntil(() => decisions.pendingApproval(String(denial.conversationId)) !== undefined);
    const approval = decisions.pendingApproval(String(denial.conversationId));
    assert.ok(approval !== undefined);
    assert.equal(decisions.resolveApproval(approval.id, false, "not that file"), true);
    await run;
    const result = (await denial.toolResults()).at(-1);
    assert.ok(result !== undefined);
    assert.equal(result.isError, true);
    assert.equal(textOf(result).includes("not that file"), true);
    await assert.rejects(() => readFile(join(workspace, "denied.txt"), "utf8"));
  } finally {
    await denial.close();
  }
});

test("an old da.permission document with an unknown field is read tolerantly", async () => {
  const workspace = await tempDir();
  const decisions = new Decisions();
  const host = await openToolHarness({
    workspace,
    decisions,
    reply: scripted([
      toolTurn("bash", { command: "echo hi", description: "say hi" }, "call-old-doc"),
    ]),
  });
  try {
    await host.harness.commit(async (tx) => {
      const draft = await tx.doc(PermissionDoc, host.conversationId);
      draft.preset = "read-only";
      // An older host may have written fields this version no longer models — the
      // removed per-session switch was one such field. The latest-only document is read
      // without a migration, so an unknown field must not change the enforcement.
      (draft as unknown as Record<string, unknown>)["legacyUnknownField"] = false;
    }, BACKGROUND_CONTEXT);

    // The store kept the stale field: the tolerance is the reader's, not a dropped write.
    const stored = await host.harness.snapshot(
      PermissionDoc,
      host.conversationId,
      BACKGROUND_CONTEXT,
    );
    assert.equal(
      (stored as unknown as Record<string, unknown> | undefined)?.["legacyUnknownField"],
      false,
    );

    await host.run("run it", "old-shell-permission");
    const [result] = await host.toolResults();
    assert.ok(result !== undefined);
    assert.equal(result.isError, true);
    // The preset still decides the refusal; the removed switch is not consulted.
    assert.equal(textOf(result), "Cannot bash: this session is read-only");
  } finally {
    await host.close();
  }
});
