import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  DEFAULT_SHELL_MAX_TIMEOUT_SECONDS,
  HOST_SETTINGS_VERSION,
  SHELL_MAX_TIMEOUT_SECONDS_MAX,
} from "@durable-agents/contracts";
import { UnknownModelError } from "@durable-agents/host-session";
import { SettingsError } from "./host-settings.js";
import { firstWorkspaceId, openTestHost } from "./testing/test-host.js";

async function withHost(
  options: Parameters<typeof openTestHost>[0],
  run: (host: Awaited<ReturnType<typeof openTestHost>>) => Promise<void>,
): Promise<void> {
  const host = await openTestHost(options);
  try {
    await run(host);
  } finally {
    await host.close();
  }
}

async function tempDirectory(): Promise<string> {
  return mkdtemp(join(tmpdir(), "da-settings-host-"));
}

test("the first host open creates settings.json with the resolved defaults", async () => {
  const dataDir = await tempDirectory();
  try {
    await withHost({ dataDir }, async (host) => {
      const document = JSON.parse(await readFile(join(dataDir, "settings.json"), "utf8")) as Record<
        string,
        unknown
      >;
      assert.equal(document.version, 1);
      assert.deepEqual(document.general, {
        defaultModel: "mock-1",
        defaultPermission: "auto",
        providerTitles: false,
      });
      const view = await host.readSettings();
      assert.equal(view.settings.general.defaultModel, "mock-1");
      assert.equal(view.permissionPresets.length, 3);
      assert.equal(view.app.version, "1.0.0");
    });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a default-model change reaches the next session, not the existing one", async () => {
  const dataDir = await tempDirectory();
  try {
    await withHost({ dataDir, extraModels: [{ id: "mock-2", name: "Mock 2" }] }, async (host) => {
      const workspaceId = await firstWorkspaceId(host);
      const before = await host.createSession(workspaceId);
      assert.equal((await host.sessionModel(before))?.modelId, "mock-1");
      await host.updateSettings({ general: { defaultModel: "mock-2" } });
      const after = await host.createSession(workspaceId);
      assert.equal((await host.sessionModel(after))?.modelId, "mock-2");
      assert.equal((await host.sessionModel(before))?.modelId, "mock-1");
      assert.equal((await host.readSettings()).settings.general.defaultModel, "mock-2");
    });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a default-permission change reaches untouched sessions and leaves explicit ones", async () => {
  const dataDir = await tempDirectory();
  try {
    await withHost({ dataDir }, async (host) => {
      const workspaceId = await firstWorkspaceId(host);
      const explicit = await host.createSession(workspaceId);
      await host.setPermission(explicit, "auto");
      await host.updateSettings({ general: { defaultPermission: "ask" } });
      const root = await host.permission(host.rootSessionId);
      assert.equal(root.preset, "ask");
      assert.equal(root.source, "default");
      const kept = await host.permission(explicit);
      assert.equal(kept.preset, "auto");
      assert.equal(kept.source, "session");
      const view = await host.snapshot();
      assert.equal(view.permission?.preset, "ask");
      assert.equal(view.permission?.source, "default");
    });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a saved patch persists across a reopen; the environment no longer wins", async () => {
  const dataDir = await tempDirectory();
  try {
    await withHost({ dataDir }, async (host) => {
      await host.updateSettings({
        general: { defaultPermission: "read-only" },
        shell: { timeoutSeconds: null, maxTimeoutSeconds: 300, maxOutputBytes: 4096 },
      });
    });
    await withHost(
      { dataDir, settingsEnv: { DURABLE_AGENTS_DEFAULT_PERMISSION: "ask" } },
      async (host) => {
        const view = await host.readSettings();
        assert.equal(view.settings.general.defaultPermission, "read-only");
        assert.equal(view.settings.shell.timeoutSeconds, null);
        assert.equal(view.settings.shell.maxTimeoutSeconds, 300);
        assert.equal(view.settings.shell.maxOutputBytes, 4096);
      },
    );
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("the shell timeout cap is on the wire: default, accepted patch, refused bounds", async () => {
  const dataDir = await tempDirectory();
  try {
    await withHost({ dataDir }, async (host) => {
      assert.equal(
        (await host.readSettings()).settings.shell.maxTimeoutSeconds,
        DEFAULT_SHELL_MAX_TIMEOUT_SECONDS,
      );
      await host.updateSettings({
        shell: { maxTimeoutSeconds: DEFAULT_SHELL_MAX_TIMEOUT_SECONDS + 100 },
      });
      assert.equal((await host.readSettings()).settings.shell.maxTimeoutSeconds, 700);
      for (const value of [0, SHELL_MAX_TIMEOUT_SECONDS_MAX + 1, 1.5]) {
        await assert.rejects(
          () => host.updateSettings({ shell: { maxTimeoutSeconds: value } }),
          /maxTimeoutSeconds/,
        );
      }
      // A refused patch leaves the last accepted value in place.
      assert.equal((await host.readSettings()).settings.shell.maxTimeoutSeconds, 700);
    });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("invalid patches and unknown models are refused without changing the document", async () => {
  const dataDir = await tempDirectory();
  try {
    await withHost({ dataDir }, async (host) => {
      const before = await host.readSettings();
      await assert.rejects(
        () => host.updateSettings({ shell: { maxOutputBytes: 1 } }),
        /maxOutputBytes/,
      );
      await assert.rejects(
        () => host.updateSettings({ general: { defaultModel: "missing-model" } }),
        UnknownModelError,
      );
      assert.deepEqual(await host.readSettings(), before);
    });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a two-entry lsp servers map refuses host open naming the field and every id", async () => {
  const dataDir = await tempDirectory();
  try {
    // One backend cannot honour a second server: the legacy map is refused at open, naming
    // the field and both ids, rather than silently keeping one.
    const document = {
      version: HOST_SETTINGS_VERSION,
      general: { defaultModel: "mock-1", defaultPermission: "auto" },
      agentLoop: { toolExecution: "parallel" },
      shell: { timeoutSeconds: 120, maxOutputBytes: 51_200 },
      compaction: {
        enabled: true,
        reserveTokens: 16_384,
        keepRecentTokens: 20_000,
        backgroundTokens: 32_768,
      },
      retention: { artifactDays: 30 },
      lsp: {
        servers: {
          first: { command: "node", extensionToLanguage: { ".ts": "typescript" } },
          second: { command: "node", extensionToLanguage: { ".ts": "typescriptreact" } },
        },
      },
    };
    await writeFile(join(dataDir, "settings.json"), JSON.stringify(document), "utf8");
    await assert.rejects(
      () => openTestHost({ dataDir }),
      (error: unknown) =>
        error instanceof SettingsError &&
        /settings\.lsp\.servers/.test(error.message) &&
        /first/.test(error.message) &&
        /second/.test(error.message),
    );
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("the first-boot retention setting sweeps old artifacts at open", async () => {
  const dataDir = await tempDirectory();
  try {
    const artifact = join(dataDir, "artifacts", "aaaaaaaaaaaa", "bbbbbbbbbbbbbbbb");
    await mkdir(join(dataDir, "artifacts", "aaaaaaaaaaaa"), { recursive: true });
    await writeFile(artifact, "old", "utf8");
    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1_000);
    await utimes(artifact, old, old);
    await withHost(
      { dataDir, settingsEnv: { DURABLE_AGENTS_ARTIFACT_RETENTION_DAYS: "1" } },
      async () => {
        await assert.rejects(() => access(artifact));
      },
    );
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
