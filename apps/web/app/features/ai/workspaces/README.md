# AI Workspace Helpers

## Overview
Pure formatting and derivation helpers for the workspace registry surfaces: the rail's workspace headers and session tree, the blank New Session workspace chip, the session header's git chip and the right rail's Changes panel. No React, no client, no storage. Consumers are `ui/session-list-groups.ts`, `ui/chat-session-list.tsx`, `ui/chat-session-search.tsx`, `ui/chat-workspace-chip.tsx`, `ui/chat-changes-chip.tsx`, `ui/chat-changes-panel.tsx` and `ui/chat-workspace-hover-card.tsx`.

## Interface
- `UNGROUPED_GROUP_KEY` (`"ungrouped"`) is the rail key for the bucket no registry row names (`workspace-label.ts:UNGROUPED_GROUP_KEY`).
- `workspaceDisplayTitle(title)` maps the host's default title to `DEFAULT_WORKSPACE_DISPLAY_TITLE` and renders every other title verbatim (`workspace-label.ts:workspaceDisplayTitle`).
- `abbreviateHomePath(path, home)` renders home as `~`/`~/rest`, POSIX only; a Windows-style path or an empty/root home stays verbatim (`workspace-path.ts:abbreviateHomePath`).
- `formatWorkspaceCreated(createdAt)` renders `YYYY-MM-DD HH:mm` in the reader's local time from the host's epoch milliseconds (`workspace-path.ts:formatWorkspaceCreated`).
- `ChangesReadState` is `pending | none | unbound | changes | failed`, and `changesReadState(git, bound, gitError?)` decides what the chip may say (`git-changes.ts:ChangesReadState`, `git-changes.ts:changesReadState`).
- `lineTotals(changes)` sums added/deleted lines; `changesChipLabel(git, totals)` is the chip copy, capped-read note included (`git-changes.ts:lineTotals`, `git-changes.ts:changesChipLabel`).
- No child directories; the module holds three leaf files.

## Invariants
- `changesReadState` precedence is unbound, then `gitError`, then absent git (`pending`), then an empty change list (`none`), then `changes` (`git-changes.ts:changesReadState`).
- An unbound session can never paint a stale `git` reading or failure from before a rebind (`git-changes.ts:changesReadState`).
- An untracked path contributes no line counts, because git has no other side to compare it against; binary and mode-only changes add nothing either (`git-changes.ts:lineTotals`).
- A read marked `truncated` or carrying `omitted > 0` makes its totals a floor, and the label says the read was capped (`git-changes.ts:changesChipLabel`).
- These helpers never rewrite a stored path or timestamp; the copy action still writes the exact host path (`workspace-path.ts:abbreviateHomePath`).
- There is no i18n: the default-title literal and the ISO-shaped created template are the whole translation (`workspace-label.ts:workspaceDisplayTitle`, `workspace-path.ts:formatWorkspaceCreated`).

## Side Effects
- None: all three files are pure string, number and date work over passed values (`workspace-label.ts`, `workspace-path.ts`, `git-changes.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`
