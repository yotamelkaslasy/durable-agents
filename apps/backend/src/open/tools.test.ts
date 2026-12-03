import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hostSettingsDefaults } from "@durable-agents/contracts";
import type { LspVtslsConfig } from "@durable-agents/host-lsp";
import { PlanModePolicyMirror } from "@durable-agents/host-plan";

import type { OpenHostOptions } from "../host-contract.js";
import { openHostSettings } from "../host-settings.js";
import { openToolStack } from "./tools.js";

async function withDataDir(run: (dataDir: string) => Promise<void>): Promise<void> {
  const dataDir = await mkdtemp(join(tmpdir(), "da-lsp-tools-"));
  try {
    await run(dataDir);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}

test("a host with no configured language server withholds the lsp seam", async () => {
  await withDataDir(async (dataDir) => {
    const hostSettings = await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
      isKnownModel: () => true,
    });
    const stack = await openToolStack({
      options: { dataDir } as OpenHostOptions,
      hostSettings,
      pageUrl: undefined,
      planPolicy: new PlanModePolicyMirror(),
    });
    try {
      assert.equal(stack.lspStack.hasBackend(), false);
      assert.equal(stack.lspStack.status(), null);
      assert.equal(stack.lsp, undefined, "no tool may be advertised with no route");
    } finally {
      await stack.lspStack.dispose();
    }
  });
});

test("a configured language server exposes the lsp seam and its operational stack", async () => {
  await withDataDir(async (dataDir) => {
    const hostSettings = await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
      isKnownModel: () => true,
    });
    await hostSettings.update({
      lsp: { vtsls: { command: "true", extensionToLanguage: { ".ts": "typescript" } } },
    });
    const stack = await openToolStack({
      options: { dataDir } as OpenHostOptions,
      hostSettings,
      pageUrl: undefined,
      planPolicy: new PlanModePolicyMirror(),
    });
    try {
      assert.equal(stack.lspStack.hasBackend(), true);
      assert.ok(stack.lsp !== undefined);
      assert.deepEqual(stack.lspStack.status(), {
        command: "true",
        state: "idle",
        workspaces: [],
      });
    } finally {
      await stack.lspStack.dispose();
    }
  });
});

test("hostSettingsDefaults keeps the unconfigured LSP section empty", () => {
  assert.deepEqual(hostSettingsDefaults("mock-1").lsp, {});
});

test("the app's settings LSP shape is structurally a host-lsp backend config", () => {
  // A compile-time contract pin: the app passes the settings object straight through, so a
  // renamed or retyped settings field must fail here before it reaches host open.
  const config: LspVtslsConfig | undefined = hostSettingsDefaults("mock-1").lsp.vtsls;
  assert.equal(config, undefined);
});

test("a curator failure is reported and never fails the host open", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "da-curator-open-"));
  try {
    // A file where the skills root belongs: discovery reads it as an empty root, and the
    // sidecar write the pass attempts then fails. The open must still return its stack.
    await writeFile(join(dataDir, "skills"), "not a directory");
    const hostSettings = await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
      isKnownModel: () => true,
    });
    const reported: unknown[] = [];
    const stack = await openToolStack({
      options: {
        dataDir,
        onReport: (error: unknown) => {
          reported.push(error);
        },
      } as OpenHostOptions,
      hostSettings,
      pageUrl: undefined,
      planPolicy: new PlanModePolicyMirror(),
    });
    try {
      // The pass ran before open returned; its failure went to the report channel.
      assert.equal(reported.length, 1, "the failure reached the host's report channel");
      assert.ok(stack.skills !== undefined, "the capability is still composed");
    } finally {
      await stack.lspStack.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
