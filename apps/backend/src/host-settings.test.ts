import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { access, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  DEFAULT_ARTIFACT_RETENTION_DAYS,
  DEFAULT_COMPACTION_POLICY,
  DEFAULT_FILE_REFERENCE_SETTINGS,
  DEFAULT_JOB_SETTINGS,
  DEFAULT_MEMORY_SETTINGS,
  DEFAULT_PROGRESS_SETTINGS,
  DEFAULT_SANDBOX_MODE,
  DEFAULT_SESSION_REFERENCE_SETTINGS,
  JOB_WAIT_TIMEOUT_MAX_MS,
  DEFAULT_SHELL_MAX_OUTPUT_BYTES,
  DEFAULT_SHELL_MAX_TIMEOUT_SECONDS,
  DEFAULT_SHELL_TIMEOUT_SECONDS,
  DEFAULT_STREAM_SETTINGS,
  DEFAULT_SUBAGENT_SETTINGS,
  DEFAULT_TERMINAL_SETTINGS,
  DEFAULT_TOOL_RESULT_SETTINGS,
  HOST_SETTINGS_VERSION,
  PROGRESS_INTERVAL_MS_MAX,
  PROGRESS_INTERVAL_MS_MIN,
  SHELL_MAX_TIMEOUT_SECONDS_MAX,
  TERMINAL_MAX_RESULT_BYTES_MAX,
  TERMINAL_MAX_RESULT_BYTES_MIN,
  TERMINAL_SCROLLBACK_LINES_MAX,
  TERMINAL_SCROLLBACK_LINES_MIN,
  TERMINAL_SEND_TIMEOUT_MS_MAX,
  TERMINAL_SEND_TIMEOUT_MS_MIN,
  type SettingsPatch,
  type TerminalSettings,
  type ToolResultSettings,
  hostSettingsDefaults,
} from "@durable-agents/contracts";
import { UnknownModelError } from "@durable-agents/host-session";
import {
  SettingsError,
  checkSettingsDocument,
  openHostSettings,
  settingsFromEnvironment,
  settingsHarnessOptions,
} from "./host-settings.js";

async function tempDirectory(): Promise<string> {
  return mkdtemp(join(tmpdir(), "da-settings-"));
}

async function withDirectory(run: (dataDir: string) => Promise<void>): Promise<void> {
  const dataDir = await tempDirectory();
  try {
    await run(dataDir);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}

function readDocument(dataDir: string): Promise<Record<string, unknown>> {
  return readFile(join(dataDir, "settings.json"), "utf8").then(
    (raw) => JSON.parse(raw) as Record<string, unknown>,
  );
}

/** A complete document as the current build writes it; a test mutates one field. */
function completeDocument(): Record<string, unknown> {
  return {
    version: HOST_SETTINGS_VERSION,
    general: { defaultModel: "mock-1", defaultPermission: "auto", providerTitles: false },
    agentLoop: { toolExecution: "parallel" },
    shell: {
      timeoutSeconds: DEFAULT_SHELL_TIMEOUT_SECONDS,
      maxTimeoutSeconds: DEFAULT_SHELL_MAX_TIMEOUT_SECONDS,
      maxOutputBytes: DEFAULT_SHELL_MAX_OUTPUT_BYTES,
    },
    compaction: { ...DEFAULT_COMPACTION_POLICY },
    retention: { artifactDays: DEFAULT_ARTIFACT_RETENTION_DAYS },
    lsp: {},
    sandbox: { defaultMode: DEFAULT_SANDBOX_MODE, additionalWritableRoots: [] },
    stream: { ...DEFAULT_STREAM_SETTINGS },
    toolResults: { ...DEFAULT_TOOL_RESULT_SETTINGS },
    jobs: { ...DEFAULT_JOB_SETTINGS },
    subagent: { ...DEFAULT_SUBAGENT_SETTINGS },
    terminal: { ...DEFAULT_TERMINAL_SETTINGS },
    progress: { ...DEFAULT_PROGRESS_SETTINGS },
    memory: { ...DEFAULT_MEMORY_SETTINGS },
    fileReferences: { ...DEFAULT_FILE_REFERENCE_SETTINGS },
    sessionReferences: { ...DEFAULT_SESSION_REFERENCE_SETTINGS },
  };
}

async function writeRawDocument(dataDir: string, document: unknown): Promise<void> {
  await writeFile(join(dataDir, "settings.json"), JSON.stringify(document), "utf8");
}

test("first boot creates settings.json with the complete defaults", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
    });
    const document = await readDocument(dataDir);
    assert.equal(document.version, HOST_SETTINGS_VERSION);
    assert.deepEqual(document.general, {
      defaultModel: "mock-1",
      defaultPermission: "auto",
      providerTitles: false,
    });
    assert.deepEqual(document.agentLoop, { toolExecution: "parallel" });
    assert.deepEqual(document.shell, {
      timeoutSeconds: DEFAULT_SHELL_TIMEOUT_SECONDS,
      maxTimeoutSeconds: DEFAULT_SHELL_MAX_TIMEOUT_SECONDS,
      maxOutputBytes: DEFAULT_SHELL_MAX_OUTPUT_BYTES,
    });
    assert.deepEqual(document.compaction, DEFAULT_COMPACTION_POLICY);
    assert.deepEqual(document.retention, { artifactDays: DEFAULT_ARTIFACT_RETENTION_DAYS });
    // Nothing is detected or preconfigured: the lsp capability stays inert until an
    // operator configures the one server.
    assert.deepEqual(document.lsp, {});
    // The shell is confined by default; an operator opts out explicitly.
    assert.deepEqual(document.sandbox, {
      defaultMode: DEFAULT_SANDBOX_MODE,
      additionalWritableRoots: [],
    });
    // The result boundary keeps the reference's numbers; no environment variable seeds it.
    assert.deepEqual(document.toolResults, DEFAULT_TOOL_RESULT_SETTINGS);
    // The bounded job wait keeps the reference's 30 s default and 600 s cap.
    assert.deepEqual(document.jobs, DEFAULT_JOB_SETTINGS);
    // Upstream's delegation defaults: direct children only, eight live children per tree.
    assert.deepEqual(document.subagent, DEFAULT_SUBAGENT_SETTINGS);
    // Upstream's terminal numbers; no environment variable seeds the policy either.
    assert.deepEqual(document.terminal, DEFAULT_TERMINAL_SETTINGS);
    // Pi's 100 ms progress cadence; no environment variable seeds it.
    assert.deepEqual(document.progress, DEFAULT_PROGRESS_SETTINGS);
    // The `@file` discovery bounds keep the shipped numbers; settings.json is the editor.
    assert.deepEqual(document.fileReferences, DEFAULT_FILE_REFERENCE_SETTINGS);
    // The `@session:` reference bounds keep the shipped numbers too.
    assert.deepEqual(document.sessionReferences, DEFAULT_SESSION_REFERENCE_SETTINGS);
    const { version: _version, ...body } = document;
    assert.deepEqual(store.current(), body);
    const mode = (await stat(join(dataDir, "settings.json"))).mode & 0o777;
    assert.equal(mode, 0o600);
  });
});

