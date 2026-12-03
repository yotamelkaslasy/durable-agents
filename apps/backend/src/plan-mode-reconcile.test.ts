import assert from "node:assert/strict";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  AgentDoc,
  defineTool,
  type Conversation,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { Decisions } from "@durable-agents/host-interaction";
import { PLAN_MODE_INSTRUCTION, PlanModeDoc } from "@durable-agents/host-plan";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  type ToolHarness,
} from "./tools/test-harness.js";

/**
 * The plan-mode open pass over a real harness. Plan mode is one document now: the
 * `plan-policy` prompt section is derived from it, so `reconcile` primes the provider's
 * projection and clears the one bounded legacy residue an older host left. It never
 * restores an instruction, because this host never writes one.
 */

after(async () => {
  await cleanupTempDirs();
});

async function conversationOf(host: ToolHarness): Promise<Conversation> {
  const conversation = await host.harness.conversation(host.conversationId, BACKGROUND_CONTEXT);
  assert.ok(conversation !== undefined);
  return conversation;
}

async function agentOf(host: ToolHarness) {
  return host.harness.snapshot(AgentDoc, host.conversationId, BACKGROUND_CONTEXT);
}

async function harness(): Promise<ToolHarness> {
  return openToolHarness({ decisions: new Decisions(), reply: scripted(["done"]) });
}

/** The configure change carries registrations; the snapshot reads their names back. */
function toolRegistration(name: string): ToolRegistration {
  return defineTool({
    name,
    description: name,
    parameters: { type: "object" },
    execute: async () => ({}),
  });
}

test("setMode writes the document only, so there is no instruction half to repair", async () => {
  const host = await harness();
  try {
    const conversation = await conversationOf(host);
    assert.equal((await agentOf(host))?.instructions, undefined);
    await host.plan.setMode(conversation, true, BACKGROUND_CONTEXT);
    // The model text is derived from the document; the agent stores no copy of it.
    assert.equal((await agentOf(host))?.instructions, undefined);
    assert.equal(host.plan.policyMirror.get(String(host.conversationId)), true);
    // The request-time repair existed only for the two-write crash window; it is gone.
    assert.equal("requestExtension" in host.plan, false);
  } finally {
    await host.close?.();
    await cleanupTempDirs();
  }
});

test("reconcile primes the projection from the mode document without writing", async () => {
  const host = await harness();
  try {
    const conversation = await conversationOf(host);
    await host.harness.commit(async (tx) => {
      const draft = await tx.doc(PlanModeDoc, host.conversationId);
      draft.enabled = true;
    }, BACKGROUND_CONTEXT);
    // A fresh provider in another process has no projection entry yet.
    host.plan.policyMirror.set(String(host.conversationId), false);

    assert.equal(await host.plan.reconcile(conversation, BACKGROUND_CONTEXT), "aligned");
    assert.equal(host.plan.policyMirror.get(String(host.conversationId)), true);
    assert.equal((await agentOf(host))?.instructions, undefined);
  } finally {
    await host.close?.();
    await cleanupTempDirs();
  }
});

test("reconcile clears the retired instruction text and leaves another writer's alone", async () => {
  const host = await harness();
  try {
    const conversation = await conversationOf(host);
    // The residue an older host stored while plan mode was on.
    await conversation.configure({ instructions: PLAN_MODE_INSTRUCTION }, BACKGROUND_CONTEXT);
    assert.equal(await host.plan.reconcile(conversation, BACKGROUND_CONTEXT), "cleaned");
    assert.equal((await agentOf(host))?.instructions, undefined);

    await conversation.configure({ instructions: "another writer's text" }, BACKGROUND_CONTEXT);
    assert.equal(await host.plan.reconcile(conversation, BACKGROUND_CONTEXT), "aligned");
    assert.equal((await agentOf(host))?.instructions, "another writer's text");
  } finally {
    await host.close?.();
    await cleanupTempDirs();
  }
});

test("reconcile clears the stale plan-tool offer filter and keeps a foreign one", async () => {
  const host = await harness();
  try {
    const conversation = await conversationOf(host);
    // The retired name and the current one are both this package's own residue.
    for (const name of ["propose_plan", "exit_plan_mode"]) {
      await conversation.configure(
        { instructions: null, modelTools: { remove: [toolRegistration(name)] } },
        BACKGROUND_CONTEXT,
      );
      assert.equal(await host.plan.reconcile(conversation, BACKGROUND_CONTEXT), "cleaned");
      assert.equal((await agentOf(host))?.modelTools, undefined, name);
    }
    // A filter naming another tool is foreign and is not this reconcile's to change.
    await conversation.configure(
      { instructions: null, modelTools: { remove: [toolRegistration("someone_elses_tool")] } },
      BACKGROUND_CONTEXT,
    );
    assert.equal(await host.plan.reconcile(conversation, BACKGROUND_CONTEXT), "aligned");
    assert.deepEqual((await agentOf(host))?.modelTools, { remove: ["someone_elses_tool"] });
  } finally {
    await host.close?.();
    await cleanupTempDirs();
  }
});
