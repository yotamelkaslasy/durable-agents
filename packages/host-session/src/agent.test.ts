import assert from "node:assert/strict";
import { test } from "node:test";
import { defineTool, type AgentState } from "@earendil-works/pi-durable";
import { newSessionAgent, toolNamesAllowedBy } from "./agent.js";

function tool(name: string) {
  return defineTool({
    name,
    description: name,
    parameters: { type: "object" },
    execute: async () => ({}),
  });
}

test("a new session agent carries the model, the optional cwd and the default level", () => {
  const agent = newSessionAgent({ providerId: "mock", modelId: "mock-1", cwd: "/ws" });
  assert.deepEqual(agent, {
    model: { provider: "mock", modelId: "mock-1" },
    cwd: "/ws",
    thinkingLevel: "off",
  });
});

test("a null level leaves the key out so a copied level survives", () => {
  const agent = newSessionAgent({ providerId: "mock", modelId: "mock-1", thinkingLevel: null });
  assert.deepEqual(agent, { model: { provider: "mock", modelId: "mock-1" } });
  assert.equal(Object.hasOwn(agent, "thinkingLevel"), false);
});

test("a given level is recorded instead of the default", () => {
  const agent = newSessionAgent({ providerId: "mock", modelId: "mock-1", thinkingLevel: "high" });
  assert.deepEqual(agent, {
    model: { provider: "mock", modelId: "mock-1" },
    thinkingLevel: "high",
  });
});

test("optional instructions are stored in the agent change without changing the default", () => {
  const agent = newSessionAgent({
    providerId: "mock",
    modelId: "mock-1",
    instructions: "Review without changing the files.",
  });
  assert.deepEqual(agent, {
    model: { provider: "mock", modelId: "mock-1" },
    instructions: "Review without changing the files.",
    thinkingLevel: "off",
  });
  assert.equal(
    Object.hasOwn(newSessionAgent({ providerId: "mock", modelId: "mock-1" }), "instructions"),
    false,
  );
});

test("omitting removals leaves both copied filters untouched", () => {
  const agent = newSessionAgent({ providerId: "mock", modelId: "mock-1" });
  assert.equal(Object.hasOwn(agent, "tools"), false);
  assert.equal(Object.hasOwn(agent, "modelTools"), false);
});

test("explicit empty removals replace copied composition state without touching offers", () => {
  const agent = newSessionAgent({ providerId: "mock", modelId: "mock-1", removeTools: [] });
  assert.deepEqual(agent.tools, { remove: [] });
  assert.equal(Object.hasOwn(agent, "modelTools"), false);
});

test("a nonempty removal list writes composition only", () => {
  const ask = tool("ask_user_question");
  const agent = newSessionAgent({ providerId: "mock", modelId: "mock-1", removeTools: [ask] });
  assert.deepEqual(agent.tools, { remove: [ask] });
  assert.equal(Object.hasOwn(agent, "modelTools"), false);
});

test("the removed child tools share one deduped composition filter", () => {
  const ask = tool("ask_user_question");
  const goal = tool("get_goal");
  const agent = newSessionAgent({
    providerId: "mock",
    modelId: "mock-1",
    removeTools: [ask, ask, goal],
  });
  assert.deepEqual(agent.tools, { remove: [ask, goal] });
  assert.equal(Object.hasOwn(agent, "modelTools"), false);
});

for (const field of ["tools", "modelTools"] as const) {
  test(`${field} name constraints normalize absent, array, removal and stale names`, () => {
    const cases: readonly {
      readonly filter: AgentState[typeof field];
      readonly allowed: string[];
    }[] = [
      { filter: undefined, allowed: ["bash", "read"] },
      { filter: ["read", "bash", "stale"], allowed: ["bash", "read"] },
      { filter: ["stale"], allowed: [] },
      { filter: [], allowed: [] },
      { filter: { remove: ["bash", "stale"] }, allowed: ["read"] },
      { filter: { remove: [] }, allowed: ["bash", "read"] },
    ];
    for (const { filter, allowed } of cases) {
      assert.deepEqual([...toolNamesAllowedBy(filter, ["read", "bash"])].sort(), allowed);
    }
  });
}

test("direct-offer additions neither override removals nor grant uncomposed tools", () => {
  const filter: AgentState["modelTools"] = { add: ["bash", "stale"], remove: ["bash"] };
  assert.deepEqual([...toolNamesAllowedBy(filter, ["read", "bash"])], ["read"]);
});
