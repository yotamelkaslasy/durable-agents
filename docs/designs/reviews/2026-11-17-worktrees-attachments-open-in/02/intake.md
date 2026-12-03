# Review intake — worktrees, the delivered-file store and Open In (cycle 02)

## Request

- Invocation: `/egm-review @docs/designs/2026-11-17-worktrees-attachments-open-in.md run a cycle before approval and implementation`
- Request timestamp: 2026-11-17T11:30:08+02:00 (Asia/Jerusalem)
- Parent session (review orchestrator): this durable-agents session, model
  `deepseek/deepseek-v4.1-flash-1017`
- Permission preset: `auto`
- Effective cwd: `/home/you/Projects/durable-agents` (repository root; required for definition
  discovery)
- Preset: `uninterrupted` (consolidated report with all review rubrics), selected without an
  interactive preset gate. `docs/designs/README.md` §Review gate makes the consolidated preset the
  single design gate; the invocation names a target and asks for one cycle, not a working mode.

## Target revision

- As received: 402 lines, SHA-256 `410d4499c48e48396e37c4b2c1cd1ccfb5740a58a40fa01947aaa2b5611279bd`.
  The header claimed `Status: approved` and carried the `Reviewed:` line twice. The design is
  untracked and has no approval commit, and the invocation directs a cycle **before approval and
  implementation**, so the header did not state the current fact.
- Pre-intake correction: the header was normalized to `Status: proposed` and no `Reviewed:` line.
  Both fields are the approval commit's to write (`.agents/egm/ADAPTER.md` §Interaction). The
  correction touched only the header block; the body is unchanged.
- Reviewed revision: 400 lines, SHA-256
  `a0229ee78a9094f25a33f3ac0dc4af942e64f425c0563c0bcbe30094fead47e7`.
- Git state: untracked working-tree file
  (`?? docs/designs/2026-11-17-worktrees-attachments-open-in.md`); there is no committed revision to
  diff against.

## Semantic split

- Boundary header: `## Detailed Implementation Plan` at line 304.
- `FeatureRange` = lines 1–303 (Overview through Alternatives Considered).
- `DetailedRange` = lines 304–400 (Detailed Implementation Plan through Non-Functional
  Requirements).
- No ambiguity: exactly one candidate header.

## Dispatch path

- Tool: `subagent` (definition dispatch), one call per reviewer, flat swarm, `maxDepth` 1.
- Definition ids resolved from `/home/you/Projects/durable-agents/.agents/agents/<id>/agent.md`.
- Every prompt begins with `Mode: REVIEW`, then Goal, Target (absolute path plus line range),
  Standard (absolute path, only where the stage names one), Conventions, Sources you may read
  (absolute paths), and the persona-format return instruction.
- Read-only control: the host leaves each reviewer exactly `read`, `list_files`, `glob_files` and
  `grep_files`; no reviewer has write tools, shell, or `subagent`. Every report below is written by
  this parent.
- No EGM report is written at the repository root.

## GoldfishContext

Files added by the Step 1.3 linked-file rule: every relative link in the target, resolved against
`docs/designs/`, inside the working directory, and existing. No link resolved outside the working
directory and no link is a URL, so nothing needed approval and nothing was left out.

- `/home/you/Projects/durable-agents/docs/roadmap.md`
- `/home/you/Projects/durable-agents/docs/architecture.md`
- `/home/you/Projects/durable-agents/packages/client-chat/src/ui/chat-deliverables-card.tsx`
- `/home/you/Projects/durable-agents/packages/host-tools/src/artifact-store.ts`
- `/home/you/Projects/durable-agents/packages/host-tools/src/present.ts`
- `/home/you/Projects/durable-agents/packages/host-tools/src/working-directory.ts`
- `/home/you/Projects/durable-agents/packages/host-workspace/src/jail.ts`

Passed to every stage except Stage 6, which reads the document alone.

Additional named sources the reviewers may read (optional, not GoldfishContext):

- `/home/you/Projects/durable-agents/docs/designs/README.md`
- `/home/you/Projects/durable-agents/AGENTS.md`
- `/home/you/Projects/durable-agents/packages/host-workspace/src/git.ts`
- `/home/you/Projects/durable-agents/packages/host-tools/src/index.ts`
- `/home/you/Projects/durable-agents/packages/host-tools/src/classification.ts`
- `/home/you/Projects/durable-agents/packages/contracts/src/presented.ts`
- `/home/you/Projects/durable-agents/packages/contracts/src/attachments.ts`
- `/home/you/Projects/durable-agents/packages/contracts/src/wire/index.ts`
- `/home/you/Projects/durable-agents/packages/host-session-view/src/present.ts`
- `/home/you/Projects/durable-agents/packages/client-chat/src/ui/chat-message-list.tsx`
- `/home/you/Projects/durable-agents/apps/backend/src/wire/workspace.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/wire/services.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/wire/surface.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/wire/session.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/open/tool-surface.ts`

## Pre-review working-tree status

`git status --porcelain` at intake, after the header correction and before any report:

