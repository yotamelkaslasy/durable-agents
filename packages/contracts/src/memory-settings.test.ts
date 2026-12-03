import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import {
  DEFAULT_MEMORY_SETTINGS,
  HostSettingsSchema,
  MEMORY_CAP_MAX,
  MEMORY_CAP_MIN,
  hostSettingsDefaults,
  hostSettingsProblem,
  settingsPatchProblem,
} from "./index.js";

/**
 * The `settings.memory` contract: the reference's two caps, an enabled flag, and
 * validators that name the field they refuse. The store's first-boot, additive-section
 * and merge behavior is pinned in `apps/backend/src/host-settings.test.ts`.
 */

test("the memory defaults are the reference's caps, installed by default", () => {
  assert.deepEqual(DEFAULT_MEMORY_SETTINGS, {
    enabled: true,
    agentNotesCap: 2_200,
    userProfileCap: 1_375,
  });
  assert.deepEqual(hostSettingsDefaults("mock-1").memory, DEFAULT_MEMORY_SETTINGS);
});

test("the complete defaults satisfy the settings schema", () => {
  assert.equal(Value.Check(HostSettingsSchema, hostSettingsDefaults("mock-1")), true);
});

test("the complete validator names the memory field it refuses", () => {
  const document = () =>
    structuredClone(hostSettingsDefaults("mock-1")) as unknown as Record<string, unknown>;
  const withMemory = (memory: unknown): Record<string, unknown> => {
    const value = document();
    value["memory"] = memory;
    return value;
  };
  assert.equal(hostSettingsProblem(document()), null);
  assert.match(
    hostSettingsProblem(withMemory({ ...DEFAULT_MEMORY_SETTINGS, enabled: "yes" })) ?? "",
    /settings\.memory\.enabled must be a boolean/,
  );
  assert.match(
    hostSettingsProblem(
      withMemory({ ...DEFAULT_MEMORY_SETTINGS, agentNotesCap: MEMORY_CAP_MIN - 1 }),
    ) ?? "",
    new RegExp(
      `settings\\.memory\\.agentNotesCap must be an integer from ${MEMORY_CAP_MIN} to ${MEMORY_CAP_MAX}`,
    ),
  );
  assert.match(
    hostSettingsProblem(
      withMemory({ ...DEFAULT_MEMORY_SETTINGS, userProfileCap: MEMORY_CAP_MAX + 1 }),
    ) ?? "",
    /settings\.memory\.userProfileCap must be an integer/,
  );
  assert.match(hostSettingsProblem(withMemory([])) ?? "", /settings\.memory must be an object/);
});

test("a sparse memory patch validates field by field", () => {
  assert.equal(settingsPatchProblem({ memory: {} }), null);
  assert.equal(settingsPatchProblem({ memory: { enabled: false } }), null);
  assert.equal(settingsPatchProblem({ memory: { agentNotesCap: 4_000 } }), null);
  assert.match(
    settingsPatchProblem({ memory: { userProfileCap: 0 } }) ?? "",
    /settings\.memory\.userProfileCap must be an integer/,
  );
  assert.match(
    settingsPatchProblem({ memory: { enabled: 1 } }) ?? "",
    /settings\.memory\.enabled must be a boolean/,
  );
});
