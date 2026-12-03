import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createInstructionState,
  mergeInstructionChanges,
  parseInstructionChanges,
  visibleInstructionBaseline,
  visibleInstructionChanges,
  type InstructionChange,
  type VisibleInstructionEntry,
} from "./index.js";

const setChange = (scope: string, path: string, digest = "digest"): InstructionChange => ({
  action: "set",
  scope,
  path,
  digest,
});

function entry(data: unknown, kind = "da.context"): VisibleInstructionEntry {
  return { kind, data };
}

test("visibleInstructionChanges keeps the latest change per scope in entry order", () => {
  const entries = [
    entry({ source: "agent-instructions", changes: [setChange("a", "A.md", "one")] }),
    entry({ source: "agent-instructions", changes: [setChange("b", "B.md")] }),
    entry({
      source: "agent-instructions",
      changes: [{ action: "replace", scope: "a", path: "A.md", digest: "two" }],
    }),
  ];
  const changes = visibleInstructionChanges(entries);
  assert.deepEqual([...changes.keys()], ["a", "b"]);
  assert.equal(changes.get("a")?.action, "replace");
  assert.equal(changes.get("a")?.digest, "two");
  assert.equal(changes.get("b")?.action, "set");
});

test("visibleInstructionChanges ignores foreign and malformed data without throwing", () => {
  const entries: VisibleInstructionEntry[] = [
    entry(undefined),
    entry(null),
    entry("string"),
    entry([1, 2]),
    entry({ source: "time" }),
    entry({ source: "agent-instructions" }),
    entry({ source: "agent-instructions", changes: "nope" }),
    entry({
      source: "agent-instructions",
      changes: [
        1,
        null,
        { action: "bogus", scope: "x", path: "x" },
        { action: "set", scope: 1, path: "x" },
        { action: "set", scope: "y" },
        { action: "set", scope: "z", path: "z", digest: 5 },
      ],
    }),
    entry({ source: "agent-instructions", changes: [setChange("ok", "ok.md")] }),
    entry({ source: "agent-instructions", changes: [setChange("ok", "ok.md")] }, "other-kind"),
  ];
  const changes = visibleInstructionChanges(entries);
  assert.deepEqual([...changes.keys()], ["ok"]);
  assert.equal(changes.get("ok")?.path, "ok.md");
});

test("visibleInstructionBaseline returns the newest complete baseline source", () => {
  const entries = [
    entry({
      source: "agent-instructions",
      form: "instructions",
      baseline: true,
      baselineIdentity: "old",
      changes: [setChange("a", "A.md")],
    }),
    entry({ source: "agent-instructions", changes: [setChange("b", "B.md")] }),
    entry({
      source: "agent-instructions",
      form: "instructions",
      baseline: true,
      baselineIdentity: "new",
      changes: [],
    }),
  ];
  const baseline = visibleInstructionBaseline(entries);
  assert.deepEqual(baseline, {
    kind: "agent-instructions",
    form: "instructions",
    baseline: true,
    baselineIdentity: "new",
    changes: [],
  });
});

test("visibleInstructionBaseline tolerates malformed entries and non-string identities", () => {
  assert.equal(visibleInstructionBaseline([]), undefined);
  assert.equal(
    visibleInstructionBaseline([
      entry({ source: "agent-instructions", baseline: true, baselineIdentity: 5, changes: "bad" }),
    ])?.changes.length,
    0,
  );
  assert.equal(
    visibleInstructionBaseline([
      entry({ source: "agent-instructions", baseline: true, baselineIdentity: 5 }),
    ])?.baselineIdentity,
    undefined,
  );
  assert.equal(visibleInstructionBaseline([entry({ source: "other", baseline: true })]), undefined);
});

test("mergeInstructionChanges keeps a last-wins map across change sets", () => {
  const merged = mergeInstructionChanges(
    [setChange("a", "A.md", "one")],
    [{ action: "remove", scope: "b", path: "B.md" }],
    [{ action: "replace", scope: "a", path: "A.md", digest: "two" }],
  );
  assert.deepEqual([...merged.keys()], ["a", "b"]);
  assert.deepEqual(merged.get("a"), { action: "replace", scope: "a", path: "A.md", digest: "two" });
  assert.deepEqual(merged.get("b"), { action: "remove", scope: "b", path: "B.md" });
});

test("parseInstructionChanges validates actions, scope, path and digest", () => {
  assert.deepEqual(parseInstructionChanges(undefined), []);
  assert.deepEqual(
    parseInstructionChanges([
      { action: "set", scope: "s", path: "p" },
      { action: "remove", scope: "s2", path: "p2", digest: "kept" },
      { action: "replace", scope: "s3", path: "p3", digest: undefined },
    ]),
    [
      { action: "set", scope: "s", path: "p" },
      { action: "remove", scope: "s2", path: "p2", digest: "kept" },
      { action: "replace", scope: "s3", path: "p3" },
    ],
  );
});

test("createInstructionState starts empty and is a distinct process-only instance", () => {
  const first = createInstructionState();
  const second = createInstructionState();
  assert.notEqual(first, second);
  assert.equal(first.versions.size, 0);
  assert.equal(first.baselineIdentity, undefined);
  assert.equal(first.excludedScopes, undefined);
});
