import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import {
  HOST_FAILURE_CODES,
  RECOVERY_PHASES,
  HostFailureSchema,
  HostHealthViewSchema,
  HostRecoveryOutcomeSchema,
  HostRecoveryRequestSchema,
  HostRecoveryResultSchema,
  RecoveryUuidSchema,
  type HostFailure,
} from "./host-health.js";

const generation = "8a8476b4-57da-4b41-9562-4e18bb5b23c9";
const token = "091e8ec7-41ea-425d-b2f5-fc7f8493c13e";
const failure: HostFailure = {
  code: "SESSION_JOURNAL_APPEND_FAILED",
  file: "/journal",
  diagnostic: "Append failed. Attempts: 2.",
  attempts: 2,
};

test("process identities are UUIDs rather than arbitrary client strings", () => {
  for (const id of [generation, token, "00000000-0000-8000-8000-000000000000"])
    assert.equal(Value.Check(RecoveryUuidSchema, id), true);
  for (const id of [
    "",
    "1",
    "session-" + generation,
    "00000000-0000-0000-0000-000000000000",
    "00000000-0000-4000-7000-000000000000",
    generation + "junk",
  ])
    assert.equal(Value.Check(RecoveryUuidSchema, id), false, id);
});

test("failure location is exclusive; required extras match exact code family", () => {
  const phases = new Set(RECOVERY_PHASES);
  assert.equal(phases.size, 10);
  assert.equal(new Set(HOST_FAILURE_CODES).size, 8);
  const active = {
    code: "HOST_RECOVERY_OPEN_FAILED",
    field: "runtime.open",
    diagnostic: "Replacement open failed.",
    phase: "open",
  };
  for (const good of [
    failure,
    { ...failure, attempts: 1 },
    { ...failure, attempts: 3 },
    active,
    { code: "HOST_RUNTIME_FAILED", field: "runtime", diagnostic: "Host failed." },
  ])
    assert.equal(Value.Check(HostFailureSchema, good), true, JSON.stringify(good));
  for (const bad of [
    { ...failure, attempts: 0 },
    { ...failure, attempts: 4 },
    { ...failure, attempts: 1.5 },
    { code: failure.code, file: failure.file, diagnostic: failure.diagnostic },
    { ...failure, phase: "append" },
    { ...active, attempts: 1 },
    { code: active.code, field: active.field, diagnostic: active.diagnostic },
    { code: "HOST_RUNTIME_FAILED", field: "runtime", diagnostic: "x", phase: "open" },
    { ...failure, field: "also" },
    { ...failure, file: undefined },
    { ...failure, code: "BAD" },
    { ...failure, cause: "raw secret" },
    { ...failure, diagnostic: "x".repeat(401) },
    { ...failure, diagnostic: "secret\ntrace" },
    { ...failure, file: "/" + "x".repeat(4096) },
    { ...active, field: "f".repeat(129) },
  ])
    assert.equal(Value.Check(HostFailureSchema, bad), false, JSON.stringify(bad));
});

test("health branches reject forbidden tokens and additional fields recursively", () => {
  for (const good of [
    { kind: "ready", generation },
    { kind: "unavailable", generation, failure, recoveryAllowed: true, recoveryToken: token },
    { kind: "unavailable", generation, failure, recoveryAllowed: false },
    { kind: "recovering", generation, failure, recoveryToken: token },
    { kind: "closing", generation },
  ])
    assert.equal(Value.Check(HostHealthViewSchema, good), true, JSON.stringify(good));
  for (const bad of [
    { kind: "ready", generation, recoveryToken: token },
    { kind: "ready", generation: "stale" },
    { kind: "unavailable", generation, failure, recoveryAllowed: false, recoveryToken: token },
    { kind: "unavailable", generation, failure, recoveryAllowed: true },
    { kind: "recovering", generation, failure, recoveryToken: "browser-generated" },
    { kind: "closing", generation, failure },
    {
      kind: "unavailable",
      generation,
      failure: { ...failure, cause: "private" },
      recoveryAllowed: true,
      recoveryToken: token,
    },
  ])
    assert.equal(Value.Check(HostHealthViewSchema, bad), false, JSON.stringify(bad));
});

test("recovery request, outcomes, tickets and refusals are closed", () => {
  assert.equal(
    Value.Check(HostRecoveryRequestSchema, {
      expectedGeneration: generation,
      recoveryToken: token,
    }),
    true,
  );
  for (const bad of [
    { expectedGeneration: "not-uuid", recoveryToken: token },
    { expectedGeneration: generation, recoveryToken: "not-uuid" },
    { expectedGeneration: generation, recoveryToken: token, replay: true },
  ])
    assert.equal(Value.Check(HostRecoveryRequestSchema, bad), false);
  const outcomes = [
    { kind: "ready", generation },
    { kind: "failed", failure },
    { kind: "cancelled", reason: "shutdown" },
  ];
  for (const outcome of outcomes) {
    assert.equal(Value.Check(HostRecoveryOutcomeSchema, outcome), true);
    assert.equal(
      Value.Check(HostRecoveryResultSchema, {
        kind: "settled",
        fromGeneration: generation,
        recoveryToken: token,
        outcome,
      }),
      true,
    );
  }
  assert.equal(
    Value.Check(HostRecoveryResultSchema, {
      kind: "accepted",
      fromGeneration: generation,
      recoveryToken: token,
    }),
    true,
  );
  for (const code of ["HOST_RUNTIME_STALE", "HOST_RECOVERY_NOT_ALLOWED"])
    for (const field of [
      "expectedGeneration",
      "recoveryToken",
      "health.kind",
      "health.recoveryAllowed",
    ])
      assert.equal(
        Value.Check(HostRecoveryResultSchema, {
          kind: "refused",
          code,
          field,
          diagnostic: "Refused.",
        }),
        true,
      );
  for (const bad of [
    { kind: "cancelled", reason: "socket-lost" },
    { kind: "ready", generation, token },
  ])
    assert.equal(Value.Check(HostRecoveryOutcomeSchema, bad), false);
  for (const bad of [
    { kind: "accepted", fromGeneration: generation, recoveryToken: "bad" },
    {
      kind: "settled",
      fromGeneration: generation,
      recoveryToken: token,
      outcome: { kind: "failed", failure: { ...failure, raw: "private" } },
    },
    { kind: "refused", code: "OTHER", field: "health.kind", diagnostic: "Refused." },
    { kind: "refused", code: "HOST_RUNTIME_STALE", field: "other", diagnostic: "Refused." },
    {
      kind: "refused",
      code: "HOST_RUNTIME_STALE",
      field: "recoveryToken",
      diagnostic: "x\u001b[31m",
    },
  ])
    assert.equal(Value.Check(HostRecoveryResultSchema, bad), false);
});
