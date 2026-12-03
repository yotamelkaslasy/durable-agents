/**
 * Vocabulary-contract tests for the sandbox seam: the fail-closed error's structured
 * identity is what consumers key on, and the confined-policy type is what keeps
 * `danger-full-access` away from every provider call, so both are pinned here, next to the
 * vocabulary that owns them. Provider behavior is the provider's suite (`local.test.ts`).
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { SANDBOX_UNAVAILABLE, SandboxUnavailableError, type SandboxPolicy } from "./types.js";

test("the fail-closed error carries the structured { name, code } identity consumers key on", () => {
  const error = new SandboxUnavailableError("read-only");
  assert.ok(error instanceof Error);
  assert.equal(error.name, "SandboxUnavailableError");
  assert.equal(error.code, SANDBOX_UNAVAILABLE);
});

test("names the refused mode and the operator escape hatch", () => {
  const error = new SandboxUnavailableError("workspace-write");
  assert.match(error.message, /"workspace-write"/);
  assert.match(error.message, /danger-full-access/);
  assert.doesNotMatch(error.message, /Runner failure/);
});

test("carries the runner detail when the failure is discovered at wrap time", () => {
  const error = new SandboxUnavailableError("read-only", "bwrap probe failed");
  assert.equal(error.code, SANDBOX_UNAVAILABLE);
  assert.match(error.message, /Runner failure: bwrap probe failed/);
});

test("danger-full-access is not a confined policy mode: it never reaches a provider", () => {
  const confined: SandboxPolicy = {
    mode: "workspace-write",
    workspaceRoot: "/ws",
    additionalWritableRoots: [],
  };
  assert.equal(confined.mode, "workspace-write");
  const full: SandboxPolicy = {
    // @ts-expect-error danger-full-access is not assignable to ConfinedSandboxMode (P1).
    mode: "danger-full-access",
    workspaceRoot: "/ws",
    additionalWritableRoots: [],
  };
  assert.equal(full.mode, "danger-full-access");
});