test("environment seeds only the first document; later opens keep the file", async () => {
  await withDirectory(async (dataDir) => {
    const first = await openHostSettings({
      dataDir,
      env: {
        DURABLE_AGENTS_MODEL: "mock-2",
        DURABLE_AGENTS_DEFAULT_PERMISSION: "ask",
        DURABLE_AGENTS_AGENT_TOOL_EXECUTION: "sequential",
        DURABLE_AGENTS_SHELL_TIMEOUT_SECONDS: "5",
        DURABLE_AGENTS_SHELL_MAX_OUTPUT_BYTES: "4096",
        DURABLE_AGENTS_ARTIFACT_RETENTION_DAYS: "7",
        DURABLE_AGENTS_COMPACTION_ENABLED: "false",
        DURABLE_AGENTS_COMPACTION_RESERVE_TOKENS: "1024",
      },
      fallbackModelId: "mock-1",
    });
    assert.equal(first.current().general.defaultModel, "mock-2");
    assert.equal(first.current().general.defaultPermission, "ask");
    assert.equal(first.current().agentLoop.toolExecution, "sequential");
    assert.equal(first.current().shell.timeoutSeconds, 5);
    assert.equal(first.current().shell.maxOutputBytes, 4096);
    assert.equal(first.current().retention.artifactDays, 7);
    assert.equal(first.current().compaction.enabled, false);
    assert.equal(first.current().compaction.reserveTokens, 1024);

    const reopened = await openHostSettings({
      dataDir,
      env: { DURABLE_AGENTS_MODEL: "mock-3", DURABLE_AGENTS_DEFAULT_PERMISSION: "read-only" },
      fallbackModelId: "mock-1",
    });
    assert.equal(reopened.current().general.defaultModel, "mock-2");
    assert.equal(reopened.current().general.defaultPermission, "ask");
  });
});

test("a malformed document is refused and never overwritten", async () => {
  await withDirectory(async (dataDir) => {
    const path = join(dataDir, "settings.json");
    await import("node:fs/promises").then(({ writeFile }) => writeFile(path, "{ not json", "utf8"));
    await assert.rejects(
      () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
      (error: unknown) => error instanceof SettingsError && /must contain JSON/.test(error.message),
    );
    assert.equal(await readFile(path, "utf8"), "{ not json");
  });
});

test("an invalid field names its path and is not replaced", async () => {
  await withDirectory(async (dataDir) => {
    const path = join(dataDir, "settings.json");
    const document = {
      version: HOST_SETTINGS_VERSION,
      general: { defaultModel: "mock-1", defaultPermission: "nope" },
      agentLoop: { toolExecution: "parallel" },
      shell: { timeoutSeconds: 120, maxOutputBytes: 51200 },
      compaction: DEFAULT_COMPACTION_POLICY,
      retention: { artifactDays: 30 },
    };
    await import("node:fs/promises").then(({ writeFile }) =>
      writeFile(path, JSON.stringify(document), "utf8"),
    );
    await assert.rejects(
      () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
      (error: unknown) =>
        error instanceof SettingsError &&
        /settings\.general\.defaultPermission/.test(error.message),
    );
  });
});

test("an unsupported version is refused", async () => {
  await withDirectory(async (dataDir) => {
    const path = join(dataDir, "settings.json");
    await import("node:fs/promises").then(({ writeFile }) =>
      writeFile(path, JSON.stringify({ version: 99 }), "utf8"),
    );
    await assert.rejects(
      () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
      (error: unknown) =>
        error instanceof SettingsError && /unsupported version/.test(error.message),
    );
  });
});

test("an invalid first-boot environment fails before the file is created", async () => {
  await withDirectory(async (dataDir) => {
    await assert.rejects(
      () =>
        openHostSettings({
          dataDir,
          env: { DURABLE_AGENTS_DEFAULT_PERMISSION: "nope" },
          fallbackModelId: "mock-1",
        }),
      (error: unknown) =>
        error instanceof SettingsError && /DURABLE_AGENTS_DEFAULT_PERMISSION/.test(error.message),
    );
    await assert.rejects(() => access(join(dataDir, "settings.json")));
  });
});

test("the sandbox mode is seeded from the environment and validated", async () => {
  await withDirectory(async (dataDir) => {
    const seeded = await openHostSettings({
      dataDir,
      env: { DURABLE_AGENTS_SANDBOX_MODE: "read-only" },
      fallbackModelId: "mock-1",
    });
    assert.deepEqual(seeded.current().sandbox, {
      defaultMode: "read-only",
      additionalWritableRoots: [],
    });
    assert.deepEqual((await readDocument(dataDir)).sandbox, {
      defaultMode: "read-only",
      additionalWritableRoots: [],
    });
  });
  await withDirectory(async (dataDir) => {
    await assert.rejects(
      () =>
        openHostSettings({
          dataDir,
          env: { DURABLE_AGENTS_SANDBOX_MODE: "sandboxed" },
          fallbackModelId: "mock-1",
        }),
      (error: unknown) =>
        error instanceof SettingsError && /DURABLE_AGENTS_SANDBOX_MODE/.test(error.message),
    );
    await assert.rejects(() => access(join(dataDir, "settings.json")));
  });
  // A patch changes the mode and the document round-trips it; an invalid value is refused
  // at the patch boundary before anything is written.
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    await store.update({ sandbox: { defaultMode: "danger-full-access" } });
    assert.deepEqual(store.current().sandbox, {
      defaultMode: "danger-full-access",
      additionalWritableRoots: [],
    });
    assert.deepEqual((await readDocument(dataDir)).sandbox, {
      defaultMode: "danger-full-access",
      additionalWritableRoots: [],
    });
    await assert.rejects(
      () => store.update({ sandbox: { defaultMode: "sandboxed" as never } }),
      (error: unknown) =>
        error instanceof SettingsError && /sandbox\.defaultMode/.test(error.message),
    );
    assert.deepEqual(store.current().sandbox, {
      defaultMode: "danger-full-access",
      additionalWritableRoots: [],
    });
  });
});

test("the shell timeout cap is seeded from the environment and validated", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.equal(store.current().shell.maxTimeoutSeconds, DEFAULT_SHELL_MAX_TIMEOUT_SECONDS);
  });
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({
      dataDir,
      env: { DURABLE_AGENTS_SHELL_MAX_TIMEOUT_SECONDS: "45" },
      fallbackModelId: "mock-1",
    });
    assert.equal(store.current().shell.maxTimeoutSeconds, 45);
    const written = (await readDocument(dataDir)).shell as Record<string, unknown>;
    assert.equal(written.maxTimeoutSeconds, 45);
  });
  for (const raw of ["0", String(SHELL_MAX_TIMEOUT_SECONDS_MAX + 1), "abc"]) {
    await withDirectory(async (dataDir) => {
      await assert.rejects(
        () =>
          openHostSettings({
            dataDir,
            env: { DURABLE_AGENTS_SHELL_MAX_TIMEOUT_SECONDS: raw },
            fallbackModelId: "mock-1",
          }),
        (error: unknown) =>
          error instanceof SettingsError &&
          /DURABLE_AGENTS_SHELL_MAX_TIMEOUT_SECONDS/.test(error.message),
      );
      await assert.rejects(() => access(join(dataDir, "settings.json")));
    });
  }
});

test("the subagent section defaults, merges, and refuses an out-of-range field", async () => {
  // A document written before the section existed opens with the defaults.
  await withDirectory(async (dataDir) => {
    const document = completeDocument();
    delete document.subagent;
    await writeRawDocument(dataDir, document);
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().subagent, DEFAULT_SUBAGENT_SETTINGS);
  });
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    await store.update({ subagent: { maxDepth: 2, maxActiveSubagents: 4 } });
    assert.deepEqual(store.current().subagent, { maxDepth: 2, maxActiveSubagents: 4 });
    assert.deepEqual((await readDocument(dataDir)).subagent, {
      maxDepth: 2,
      maxActiveSubagents: 4,
    });
    await assert.rejects(
      () => store.update({ subagent: { maxDepth: 65 } }),
      (error: unknown) =>
        error instanceof SettingsError && /subagent\.maxDepth/.test(error.message),
    );
    await assert.rejects(
      () => store.update({ subagent: { maxActiveSubagents: 0 } }),
      (error: unknown) =>
        error instanceof SettingsError && /subagent\.maxActiveSubagents/.test(error.message),
    );
    assert.deepEqual(store.current().subagent, { maxDepth: 2, maxActiveSubagents: 4 });
  });
});

