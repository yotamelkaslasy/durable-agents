import assert from "node:assert/strict";
import { test } from "node:test";
import { readAppInfo } from "./app-info.js";

test("app info reads the repository version", async () => {
  const info = await readAppInfo({});
  assert.equal(info.version, "1.0.0");
  assert.ok(info.commit === null || /^[0-9a-f]{7,40}$/.test(info.commit));
});

test("DURABLE_AGENTS_COMMIT overrides the git lookup", async () => {
  const info = await readAppInfo({ DURABLE_AGENTS_COMMIT: " -deadbeef " });
  assert.equal(info.commit, "-deadbeef");
  assert.equal(info.version, "1.0.0");
});
