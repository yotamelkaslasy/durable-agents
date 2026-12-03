/**
 * The field record: every declared leaf of every `HostSettings` section, mapped to the
 * page that edits it, plus the one integer parser the new pages share. Dependency-free,
 * so tests import it without React. The setting-extension rule lives in
 * docs/architecture.md's "Settings wire / page" row.
 */
import type { HostSettings, LspVtslsSettings } from "@durable-agents/contracts";

import type { SettingsSectionId } from "./section-ids.ts";

/** A host-backed page; Appearance is the one card without a host section. */
type SettingsPageId = Exclude<SettingsSectionId, "appearance">;

type LeafTargets<T> = { readonly [K in keyof T]-?: SettingsPageId };

/** One page id per declared leaf; `lsp.vtsls` is the one nested object, expanded. */
export type EveryField = {
  readonly [S in keyof HostSettings]: S extends "lsp"
    ? { readonly vtsls: LeafTargets<LspVtslsSettings> }
    : LeafTargets<HostSettings[S]>;
};

/** Sections in page-group order; a field missing here fails the type check. */
export const SETTINGS_CONTROLS = {
  general: { defaultModel: "general", defaultPermission: "general", providerTitles: "general" },
  agentLoop: { toolExecution: "agent-loop" },
  subagent: { maxDepth: "subagents", maxActiveSubagents: "subagents" },
  shell: { timeoutSeconds: "shell", maxTimeoutSeconds: "shell", maxOutputBytes: "shell" },
  terminal: {
    scrollbackLines: "terminal-jobs",
    maxResultBytes: "terminal-jobs",
    sendTimeoutMs: "terminal-jobs",
  },
  jobs: { waitTimeoutMs: "terminal-jobs", maxWaitTimeoutMs: "terminal-jobs" },
  compaction: {
    enabled: "context",
    reserveTokens: "context",
    keepRecentTokens: "context",
    backgroundTokens: "context",
  },
  retention: { artifactDays: "context" },
  stream: { cacheRetention: "context" },
  progress: { partialIntervalMs: "context", outputIntervalMs: "context" },
  toolResults: {
    inlineMaxBytes: "references",
    inlineMaxTokens: "references",
    headBytes: "references",
    tailBytes: "references",
  },
  fileReferences: {
    maxResults: "references",
    maxEntries: "references",
    excludedDirectories: "references",
  },
  sessionReferences: {
    maxReferences: "references",
    candidateLimit: "references",
    referenceContextFraction: "references",
  },
  memory: { enabled: "memory", agentNotesCap: "memory", userProfileCap: "memory" },
  sandbox: { defaultMode: "sandbox", additionalWritableRoots: "sandbox" },
  lsp: {
    vtsls: {
      command: "lsp",
      extensionToLanguage: "lsp",
      args: "lsp",
      env: "lsp",
      initializationOptions: "lsp",
      configuration: "lsp",
      maxMessageBytes: "lsp",
      maxStderrBytes: "lsp",
      maxDocumentBytes: "lsp",
      shutdownTimeoutMs: "lsp",
      killGraceMs: "lsp",
    },
  },
} as const satisfies EveryField;

type LeafTree = { readonly [key: string]: string | LeafTree };

function collectPaths(tree: LeafTree, prefix: string, pageId: string, paths: string[]): void {
  for (const [key, target] of Object.entries(tree)) {
    const path = prefix === "" ? key : `${prefix}.${key}`;
    if (typeof target === "string") {
      if (target === pageId) paths.push(path);
    } else {
      collectPaths(target, path, pageId, paths);
    }
  }
}

/** One page's dotted leaf paths, in the record's section order and each section's key order. */
export function pageFieldPaths(pageId: SettingsPageId): readonly string[] {
  const paths: string[] = [];
  collectPaths(SETTINGS_CONTROLS, "", pageId, paths);
  return paths;
}

/** A whole number in `[min, max]` after trim, or null for anything else (including blank). */
export function parseIntegerInRange(value: string, min: number, max: number): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}
