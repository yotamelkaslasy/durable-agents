import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_COMPACTION_POLICY } from "@durable-agents/contracts";
import {
  compactionPolicyForWindow,
  compactionSettingsForModels,
  compactionSettingsFromEnvironment,
  validateCompactionSettings,
} from "./compaction-settings.js";

test("compaction settings keep Pi defaults when no host values are configured", () => {
  assert.equal(compactionSettingsFromEnvironment({}), undefined);
});

test("compaction settings parse explicit booleans and token thresholds", () => {
  assert.deepEqual(
    compactionSettingsFromEnvironment({
      DURABLE_AGENTS_COMPACTION_ENABLED: "false",
      DURABLE_AGENTS_COMPACTION_RESERVE_TOKENS: "4096",
      DURABLE_AGENTS_COMPACTION_KEEP_RECENT_TOKENS: "8192",
      DURABLE_AGENTS_COMPACTION_BACKGROUND_TOKENS: "0",
    }),
    {
      enabled: false,
      reserveTokens: 4096,
      keepRecentTokens: 8192,
      backgroundTokens: 0,
    },
  );
});

test("compaction environment settings reject malformed values", () => {
  assert.throws(
    () =>
      compactionSettingsFromEnvironment({
        DURABLE_AGENTS_COMPACTION_ENABLED: "yes",
      }),
    /DURABLE_AGENTS_COMPACTION_ENABLED must be "true" or "false"/,
  );
  assert.throws(
    () =>
      compactionSettingsFromEnvironment({
        DURABLE_AGENTS_COMPACTION_RESERVE_TOKENS: "-1",
      }),
    /DURABLE_AGENTS_COMPACTION_RESERVE_TOKENS must be a non-negative integer/,
  );
});

test("compaction settings validate host options and model override keys", () => {
  assert.throws(
    () => validateCompactionSettings({ reserveTokens: Number.POSITIVE_INFINITY }),
    /compaction\.reserveTokens must be a non-negative safe integer/,
  );
  assert.throws(
    () => validateCompactionSettings({ modelOverrides: { "missing-model-separator": {} } }),
    /compaction\.modelOverrides key must be provider\/modelId/,
  );
});

test("a 16K window yields a positive trigger and a tail below it", () => {
  const policy = compactionPolicyForWindow(DEFAULT_COMPACTION_POLICY, 16_384);
  const trigger = 16_384 - policy.reserveTokens;
  // The shipped 16,384 reserve would leave a zero trigger and compact every request.
  assert.equal(trigger, 12_288);
  assert.equal(policy.keepRecentTokens < trigger, true);
  assert.equal(policy.backgroundTokens < trigger, true);
});

test("a 32K window yields a cut below its trigger", () => {
  const policy = compactionPolicyForWindow(DEFAULT_COMPACTION_POLICY, 32_768);
  const trigger = 32_768 - policy.reserveTokens;
  assert.equal(trigger, 24_576);
  // A 20,000-token tail at a 16K trigger finds no cut; the derived tail is under it.
  assert.equal(policy.keepRecentTokens < trigger, true);
});

test("an unknown window reproduces today's numbers exactly", () => {
  for (const window of [undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(
      compactionPolicyForWindow(DEFAULT_COMPACTION_POLICY, window),
      DEFAULT_COMPACTION_POLICY,
      String(window),
    );
  }
});

test("a catalog override exists only for a model the window scaled", () => {
  const settings = compactionSettingsForModels(DEFAULT_COMPACTION_POLICY, [
    { provider: "small", id: "16k", contextWindow: 16_384 },
    { provider: "large", id: "200k", contextWindow: 200_000 },
  ]);
  assert.deepEqual(Object.keys(settings.modelOverrides ?? {}), ["small/16k"]);
  assert.deepEqual(settings.modelOverrides?.["small/16k"], {
    reserveTokens: 4_096,
    keepRecentTokens: 6_144,
    backgroundTokens: 3_072,
  });
  // The harness-wide policy keeps the configured numbers; only the override scales.
  assert.equal(settings.reserveTokens, DEFAULT_COMPACTION_POLICY.reserveTokens);
  assert.equal(settings.keepRecentTokens, DEFAULT_COMPACTION_POLICY.keepRecentTokens);
});
