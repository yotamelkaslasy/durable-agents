import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import {
  HostHealthViewSchema,
  HostRecoveryRequestSchema,
  HostRecoveryResultSchema,
} from "../host-health.js";
import {
  RecoveredInputPageRequestSchema,
  RecoveredInputPageSchema,
  RecoveredInputResubmitRequestSchema,
  RecoveredInputSubmitResultSchema,
} from "../storage-recovery.js";
import {
  ScheduleCreateInputSchema,
  ScheduleCreationLookupInputSchema,
  ScheduleCreationLookupResultSchema,
} from "../schedule.js";
import { CHORD_HOST_ADDRESS, HostHealth, Session, Schedule } from "./index.js";

const generation = "8a8476b4-57da-4b41-9562-4e18bb5b23c9";
const recoveryToken = "091e8ec7-41ea-425d-b2f5-fc7f8493c13e";

test("schedule creation and reconciliation wire inputs are closed", () => {
  assert.ok(Schedule);
  const input = {
    requestId: generation,
    title: "Reminder",
    prompt: "Check",
    timing: { kind: "after", afterSeconds: 60 },
    target: { kind: "new_once", workspaceId: "workspace-1" },
  };
  assert.equal(Value.Check(ScheduleCreateInputSchema, input), true);
  assert.equal(Value.Check(ScheduleCreateInputSchema, { ...input, extra: true }), false);
  assert.equal(
    Value.Check(ScheduleCreateInputSchema, {
      ...input,
      target: { ...input.target, sessionId: generation },
    }),
    false,
  );
  assert.equal(
    Value.Check(ScheduleCreateInputSchema, { ...input, requestId: "not-a-uuid" }),
    false,
  );
  assert.equal(Value.Check(ScheduleCreationLookupInputSchema, { requestId: generation }), true);
  assert.equal(
    Value.Check(ScheduleCreationLookupInputSchema, { requestId: generation, prompt: "secret" }),
    false,
  );
  assert.equal(
    Value.Check(ScheduleCreationLookupResultSchema, { kind: "not_found", requestId: generation }),
    true,
  );
  assert.equal(
    Value.Check(ScheduleCreationLookupResultSchema, {
      kind: "deleted",
      requestId: generation,
      taskId: "task-1",
    }),
    true,
  );
});

test("health root is a shared process-owned Chord capability", () => {
  assert.ok(HostHealth);
  assert.ok(Session);
  assert.ok(CHORD_HOST_ADDRESS);
  assert.equal(Value.Check(HostHealthViewSchema, { kind: "ready", generation }), true);
  assert.equal(
    Value.Check(HostHealthViewSchema, { kind: "ready", generation, extra: true }),
    false,
  );
  assert.equal(
    Value.Check(HostRecoveryRequestSchema, { expectedGeneration: generation, recoveryToken }),
    true,
  );
  assert.equal(
    Value.Check(HostRecoveryRequestSchema, {
      expectedGeneration: generation,
      recoveryToken,
      replay: true,
    }),
    false,
  );
  assert.equal(
    Value.Check(HostRecoveryResultSchema, {
      kind: "accepted",
      fromGeneration: generation,
      recoveryToken,
    }),
    true,
  );
  assert.equal(
    Value.Check(HostRecoveryResultSchema, {
      kind: "accepted",
      fromGeneration: generation,
      recoveryToken,
      extra: 1,
    }),
    false,
  );
});

test("session stopped-input page and resubmit wire projections are closed", () => {
  assert.equal(Value.Check(RecoveredInputPageRequestSchema, {}), true);
  assert.equal(Value.Check(RecoveredInputPageRequestSchema, { cursor: "opaque" }), true);
  assert.equal(Value.Check(RecoveredInputPageRequestSchema, { id: "1" }), false);
  assert.equal(Value.Check(RecoveredInputPageSchema, { items: [], total: 0 }), true);
  assert.equal(
    Value.Check(RecoveredInputPageSchema, { items: [], total: 0, content: "secret" }),
    false,
  );
  assert.equal(Value.Check(RecoveredInputResubmitRequestSchema, { id: "1" }), true);
  assert.equal(Value.Check(RecoveredInputResubmitRequestSchema, { id: "0" }), false);
  assert.equal(
    Value.Check(RecoveredInputSubmitResultSchema, { submissionId: "s", status: "queued" }),
    true,
  );
  assert.equal(
    Value.Check(RecoveredInputSubmitResultSchema, {
      submissionId: "s",
      status: "queued",
      replay: true,
    }),
    false,
  );
});
