import assert from "node:assert/strict";
import { test } from "node:test";
import type { SubagentState } from "@durable-agents/host-subagent";
import type { SessionHeaderRecord } from "@durable-agents/host-storage";
import { createAgentIdentityReader, type AgentIdentitySource } from "./agent-identity.js";

function header(
  id: string,
  conversation: string,
  overrides: Partial<SessionHeaderRecord> = {},
): SessionHeaderRecord {
  return { format: 1, type: "header", version: 1, id, conversation, createdAt: 0, ...overrides };
}

function child(id: string, conversation: string, parentSession: string, delegationDepth: number) {
  return header(id, conversation, { origin: "subagent", parentSession, delegationDepth });
}

function source(
  headers: readonly SessionHeaderRecord[],
  states: Record<string, SubagentState> = {},
): AgentIdentitySource {
  return {
    headers: () => headers,
    sessionIdFor: (conversationId) =>
      headers.find((candidate) => candidate.conversation === conversationId)?.id,
    readState: async (sessionId) => states[sessionId],
    maxDepth: () => 3,
  };
}

const ROOT = header("session-root", "7");

test("the root reads the reserved name and depth zero", async () => {
  const read = createAgentIdentityReader(source([ROOT]));
  assert.deepEqual(await read("7"), {
    name: "lead",
    depth: 0,
    maxDepth: 3,
    rootName: "lead",
  });
});

test("a child reads its descriptor name, its parent's name and its recorded depth", async () => {
  const read = createAgentIdentityReader(
    source([ROOT, child("session-a", "9", "session-root", 1)], {
      "session-a": {
        provider: "spawn",
        label: "alpha",
        name: "agent-1",
        parentSession: "session-root",
        depth: 1,
      },
    }),
  );
  assert.deepEqual(await read("9"), {
    name: "agent-1",
    depth: 1,
    maxDepth: 3,
    rootName: "lead",
    parentName: "lead",
  });
});

test("a legacy child without a name is named by its session id, like its listing", async () => {
  const read = createAgentIdentityReader(
    source([ROOT, child("session-a", "9", "session-root", 1)], {
      "session-a": {
        provider: "spawn",
        label: "alpha",
        parentSession: "session-root",
        depth: 1,
      },
    }),
  );
  const facts = await read("9");
  assert.equal(facts?.name, "session-a");
  assert.equal(facts?.parentName, "lead");
});

test("an unknown session has no identity rather than an invented root", async () => {
  const read = createAgentIdentityReader(source([]));
  assert.equal(await read("404"), undefined);
});
