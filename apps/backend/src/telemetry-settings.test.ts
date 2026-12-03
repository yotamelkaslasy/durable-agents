import assert from "node:assert/strict";
import { test } from "node:test";
import { telemetrySettingsFromEnvironment } from "./telemetry-settings.js";

test("telemetry schema flags default to enabled", () => {
  assert.deepEqual(telemetrySettingsFromEnvironment({}), {
    durable: true,
    ai: true,
  });
});

test("an explicit literal false opts a family out", () => {
  assert.deepEqual(telemetrySettingsFromEnvironment({ DURABLE_TELEMETRY_SCHEMA: "false" }), {
    durable: false,
    ai: true,
  });
  assert.deepEqual(telemetrySettingsFromEnvironment({ AI_TELEMETRY_SCHEMA: "false" }), {
    durable: true,
    ai: false,
  });
  assert.deepEqual(
    telemetrySettingsFromEnvironment({
      DURABLE_TELEMETRY_SCHEMA: "false",
      AI_TELEMETRY_SCHEMA: "false",
    }),
    { durable: false, ai: false },
  );
});

test("explicit literal booleans parse independently", () => {
  assert.deepEqual(
    telemetrySettingsFromEnvironment({
      DURABLE_TELEMETRY_SCHEMA: "true",
      AI_TELEMETRY_SCHEMA: "false",
    }),
    { durable: true, ai: false },
  );
  assert.deepEqual(telemetrySettingsFromEnvironment({ AI_TELEMETRY_SCHEMA: "true" }), {
    durable: true,
    ai: true,
  });
});

test("telemetry schema flags reject non-literal boolean values", () => {
  assert.throws(
    () => telemetrySettingsFromEnvironment({ DURABLE_TELEMETRY_SCHEMA: "yes" }),
    /DURABLE_TELEMETRY_SCHEMA must be "true" or "false"/,
  );
  assert.throws(
    () => telemetrySettingsFromEnvironment({ AI_TELEMETRY_SCHEMA: " true " }),
    /AI_TELEMETRY_SCHEMA must be "true" or "false"/,
  );
  assert.throws(
    () => telemetrySettingsFromEnvironment({ DURABLE_TELEMETRY_SCHEMA: "FALSE" }),
    /DURABLE_TELEMETRY_SCHEMA must be "true" or "false"/,
  );
  assert.throws(
    () => telemetrySettingsFromEnvironment({ AI_TELEMETRY_SCHEMA: "" }),
    /AI_TELEMETRY_SCHEMA must be "true" or "false"/,
  );
});
