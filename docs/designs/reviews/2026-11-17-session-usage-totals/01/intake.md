# Review intake — session usage totals on the session wire

## Request

- Invocation: `/egm-review docs/designs/2026-11-17-session-usage-totals.md`
- Argument text: `docs/designs/2026-11-17-session-usage-totals.md`
- Request timestamp: 2026-11-17T11:32:23+02:00 (Asia/Jerusalem)
- Parent session (review orchestrator / author of this record): this durable-agents session, model
  `deepseek/deepseek-v4.1-flash-1017`, permission preset `auto`, sandbox mode `workspace-write`
  for the workspace `/home/you/Projects/durable-agents`
- Effective cwd: `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements` (the repository root of the `ui-improvements` branch, which holds the
  design; required for definition discovery)
- Path resolution note: the session was launched with cwd `/home/you/Projects/durable-agents`
  and later moved to the session worktree
  `/home/you/Projects/durable-agents/.agents/worktrees/dsh-1aff5625-d542`, where the relative
  argument does not resolve. The design exists in exactly one place in the workspace (a file-name
  search finds only the `ui-improvements` worktree copy), so the target was unambiguous and the
  review runs against that worktree's branch. This review writes nothing in the session worktree.

## Target revision

- Target: `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/docs/designs/2026-11-17-session-usage-totals.md`
- 236 lines; SHA-256 `4d1f427c23dab2f47d9549e898b46c472400f244edb36bbe9d34f8a17c825081`
- Git state: committed on branch `ui-improvements` at `89b91e7`
  (`docs(designs): propose per-session usage totals on the session wire`, 2026-11-17 11:24:03
  +0200); the worktree was clean at intake.
- Header at review time: `Status: proposed`, `Date: 2026-11-17`, `Author: Yotam Elkaslasy`.
  The `docs/designs/SITEMAP.md` row for the record exists, and `docs/roadmap.md` carries row
  `TOK-1` naming this design.

## Preset

`uninterrupted` (consolidated report with all review rubrics), selected without an interactive
preset gate.

Rationale: the design tier's rules owner (`docs/designs/README.md` §Review gate) states that the
user runs `/egm-review <design path>` with the consolidated preset and that this review is the
single gate for every design; `.agents/egm/ADAPTER.md` §Delegation likewise makes the consolidated
preset the design gate and rules the interactive presets working modes whose target edits make a
cycle unusable as gate evidence. The invocation named only a target, so the only preset that can
produce gate evidence applies.

## Semantic split

- Boundary header: `## Detailed Implementation Plan` at line 171.
- `FeatureRange` = lines 1–170 (Overview through Alternatives Considered).
- `DetailedRange` = lines 171–236 (Detailed Implementation Plan through Risks and Mitigations).
- No ambiguity: the document has exactly one candidate header. The twelve H2 sections are Overview,
  The Problem, Goals, Non-Goals, Open Questions, Critical User Journeys (CUJs), Non-Functional
  Requirements, Technical Plan (Architecture), Alternatives Considered, Detailed Implementation
  Plan, Verification Plan, Risks and Mitigations.

## Dispatch path

- Tool: `subagent` (definition dispatch), one call per reviewer, flat swarm, `maxDepth` 1.
- Definition ids resolved from `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/.agents/agents/<id>/agent.md`. The host installs each
  definition body as the child's instructions; no child is told to read a persona file.
- Each prompt begins with `Mode: REVIEW`, then Goal, Target (absolute path + line range), Standard
  (absolute path, only where the stage names one), Conventions, Sources you may read (absolute
  paths only), and the return-format instruction.
- Read-only control applied by the host to every reviewer: composition removal leaves exactly
  `read`, `list_files`, `glob_files`, `grep_files`. No reviewer has write tools, shell, or
  `subagent`; every report below is written by this parent.
- Reviewer model: no dispatched definition declares `model:`, so every reviewer inherits this
  session's model `deepseek/deepseek-v4.1-flash-1017`.
- Host fan-out settings are `subagent.maxDepth = 2` and `subagent.maxActiveSubagents = 16`; the
  pipeline still dispatches a flat swarm of at most seven per stage, well under the cap.
- No EGM report is written at the repository root.

## GoldfishContext

- The Step 1.3 linked-file rule adds every Markdown link destination in the target that resolves
  inside the working directory and exists. The target carries **no Markdown link destinations**
  (a `](` search returns nothing; every path it names is inline code or bare text), so
  `GoldfishContext` is empty. No link resolved outside the working directory, no link is a URL,
  and nothing was left out.
- Passed to every stage except Stage 6, which reads the document alone.

Additional named sources the reviewers may read (optional, not GoldfishContext):

- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/AGENTS.md`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/docs/AGENTS.md`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/docs/architecture.md`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/docs/designs/README.md`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/docs/roadmap.md`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/apps/web/app/features/ai/ui/subagent-tree-level.tsx`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/apps/web/app/features/ai/ui/subagent-catalog.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/apps/web/app/features/ai/ui/duration.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/apps/web/app/features/ai/ui/chat-subagents.module.css`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/apps/web/app/features/ai/ui/chat-subagent-switcher.tsx`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/apps/web/app/features/ai/ui/chat-subagents.tsx`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/apps/web/app/features/ai/ui/subagent-catalog.test.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/apps/web/app/features/ai/ui/chat-subagent-switcher.test.tsx`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/apps/web/app/features/ai/ui/chat-subagents.test.tsx`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/contracts/src/session/index.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/contracts/src/schedule.test.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/host-session/src/usage.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/host-session/src/definition.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/host-session/src/lifecycle.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/host-session/src/title.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/host-session/src/index.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/host-session/src/README.md`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/host-session/README.md`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/host-gateway/src/copy.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/host-gateway/src/copy.test.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/host-session-view/src/present.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/apps/backend/src/view/cache.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/apps/backend/src/host-session.test.ts`
- `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements/packages/host-session/node_modules/@earendil-works/pi-durable/dist/harness/usage.d.ts`
  (symlinked into the installed `pi-durable@1.5.2` package; the design cites this type)

