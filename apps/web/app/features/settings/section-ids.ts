/** The card ids, in hub order. */
export const SETTINGS_SECTION_IDS = [
  "general",
  "agent-loop",
  "subagents",
  "shell",
  "terminal-jobs",
  "context",
  "references",
  "memory",
  "sandbox",
  "lsp",
  "appearance",
] as const;

/** One hub card; every id but `appearance` is also a host-backed page. */
export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];
