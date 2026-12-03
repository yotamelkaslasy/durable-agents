import assert from "node:assert/strict";
import { test } from "node:test";
import type { ThinkingLevel } from "@durable-agents/contracts";
import type {
  AgentChange,
  AgentState,
  Conversation,
  ConversationId,
} from "@earendil-works/pi-durable";
import type { SessionContext, SessionIdentity, SessionRuntime } from "./definition.js";
import { forkSession } from "./fork.js";

const parentConversation = 1 as ConversationId;

/** The facts a branch inherits from its source; the level is optional to model the fallback. */
interface SourceAgent {
  readonly model?: { readonly provider: string; readonly modelId: string } | undefined;
  readonly thinkingLevel?: ThinkingLevel | undefined;
  readonly cwd?: string | undefined;
  readonly tools?: AgentState["tools"];
  readonly modelTools?: AgentState["modelTools"];
}

/** The agent change `forkSession` hands the harness for one scripted source agent. */
async function forkChange(source: SourceAgent): Promise<AgentChange> {
  let change: AgentChange | undefined;
  const parent = {
    id: parentConversation,
    async agent() {
      return source;
    },
    async entries() {
      return { items: [{ id: 9 }] };
    },
    async fork(_at: number, options: { readonly agent?: AgentChange }) {
      change = options.agent;
      return { id: 2 };
    },
  } as unknown as Conversation;
  const runtime = {
    async conversation() {
      return parent;
    },
    async snapshot() {
      return source;
    },
    async commit(
      write: (tx: { doc: (doc: unknown) => Promise<Record<string, unknown>> }) => unknown,
    ) {
      return write({ doc: async () => ({}) });
    },
  } as unknown as SessionRuntime;
  const identity = {
    sessionIdFor: () => "child-session",
    facts: () => [
      {
        sessionId: "parent-session",
        conversationId: String(parentConversation),
        createdAt: 0,
      },
    ],
    refusals: () => [],
  } as unknown as SessionIdentity;

  await forkSession(runtime, {} as SessionContext, identity, "parent-session", undefined);
  assert.ok(change !== undefined, "the fork recorded an agent change");
  return change;
}

test("a fork of a model-backed source records the resolved model and level", async () => {
  assert.deepEqual(
    await forkChange({
      model: { provider: "mock", modelId: "mock-1" },
      thinkingLevel: "high",
    }),
    {
      model: { provider: "mock", modelId: "mock-1" },
      thinkingLevel: "high",
    },
  );
});

test("a fork of a source with no model still records the resolved level", async () => {
  assert.deepEqual(await forkChange({ thinkingLevel: "medium" }), { thinkingLevel: "medium" });
});

test("a fork of a source with no resolved level records the host default", async () => {
  assert.deepEqual(await forkChange({}), { thinkingLevel: "off" });
});

for (const model of [undefined, { provider: "mock", modelId: "mock-1" }]) {
  test(`an ordinary fork preserves copied filters while selecting cwd and level (${model === undefined ? "no model" : "model"})`, async () => {
    for (const tools of [["read"], { remove: ["bash"] }, []]) {
      for (const modelTools of [["read"], { remove: ["write"], add: ["read"] }, []]) {
        const change = await forkChange({
          model,
          cwd: "/ws",
          thinkingLevel: "high",
          tools,
          modelTools,
        });
        assert.equal(change.cwd, "/ws");
        assert.equal(change.thinkingLevel, "high");
        assert.equal(Object.hasOwn(change, "tools"), false);
        assert.equal(Object.hasOwn(change, "modelTools"), false);
        // Pi copies the selected seed before applying this host change; neither field
        // is replaced or upgraded here. Runtime copying is covered by the host suite.
        const copied = { tools, modelTools, ...change };
        assert.deepEqual(copied.tools, tools);
        assert.deepEqual(copied.modelTools, modelTools);
      }
    }
  });
}
