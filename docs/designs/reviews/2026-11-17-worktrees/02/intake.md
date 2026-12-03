# Review intake — worktree checkouts (cycle 02, consolidated gate)

## Request

- Invocation: the user directed a consolidated cycle in chat: "and let's move to a consolidated
  cycle is the tier's approval gate", after the design was promoted to `proposed` in commit
  `98b341b`.
- Argument text: `docs/designs/2026-11-17-worktrees.md`.
- Request timestamp: 2026-11-17T17:29:01+02:00 (Asia/Jerusalem).
- Parent session (review orchestrator / author of this record): this durable-agents session, model
  `deepseek/deepseek-v4.1-flash-1017`, permission preset `auto`, sandbox mode `workspace-write`
  for the workspace `/home/you/Projects/durable-agents`.
- Effective cwd: `/home/you/Projects/durable-agents` (the repository root; required for
  definition discovery).
- This is cycle 02. Cycle 01 was the interactive `/egm-draft` review that concluded on the
  759-line draft without a consolidated report; its folder stays in the tree because the design is
  still `proposed`. This cycle is the tier's gate evidence.

## Target revision

- Target: `/home/you/Projects/durable-agents/docs/designs/2026-11-17-worktrees.md`
- 759 lines; SHA-256 `f67a337cb612aaea55101a5eb0738b46a817122ccaa6281a1615f638343555dd`
- Git state: committed on `main` at `98b341b` (`docs(designs): propose the worktree checkouts
  design`, 2026-11-17); the working tree was clean at intake.
- Header at review time: `Status: proposed`, `Date: 2026-11-17`, `Author: Yotam Elkaslasy`,
  `Supersedes: 2026-11-17-worktrees-attachments-open-in.md`. The `docs/designs/SITEMAP.md` row
  reads `proposed`, and `docs/roadmap.md` carries rows D8 and D9.

## Preset

`uninterrupted` (consolidated report with all review rubrics), selected by the user's direction
without an interactive preset gate.

Rationale: `docs/designs/README.md` §Review gate makes the consolidated preset the single gate for
a design, and `.agents/egm/ADAPTER.md` §Delegation makes it the only preset that produces gate
evidence (an interactive mode edits the target and invalidates the cycle). Five stages, one flat
swarm per stage, no rounds, no `egm-resolve`.

## Semantic split

- Boundary header: `## Detailed Implementation Plan` at line 545; exactly one candidate, no
  ambiguity.
- `FeatureRange` = lines 1–544 (Overview through Alternatives Considered).
- `DetailedRange` = lines 545–759 (Detailed Implementation Plan through Non-Functional
  Requirements).

## Dispatch path

- Tool: `subagent` (definition dispatch), one call per reviewer, flat swarm, `maxDepth` 1.
- Definition ids resolved from `/home/you/Projects/durable-agents/.agents/agents/<id>/agent.md`.
  The host installs each definition body as the child's instructions; no child is told to read a
  persona file.
- Each prompt begins with `Mode: REVIEW`, then Goal, Target (absolute path and line range),
  Standard (absolute path, only where the stage names one), Conventions, Sources you may read
  (absolute paths only), and the return-format instruction.
- Read-only control applied by the host to every reviewer: composition removal leaves exactly
  `read`, `list_files`, `glob_files`, `grep_files`. No reviewer has write tools, shell, or
  `subagent`; every report below is written by this parent.
- Reviewer model: no dispatched definition declares `model:`, so every reviewer inherits this
  session's model `deepseek/deepseek-v4.1-flash-1017`.
- Host fan-out settings: `subagent.maxDepth = 2`, `subagent.maxActiveSubagents = 16`; each stage
  dispatches at most three reviewers.
- No EGM report is written at the repository root.

## GoldfishContext

- The Step 1.3 linked-file rule adds every Markdown link destination in the target that resolves
  inside the working directory and exists. The target carries two destinations, both inside the
  working directory and both existing:
  - `/home/you/Projects/durable-agents/docs/roadmap.md`
  - `/home/you/Projects/durable-agents/docs/designs/2026-11-17-worktrees-attachments-open-in.md`
- No link is a URL and nothing was left out.
- Passed to every stage except Stage 6, which reads the document alone.

