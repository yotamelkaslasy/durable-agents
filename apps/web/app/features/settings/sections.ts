/**
 * The hub's ordered cards. The field record that maps every host setting to one of
 * these cards is `controls.ts`; the setting-extension rule lives in
 * docs/architecture.md's "Settings wire / page" row.
 */
import {
  SettingsArtworkAgentLoop,
  SettingsArtworkAppearance,
  SettingsArtworkContext,
  SettingsArtworkGeneral,
  SettingsArtworkShell,
  type IconProps,
} from "@durable-agents/ui-primitives";
import type { ComponentType } from "react";

import type { SettingsSectionId } from "./section-ids.ts";

export interface SettingsSection {
  readonly id: SettingsSectionId;
  /** The route below `/dashboard/settings`. */
  readonly to: string;
  readonly title: string;
  readonly description: string;
  /** The card's artwork, drawn in the hub's 48px frame. */
  readonly Artwork: ComponentType<IconProps>;
}

const HUB = "/dashboard/settings";

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  {
    id: "general",
    to: `${HUB}/general`,
    title: "General",
    description:
      "Set the default model and permission, and how much detail transcripts show. (general)",
    Artwork: SettingsArtworkGeneral,
  },
  {
    id: "agent-loop",
    to: `${HUB}/agent-loop`,
    title: "Agent loop",
    description: "Control how the Agent dispatches tool calls. (agentLoop)",
    Artwork: SettingsArtworkAgentLoop,
  },
  {
    id: "subagents",
    to: `${HUB}/subagents`,
    title: "Subagents",
    description:
      "Set how deep and how wide delegation through the subagent tools may go. (subagent)",
    // No subagent artwork exists in the primitives catalog and that package is out of
    // this change's scope: the fan-out glyph is the closest motif in the reference's set.
    Artwork: SettingsArtworkAgentLoop,
  },
  {
    id: "shell",
    to: `${HUB}/shell`,
    title: "Shell",
    description: "Limit how long each command may run and how much it may output. (shell)",
    Artwork: SettingsArtworkShell,
  },
  {
    id: "terminal-jobs",
    to: `${HUB}/terminal-jobs`,
    title: "Terminal & jobs",
    description:
      "Set the PTY buffer and result cap, the send timeout, and the job waits. (terminal, jobs)",
    Artwork: SettingsArtworkShell,
  },
  {
    id: "context",
    to: `${HUB}/context`,
    title: "Context",
    description:
      "Control automatic compaction, how long tool output is kept, and how often progress commits. (compaction, retention, stream, progress)",
    Artwork: SettingsArtworkContext,
  },
  {
    id: "references",
    to: `${HUB}/references`,
    title: "References",
    description:
      "Set the inline tool-result boundary, @file discovery and @session: reference bounds. (toolResults, fileReferences, sessionReferences)",
    Artwork: SettingsArtworkContext,
  },
  {
    id: "memory",
    to: `${HUB}/memory`,
    title: "Memory",
    description: "Switch the memory tool and set the two store caps. (memory)",
    Artwork: SettingsArtworkGeneral,
  },
  {
    id: "sandbox",
    to: `${HUB}/sandbox`,
    title: "Sandbox",
    description: "Choose the standing file-effect mode and add writable directories. (sandbox)",
    Artwork: SettingsArtworkShell,
  },
  {
    id: "lsp",
    to: `${HUB}/lsp`,
    title: "Language server",
    description:
      "Configure the language server the lsp tool may query, warm it up and inspect its status. (lsp)",
    // No language-server artwork exists in the primitives catalog; the fan-out glyph is
    // the closest motif and matches the subagents card's reuse.
    Artwork: SettingsArtworkAgentLoop,
  },
  {
    id: "appearance",
    to: `${HUB}/appearance`,
    title: "Appearance",
    description: "Choose the theme and window finish. (browser-local)",
    Artwork: SettingsArtworkAppearance,
  },
];
