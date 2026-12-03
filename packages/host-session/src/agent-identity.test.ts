import assert from "node:assert/strict";
import { test } from "node:test";
import { agentIdentityText, type AgentIdentityFacts } from "./agent-identity.js";

function facts(overrides: Partial<AgentIdentityFacts>): AgentIdentityFacts {
  return { name: "lead", depth: 0, maxDepth: 2, rootName: "lead", ...overrides };
}

const MESSAGING_ROOT =
  "The send_message tool reaches only a direct child, not the whole tree; " +
  "list_agents names the agents in your tree.";
const MESSAGING_CHILD =
  "If your tool surface includes send_message and list_agents, send_message reaches only " +
  "your direct parent or a direct child of yours, not the whole tree, and list_agents names " +
  "the agents in the tree.";

test("the root states its name and the messaging rule while delegation is enabled", () => {
  assert.equal(
    agentIdentityText(facts({})),
    'You are the root agent. Your name is "lead". ' + MESSAGING_ROOT,
  );
  // Delegation off means no child exists, so there is no messaging rule to state.
  assert.equal(
    agentIdentityText(facts({ maxDepth: 0 })),
    'You are the root agent. Your name is "lead". Delegation is disabled on this host.',
  );
});

test("a child states its name, its parent, its tree root and its remaining depth", () => {
  assert.equal(
    agentIdentityText(facts({ name: "agent-2", depth: 1, maxDepth: 3, parentName: "lead" })),
    'You are a delegated subagent. Your name is "agent-2" and your parent is "lead". ' +
      'The root agent of your collaboration tree is "lead". ' +
      "Delegation depth 1 of 3. 2 levels remain. " +
      MESSAGING_CHILD,
  );
  assert.equal(
    agentIdentityText(facts({ name: "agent-1", depth: 1, maxDepth: 2, parentName: "lead" })),
    'You are a delegated subagent. Your name is "agent-1" and your parent is "lead". ' +
      'The root agent of your collaboration tree is "lead". ' +
      "Delegation depth 1 of 2. 1 level remains. " +
      MESSAGING_CHILD,
  );
  // A nested child names the tree's root, not only its direct parent.
  assert.equal(
    agentIdentityText(
      facts({
        name: "agent-4",
        depth: 2,
        maxDepth: 3,
        parentName: "agent-1",
        rootName: "lead",
      }),
    ),
    'You are a delegated subagent. Your name is "agent-4" and your parent is "agent-1". ' +
      'The root agent of your collaboration tree is "lead". ' +
      "Delegation depth 2 of 3. 1 level remains. " +
      MESSAGING_CHILD,
  );
});

test("a child at the depth limit is told to carry the work out directly", () => {
  assert.equal(
    agentIdentityText(facts({ name: "agent-3", depth: 2, maxDepth: 2, parentName: "agent-1" })),
    'You are a delegated subagent. Your name is "agent-3" and your parent is "agent-1". ' +
      'The root agent of your collaboration tree is "lead". ' +
      "Delegation depth 2 of 2. You are at the host's delegation depth limit and cannot " +
      "delegate further — carry the work out directly. " +
      MESSAGING_CHILD,
  );
});

test("a lower cap than the recorded depth reports no negative budget", () => {
  const text = agentIdentityText(
    facts({ name: "agent-4", depth: 3, maxDepth: 1, parentName: "lead" }),
  );
  assert.match(text, /Delegation depth 3 of 1\./);
  assert.match(text, /cannot delegate further — carry the work out directly/);
  assert.match(text, /root agent of your collaboration tree is "lead"/);
  assert.equal(text.endsWith(MESSAGING_CHILD), true);
});