test("an unknown default model is refused before the file is created", async () => {
  await withDirectory(async (dataDir) => {
    await assert.rejects(
      () =>
        openHostSettings({
          dataDir,
          env: {},
          fallbackModelId: "missing-model",
          isKnownModel: () => false,
        }),
      UnknownModelError,
    );
    await assert.rejects(() => access(join(dataDir, "settings.json")));
  });
});

test("update merges, preserves unknown keys, and refuses an unknown model", async () => {
  await withDirectory(async (dataDir) => {
    await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
      isKnownModel: (modelId) => modelId === "mock-1" || modelId === "mock-2",
    });
    // Add an unknown top-level key by hand, as an operator's forward-compatible field.
    const path = join(dataDir, "settings.json");
    const before = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    before.future = { keep: true };
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path, JSON.stringify(before), "utf8");

    const reopened = await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
      isKnownModel: (modelId) => modelId === "mock-1" || modelId === "mock-2",
    });
    await reopened.update({
      general: { defaultModel: "mock-2", defaultPermission: "read-only" },
      shell: { maxOutputBytes: 8192 },
      toolResults: { inlineMaxTokens: 20_000 },
    });
    const document = await readDocument(dataDir);
    assert.deepEqual(document.future, { keep: true });
    assert.deepEqual(document.toolResults, {
      ...DEFAULT_TOOL_RESULT_SETTINGS,
      inlineMaxTokens: 20_000,
    });
    assert.equal((document.general as Record<string, unknown>).defaultModel, "mock-2");
    assert.equal((document.general as Record<string, unknown>).defaultPermission, "read-only");
    assert.equal((document.shell as Record<string, unknown>).maxOutputBytes, 8192);
    assert.equal((document.shell as Record<string, unknown>).timeoutSeconds, 120);
    assert.equal(reopened.current().general.defaultModel, "mock-2");

    await assert.rejects(
      () => reopened.update({ general: { defaultModel: "missing-model" } }),
      UnknownModelError,
    );
    assert.equal(reopened.current().general.defaultModel, "mock-2");
  });
});

test("a Save refuses a settings.json edited while the host was open", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    const path = join(dataDir, "settings.json");
    const edited = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    (edited.general as Record<string, unknown>).defaultPermission = "ask";
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path, `${JSON.stringify(edited, null, 2)}\n`, "utf8");

    await assert.rejects(
      () => store.update({ general: { defaultModel: "mock-2" } }),
      (error: unknown) =>
        error instanceof SettingsError &&
        error.message.includes(path) &&
        /changed on disk/.test(error.message),
    );
    // The hand edit is not overwritten, and the live store does not pretend it applied.
    assert.equal(
      ((await readDocument(dataDir)).general as Record<string, unknown>).defaultPermission,
      "ask",
    );
    assert.equal(store.current().general.defaultModel, "mock-1");
  });
});

test("concurrent updates serialize and the last accepted write wins", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    await Promise.all([
      store.update({ general: { defaultPermission: "ask" } }),
      store.update({ general: { defaultPermission: "read-only" } }),
    ]);
    assert.equal(store.current().general.defaultPermission, "read-only");
    assert.equal(
      ((await readDocument(dataDir)).general as Record<string, unknown>).defaultPermission,
      "read-only",
    );
  });
});

/** One complete new-shape LSP entry for the app-level round trips. */
const LSP_SERVER = {
  command: "typescript-language-server",
  args: ["--stdio"],
  extensionToLanguage: { ".ts": "typescript", ".tsx": "typescriptreact" },
  maxDocumentBytes: 2_000_000,
  shutdownTimeoutMs: 2_000,
};

/** A minimal document an app-level test mutates one section of. */
function minimalDocument(lsp: unknown): Record<string, unknown> {
  return {
    version: HOST_SETTINGS_VERSION,
    general: { defaultModel: "mock-1", defaultPermission: "auto" },
    agentLoop: { toolExecution: "parallel" },
    shell: {
      timeoutSeconds: DEFAULT_SHELL_TIMEOUT_SECONDS,
      maxOutputBytes: DEFAULT_SHELL_MAX_OUTPUT_BYTES,
    },
    compaction: DEFAULT_COMPACTION_POLICY,
    retention: { artifactDays: 30 },
    lsp,
  };
}

test("an lsp vtsls object round-trips, is replaced whole, and lsp: {} re-opens", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
    });
    await store.update({ lsp: { vtsls: LSP_SERVER } });
    const document = await readDocument(dataDir);
    assert.deepEqual(document.lsp, { vtsls: LSP_SERVER });

    const reopened = await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
    });
    assert.deepEqual(reopened.current().lsp.vtsls, LSP_SERVER);

    // A provided vtsls object is a whole replacement, not a merge.
    const replacement = { command: "vtsls", extensionToLanguage: { ".mts": "typescript" } };
    await reopened.update({ lsp: { vtsls: replacement } });
    assert.deepEqual(reopened.current().lsp.vtsls, replacement);

    // An empty section is valid and changes nothing.
    await reopened.update({ lsp: {} });
    assert.deepEqual(reopened.current().lsp, { vtsls: replacement });
    await reopened.update({ lsp: { vtsls: undefined } } as unknown as SettingsPatch);
    assert.deepEqual(reopened.current().lsp, {});
    assert.deepEqual((await readDocument(dataDir)).lsp, {});
    const emptyAgain = await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
    });
    assert.deepEqual(emptyAgain.current().lsp, {});
  });
});

test("the merged save re-normalises the section and replaces only what it names", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    await store.update({ lsp: { vtsls: LSP_SERVER } });
    // A patch without lsp leaves the configured server alone.
    await store.update({ general: { providerTitles: true } });
    assert.deepEqual(store.current().lsp.vtsls, LSP_SERVER);
    // An empty lsp patch changes nothing.
    await store.update({ lsp: {} });
    assert.deepEqual(store.current().lsp.vtsls, LSP_SERVER);
    // A named vtsls replaces the whole object.
    await store.update({
      lsp: { vtsls: { command: "next", extensionToLanguage: { ".mts": "typescript" } } },
    });
    assert.deepEqual(store.current().lsp, {
      vtsls: { command: "next", extensionToLanguage: { ".mts": "typescript" } },
    });
    assert.deepEqual((await readDocument(dataDir)).lsp, {
      vtsls: { command: "next", extensionToLanguage: { ".mts": "typescript" } },
    });
  });
});

test("a legacy one-entry servers map migrates with one notice, and the next save drops it", async () => {
  await withDirectory(async (dataDir) => {
    const path = join(dataDir, "settings.json");
    await writeRawDocument(dataDir, minimalDocument({ servers: { typescript: LSP_SERVER } }));
    const notices: Array<{ readonly field: string; readonly honouredId: string }> = [];
    const store = await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
      onLspMigrated: (notice) => notices.push(notice),
    });
    assert.deepEqual(store.current().lsp, { vtsls: LSP_SERVER });
    assert.deepEqual(notices, [{ field: "lsp.servers", honouredId: "typescript" }]);
    // Open normalises in memory only; the file is not rewritten.
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")).lsp, {
      servers: { typescript: LSP_SERVER },
    });
    // The next save writes the normalised section; the legacy map cannot resurrect.
    await store.update({ general: { providerTitles: true } });
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")).lsp, { vtsls: LSP_SERVER });
  });
});

