import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { HOST_SETTINGS_VERSION, hostSettingsDefaults } from "@durable-agents/contracts";
import { MOCK_MODEL_ID } from "./testing/mock-models.js";
import { openTestHost } from "./testing/test-host.js";

/**
 * A18 acceptance on a real host: the opened host reads `settings.fileReferences` once
 * and hands it to the per-session workspace index, so the settings document — not a
 * second constant — decides the `@file` bounds. A later save applies at the next open
 * (the same apply point as every settings section).
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function populate(root: string, paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), path, "utf8");
  }
}

test("the opened host reads settings.fileReferences into the workspace index", async () => {
  const dataDir = await tempDir("da-file-refs-data-");
  const workspace = await tempDir("da-file-refs-ws-");
  await populate(workspace, [
    "alpha.txt",
    "beta.txt",
    "gamma.txt",
    "fixtures/hidden.txt",
    "node_modules/pkg/index.js",
  ]);
  // The settings document is written directly: the section has no environment seed.
  const document = {
    version: HOST_SETTINGS_VERSION,
    ...hostSettingsDefaults(MOCK_MODEL_ID),
    fileReferences: {
      maxResults: 2,
      maxEntries: 50_000,
      excludedDirectories: ["fixtures"],
    },
  };
  await writeFile(join(dataDir, "settings.json"), JSON.stringify(document), "utf8");

  const host = await openTestHost({ dataDir, workspace });
  try {
    const root = host.rootSessionId;
    // The supplied result cap bounds the answer (the defaults would return 20).
    assert.equal((await host.listFileReferences(root, "")).length, 2);
    // The supplied exclusion list replaces the shipped one: fixtures is omitted while
    // node_modules (a default exclusion) is now discoverable.
    assert.deepEqual(await host.listFileReferences(root, "hidden"), []);
    assert.deepEqual(
      (await host.listFileReferences(root, "index")).map((candidate) => candidate.path),
      ["node_modules/pkg/index.js"],
    );

    // A save reaches the store but not the index: the bounds are read once at open.
    await host.updateSettings({ fileReferences: { maxResults: 9 } });
    assert.equal((await host.listFileReferences(root, "")).length, 2);
  } finally {
    await host.close();
  }
});
