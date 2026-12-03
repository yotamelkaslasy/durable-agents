/**
 * Policy-resolver tests (P1): an approved escalation outranks the standing default, the
 * root is validated and carried through unchanged, and the closed mode union passes through.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveSandboxPolicy } from "./policy.js";

test("an approved escalation outranks the deployment default", () => {
  assert.deepEqual(
    resolveSandboxPolicy({
      approvedMode: "danger-full-access",
      defaultMode: "read-only",
      workspaceRoot: "/projects/one",
      additionalWritableRoots: [],
    }),
    { mode: "danger-full-access", workspaceRoot: "/projects/one", additionalWritableRoots: [] },
  );
});

test("the deployment default applies when no escalation is approved", () => {
  assert.deepEqual(
    resolveSandboxPolicy({
      defaultMode: "workspace-write",
      workspaceRoot: "/projects/one",
      additionalWritableRoots: [],
    }),
    { mode: "workspace-write", workspaceRoot: "/projects/one", additionalWritableRoots: [] },
  );
});

test("preserves an absolute execution-world root without host path normalization", () => {
  assert.equal(
    resolveSandboxPolicy({
      defaultMode: "read-only",
      workspaceRoot: "/ws/../ws/./sub",
      additionalWritableRoots: [],
    }).workspaceRoot,
    "/ws/../ws/./sub",
  );
});

test("rejects a relative workspace root and names the field at fault", () => {
  assert.throws(
    () =>
      resolveSandboxPolicy({
        defaultMode: "read-only",
        workspaceRoot: "relative/workspace",
        additionalWritableRoots: [],
      }),
    /workspace root must be an absolute path .*"relative\/workspace"/,
  );
});

test("the whole closed mode union passes through the resolver", () => {
  for (const mode of ["read-only", "workspace-write", "danger-full-access"] as const) {
    assert.equal(
      resolveSandboxPolicy({ defaultMode: mode, workspaceRoot: "/ws", additionalWritableRoots: [] })
        .mode,
      mode,
    );
  }
});

test("carries the settings-validated extra roots beside the workspace root", () => {
  assert.deepEqual(
    resolveSandboxPolicy({
      defaultMode: "workspace-write",
      workspaceRoot: "/projects/one",
      additionalWritableRoots: ["/shared/cache", "/opt/models"],
    }),
    {
      mode: "workspace-write",
      workspaceRoot: "/projects/one",
      additionalWritableRoots: ["/shared/cache", "/opt/models"],
    },
  );
});

test("rejects a relative extra writable root and names the field at fault", () => {
  assert.throws(
    () =>
      resolveSandboxPolicy({
        defaultMode: "workspace-write",
        workspaceRoot: "/projects/one",
        additionalWritableRoots: ["/shared/cache", "relative/cache"],
      }),
    /additional writable root must be an absolute path .*"relative\/cache"/,
  );
});
