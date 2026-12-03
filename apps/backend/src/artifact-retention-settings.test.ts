import assert from "node:assert/strict";
import { test } from "node:test";
import { artifactRetentionDaysFromEnvironment } from "./artifact-retention-settings.js";

test("artifact retention defaults to the host's configured default", () => {
  assert.equal(artifactRetentionDaysFromEnvironment({}), undefined);
});

test("artifact retention accepts zero to disable the sweep", () => {
  assert.equal(
    artifactRetentionDaysFromEnvironment({ DURABLE_AGENTS_ARTIFACT_RETENTION_DAYS: "0" }),
    0,
  );
});

test("artifact retention rejects malformed and unsafe day counts", () => {
  assert.throws(
    () => artifactRetentionDaysFromEnvironment({ DURABLE_AGENTS_ARTIFACT_RETENTION_DAYS: "-1" }),
    /must be a non-negative integer/,
  );
  assert.throws(
    () =>
      artifactRetentionDaysFromEnvironment({
        DURABLE_AGENTS_ARTIFACT_RETENTION_DAYS: "9007199254740992",
      }),
    /must be a safe integer/,
  );
});
