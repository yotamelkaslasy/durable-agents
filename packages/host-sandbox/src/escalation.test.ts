/**
 * Tests for the shared escalation vocabulary and choreography (P4): the strictly-wider
 * ladder, the argument-pairing validation, the model-facing markers, and
 * `approveEscalation`'s ordered fail-closed sequence. The two enforcing tool families
 * delegate here, so the ordering and verbatim texts are pinned once.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approveEscalation,
  ESCALATION_TARGETS,
  escalationHintMarker,
  SandboxEscalationError,
  sandboxDenialMarker,
  sandboxPermissionsDescription,
  validateEscalationArgs,
  WIDER_MODES,
} from "./escalation.js";
import type {
  EscalationOutcome,
  EscalationRequest,
  SandboxEscalationReason,
} from "./escalation.js";

/** An approver that records the reason and returns a fixed outcome. */
function approver(outcome: EscalationOutcome, seen: string[] = []) {
  return {
    request: async (reason: string): Promise<EscalationOutcome> => {
      seen.push(reason);
      return outcome;
    },
  };
}

function request(over: Partial<EscalationRequest> = {}): EscalationRequest {
  return {
    requestedMode: "workspace-write",
    justification: "the workspace needs the edit",
    effectiveMode: "read-only",
    subject: "command",
    ...over,
  };
}

function approval(approverOverride: ReturnType<typeof approver> | undefined) {
  return { approver: approverOverride, toolName: "bash", callId: "call-1" };
}

/** A validator for assert.rejects: one SandboxEscalationError with the expected reason. */
function reasonValidator(reason: SandboxEscalationReason): (error: unknown) => true {
  return (error: unknown) => {
    assert.ok(
      error instanceof SandboxEscalationError,
      `expected SandboxEscalationError, got ${String(error)}`,
    );
    assert.equal(error.reason, reason);
    assert.equal(error.code, "SANDBOX_ESCALATION");
    return true;
  };
}

test("read-only escalates to either wider mode; workspace-write only to full access", () => {
  assert.deepEqual(WIDER_MODES["read-only"], ["workspace-write", "danger-full-access"]);
  assert.deepEqual(WIDER_MODES["workspace-write"], ["danger-full-access"]);
  assert.deepEqual(WIDER_MODES["danger-full-access"], []);
});

test("the target enum is the closed set every session could escalate TO (read-only is the floor)", () => {
  assert.deepEqual(ESCALATION_TARGETS, ["workspace-write", "danger-full-access"]);
});

test("validateEscalationArgs accepts neither field, or both with a non-empty justification", () => {
  assert.doesNotThrow(() => validateEscalationArgs(undefined, undefined));
  assert.doesNotThrow(() =>
    validateEscalationArgs("workspace-write", "because the workspace needs it"),
  );
});

test("rejects one field without the other, and a blank justification", () => {
  assert.throws(
    () => validateEscalationArgs("workspace-write", undefined),
    reasonValidator("invalid-arguments"),
  );
  assert.throws(
    () => validateEscalationArgs(undefined, "orphan reason"),
    reasonValidator("invalid-arguments"),
  );
  assert.throws(
    () => validateEscalationArgs("workspace-write", "   "),
    reasonValidator("invalid-arguments"),
  );
  assert.throws(
    () => validateEscalationArgs("workspace-write", undefined),
    /sandbox_permissions requires a justification/,
  );
  assert.throws(
    () => validateEscalationArgs(undefined, "orphan reason"),
    /justification is only valid together with sandbox_permissions/,
  );
  assert.throws(() => validateEscalationArgs("workspace-write", "   "), /non-empty sentence/);
});

test("the denial marker names the mode", () => {
  assert.equal(
    sandboxDenialMarker("read-only"),
    "[sandbox: file access denied under read-only mode]",
  );
  assert.equal(
    sandboxDenialMarker("workspace-write"),
    "[sandbox: file access denied under workspace-write mode]",
  );
});

test("the sandbox_permissions description names the family subject", () => {
  assert.equal(
    sandboxPermissionsDescription("command"),
    "The narrowest wider sandbox mode for a one-shot retry of the exact command the sandbox just denied; the retry asks the user for approval.",
  );
  assert.equal(
    sandboxPermissionsDescription("operation"),
    "The narrowest wider sandbox mode for a one-shot retry of the exact operation the sandbox just denied; the retry asks the user for approval.",
  );
});

