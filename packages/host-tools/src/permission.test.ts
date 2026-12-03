import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approvalSummary,
  PERMISSION_PRESET_VIEWS,
  permissionViewOf,
  readSessionMutation,
  sessionMutationPermission,
} from "./permission.js";
import type { PermissionPresetKey } from "@durable-agents/contracts";

for (const [preset, isSubagent, expected] of [
  ["auto", false, { kind: "allow" }],
  ["auto", true, { kind: "allow" }],
  ["read-only", false, { kind: "refuse", reason: "read-only" }],
  ["read-only", true, { kind: "refuse", reason: "read-only" }],
  ["ask", true, { kind: "refuse", reason: "subagent" }],
  ["ask", false, { kind: "ask" }],
] as const) {
  test(`mutation decision: ${preset}, child=${isSubagent}`, () => {
    assert.deepEqual(sessionMutationPermission({ preset, isSubagent }), expected);
  });
}

test("mutation read uses the live default for absent and failed reads", async () => {
  let preset: PermissionPresetKey = "read-only";
  const defaultPreset = () => preset;
  assert.deepEqual(await readSessionMutation(async () => undefined, defaultPreset), { preset });
  preset = "ask";
  assert.deepEqual(
    await readSessionMutation(async () => {
      throw new Error("unreadable");
    }, defaultPreset),
    { preset },
  );
  assert.deepEqual(await readSessionMutation(async () => ({ preset: "auto" }), defaultPreset), {
    preset: "auto",
  });
});

test("worktree approval names the branch and source with HEAD as the default", () => {
  assert.equal(
    approvalSummary("create_worktree", { name: "auth-spike" }),
    "Create branch auth-spike from HEAD",
  );
  assert.equal(
    approvalSummary("create_worktree", { name: "auth-spike", from: "v1.2.3" }),
    "Create branch auth-spike from v1.2.3",
  );
});

test("a session with no document uses the host's selected default preset", () => {
  const view = permissionViewOf(undefined, "ask");
  assert.equal(view.preset, "ask");
  // The provenance stays "default": it is not the session that chose this preset.
  assert.equal(view.source, "default");
});

test("the absent-document default is auto when no settings reader passes one", () => {
  assert.equal(permissionViewOf(undefined).preset, "auto");
  assert.equal(permissionViewOf(undefined).source, "default");
});

test("a stored document wins over the host default and keeps session provenance", () => {
  const view = permissionViewOf({ preset: "read-only" }, "ask");
  assert.equal(view.preset, "read-only");
  assert.equal(view.source, "session");
});

test("the view lists every preset in picker order", () => {
  assert.deepEqual(
    permissionViewOf(undefined, "ask").presets.map((preset) => preset.key),
    ["read-only", "ask", "auto"],
  );
});

test("the auto preset copy no longer calls itself the default", () => {
  const auto = PERMISSION_PRESET_VIEWS.find((preset) => preset.key === "auto");
  assert.ok(auto);
  assert.doesNotMatch(auto.description, /default/i);
});