Deliberately not named, because a reviewer cannot reach it: the design's "reference checkout"
files `SubagentHeaderLineage.module.css:372-391` and `SubagentHeaderLineage.tsx:69-87`. No file
by that name exists anywhere in the workspace, and the design names no path for it; a finding that
turns on them is unverifiable in this cycle and is recorded as such rather than counted as clean.

## Pre-review working-tree status

`git status --porcelain` at intake, in `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements`:

```text
```

The worktree is clean. The review writes only inside
`docs/designs/reviews/2026-11-17-session-usage-totals/01/`; any status difference outside that
folder between intake and close invalidates the cycle.

## Reviewer roster and wait outcomes

Ten reviewers across five stages; no stage exceeds the fan-out limit.

| Stage | Reviewer id | Standard | Wait outcome | Child session |
| --- | --- | --- | --- | --- |
| 5 Initial Zoom Out | `egm-zoom-out` | `zoom-out-standard` | settled on first dispatch, complete report returned | `agent-1` |
| 5 Initial Zoom Out | `egm-inventive-catalyst` | none | settled on first dispatch, complete report returned | `agent-2` |
| 6 Comprehension | `egm-comprehension` | none | settled on first dispatch, complete report returned | `agent-3` |
| 7 Critic | `egm-design` | `feature-spec-standard` | settled on first dispatch, complete report returned | `agent-4` |
| 7 Critic | `egm-structural` | `feature-spec-standard` | settled on first dispatch, complete report returned | `agent-5` |
| 7 Critic | `egm-style` | none | settled on first dispatch, complete report returned | `agent-6` |
| 8 Intermediate Zoom Out | `egm-zoom-out` | `zoom-out-standard` | settled on first dispatch, complete report returned | `agent-10` |
| 9 Implementation Readiness | `egm-implementation-readiness` | `implementation-readiness-standard` | settled on first dispatch, complete report returned | `agent-7` |
| 9 Implementation Readiness | `egm-codebase-details` | `implementation-readiness-standard` | settled on first dispatch, complete report returned | `agent-8` |
| 9 Implementation Readiness | `egm-style` | none | settled on first dispatch, complete report returned | `agent-9` |

All ten reviewers settled on their first dispatch and returned a complete report; no wait timed out, no
time-check was sent, no child was interrupted, and no `not run` row exists. The runtime returned child
agent names (`agent-1` … `agent-10`), not child session ids; the column records those labels.

## Deviations, retries and not-run rows

- **Wave shape.** Stages 5, 6 and 7 were dispatched together (six children) before any stage report
  was written; the Stage 8 and Stage 9 waves were dispatched together after the stage 5–7 reports
  existed. Stage 8 read `zoom_out_report.md`, `comprehension_report.md` and `critic_report.md` as the
  stage requires. The Stage 9 reviewers were not given the Stage 8 report (the stage names no such
  context) and did not read it.
- **Source reads wider than the dispatch's list.** Every reviewer read only inside this workspace, but
  some read files the dispatch did not name: the Stage 5 inventive-catalyst read the usage pill, the
  subagent creation path, the search path, the rail grouping and the Settings page; the Stage 7 style
  reviewer read this cycle's `intake.md`; the Stage 9 style reviewer read the contract tests, the root
  verify script and the design rules. No finding turns on a workspace-external file except the
  design's reference-checkout citations, which every report records as unverifiable rather than clean.
- **Parent verification.** The parent re-read the code sites that CR-1, CR-4, CR-5, CR-8 and CR-9 turn
  on, the stale-comment sites and the Pi type files. The parent did not run a test suite, `pnpm verify`
  or a build, so this cycle is document-review evidence only. The parent could not re-read Chord's
  fingerprint internals; CR-12 records that claim as author-confirm.
- **Reviewer model and permissions.** No EGM definition declared `model:`, so every reviewer inherited
  this session's `deepseek/deepseek-v4.1-flash-1017`; every reviewer inherited permission preset
  `auto`. The host removed every tool except `read`, `list_files`, `glob_files` and `grep_files` from
  each child, and no child wrote a file.
- **No retries and no not-run rows.** All ten reviewers settled on their first dispatch; no required
  path was reported inaccessible (the reference-checkout citations are not required sources); no
  wait timed out.

## Post-review status

`git status --porcelain` in `/home/you/Projects/durable-agents/.agents/worktrees/ui-improvements`
after Stage 9 and the cycle-folder write:

```text
?? docs/designs/reviews/2026-11-17-session-usage-totals/
```

The only difference outside the folder is none: the cycle folder is the sole new path. The target is
byte-identical to the intake revision (SHA-256 `4d1f427c…825081`). The session worktree
`.agents/worktrees/dsh-1aff5625-d542` stayed clean — this review wrote nothing there — and no EGM
report was written at the repository root.