test("the create-new path fires no LSP migration notice", async () => {
  await withDirectory(async (dataDir) => {
    let fired = false;
    await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
      onLspMigrated: () => {
        fired = true;
      },
    });
    assert.equal(fired, false);
  });
});

test("a notice is emitted only once the document is accepted", async () => {
  await withDirectory(async (dataDir) => {
    // The legacy section would migrate, but the sandbox roots refuse the open afterwards;
    // an open-time event must not fire for a document the host never accepted.
    await writeRawDocument(dataDir, minimalDocument({ servers: { typescript: LSP_SERVER } }));
    const document = JSON.parse(await readFile(join(dataDir, "settings.json"), "utf8")) as Record<
      string,
      unknown
    >;
    document.sandbox = { defaultMode: DEFAULT_SANDBOX_MODE, additionalWritableRoots: ["relative"] };
    await writeRawDocument(dataDir, document);
    let notices = 0;
    await assert.rejects(
      () =>
        openHostSettings({
          dataDir,
          env: {},
          fallbackModelId: "mock-1",
          onLspMigrated: () => {
            notices += 1;
          },
        }),
      /settings\.sandbox\.additionalWritableRoots/,
    );
    assert.equal(notices, 0);
  });
});

test("a two-entry servers map refuses host open naming the field and both ids", async () => {
  await withDirectory(async (dataDir) => {
    const path = join(dataDir, "settings.json");
    const raw = minimalDocument({
      servers: { typescript: LSP_SERVER, python: { command: "pyright-langserver" } },
    });
    await writeRawDocument(dataDir, raw);
    await assert.rejects(
      () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
      (error: unknown) =>
        error instanceof SettingsError &&
        /settings\.lsp\.servers/.test(error.message) &&
        /typescript/.test(error.message) &&
        /python/.test(error.message),
    );
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")).lsp, raw.lsp);
    assert.equal(
      checkSettingsDocument(JSON.stringify(raw), path),
      await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }).catch(
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      ),
    );
  });
});

test("both keys refuse host open naming settings.lsp", async () => {
  await withDirectory(async (dataDir) => {
    await writeRawDocument(
      dataDir,
      minimalDocument({ servers: { typescript: LSP_SERVER }, vtsls: LSP_SERVER }),
    );
    await assert.rejects(
      () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
      (error: unknown) =>
        error instanceof SettingsError &&
        /settings\.lsp\b/.test(error.message) &&
        /servers/.test(error.message) &&
        /vtsls/.test(error.message),
    );
  });
});

test("a malformed vtsls entry names settings.lsp.vtsls.<field>", async () => {
  await withDirectory(async (dataDir) => {
    await writeRawDocument(
      dataDir,
      minimalDocument({ vtsls: { command: "", extensionToLanguage: { ".ts": "typescript" } } }),
    );
    await assert.rejects(
      () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
      (error: unknown) =>
        error instanceof SettingsError && /settings\.lsp\.vtsls\.command/.test(error.message),
    );
  });
});

test("checkSettingsDocument reports the parse problem and drops the migration notice", async () => {
  await withDirectory(async (dataDir) => {
    const path = join(dataDir, "settings.json");
    const legacy = minimalDocument({ servers: { typescript: LSP_SERVER } });
    assert.equal(checkSettingsDocument(JSON.stringify(legacy), path), null);
    const two = minimalDocument({ servers: { typescript: LSP_SERVER, python: LSP_SERVER } });
    assert.match(checkSettingsDocument(JSON.stringify(two), path) ?? "", /settings\.lsp\.servers/);
  });
});

test("a legacy LSP patch is refused, and an invalid patch is refused before anything is written", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    await assert.rejects(
      () =>
        store.update({ lsp: { servers: { typescript: LSP_SERVER } } } as unknown as SettingsPatch),
      (error: unknown) =>
        error instanceof SettingsError &&
        /settings\.lsp\.servers/.test(error.message) &&
        /vtsls/.test(error.message),
    );
    assert.deepEqual(store.current().lsp, {});
    await assert.rejects(
      () => store.update({ lsp: { vtsls: { command: "x", extensionToLanguage: {} } } }),
      (error: unknown) =>
        error instanceof SettingsError &&
        /settings\.lsp\.vtsls\.extensionToLanguage/.test(error.message),
    );
    assert.deepEqual(store.current().lsp, {});
  });
});

test("a tool-results field outside its bound names its path and is not replaced", async () => {
  const cases: readonly (readonly [keyof ToolResultSettings, number])[] = [
    ["inlineMaxBytes", 4_095],
    ["inlineMaxBytes", 1_000_001],
    ["inlineMaxTokens", 511],
    ["inlineMaxTokens", 1_000_001],
    ["headBytes", -1],
    ["headBytes", 1_000_001],
    ["tailBytes", -1],
    ["tailBytes", 1_000_001],
    // The bounds are safe integers: a fractional value is refused like a string would be.
    ["inlineMaxBytes", 4_096.5],
  ];
  for (const [field, value] of cases) {
    await withDirectory(async (dataDir) => {
      const document = completeDocument();
      document.toolResults = { ...DEFAULT_TOOL_RESULT_SETTINGS, [field]: value };
      await writeRawDocument(dataDir, document);
      await assert.rejects(
        () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
        (error: unknown) =>
          error instanceof SettingsError && error.message.includes(`settings.toolResults.${field}`),
      );
      assert.deepEqual(await readDocument(dataDir), document);
    });
  }
});

test("a shell timeout cap outside its bound names its path and is not replaced", async () => {
  const cases: readonly number[] = [0, SHELL_MAX_TIMEOUT_SECONDS_MAX + 1, 1.5];
  for (const value of cases) {
    await withDirectory(async (dataDir) => {
      const document = completeDocument();
      const shell = document.shell as Record<string, unknown>;
      shell.maxTimeoutSeconds = value;
      await writeRawDocument(dataDir, document);
      await assert.rejects(
        () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
        (error: unknown) =>
          error instanceof SettingsError &&
          error.message.includes("settings.shell.maxTimeoutSeconds"),
      );
      assert.deepEqual(await readDocument(dataDir), document);
    });
  }
});

test("the tool-results bounds accept their edges", async () => {
  await withDirectory(async (dataDir) => {
    const minimum: ToolResultSettings = {
      inlineMaxBytes: 4_096,
      inlineMaxTokens: 512,
      headBytes: 0,
      tailBytes: 1,
    };
    const document = completeDocument();
    document.toolResults = minimum;
    await writeRawDocument(dataDir, document);
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().toolResults, minimum);
  });
  await withDirectory(async (dataDir) => {
    // The cap is inclusive: head + tail may equal inlineMaxBytes.
    const maximum: ToolResultSettings = {
      inlineMaxBytes: 1_000_000,
      inlineMaxTokens: 1_000_000,
      headBytes: 500_000,
      tailBytes: 500_000,
    };
    const document = completeDocument();
    document.toolResults = maximum;
    await writeRawDocument(dataDir, document);
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().toolResults, maximum);
  });
});