```text
 M docs/roadmap.md
?? docs/designs/2026-11-17-repeat-call-reminder.md
?? docs/designs/2026-11-17-worktrees-attachments-open-in.md
?? docs/designs/reviews/2026-11-17-repeat-call-reminder/
?? docs/designs/reviews/2026-11-17-worktrees-attachments-open-in/
```

The review writes only inside
`docs/designs/reviews/2026-11-17-worktrees-attachments-open-in/02/`; any status difference outside
that folder between intake and close invalidates the cycle.

Process note, not a target finding: at intake `docs/designs/SITEMAP.md` did not list this design.
This session did not regenerate it during the cycle (that would change a file outside the cycle
folder); another session regenerated it later, and the change is recorded under Deviations.

## Reviewer roster and wait outcomes

Ten reviewers across five stages; no stage exceeds the eight-child fan-out limit.

| Stage | Reviewer id | Standard | Wait outcome | Child session |
| --- | --- | --- | --- | --- |
| 5 Initial Zoom Out | `egm-zoom-out` | `zoom-out-standard` | first dispatch: required-read failure (target reported unreadable); retry settled complete | `4aadaa47-5009-4041-8f8c-a124336bdb78`; retry `dc0f1884-a166-4f62-8843-29d82746ff09` |
| 5 Initial Zoom Out | `egm-inventive-catalyst` | none | settled, report returned | `5fb5fb1b-fccc-4db4-81f0-33420e501b40` |
| 6 Comprehension | `egm-comprehension` | none | settled, report returned | `5e3a20ce-3695-4c11-96ba-c1db2bebac9c` |
| 7 Critic | `egm-design` | `feature-spec-standard` | settled, report returned | `cb24b5be-1d67-4849-bc68-280953a72c37` |
| 7 Critic | `egm-structural` | `feature-spec-standard` | settled, report returned | `2a35b8b5-c080-48c1-9d48-5b195b7153d9` |
| 7 Critic | `egm-style` | none | settled, report returned | `7f1be01c-5df1-4625-964f-2ae878d08d37` |
| 8 Intermediate Zoom Out | `egm-zoom-out` | `zoom-out-standard` | settled, report returned | `d3d51fd5-92ad-4ac8-8b56-e4d7cdfe1bdc` |
| 9 Implementation Readiness | `egm-implementation-readiness` | `implementation-readiness-standard` | settled, report returned | `d94c3297-536c-4127-be26-b10370d1f617` |
| 9 Implementation Readiness | `egm-codebase-details` | `implementation-readiness-standard` | settled with a self-reported optional-source read failure; partial review | `b37c1522-4d02-4497-bc35-732c578fe50a` |
| 9 Implementation Readiness | `egm-style` | none | settled, report returned | `a006d8e5-d13d-4c4b-983a-540f2201e14d` |

## Deviations, retries and not-run rows

- **`egm-zoom-out` required-read failure and retry.** The first Stage 5 dispatch settled reporting
  the target unreadable although it existed on disk. That is a required-read failure, not a verdict;
  it is recorded as not run. It was retried once with the same required Target and Standard paths
  and settled with a complete review, which is the Stage 5 report.
- **`egm-codebase-details` optional-source read failure.** Its required reads (target and standard)
  succeeded. Its reads of the offered source files returned empty or missing, which it reported;
  the review is partial. No retry: the optional sources are not required reads, and the failure was
  not plausibly transient (it recurred across many files). Its findings were kept only where the
  parent verified them, and the parent's corrections are in the consolidated report.
- **Parent-verified reviewer errors.** Eleven reviewer claims were checked against the repository and
  rejected; they are listed with evidence in `consolidated_review_report.md`.
- **Concurrent working-tree change from another session.** During the cycle,
  `docs/designs/2026-11-17-lsp-diagnostics-navigation.md` changed status,
  `docs/designs/reviews/2026-11-17-lsp-diagnostics-navigation/02/` appeared, and
  `docs/designs/SITEMAP.md` was regenerated (now listing this design as `proposed`). This session
  did not write any of them; its writes are confined to this cycle folder. The target's SHA-256 is
  unchanged (`a0229ee7…ead47e7`), so the evidence is unaffected, but the user should confirm the
  concurrent work before the review-evidence commit.

## Post-review status

`git status --porcelain` after Stage 9 and the cycle reports:

```text
 M docs/designs/2026-11-17-lsp-diagnostics-navigation.md
 M docs/designs/SITEMAP.md
 M docs/roadmap.md
?? docs/designs/2026-11-17-repeat-call-reminder.md
?? docs/designs/2026-11-17-worktrees-attachments-open-in.md
?? docs/designs/reviews/2026-11-17-lsp-diagnostics-navigation/02/
?? docs/designs/reviews/2026-11-17-repeat-call-reminder/
?? docs/designs/reviews/2026-11-17-worktrees-attachments-open-in/
```

Outside this cycle folder, the differences from intake are the concurrent LSP work and the
regenerated sitemap noted above; the target is byte-identical to the intake revision. The review
wrote nothing outside `docs/designs/reviews/2026-11-17-worktrees-attachments-open-in/02/`.
