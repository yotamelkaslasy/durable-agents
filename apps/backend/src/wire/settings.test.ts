import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  DEFAULT_SANDBOX_MODE,
  DEFAULT_TERMINAL_SETTINGS,
  type SettingsPatch,
} from "@durable-agents/contracts";
import {
  TerminalSessionService,
  type TerminalBackendSession,
  type TerminalSessionId,
} from "@durable-agents/host-terminal";
import { createConfiguredLsp, type ConfiguredLsp } from "@durable-agents/host-lsp";
import { SettingsError, openHostSettings, type HostSettingsStore } from "../host-settings.js";
import { bindSettingsWire } from "./settings.js";

/**
 * The sandbox-mode fence over the real settings document and the real terminal service:
 * a settings write that changes `sandbox.defaultMode` is refused while any terminal is
 * open or being created, because the spawn-time mode is a PTY's process boundary for its
 * whole life.
 */

class MinimalSession implements TerminalBackendSession {
  motd = "prompt";
  pid = 123;
  startSend() {
    return {
      done: new Promise<never>(() => {}),
      consumeOutput: () => ({ delta: "", truncated: false }),
      cancel: () => true,
    };
  }
  read() {
    return { text: "", totalLines: 0, lineBegin: 0, lineEnd: 0, truncated: false };
  }
  async signal() {
    return { delivered: true as const, targetPgid: 1 };
  }
  status() {
    return { kind: "running" as const };
  }
  async close() {}
}

async function withHost(
  run: (input: {
    settings: HostSettingsStore;
    terminals: TerminalSessionService;
    lspStack: ConfiguredLsp;
    surface: ReturnType<typeof bindSettingsWire>;
    dataDir: string;
  }) => Promise<void>,
): Promise<void> {
  const dataDir = await mkdtemp(join(tmpdir(), "da-settings-fence-"));
  try {
    const settings = await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
      isKnownModel: () => true,
    });
    const terminals = new TerminalSessionService();
    terminals.registerBackend({
      type: "shell",
      spawn: async () => new MinimalSession(),
    });
    const lspStack = createConfiguredLsp(undefined);
    const surface = bindSettingsWire({
      hostSettings: settings,
      terminals,
      lspStack,
      // The settings view now carries the store-wide usage total; a fake host needs a
      // reader for it, exactly as a real one has the opened harness.
      runtime: { usage: async () => ({ models: {}, tools: {} }) },
      context: undefined,
      app: { version: "1.0.0", commit: null },
      view: { permissionKeys: () => [] },
      presentation: {
        rememberPermission: async () => {},
        refreshSession: () => {},
      },
      narratePermission: async () => {},
      report: () => {},
    } as unknown as Parameters<typeof bindSettingsWire>[0]);
    try {
      await run({ settings, terminals, lspStack, surface, dataDir });
    } finally {
      await lspStack.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}

function readMode(dataDir: string): Promise<string> {
  return readFile(join(dataDir, "settings.json"), "utf8").then(
    (raw) => (JSON.parse(raw) as { sandbox: { defaultMode: string } }).sandbox.defaultMode,
  );
}

test("a sandbox-mode change is refused while a terminal session is open", async () => {
  await withHost(async ({ settings, terminals, surface, dataDir }) => {
    const spawned = await terminals.spawn("session-a", { type: "shell", cwd: "/tmp" });
    const patch: SettingsPatch = { sandbox: { defaultMode: "danger-full-access" } };
    await assert.rejects(
      surface.updateSettings(patch),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code: string }).code === "MODE_CHANGE_REFUSED",
    );
    // Nothing was written: the document and the live settings still carry the old mode.
    assert.equal(settings.current().sandbox.defaultMode, DEFAULT_SANDBOX_MODE);
    assert.equal(await readMode(dataDir), DEFAULT_SANDBOX_MODE);
    // An unrelated settings write is not fenced.
    const unrelated = await surface.updateSettings({ retention: { artifactDays: 3 } });
    assert.equal(unrelated.settings.retention.artifactDays, 3);
    // Once the terminal closes, the mode change lands and the returned view states it.
    assert.equal(await terminals.kill("session-a", spawned.sessionId as TerminalSessionId), true);
    const updated = await surface.updateSettings(patch);
    assert.equal(updated.settings.sandbox.defaultMode, "danger-full-access");
    assert.equal(await readMode(dataDir), "danger-full-access");
  });
});

test("a mode change is accepted when the patch repeats the current mode", async () => {
  await withHost(async ({ surface, terminals }) => {
    await terminals.spawn("session-a", { type: "shell", cwd: "/tmp" });
    const same = await surface.updateSettings({
      sandbox: { defaultMode: DEFAULT_SANDBOX_MODE },
    });
    assert.equal(same.settings.sandbox.defaultMode, DEFAULT_SANDBOX_MODE);
  });
});