Additional named sources the reviewers may read (optional, not GoldfishContext):

- `/home/you/Projects/durable-agents/AGENTS.md`
- `/home/you/Projects/durable-agents/docs/AGENTS.md`
- `/home/you/Projects/durable-agents/docs/designs/README.md`
- `/home/you/Projects/durable-agents/docs/architecture.md`
- `/home/you/Projects/durable-agents/packages/host-tools/src/working-directory.ts`
- `/home/you/Projects/durable-agents/packages/host-tools/src/index.ts`
- `/home/you/Projects/durable-agents/packages/host-tools/src/classification.ts`
- `/home/you/Projects/durable-agents/packages/host-tools/src/permission.ts`
- `/home/you/Projects/durable-agents/packages/host-tools/src/subagent.ts`
- `/home/you/Projects/durable-agents/packages/host-workspace/src/git.ts`
- `/home/you/Projects/durable-agents/packages/host-workspace/src/jail.ts`
- `/home/you/Projects/durable-agents/packages/host-workspace/src/index.ts`
- `/home/you/Projects/durable-agents/packages/contracts/src/session/index.ts`
- `/home/you/Projects/durable-agents/packages/host-session-view/src/present.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/view/feed.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/view/presentation.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/view/cache.ts`
- `/home/you/Projects/durable-agents/apps/web/app/features/ai/ui/session-chrome.tsx`
- `/home/you/Projects/durable-agents/apps/web/app/features/ai/hooks/use-session-chrome-publish.ts`
- `/home/you/Projects/durable-agents/apps/web/app/components/layout/session-title.ts`
- `/home/you/Projects/durable-agents/apps/web/app/components/layout/site-header.tsx`
- `/home/you/Projects/durable-agents/apps/web/app/features/ai/ui/chat-header-title.tsx`
- `/home/you/Projects/durable-agents/packages/client-chat/src/ui/chat-tool-call-row.tsx`
- `/home/you/Projects/durable-agents/packages/client-tools/src/tool-record-view.ts`

The planned new files (`packages/host-tools/src/create-worktree.ts`, its test, and the chip
component) do not exist at intake; a finding that turns on their absence is a plan finding, not a
code finding.

## Pre-review working-tree status

`git status --porcelain` at intake, in `/home/you/Projects/durable-agents`:

```text

```

The tree is clean. The review writes only inside
`docs/designs/reviews/2026-11-17-worktrees/02/`; any status difference outside that folder between
intake and close invalidates the cycle.

## Reviewer roster and wait outcomes

Ten reviewers across five stages; no stage exceeds the fan-out limit.

| Stage | Reviewer id | Standard | Wait outcome | Child session |
| --- | --- | --- | --- | --- |
| 5 Initial Zoom Out | `egm-zoom-out` | `zoom-out-standard` | settled on first dispatch, complete report returned | `s5-zoom-out` (5368b928-4f7e-4647-bff5-4d414fc9b4aa) |
| 5 Initial Zoom Out | `egm-inventive-catalyst` | none | settled on first dispatch, complete report returned | `s5-catalyst` (ccabbd70-f9f1-4353-b437-583bb9851510) |
| 6 Comprehension | `egm-comprehension` | none | settled on first dispatch, complete report returned (recovered from artifact `beecb557745d5498`) | `s6-comprehension` (fe25d0d6-187c-4ef2-abe9-cb1ca1e81ef2) |
| 7 Critic | `egm-design` | `feature-spec-standard` | settled on first dispatch, complete report returned | `s7-design` (8c06c1f2-3b0c-4b45-9a98-693c94000fe7) |
| 7 Critic | `egm-structural` | `feature-spec-standard` | settled on first dispatch, complete report returned; read the whole file, not only the assigned range | `s7-structural` (e94bccf2-6afe-4705-9c69-0be2d85ffbab) |
| 7 Critic | `egm-style` | none | settled on first dispatch, complete report returned; first read cut off near line 666, remainder read separately; reviewed beyond the assigned range | `s7-style` (796c09ac-a9d0-4c8b-b540-c48db8814ec2) |
| 8 Intermediate Zoom Out | `egm-zoom-out` | `zoom-out-standard` | settled on first dispatch, complete report returned; recorded `grep_files` false negatives and one unverified harness claim | `s8-zoom-out` (0f20231f-4efb-4dd4-bd29-5f3f854db645) |
| 9 Implementation Readiness | `egm-implementation-readiness` | `implementation-readiness-standard` | first dispatch settled with no report; retry settled with a complete report | `s9-readiness` (23ca4a64-6e1d-486e-8d77-cb3d91fadc07), retry `s9-readiness-r2` (2b111169-233d-4a65-80b1-0840f562e640) |
| 9 Implementation Readiness | `egm-codebase-details` | `implementation-readiness-standard` | settled on the retry with no closing message; complete report recovered from its session log after the wait and included in `implementation_readiness_report.md` | `s9-codebase` (e1825e5a-432a-4fdc-8f5e-620750a11f2f), retry `s9-codebase-r2` (7cba944b-bafe-4f3f-865c-1db9bc571f51) |
| 9 Implementation Readiness | `egm-style` | none | first dispatch settled with no report; retry settled with a complete report | `s9-style` (79282450-cd90-48f5-9adc-0a2f564e2e8e), retry `s9-style-r2` (e4f40517-c571-4bbc-99ae-be5c3853b8fe) |

