import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AgentDoc,
  type AgentState,
  type Conversation,
  type ConversationId,
} from "@earendil-works/pi-durable";
import type { PlanRuntime } from "./definition.js";
import { PlanModeProvider } from "./provider.js";
import { PLAN_MODE_INSTRUCTION, PlanModeDoc, type PlanModeState } from "./state.js";

/**
 * The provider's two jobs without a durable harness: keep the `da.plan-mode` document as
 * the only state (writing it on a toggle and on `end`), and keep the process projection
 * the prompt section reads aligned with it. The fake harness is the smallest surface the
 * provider touches: two `snapshot` reads, one draft commit, and `conversation.configure`.
 */

type ModelTools = NonNullable<AgentState["modelTools"]>;

class FakeHarness {
  readonly plans = new Map<number, PlanModeState>();
  agent: { instructions?: string; modelTools?: ModelTools } = {};
  commits = 0;

  async snapshot(token: unknown, id: number): Promise<unknown> {
    if (token === PlanModeDoc) {
      const stored = this.plans.get(id);
      return stored === undefined ? undefined : { ...stored };
    }
    if (token === AgentDoc) return { ...this.agent };
    throw new Error("fake harness: unexpected document token");
  }

  async commit(
    change: (tx: { doc: (token: unknown, id: number) => Promise<PlanModeState> }) => Promise<void>,
  ): Promise<void> {
    const drafts = new Map<number, PlanModeState>();
    await change({
      doc: async (_token, id) => {
        const draft: PlanModeState = { ...(this.plans.get(id) ?? { enabled: false }) };
        drafts.set(id, draft);
        return draft;
      },
    });
    for (const [id, draft] of drafts) this.plans.set(id, draft);
    this.commits += 1;
  }
}

interface FakeConversation {
  readonly conversation: Conversation;
  readonly configures: Array<{
    readonly instructions?: string | null;
    readonly modelTools?: ModelTools | null;
  }>;
}

function conversationFor(harness: FakeHarness, id: number): FakeConversation {
  const configures: FakeConversation["configures"] = [];
  const conversation = {
    id: id as ConversationId,
    configure: async (change: {
      readonly instructions?: string | null;
      readonly modelTools?: ModelTools | null;
    }) => {
      configures.push(change);
      if (change.instructions !== undefined) {
        if (change.instructions === null) delete harness.agent.instructions;
        else harness.agent.instructions = change.instructions;
      }
      if (change.modelTools !== undefined) {
        if (change.modelTools === null) delete harness.agent.modelTools;
        else harness.agent.modelTools = change.modelTools;
      }
    },
  } as unknown as Conversation;
  return { conversation, configures };
}

function providerOver(harness: FakeHarness): PlanModeProvider {
  const provider = new PlanModeProvider();
  provider.bind(harness as unknown as PlanRuntime);
  return provider;
}

function planToolFilter(name: string): ModelTools {
  return { remove: [name] };
}

test("setMode writes the document and the projection, never an agent instruction", async () => {
  const harness = new FakeHarness();
  const provider = providerOver(harness);
  const { conversation, configures } = conversationFor(harness, 7);
  assert.deepEqual(await provider.view(7 as ConversationId, {} as never), { enabled: false });
  assert.equal(provider.policyMirror.get("7"), false);

  assert.deepEqual(await provider.setMode(conversation, true, {} as never), { enabled: true });
  assert.deepEqual(harness.plans.get(7), { enabled: true });
  assert.equal(harness.commits, 1);
  assert.equal(provider.policyMirror.get("7"), true);
  // The policy is derived from the document: the agent keeps no copy of the text.
  assert.equal(harness.agent.instructions, undefined);
  assert.deepEqual(configures, []);

  assert.deepEqual(await provider.setMode(conversation, false, {} as never), { enabled: false });
  assert.deepEqual(harness.plans.get(7), { enabled: false });
  assert.equal(provider.policyMirror.get("7"), false);
  assert.equal(harness.commits, 2);
});

test("end writes the mode off and clears the projection, and is a no-op when already off", async () => {
  const harness = new FakeHarness();
  const provider = providerOver(harness);
  const { conversation } = conversationFor(harness, 3);
  await provider.setMode(conversation, true, {} as never);
  provider.policyMirror.set("other", true);

  await provider.end(3 as ConversationId, {} as never);
  assert.deepEqual(harness.plans.get(3), { enabled: false });
  assert.equal(provider.policyMirror.get("3"), false);
  // Only the mode's own session is touched.
  assert.equal(provider.policyMirror.get("other"), true);
  const commits = harness.commits;

  await provider.end(3 as ConversationId, {} as never);
  assert.equal(harness.commits, commits);
  assert.equal(provider.policyMirror.get("3"), false);
});

test("reconcile primes the projection from the document without writing", async () => {
  const harness = new FakeHarness();
  const provider = providerOver(harness);
  const { conversation, configures } = conversationFor(harness, 11);
  harness.plans.set(11, { enabled: true });

  assert.equal(await provider.reconcile(conversation, {} as never), "aligned");
  assert.equal(provider.policyMirror.get("11"), true);
  assert.equal(harness.commits, 0);
  assert.deepEqual(configures, []);
});

test("reconcile clears the retired instruction text, and only that text", async () => {
  const harness = new FakeHarness();
  const provider = providerOver(harness);
  const { conversation, configures } = conversationFor(harness, 5);
  // The residue an older host stored while plan mode was on.
  harness.agent.instructions = PLAN_MODE_INSTRUCTION;
  assert.equal(await provider.reconcile(conversation, {} as never), "cleaned");
  assert.equal(harness.agent.instructions, undefined);
  assert.deepEqual(configures, [{ instructions: null }]);

  // Another writer's instruction is not this package's to clear.
  harness.agent.instructions = "another writer's text";
  assert.equal(await provider.reconcile(conversation, {} as never), "aligned");
  assert.equal(harness.agent.instructions, "another writer's text");
  assert.equal(configures.length, 1);
});

test("reconcile clears a stale plan-tool offer filter and keeps a foreign one", async () => {
  const harness = new FakeHarness();
  const provider = providerOver(harness);
  const { conversation, configures } = conversationFor(harness, 9);
  // The retired name and the current one are both this package's own residue.
  for (const name of ["propose_plan", "exit_plan_mode"]) {
    harness.agent.modelTools = planToolFilter(name);
    assert.equal(await provider.reconcile(conversation, {} as never), "cleaned", name);
    assert.equal(harness.agent.modelTools, undefined);
    assert.deepEqual(configures.at(-1), { modelTools: null });
  }
  // A filter naming another tool is foreign and is not this reconcile's to change.
  const foreign = planToolFilter("someone_elses_tool");
  harness.agent.modelTools = foreign;
  assert.equal(await provider.reconcile(conversation, {} as never), "aligned");
  assert.deepEqual(harness.agent.modelTools, foreign);
  assert.equal(configures.length, 2);
});

test("the projection is per session, so one session's mode never leaks into another", async () => {
  const harness = new FakeHarness();
  const provider = providerOver(harness);
  const first = conversationFor(harness, 1).conversation;
  const second = conversationFor(harness, 2).conversation;
  await provider.setMode(first, true, {} as never);
  assert.equal(provider.policyMirror.get("1"), true);
  assert.equal(provider.policyMirror.get("2"), false);
  await provider.reconcile(second, {} as never);
  assert.equal(provider.policyMirror.get("1"), true);
  assert.equal(provider.policyMirror.get("2"), false);
});
