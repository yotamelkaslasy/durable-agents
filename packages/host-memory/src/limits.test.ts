import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { AGENT_NOTES_CAP, USER_PROFILE_CAP, isMemoryStore, MEMORY_STORES } from "./index.js";

describe("caps", () => {
  test("agent-notes is 2200 chars", () => {
    assert.equal(AGENT_NOTES_CAP, 2200);
  });
  test("user-profile is 1375 chars", () => {
    assert.equal(USER_PROFILE_CAP, 1375);
  });
});

describe("MEMORY_STORES", () => {
  test("lists both stores", () => {
    assert.equal(MEMORY_STORES.length, 2);
    assert.equal(MEMORY_STORES[0]!.store, "agent-notes");
    assert.equal(MEMORY_STORES[0]!.file, "MEMORY.md");
    assert.equal(MEMORY_STORES[0]!.cap, 2200);
    assert.equal(MEMORY_STORES[1]!.store, "user-profile");
    assert.equal(MEMORY_STORES[1]!.file, "USER.md");
    assert.equal(MEMORY_STORES[1]!.cap, 1375);
  });
});

describe("isMemoryStore", () => {
  test("is true for a known store", () => {
    assert.equal(isMemoryStore("agent-notes"), true);
    assert.equal(isMemoryStore("user-profile"), true);
  });
  test("is false for an unknown store", () => {
    assert.equal(isMemoryStore("nope"), false);
  });
});