## Deviations, retries and not-run rows

- **Stage 9 first wave.** All three Stage 9 reviewers were dispatched together and each settled with
  no closing message (the host reported each as stopped before it finished). Per the mapping, each
  was retried once with the same required Target and Standard paths.
  `egm-implementation-readiness` and `egm-style` settled on the retry with complete reports.
  `egm-codebase-details` settled on the retry but the host delivered no closing message; its
  complete report was recovered from its session log after the wait and is included in the Stage 9
  report, so it is counted as a completed review. The other seven reviewers settled on their first
  dispatch.
- **Source scope.** The Stage 7 structural and style reviewers read the whole file rather than only
  the assigned `FeatureRange`; the style reviewer's first read was cut off near line 666 and it read
  the remainder separately. The Stage 8 reviewer read the whole file by design. No finding is
  counted twice because of this; the consolidated report maps overlaps.
- **`grep_files` false negatives.** The Stage 5 zoom-out reviewer recorded false negatives on
  `docs/roadmap.md` and `packages/contracts/src/session/index.ts`; the Stage 8 zoom-out reviewer
  recorded false negatives on `packages/host-tools/src/index.ts` twice and on
  `apps/backend/src/tools/test-harness.ts`. Every cited fact was re-checked with a direct read. The
  Phase B step 10 claim that the harness passes the same `onDirectoryChanged`/`onReport` options as
  the host is recorded as unverified.
- **Parent verification.** The parent re-read the design and the cycle reports and ran the docs
  gates: `verify-designs` and `verify-docs-index` pass. `verify-md-links` fails on two links in
  `docs/designs/2026-11-16-child-tool-removal.md` whose targets were removed in `a0be94e`
  ("removed unused files", committed during this cycle); the cycle folder itself has no broken
  links and the failure is outside this cycle's evidence.
  The parent did not run a test suite, `pnpm verify` or a build. This cycle is document-review
  evidence only.
- **Reviewer model and permissions.** No EGM definition declared `model:`, so every reviewer
  inherited this session's `deepseek/deepseek-v4.1-flash-1017`; every reviewer inherited permission
  preset `auto`. The host removed every tool except `read`, `list_files`, `glob_files` and
  `grep_files` from each child, and no child wrote a file.
- **No EGM report at the repository root.** All six reports are in this cycle folder.

## Post-review status

`git status --porcelain` in `/home/you/Projects/durable-agents` after Stage 9 and the cycle-folder
write:

```text
?? docs/designs/reviews/2026-11-17-worktrees/02/
```

The cycle folder is the sole new path. After the cycle-folder write, the `egm-codebase-details`
report was recovered from its session log and spliced into the Stage 9 report; the target stayed
byte-identical to the intake revision
(SHA-256 `f67a337cb612aaea55101a5eb0738b46a817122ccaa6281a1615f638343555dd`). No EGM report was
written at the repository root.