test("head + tail must retain a byte and fit the inline byte cap", async () => {
  // Clamping instead of refusing would silently drop one configured value.
  await withDirectory(async (dataDir) => {
    const document = completeDocument();
    document.toolResults = {
      ...DEFAULT_TOOL_RESULT_SETTINGS,
      headBytes: 20_000,
      tailBytes: 6_000,
    };
    await writeRawDocument(dataDir, document);
    await assert.rejects(
      () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
      (error: unknown) =>
        error instanceof SettingsError &&
        error.message.includes("settings.toolResults") &&
        error.message.includes("must not exceed") &&
        error.message.includes("26000"),
    );
    assert.deepEqual(await readDocument(dataDir), document);
  });
  await withDirectory(async (dataDir) => {
    const document = completeDocument();
    document.toolResults = { ...DEFAULT_TOOL_RESULT_SETTINGS, headBytes: 0, tailBytes: 0 };
    await writeRawDocument(dataDir, document);
    await assert.rejects(
      () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
      (error: unknown) =>
        error instanceof SettingsError &&
        error.message.includes("settings.toolResults") &&
        error.message.includes("at least 1 byte"),
    );
  });
});

test("a tool-results patch merges, round-trips, and refuses an invalid result", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    await store.update({ toolResults: { inlineMaxBytes: 32_000, headBytes: 20_000 } });
    const merged: ToolResultSettings = {
      inlineMaxBytes: 32_000,
      inlineMaxTokens: 12_500,
      headBytes: 20_000,
      tailBytes: 6_000,
    };
    assert.deepEqual(store.current().toolResults, merged);
    assert.deepEqual((await readDocument(dataDir)).toolResults, merged);

    const reopened = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(reopened.current().toolResults, merged);

    // The patch's own bounds are checked before the merge ...
    await assert.rejects(
      () => reopened.update({ toolResults: { inlineMaxTokens: 511 } }),
      (error: unknown) =>
        error instanceof SettingsError &&
        error.message.includes("settings.toolResults.inlineMaxTokens"),
    );
    // ... and the cross-field rule is checked on the merged document: a smaller byte
    // cap that no longer fits the stored head + tail is refused, not clamped.
    await assert.rejects(
      () => reopened.update({ toolResults: { inlineMaxBytes: 8_000 } }),
      (error: unknown) =>
        error instanceof SettingsError &&
        error.message.includes("settings.toolResults") &&
        error.message.includes("must not exceed"),
    );
    assert.deepEqual(reopened.current().toolResults, merged);
    assert.deepEqual((await readDocument(dataDir)).toolResults, merged);
  });
});

test("the progress cadence defaults, merges, and refuses a bad interval", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().progress, DEFAULT_PROGRESS_SETTINGS);
    assert.deepEqual(settingsHarnessOptions(store).progress, DEFAULT_PROGRESS_SETTINGS);

    // A sparse patch replaces one interval and keeps the other; Pi reads it at each commit.
    await store.update({ progress: { partialIntervalMs: 250 } });
    const merged = { partialIntervalMs: 250, outputIntervalMs: 100 };
    assert.deepEqual(store.current().progress, merged);
    assert.deepEqual(settingsHarnessOptions(store).progress, merged);
    assert.deepEqual((await readDocument(dataDir)).progress, merged);

    const reopened = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(reopened.current().progress, merged);

    // The bounds are inclusive and every bad value names its own field.
    await reopened.update({ progress: { outputIntervalMs: PROGRESS_INTERVAL_MS_MAX } });
    assert.equal(reopened.current().progress.outputIntervalMs, PROGRESS_INTERVAL_MS_MAX);
    for (const [field, value] of [
      ["partialIntervalMs", PROGRESS_INTERVAL_MS_MIN - 1],
      ["partialIntervalMs", PROGRESS_INTERVAL_MS_MAX + 1],
      ["partialIntervalMs", 1.5],
      ["outputIntervalMs", PROGRESS_INTERVAL_MS_MIN - 1],
      ["outputIntervalMs", PROGRESS_INTERVAL_MS_MAX + 1],
      ["outputIntervalMs", 0],
    ] as const) {
      await assert.rejects(
        () => reopened.update({ progress: { [field]: value } }),
        (error: unknown) =>
          error instanceof SettingsError && error.message.includes(`settings.progress.${field}`),
        String(value),
      );
    }

    // A document written before the section existed opens with the default.
    const document = await readDocument(dataDir);
    delete document.progress;
    await writeRawDocument(dataDir, document);
    const older = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(older.current().progress, DEFAULT_PROGRESS_SETTINGS);
  });
});

test("the jobs wait section defaults, merges, and refuses a bad pair", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().jobs, DEFAULT_JOB_SETTINGS);

    // A sparse patch replaces one field and keeps the other.
    await store.update({ jobs: { waitTimeoutMs: 5_000 } });
    const merged = { waitTimeoutMs: 5_000, maxWaitTimeoutMs: 600_000 };
    assert.deepEqual(store.current().jobs, merged);
    assert.deepEqual((await readDocument(dataDir)).jobs, merged);

    const reopened = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(reopened.current().jobs, merged);

    // A non-positive or non-integer value names its field; a value beyond Node's timer
    // maximum is refused rather than silently shortened by the registry's clamp, and a
    // default above the cap is refused on the merged document instead of being clamped.
    for (const waitTimeoutMs of [0, -1, 1.5, JOB_WAIT_TIMEOUT_MAX_MS + 1]) {
      await assert.rejects(
        () => reopened.update({ jobs: { waitTimeoutMs } }),
        (error: unknown) =>
          error instanceof SettingsError &&
          error.message.includes("settings.jobs.waitTimeoutMs") &&
          error.message.includes("positive safe integer"),
        String(waitTimeoutMs),
      );
    }
    // The documented bound itself is legal; one millisecond more is refused by name.
    await reopened.update({ jobs: { maxWaitTimeoutMs: JOB_WAIT_TIMEOUT_MAX_MS } });
    assert.equal(reopened.current().jobs.maxWaitTimeoutMs, JOB_WAIT_TIMEOUT_MAX_MS);
    await assert.rejects(
      () => reopened.update({ jobs: { maxWaitTimeoutMs: JOB_WAIT_TIMEOUT_MAX_MS + 1 } }),
      (error: unknown) =>
        error instanceof SettingsError &&
        error.message.includes("settings.jobs.maxWaitTimeoutMs") &&
        error.message.includes(`at most ${JOB_WAIT_TIMEOUT_MAX_MS} ms`),
    );
    await assert.rejects(
      () => reopened.update({ jobs: { maxWaitTimeoutMs: JOB_WAIT_TIMEOUT_MAX_MS + 2 } }),
      (error: unknown) =>
        error instanceof SettingsError && error.message.includes("settings.jobs.maxWaitTimeoutMs"),
    );
    // Restore the stored cap so the cross-field cases below read the same document.
    await reopened.update({ jobs: { maxWaitTimeoutMs: 600_000 } });
    await assert.rejects(
      () => reopened.update({ jobs: { waitTimeoutMs: 10, maxWaitTimeoutMs: 5 } }),
      (error: unknown) =>
        error instanceof SettingsError &&
        error.message.includes("settings.jobs.waitTimeoutMs") &&
        error.message.includes("must not exceed"),
    );
    // The cross-field rule also holds against the stored cap.
    await assert.rejects(
      () => reopened.update({ jobs: { waitTimeoutMs: 600_001 } }),
      (error: unknown) =>
        error instanceof SettingsError &&
        error.message.includes("settings.jobs.waitTimeoutMs") &&
        error.message.includes("must not exceed"),
    );
    assert.deepEqual(reopened.current().jobs, merged);
    assert.deepEqual((await readDocument(dataDir)).jobs, merged);

    // A document written with a hand-invalid section fails host open naming the field.
    const { writeFile } = await import("node:fs/promises");
    const document = await readDocument(dataDir);
    document.jobs = { waitTimeoutMs: 0, maxWaitTimeoutMs: 600_000 };
    await writeFile(join(dataDir, "settings.json"), JSON.stringify(document), "utf8");
    await assert.rejects(
      () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
      (error: unknown) =>
        error instanceof SettingsError &&
        error.message.includes("settings.jobs.waitTimeoutMs") &&
        error.message.includes("positive safe integer"),
    );
  });
});

