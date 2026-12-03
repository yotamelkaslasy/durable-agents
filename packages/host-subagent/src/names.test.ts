import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultAgentName,
  isValidAgentName,
  joinAgentPath,
  nextAgentName,
  ROOT_AGENT_NAME,
} from "./names.js";

test("the root name is lead and is reserved from child names", () => {
  assert.equal(ROOT_AGENT_NAME, "lead");
  assert.equal(isValidAgentName("lead"), false);
  assert.equal(isValidAgentName("reviewer"), true);
  assert.equal(isValidAgentName("agent-1"), true);
});

test("the accepted name pattern is lower-case, starts with a letter and is at most 32 characters", () => {
  for (const value of ["a", "a1", "a-b", "checker-2", "a".repeat(32)]) {
    assert.equal(isValidAgentName(value), true, value);
  }
  for (const value of ["", "Agent", "1agent", "-agent", "agent_1", "a b", "a".repeat(33)]) {
    assert.equal(isValidAgentName(value), false, value);
  }
});

test("generated names skip the siblings already taken", () => {
  assert.equal(defaultAgentName(1), "agent-1");
  assert.equal(nextAgentName(new Set()), "agent-1");
  assert.equal(nextAgentName(new Set(["agent-1", "agent-3"])), "agent-2");
});

test("a path joins from the root's empty path", () => {
  assert.equal(joinAgentPath("", "reviewer"), "reviewer");
  assert.equal(joinAgentPath("reviewer", "checker"), "reviewer/checker");
});
