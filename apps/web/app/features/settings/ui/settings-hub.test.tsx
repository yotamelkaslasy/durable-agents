import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vite-plus/test";

import { SettingsHub } from "./settings-hub.tsx";

const CARDS = [
  {
    title: "General",
    to: "/dashboard/settings/general",
    description:
      "Set the default model and permission, and how much detail transcripts show. (general)",
  },
  {
    title: "Agent loop",
    to: "/dashboard/settings/agent-loop",
    description: "Control how the Agent dispatches tool calls. (agentLoop)",
  },
  {
    title: "Subagents",
    to: "/dashboard/settings/subagents",
    description:
      "Set how deep and how wide delegation through the subagent tools may go. (subagent)",
  },
  {
    title: "Shell",
    to: "/dashboard/settings/shell",
    description: "Limit how long each command may run and how much it may output. (shell)",
  },
  {
    title: "Terminal & jobs",
    to: "/dashboard/settings/terminal-jobs",
    description:
      "Set the PTY buffer and result cap, the send timeout, and the job waits. (terminal, jobs)",
  },
  {
    title: "Context",
    to: "/dashboard/settings/context",
    description:
      "Control automatic compaction, how long tool output is kept, and how often progress commits. (compaction, retention, stream, progress)",
  },
  {
    title: "References",
    to: "/dashboard/settings/references",
    description:
      "Set the inline tool-result boundary, @file discovery and @session: reference bounds. (toolResults, fileReferences, sessionReferences)",
  },
  {
    title: "Memory",
    to: "/dashboard/settings/memory",
    description: "Switch the memory tool and set the two store caps. (memory)",
  },
  {
    title: "Sandbox",
    to: "/dashboard/settings/sandbox",
    description: "Choose the standing file-effect mode and add writable directories. (sandbox)",
  },
  {
    title: "Language server",
    to: "/dashboard/settings/lsp",
    description:
      "Configure the language server the lsp tool may query, warm it up and inspect its status. (lsp)",
  },
  {
    title: "Appearance",
    to: "/dashboard/settings/appearance",
    description: "Choose the theme and window finish. (browser-local)",
  },
] as const;

describe("the Settings hub", () => {
  it("renders the section cards as whole-card links", () => {
    render(
      <MemoryRouter>
        <SettingsHub />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(
      CARDS.map((card) => card.to),
    );
    for (const card of CARDS) {
      const link = screen.getByRole("link", { name: new RegExp(`^${card.title}`) });
      expect(link.getAttribute("href")).toBe(card.to);
      expect(link.textContent).toContain(card.title);
      expect(link.textContent).toContain(card.description);
    }
  });
});