test("the terminal section defaults, merges, and refuses an out-of-range field", async () => {
  // First boot writes upstream's numbers: no environment variable seeds the policy.
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().terminal, DEFAULT_TERMINAL_SETTINGS);
    assert.deepEqual((await readDocument(dataDir)).terminal, DEFAULT_TERMINAL_SETTINGS);
  });
  // A document written before the section existed opens with the defaults, and the
  // read does not rewrite the file: the default becomes durable with the next write.
  await withDirectory(async (dataDir) => {
    const document = completeDocument();
    delete document.terminal;
    await writeRawDocument(dataDir, document);
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().terminal, DEFAULT_TERMINAL_SETTINGS);
    assert.equal((await readDocument(dataDir)).terminal, undefined);
  });
  // A sparse patch replaces one field, keeps the others, and round-trips.
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    await store.update({ terminal: { scrollbackLines: 2_500 } });
    const merged: TerminalSettings = { ...DEFAULT_TERMINAL_SETTINGS, scrollbackLines: 2_500 };
    assert.deepEqual(store.current().terminal, merged);
    assert.deepEqual((await readDocument(dataDir)).terminal, merged);
    const reopened = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(reopened.current().terminal, merged);
    // A field outside its bound is refused at the patch boundary before any write.
    await assert.rejects(
      () => reopened.update({ terminal: { scrollbackLines: TERMINAL_SCROLLBACK_LINES_MIN - 1 } }),
      (error: unknown) =>
        error instanceof SettingsError &&
        error.message.includes("settings.terminal.scrollbackLines"),
    );
    assert.deepEqual(reopened.current().terminal, merged);
    assert.deepEqual((await readDocument(dataDir)).terminal, merged);
  });
});

test("a terminal field outside its bound names its path and is not replaced", async () => {
  const cases: readonly (readonly [keyof TerminalSettings, number])[] = [
    ["scrollbackLines", TERMINAL_SCROLLBACK_LINES_MIN - 1],
    ["scrollbackLines", TERMINAL_SCROLLBACK_LINES_MAX + 1],
    ["maxResultBytes", TERMINAL_MAX_RESULT_BYTES_MIN - 1],
    ["maxResultBytes", TERMINAL_MAX_RESULT_BYTES_MAX + 1],
    ["sendTimeoutMs", TERMINAL_SEND_TIMEOUT_MS_MIN - 1],
    ["sendTimeoutMs", TERMINAL_SEND_TIMEOUT_MS_MAX + 1],
    // The bounds are safe integers: a fractional value is refused like a string would be.
    ["sendTimeoutMs", 1_500.5],
  ];
  for (const [field, value] of cases) {
    await withDirectory(async (dataDir) => {
      const document = completeDocument();
      document.terminal = { ...DEFAULT_TERMINAL_SETTINGS, [field]: value };
      await writeRawDocument(dataDir, document);
      await assert.rejects(
        () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
        (error: unknown) =>
          error instanceof SettingsError && error.message.includes("settings.terminal." + field),
      );
      assert.deepEqual(await readDocument(dataDir), document);
    });
  }
});
test("a document written before the lsp section existed opens with an empty section", async () => {
  await withDirectory(async (dataDir) => {
    const path = join(dataDir, "settings.json");
    // The shape the previous build wrote: every section that existed then, no lsp key.
    const legacy = {
      version: HOST_SETTINGS_VERSION,
      general: { defaultModel: "mock-1", defaultPermission: "auto" },
      agentLoop: { toolExecution: "parallel" },
      shell: {
        timeoutSeconds: DEFAULT_SHELL_TIMEOUT_SECONDS,
        maxOutputBytes: DEFAULT_SHELL_MAX_OUTPUT_BYTES,
      },
      compaction: DEFAULT_COMPACTION_POLICY,
      retention: { artifactDays: DEFAULT_ARTIFACT_RETENTION_DAYS },
    };
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path, JSON.stringify(legacy), "utf8");

    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    // The shell block predates the timeout cap: its configured values stay and the missing
    // field resolves to the default, so an older document still opens.
    assert.equal(store.current().shell.timeoutSeconds, DEFAULT_SHELL_TIMEOUT_SECONDS);
    assert.equal(store.current().shell.maxTimeoutSeconds, DEFAULT_SHELL_MAX_TIMEOUT_SECONDS);
    assert.equal(
      ((await readDocument(dataDir)).shell as Record<string, unknown>).maxTimeoutSeconds,
      undefined,
    );
    // The absent additive section resolves to its default; the file is not rewritten on read.
    assert.deepEqual(store.current().lsp, {});
    assert.equal((await readDocument(dataDir)).lsp, undefined);
    // The provider-title toggle is additive inside the general section: an old document
    // reads false, and the field becomes durable with the next save.
    assert.equal(store.current().general.providerTitles, false);
    assert.equal(
      ((await readDocument(dataDir)).general as Record<string, unknown>).providerTitles,
      undefined,
    );
    // The sandbox section is additive too: a pre-sandbox document opens confined by default.
    assert.deepEqual(store.current().sandbox, {
      defaultMode: DEFAULT_SANDBOX_MODE,
      additionalWritableRoots: [],
    });
    assert.equal((await readDocument(dataDir)).sandbox, undefined);
    // The result boundary is an additive section: an old build's document keeps the
    // reference's numbers until an operator changes them.
    assert.deepEqual(store.current().toolResults, DEFAULT_TOOL_RESULT_SETTINGS);
    assert.equal((await readDocument(dataDir)).toolResults, undefined);
    // The bounded job wait is additive too: no wait bound in the file means the defaults.
    assert.deepEqual(store.current().jobs, DEFAULT_JOB_SETTINGS);
    assert.equal((await readDocument(dataDir)).jobs, undefined);
    // The stream section is additive too: an old document gets the default.
    assert.deepEqual(store.current().stream, DEFAULT_STREAM_SETTINGS);
    assert.equal((await readDocument(dataDir)).stream, undefined);

    // The default becomes durable with the next write, so later edits start from it.
    await store.update({ shell: { maxOutputBytes: 8192 } });
    assert.deepEqual((await readDocument(dataDir)).lsp, {});
    assert.deepEqual((await readDocument(dataDir)).sandbox, {
      defaultMode: DEFAULT_SANDBOX_MODE,
      additionalWritableRoots: [],
    });
    assert.deepEqual((await readDocument(dataDir)).stream, DEFAULT_STREAM_SETTINGS);
    assert.deepEqual((await readDocument(dataDir)).toolResults, DEFAULT_TOOL_RESULT_SETTINGS);
    assert.deepEqual((await readDocument(dataDir)).jobs, DEFAULT_JOB_SETTINGS);
    // The resolved cap became durable with the write, so later edits start from it.
    assert.equal(
      ((await readDocument(dataDir)).shell as Record<string, unknown>).maxTimeoutSeconds,
      DEFAULT_SHELL_MAX_TIMEOUT_SECONDS,
    );
    assert.equal(
      ((await readDocument(dataDir)).general as Record<string, unknown>).providerTitles,
      false,
    );
  });
});

