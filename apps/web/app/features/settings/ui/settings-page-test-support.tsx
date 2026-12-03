/**
 * Test support for the settings section pages: one complete `SettingsView` and
 * one ready provider. Kept out of the page modules so a production import never
 * pulls a fixture, and used by every section test so the view's shape is written
 * once.
 */
import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect } from "vite-plus/test";
import {
  hostSettingsDefaults,
  type AppInfo,
  type CacheRetention,
  type CompactionPolicySettings,
  type HostSettings,
  type LspSettings,
  type PermissionPresetKey,
  type PermissionPresetView,
  type RetentionSettings,
  type SettingsPatch,
  type SettingsView,
  type StoreUsageView,
  type ShellSettings,
  type SubagentSettings,
  type ToolExecutionMode,
} from "@durable-agents/contracts";

import { pageFieldPaths } from "../controls.ts";
import { SettingsContext } from "../settings-provider.tsx";

/** No recorded spend: the totals row states zero rather than inventing a session. */
const EMPTY_USAGE: StoreUsageView = {
  total: {
    key: "all",
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    cost: 0,
    costFromProvider: true,
  },
  models: [],
  providers: [],
};

const PERMISSION_PRESETS: readonly PermissionPresetView[] = [
  { key: "read-only", label: "Read only", description: "Reads are allowed; writes are refused." },
  { key: "ask", label: "Ask", description: "Every write asks first." },
  { key: "auto", label: "Auto", description: "Writes run without asking." },
];

/** A partial of every section: a named field replaces the default, the rest stay. */
type SettingsOverrides = {
  readonly [S in keyof HostSettings]?: Partial<HostSettings[S]>;
};

export interface SettingsViewOptions {
  /** Section overrides applied last, over the defaults and the named options. */
  readonly settings?: SettingsOverrides;
  readonly defaultModel?: string;
  readonly defaultPermission?: PermissionPresetKey;
  readonly providerTitles?: boolean;
  readonly stream?: { readonly cacheRetention?: CacheRetention };
  readonly toolExecution?: ToolExecutionMode;
  readonly shell?: Partial<ShellSettings>;
  readonly subagent?: Partial<SubagentSettings>;
  readonly compaction?: Partial<CompactionPolicySettings>;
  readonly retention?: Partial<RetentionSettings>;
  readonly lsp?: LspSettings;
  readonly app?: Partial<AppInfo>;
  readonly permissionPresets?: readonly PermissionPresetView[];
  readonly usage?: StoreUsageView;
  /** The settings document path the header action displays; defaults to a temp path. */
  readonly path?: string;
}