test("a pending spawn also holds the fence", async () => {
  await withHost(async ({ surface, terminals }) => {
    let resolveSpawn!: (session: MinimalSession) => void;
    const slow = new TerminalSessionService();
    slow.registerBackend({
      type: "shell",
      spawn: () =>
        new Promise<MinimalSession>((resolve) => {
          resolveSpawn = resolve;
        }),
    });
    const pending = slow.spawn("session-b", { type: "shell", cwd: "/tmp" });
    await assert.rejects(
      slow.applyModeChange(() => Promise.resolve()),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code: string }).code === "MODE_CHANGE_REFUSED",
    );
    resolveSpawn(new MinimalSession());
    await pending;
    // The real binder over the slow service is not needed: the fence is the service's.
    assert.equal(terminals.list("session-b").length, 0);
    await surface.updateSettings({ retention: { artifactDays: 4 } });
  });
});

test("a mode write is decided under the fence, so a stale snapshot cannot rewrite a live terminal's mode", async () => {
  await withHost(async ({ surface, terminals, settings }) => {
    // First write commits with no terminal open.
    const first = await surface.updateSettings({ sandbox: { defaultMode: "danger-full-access" } });
    assert.equal(first.settings.sandbox.defaultMode, "danger-full-access");
    // A terminal opens under the committed mode.
    await terminals.spawn("session-a", { type: "shell", cwd: "/tmp" });
    // Repeating the live mode changes nothing and stays valid (upstream's rule).
    const same = await surface.updateSettings({ sandbox: { defaultMode: "danger-full-access" } });
    assert.equal(same.settings.sandbox.defaultMode, "danger-full-access");
    // A write to the pre-first mode is a real change now: refused, not applied.
    const refused = assert.rejects(
      surface.updateSettings({ sandbox: { defaultMode: DEFAULT_SANDBOX_MODE } }),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code: string }).code === "MODE_CHANGE_REFUSED",
    );
    await refused;
    assert.equal(settings.current().sandbox.defaultMode, "danger-full-access");
  });
});
test("a terminal policy patch round-trips through the settings view and the document", async () => {
  await withHost(async ({ surface, dataDir }) => {
    assert.deepEqual((await surface.readSettings()).settings.terminal, DEFAULT_TERMINAL_SETTINGS);
    const updated = await surface.updateSettings({ terminal: { sendTimeoutMs: 45_000 } });
    const merged = { ...DEFAULT_TERMINAL_SETTINGS, sendTimeoutMs: 45_000 };
    assert.deepEqual(updated.settings.terminal, merged);
    const document = JSON.parse(await readFile(join(dataDir, "settings.json"), "utf8")) as {
      terminal: Record<string, unknown>;
    };
    assert.deepEqual(document.terminal, merged);
    // The patch's own bound is enforced before anything is written.
    await assert.rejects(
      () => surface.updateSettings({ terminal: { scrollbackLines: 99 } }),
      /settings\.terminal\.scrollbackLines/,
    );
    assert.deepEqual((await surface.readSettings()).settings.terminal, merged);
  });
});

test("an accepted lsp save reaches the live backend and the document", async () => {
  await withHost(async ({ lspStack, surface, dataDir }) => {
    const server = {
      command: "true",
      extensionToLanguage: { ".ts": "typescript" },
    };
    const updated = await surface.updateSettings({ lsp: { vtsls: server } });
    assert.deepEqual(updated.settings.lsp.vtsls, server);
    assert.deepEqual(lspStack.status(), { command: "true", state: "idle", workspaces: [] });
    assert.deepEqual(JSON.parse(await readFile(join(dataDir, "settings.json"), "utf8")).lsp, {
      vtsls: server,
    });
  });
});

test("a legacy servers save is refused with settings_invalid before the document changes", async () => {
  await withHost(async ({ settings, lspStack, surface }) => {
    const before = settings.current().lsp;
    const legacy = {
      lsp: {
        servers: { typescript: { command: "true", extensionToLanguage: { ".ts": "typescript" } } },
      },
    } as unknown as SettingsPatch;
    await assert.rejects(surface.updateSettings(legacy), (error: unknown) => {
      assert.ok(
        error instanceof SettingsError,
        "expected the typed settings refusal, got " + String(error),
      );
      assert.deepEqual(error.details, { code: "settings_invalid" });
      assert.match(error.message, /settings\.lsp\.servers/);
      assert.match(error.message, /vtsls/);
      return true;
    });
    assert.deepEqual(settings.current().lsp, before);
    assert.equal(lspStack.status(), null);
  });
});