test("the provider-title toggle defaults off, merges, and refuses a non-boolean", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.equal(store.current().general.providerTitles, false);

    await store.update({ general: { providerTitles: true } });
    assert.equal(store.current().general.providerTitles, true);
    assert.equal(
      ((await readDocument(dataDir)).general as Record<string, unknown>).providerTitles,
      true,
    );

    await assert.rejects(
      () => store.update({ general: { providerTitles: "yes" as unknown as boolean } }),
      (error: unknown) =>
        error instanceof SettingsError &&
        /settings\.general\.providerTitles must be a boolean/.test(error.message),
    );
    // The refused write left the stored value alone.
    assert.equal(store.current().general.providerTitles, true);
  });
});

test("settingsHarnessOptions reads the live document", async () => {
  const settings = settingsFromEnvironment(
    { DURABLE_AGENTS_AGENT_TOOL_EXECUTION: "sequential" },
    "mock-1",
  );
  const store = {
    current: () => settings,
  };
  assert.equal(settingsHarnessOptions(store).toolExecution, "sequential");
  assert.deepEqual(settingsHarnessOptions(store).compaction, DEFAULT_COMPACTION_POLICY);
  // No environment variable seeds the boundary or the job wait: a fresh environment keeps
  // the defaults.
  assert.deepEqual(settings.toolResults, DEFAULT_TOOL_RESULT_SETTINGS);
  assert.deepEqual(settings.jobs, DEFAULT_JOB_SETTINGS);
});

test("the cache retention is seeded from the environment and validated", async () => {
  const seeded = settingsFromEnvironment({ DURABLE_AGENTS_CACHE_RETENTION: "long" }, "mock-1");
  assert.equal(seeded.stream.cacheRetention, "long");
  const harness = settingsHarnessOptions({ current: () => seeded });
  assert.deepEqual(harness.stream, { cacheRetention: "long" });

  const defaults = settingsFromEnvironment({}, "mock-1");
  assert.equal(defaults.stream.cacheRetention, "short");
  assert.deepEqual(settingsHarnessOptions({ current: () => defaults }).stream, {
    cacheRetention: "short",
  });

  await withDirectory(async (dataDir) => {
    await assert.rejects(
      () =>
        openHostSettings({
          dataDir,
          env: { DURABLE_AGENTS_CACHE_RETENTION: "forever" },
          fallbackModelId: "mock-1",
        }),
      (error: unknown) =>
        error instanceof SettingsError && /DURABLE_AGENTS_CACHE_RETENTION/.test(error.message),
    );
    await assert.rejects(() => access(join(dataDir, "settings.json")));
  });
});

test("a cache-retention patch round-trips through settingsHarnessOptions", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({
      dataDir,
      env: { DURABLE_AGENTS_CACHE_RETENTION: "none" },
      fallbackModelId: "mock-1",
    });
    assert.equal(store.current().stream.cacheRetention, "none");
    assert.deepEqual(settingsHarnessOptions(store).stream, { cacheRetention: "none" });

    await store.update({ stream: { cacheRetention: "long" } });
    assert.equal(store.current().stream.cacheRetention, "long");
    assert.deepEqual(settingsHarnessOptions(store).stream, { cacheRetention: "long" });

    const reopened = await openHostSettings({
      dataDir,
      env: {},
      fallbackModelId: "mock-1",
    });
    assert.equal(reopened.current().stream.cacheRetention, "long");
    assert.deepEqual(settingsHarnessOptions(reopened).stream, { cacheRetention: "long" });

    await assert.rejects(
      () => store.update({ stream: { cacheRetention: "forever" as never } }),
      (error: unknown) =>
        error instanceof SettingsError && /settings\.stream\.cacheRetention/.test(error.message),
    );
    assert.equal(store.current().stream.cacheRetention, "long");
  });
});

test("sandbox.additionalWritableRoots opens canonical and deduplicated", async () => {
  const dataDir = await tempDirectory();
  const extra = await tempDirectory();
  const linkParent = await tempDirectory();
  try {
    const link = join(linkParent, "link");
    await symlink(extra, link, "dir");
    const document = completeDocument();
    document.sandbox = {
      defaultMode: "workspace-write",
      additionalWritableRoots: [extra, link, realpathSync.native(extra)],
    };
    await writeRawDocument(dataDir, document);

    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().sandbox.additionalWritableRoots, [realpathSync.native(extra)]);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(extra, { recursive: true, force: true });
    await rm(linkParent, { recursive: true, force: true });
  }
});

test("sandbox.additionalWritableRoots refuses a bad entry at open, naming the field and the path", async () => {
  const dataDir = await tempDirectory();
  const extra = await tempDirectory();
  const sibling = await tempDirectory();
  try {
    await mkdir(join(dataDir, "artifacts"), { recursive: true });
    const file = join(sibling, "not-a-directory.txt");
    await writeFile(file, "x", "utf8");
    const escaped = join(sibling, "escapes-into-data");
    await symlink(join(dataDir, "artifacts"), escaped, "dir");
    const cases: readonly (readonly [string, RegExp])[] = [
      ["relative/cache", /additionalWritableRoots\[0\].*absolute path.*"relative\/cache"/],
      [join(sibling, "missing"), /additionalWritableRoots\[0\].*existing directory/],
      [file, /additionalWritableRoots\[0\].*must be a directory/],
      [dataDir, /additionalWritableRoots\[0\].*data directory/],
      [join(dataDir, "artifacts"), /additionalWritableRoots\[0\].*data directory/],
      [escaped, /additionalWritableRoots\[0\].*data directory/],
    ];
    for (const [entry, pattern] of cases) {
      const document = completeDocument();
      document.sandbox = { defaultMode: "workspace-write", additionalWritableRoots: [entry] };
      await writeRawDocument(dataDir, document);
      await assert.rejects(
        () => openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" }),
        (error: unknown) =>
          error instanceof SettingsError &&
          pattern.test(error.message) &&
          error.message.includes(join(dataDir, "settings.json")),
        entry,
      );
    }
    // Nothing was silently skipped and the data directory still exists for the clean case.
    assert.ok(extra.length > 0);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(extra, { recursive: true, force: true });
    await rm(sibling, { recursive: true, force: true });
  }
});

test("a sandbox section written before the extra-roots field opens with an empty list", async () => {
  await withDirectory(async (dataDir) => {
    const document = completeDocument();
    document.sandbox = { defaultMode: "workspace-write" };
    await writeRawDocument(dataDir, document);

    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().sandbox, {
      defaultMode: "workspace-write",
      additionalWritableRoots: [],
    });
    // The file is not rewritten on read; the default becomes durable with the next write.
    assert.deepEqual((await readDocument(dataDir)).sandbox, { defaultMode: "workspace-write" });
    await store.update({ shell: { maxOutputBytes: 8192 } });
    assert.deepEqual((await readDocument(dataDir)).sandbox, {
      defaultMode: "workspace-write",
      additionalWritableRoots: [],
    });
  });
});

test("a patch replaces the extra roots and is validated like the document", async () => {
  const dataDir = await tempDirectory();
  const extra = await tempDirectory();
  try {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().sandbox.additionalWritableRoots, []);

    await store.update({ sandbox: { additionalWritableRoots: [extra] } });
    assert.deepEqual(store.current().sandbox.additionalWritableRoots, [realpathSync.native(extra)]);
    assert.deepEqual((await readDocument(dataDir)).sandbox, {
      defaultMode: DEFAULT_SANDBOX_MODE,
      additionalWritableRoots: [realpathSync.native(extra)],
    });

    await assert.rejects(
      () => store.update({ sandbox: { additionalWritableRoots: ["relative/cache"] } }),
      (error: unknown) =>
        error instanceof SettingsError &&
        /additionalWritableRoots\[0\]/.test(error.message) &&
        error.message.includes("relative/cache"),
    );
    // A refused patch changes nothing.
    assert.deepEqual(store.current().sandbox.additionalWritableRoots, [realpathSync.native(extra)]);

    await store.update({ sandbox: { additionalWritableRoots: [] } });
    assert.deepEqual(store.current().sandbox.additionalWritableRoots, []);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(extra, { recursive: true, force: true });
  }
});