test("the hint marker names the family subject", () => {
  assert.match(
    escalationHintMarker("command"),
    /retry this exact command once with sandbox_permissions/,
  );
  assert.match(
    escalationHintMarker("operation"),
    /retry this exact operation once with sandbox_permissions/,
  );
});

test("grants: returns the requested mode, asking through the approver with the audit reason", async () => {
  const seen: string[] = [];
  const granted = await approveEscalation(request(), approval(approver("allowed-once", seen)));
  assert.equal(granted, "workspace-write");
  assert.deepEqual(seen, ["escalate sandbox to workspace-write: the workspace needs the edit"]);
});

test("repeating the call's effective mode succeeds without asking for approval", async () => {
  for (const mode of ESCALATION_TARGETS) {
    const seen: string[] = [];
    assert.equal(
      await approveEscalation(
        request({ requestedMode: mode, effectiveMode: mode }),
        approval(approver("rejected", seen)),
      ),
      mode,
    );
    assert.equal(
      await approveEscalation(
        request({ requestedMode: mode, effectiveMode: mode }),
        approval(undefined),
      ),
      mode,
    );
    assert.deepEqual(seen, []);
  }
});

test("a narrower or unsupported target fails closed without asking", async () => {
  const seen: string[] = [];
  const spy = approval(approver("allowed-once", seen));
  await assert.rejects(
    approveEscalation(
      request({ requestedMode: "read-only", effectiveMode: "workspace-write" }),
      spy,
    ),
    reasonValidator("not-wider"),
  );
  await assert.rejects(
    approveEscalation(
      request({ requestedMode: "workspace-write", effectiveMode: "danger-full-access" }),
      spy,
    ),
    reasonValidator("not-wider"),
  );
  await assert.rejects(
    approveEscalation(request({ requestedMode: "unknown-mode" }), spy),
    reasonValidator("not-wider"),
  );
  assert.deepEqual(seen, []);
});

test("a narrower target throws before execution and names both modes verbatim", async () => {
  await assert.rejects(
    approveEscalation(
      request({ requestedMode: "read-only", effectiveMode: "workspace-write" }),
      approval(undefined),
    ),
    /sandbox escalation to "read-only" is not strictly wider than this call's current "workspace-write" mode/,
  );
});

test("a missing approver fails closed with its own reason and verbatim text", async () => {
  await assert.rejects(
    approveEscalation(request(), approval(undefined)),
    reasonValidator("no-approver"),
  );
  await assert.rejects(
    approveEscalation(request(), approval(undefined)),
    /requires approval, but no approval service is composed/,
  );
});

test("maps each non-grant outcome to its own reason and verbatim text (subject in the rejection)", async () => {
  await assert.rejects(
    approveEscalation(request({ subject: "operation" }), approval(approver("rejected"))),
    reasonValidator("rejected"),
  );
  await assert.rejects(
    approveEscalation(request({ subject: "operation" }), approval(approver("rejected"))),
    /the user rejected escalating this operation to "workspace-write"; it stays denied, so stop and explain instead of working around it/,
  );
  await assert.rejects(
    approveEscalation(request(), approval(approver("cancelled"))),
    reasonValidator("cancelled"),
  );
  await assert.rejects(
    approveEscalation(request(), approval(approver("cancelled"))),
    /approval for escalating to "workspace-write" was cancelled/,
  );
  await assert.rejects(
    approveEscalation(request(), approval(approver("unavailable"))),
    reasonValidator("unavailable"),
  );
  await assert.rejects(
    approveEscalation(request(), approval(approver("unavailable"))),
    /no approval channel is available/,
  );
});

test("a grant applies to one call only: the next call asks again and its denial stands", async () => {
  const first = await approveEscalation(request(), approval(approver("allowed-once")));
  assert.equal(first, "workspace-write");
  // Nothing persists: the same effective mode asks the next approver instead of reusing the grant.
  const seen: string[] = [];
  await assert.rejects(
    approveEscalation(request(), approval(approver("rejected", seen))),
    reasonValidator("rejected"),
  );
  assert.equal(seen.length, 1);
  assert.equal(request().effectiveMode, "read-only");
});