/** One complete host view; every field a test does not name keeps the host default. */
export function settingsView(options: SettingsViewOptions = {}): SettingsView {
  const defaults = hostSettingsDefaults(options.defaultModel ?? "openrouter/auto");
  const overrides = options.settings ?? {};
  const settings: HostSettings = {
    general: {
      defaultModel: options.defaultModel ?? defaults.general.defaultModel,
      defaultPermission: options.defaultPermission ?? defaults.general.defaultPermission,
      providerTitles: options.providerTitles ?? defaults.general.providerTitles,
    },
    agentLoop: {
      toolExecution: options.toolExecution ?? defaults.agentLoop.toolExecution,
    },
    shell: {
      timeoutSeconds:
        options.shell?.timeoutSeconds === undefined
          ? defaults.shell.timeoutSeconds
          : options.shell.timeoutSeconds,
      maxTimeoutSeconds: options.shell?.maxTimeoutSeconds ?? defaults.shell.maxTimeoutSeconds,
      maxOutputBytes: options.shell?.maxOutputBytes ?? defaults.shell.maxOutputBytes,
    },
    compaction: {
      enabled: options.compaction?.enabled ?? defaults.compaction.enabled,
      reserveTokens: options.compaction?.reserveTokens ?? defaults.compaction.reserveTokens,
      keepRecentTokens:
        options.compaction?.keepRecentTokens ?? defaults.compaction.keepRecentTokens,
      backgroundTokens:
        options.compaction?.backgroundTokens ?? defaults.compaction.backgroundTokens,
    },
    retention: {
      artifactDays: options.retention?.artifactDays ?? defaults.retention.artifactDays,
    },
    lsp: options.lsp ?? defaults.lsp,
    sandbox: defaults.sandbox,
    subagent: {
      maxDepth: options.subagent?.maxDepth ?? defaults.subagent.maxDepth,
      maxActiveSubagents:
        options.subagent?.maxActiveSubagents ?? defaults.subagent.maxActiveSubagents,
    },
    stream:
      options.stream?.cacheRetention === undefined
        ? defaults.stream
        : { cacheRetention: options.stream.cacheRetention },
    toolResults: defaults.toolResults,
    jobs: defaults.jobs,
    terminal: defaults.terminal,
    progress: defaults.progress,
    memory: defaults.memory,
    fileReferences: defaults.fileReferences,
    sessionReferences: defaults.sessionReferences,
  };
  return {
    settings: {
      general: { ...settings.general, ...overrides.general },
      agentLoop: { ...settings.agentLoop, ...overrides.agentLoop },
      shell: { ...settings.shell, ...overrides.shell },
      compaction: { ...settings.compaction, ...overrides.compaction },
      retention: { ...settings.retention, ...overrides.retention },
      lsp: { ...settings.lsp, ...overrides.lsp },
      sandbox: { ...settings.sandbox, ...overrides.sandbox },
      toolResults: { ...settings.toolResults, ...overrides.toolResults },
      jobs: { ...settings.jobs, ...overrides.jobs },
      subagent: { ...settings.subagent, ...overrides.subagent },
      terminal: { ...settings.terminal, ...overrides.terminal },
      progress: { ...settings.progress, ...overrides.progress },
      memory: { ...settings.memory, ...overrides.memory },
      stream: { ...settings.stream, ...overrides.stream },
      fileReferences: { ...settings.fileReferences, ...overrides.fileReferences },
      sessionReferences: { ...settings.sessionReferences, ...overrides.sessionReferences },
    },
    permissionPresets: options.permissionPresets ?? PERMISSION_PRESETS,
    app: {
      version: options.app?.version ?? "1.2.3",
      commit: options.app?.commit === undefined ? "abcdef12" : options.app.commit,
    },
    usage: options.usage ?? EMPTY_USAGE,
    path: options.path ?? "/home/user/.durable-agents/settings.json",
  };
}

export interface RenderSettingsPageOptions {
  readonly view?: SettingsView;
  readonly save?: (patch: SettingsPatch) => Promise<SettingsView>;
}

/** Render one section page against a ready settings context. */
export function renderSettingsPage(page: ReactNode, options: RenderSettingsPageOptions = {}) {
  const view = options.view ?? settingsView();
  const save = options.save ?? (async () => view);
  const result = render(
    <MemoryRouter initialEntries={["/dashboard/settings"]}>
      <SettingsContext.Provider
        value={{ status: "ready", view, error: null, retry: () => {}, save }}
      >
        {page}
      </SettingsContext.Provider>
    </MemoryRouter>,
  );
  return { ...result, view, save };
}

/**
 * The rendered-control gate: the page renders exactly the `expected` field paths, and
 * `expected` is exactly what the field record assigns the page. The caller passes its
 * own literal list, so a row moved to another page fails here.
 */
export function assertRenderedFields(
  container: HTMLElement,
  pageId: Parameters<typeof pageFieldPaths>[0],
  expected: readonly string[],
): void {
  const rendered = [...container.querySelectorAll("[data-settings-field]")].map(
    (element) => element.getAttribute("data-settings-field") ?? "",
  );
  expect(rendered.toSorted()).toEqual(expected.toSorted());
  expect(expected.toSorted()).toEqual(pageFieldPaths(pageId).toSorted());
}