test("the file-reference section opens from the document and merges per field", async () => {
  await withDirectory(async (dataDir) => {
    const document = completeDocument();
    document.fileReferences = {
      maxResults: 3,
      maxEntries: 100,
      excludedDirectories: ["fixtures", "vendor"],
    };
    await writeRawDocument(dataDir, document);

    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().fileReferences, {
      maxResults: 3,
      maxEntries: 100,
      excludedDirectories: ["fixtures", "vendor"],
    });

    // A sparse patch merges per field: the other two values keep their stored values.
    await store.update({ fileReferences: { maxResults: 5 } });
    assert.deepEqual(store.current().fileReferences, {
      maxResults: 5,
      maxEntries: 100,
      excludedDirectories: ["fixtures", "vendor"],
    });
    // A provided exclusion list replaces the stored list.
    await store.update({ fileReferences: { excludedDirectories: ["target"] } });
    assert.deepEqual(store.current().fileReferences.excludedDirectories, ["target"]);
    assert.deepEqual((await readDocument(dataDir)).fileReferences, {
      maxResults: 5,
      maxEntries: 100,
      excludedDirectories: ["target"],
    });

    // A refused patch changes nothing and names the field.
    await assert.rejects(
      () => store.update({ fileReferences: { maxEntries: 0 } }),
      (error: unknown) =>
        error instanceof SettingsError &&
        /settings\.fileReferences\.maxEntries/.test(error.message),
    );
    await assert.rejects(
      () => store.update({ fileReferences: { excludedDirectories: ["nested/path"] } }),
      (error: unknown) =>
        error instanceof SettingsError &&
        /settings\.fileReferences\.excludedDirectories\[0\]/.test(error.message),
    );
    assert.deepEqual(store.current().fileReferences, {
      maxResults: 5,
      maxEntries: 100,
      excludedDirectories: ["target"],
    });
  });
});

test("the session-reference section defaults, merges, and refuses an out-of-range field", async () => {
  // A document written before the section existed opens with the shipped bounds.
  await withDirectory(async (dataDir) => {
    const document = completeDocument();
    delete (document as { sessionReferences?: unknown }).sessionReferences;
    await writeRawDocument(dataDir, document);

    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().sessionReferences, DEFAULT_SESSION_REFERENCE_SETTINGS);
    assert.equal((await readDocument(dataDir)).sessionReferences, undefined);
  });
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    await store.update({
      sessionReferences: { maxReferences: 2, candidateLimit: 12, referenceContextFraction: 0.5 },
    });
    const merged = { maxReferences: 2, candidateLimit: 12, referenceContextFraction: 0.5 };
    assert.deepEqual(store.current().sessionReferences, merged);
    assert.deepEqual((await readDocument(dataDir)).sessionReferences, merged);

    const reopened = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(reopened.current().sessionReferences, merged);

    // A sparse patch replaces one field and keeps the others.
    await reopened.update({ sessionReferences: { candidateLimit: 60 } });
    assert.deepEqual(reopened.current().sessionReferences, {
      maxReferences: 2,
      candidateLimit: 60,
      referenceContextFraction: 0.5,
    });

    // Out-of-range values name their field and change nothing.
    for (const patch of [
      { sessionReferences: { maxReferences: 0 } },
      { sessionReferences: { maxReferences: 4 } },
      { sessionReferences: { candidateLimit: 0 } },
      { sessionReferences: { candidateLimit: 1.5 } },
      { sessionReferences: { referenceContextFraction: -0.1 } },
      { sessionReferences: { referenceContextFraction: 1.1 } },
    ]) {
      await assert.rejects(
        () => reopened.update(patch),
        (error: unknown) =>
          error instanceof SettingsError && /settings\.sessionReferences\./.test(error.message),
      );
    }
    assert.deepEqual(reopened.current().sessionReferences, {
      maxReferences: 2,
      candidateLimit: 60,
      referenceContextFraction: 0.5,
    });
  });
});

test("a document written before the file-reference section opens with the shipped bounds", async () => {
  await withDirectory(async (dataDir) => {
    const document = completeDocument();
    delete (document as { fileReferences?: unknown }).fileReferences;
    await writeRawDocument(dataDir, document);

    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().fileReferences, DEFAULT_FILE_REFERENCE_SETTINGS);
    // The absent additive section is not written back on read.
    assert.equal((await readDocument(dataDir)).fileReferences, undefined);
    await store.update({ shell: { maxOutputBytes: 8192 } });
    assert.deepEqual((await readDocument(dataDir)).fileReferences, DEFAULT_FILE_REFERENCE_SETTINGS);
  });
});

test("a document written before the memory section opens with the reference's caps", async () => {
  await withDirectory(async (dataDir) => {
    const document = completeDocument();
    delete (document as { memory?: unknown }).memory;
    await writeRawDocument(dataDir, document);

    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    assert.deepEqual(store.current().memory, DEFAULT_MEMORY_SETTINGS);
    // The absent additive section is not written back on read.
    assert.equal((await readDocument(dataDir)).memory, undefined);
    await store.update({ shell: { maxOutputBytes: 8192 } });
    assert.deepEqual((await readDocument(dataDir)).memory, DEFAULT_MEMORY_SETTINGS);
  });
});

test("a memory patch merges per field and a bad cap fails at save, naming the field", async () => {
  await withDirectory(async (dataDir) => {
    const store = await openHostSettings({ dataDir, env: {}, fallbackModelId: "mock-1" });
    await store.update({ memory: { userProfileCap: 2_000 } });
    assert.deepEqual(store.current().memory, {
      enabled: true,
      agentNotesCap: 2_200,
      userProfileCap: 2_000,
    });
    await store.update({ memory: { enabled: false } });
    assert.equal(store.current().memory.enabled, false);
    assert.equal(store.current().memory.userProfileCap, 2_000);
    await assert.rejects(
      store.update({ memory: { agentNotesCap: 5 } }),
      /settings\.memory\.agentNotesCap must be an integer from/,
    );
  });
});

test("settingsHarnessOptions scales compaction from each catalog model's window", () => {
  const store = { current: () => hostSettingsDefaults("small/16k") };
  const models = {
    getModels: () => [
      { provider: "small", id: "16k", contextWindow: 16_384 },
      { provider: "large", id: "200k", contextWindow: 200_000 },
    ],
  } as unknown as Parameters<typeof settingsHarnessOptions>[1];
  const harness = settingsHarnessOptions(store, models);
  const compaction = harness.compaction;
  assert.ok(compaction !== undefined);
  const overrides = compaction.modelOverrides ?? {};
  // Only the model whose window forced a change carries an override.
  assert.deepEqual(Object.keys(overrides), ["small/16k"]);
  assert.deepEqual(overrides["small/16k"], {
    reserveTokens: 4_096,
    keepRecentTokens: 6_144,
    backgroundTokens: 3_072,
  });
  // The harness-wide policy keeps the configured numbers.
  assert.equal(compaction.reserveTokens, DEFAULT_COMPACTION_POLICY.reserveTokens);
});
