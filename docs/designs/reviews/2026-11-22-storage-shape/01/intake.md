# Consolidated review intake — storage shape, cycle 01

## Request and frozen input

- Intake timestamp: 2026-11-22T10:40:00+02:00 (Asia/Jerusalem). The user ran
  `/egm-review docs/designs/2026-11-22-storage-shape.md`, the design's own gate
  ("No production implementation starts until `/egm-review` approves this design").
- Preset: consolidated / Step uninterrupted. It is the design gate;
  `docs/designs/README.md` defines `/egm-review <design path>` as the gate and the mapping
  (`.agents/egm/ADAPTER.md`) makes the consolidated preset its only valid execution mode. The
  interactive presets edit the target and cannot supply gate evidence, so no preset question was
  asked. Five sequential stages, one flat definition swarm per stage, no round loop, no
  `egm-resolve`, and no target edits during the cycle.
- Target: `docs/designs/2026-11-22-storage-shape.md`, header status `proposed`. Baseline commit
  `9fb6ad56ee231cb49b90c11af61b314507e8ed98`; blob
  `984609d0e81be828391623694cf24b8dec5346fd`; SHA-256
  `f0e2026f019395f7ca6e182b02f863bcb62a32d490391d624fab3066cf87ed1e`.
- FeatureRange 1-288; DetailedRange 289-394 (`## Detailed Implementation Plan` is line 289).
  Stage 5 and Stage 8 read the full file; Stage 6 reads both ranges with the target alone; Stage 7
  reads the feature range; Stage 9 reads the detailed range.
- Decision at stake: whether the two-phase storage shape — phase 1 header-only rail, phase 2 lazy
  writer-inclusive closed-subgraph open, S2 rejected — may begin implementation as drafted.
- Pre-review `git status --porcelain`: empty. HEAD `9fb6ad56`. The target and every file outside
  this cycle must stay unchanged for the folder to be valid gate evidence.

## Dispatch controls and context

- Effective cwd `/home/you/Projects/durable-agents`; session model
  `deepseek/deepseek-v4.1-flash-1017`; permission preset `auto`; workspace-write file policy.
  `scripts/egm/model-assignments.json` is empty, so every reviewer inherits the session model.
- Dispatch `subagent(agent: <egm-id>)` with the literal `Mode: REVIEW` line; fresh context, no
  forks, no general-subagent fallback. Reviewer definitions omit project instruction files and
  remove every tool except `read`, `list_files`, `glob_files` and `grep_files`. That is a
  read-only tool policy, not filesystem isolation: a reviewer can read any file in this sandbox,
  so the named sources are scoped and the residual is recorded here.
- Target and every supplied Standard are required reads; their success is self-reported, not
  independently audited tool evidence. Sources you may read are optional.
- Linked-file handling (Step 1.3): the three in-repository links are included automatically —
  `docs/designs/2026-11-19-startup-replay.md` (superseded predecessor),
  `docs/designs/reviews/2026-11-20-instant-startup/03/consolidated_review_report.md` (cycle 03) and
  `docs/designs/2026-11-19-session-export-import.md` (export closure). The target carries no URLs,
  so no page was fetched and no external approval was needed. The named origin-session audit,
  `.scratch/audit/report-origin-session.md`, exists inside the workspace and is supplied as an
  optional source.
- Stage 6 receives the target alone, as the comprehension test requires. Stages 5, 7, 8 and 9 also
  receive the linked designs, `docs/architecture.md` and the source files the design names, so a
  claim about existing code can be checked. Stage 8 additionally receives this cycle's
  `zoom_out_report.md`, `comprehension_report.md` and `critic_report.md`; no earlier cycle's
  findings are passed to any reviewer.

## Reviewer roster and counts

Ten dispatches, eight distinct personas, one flat swarm per stage (2, 1, 3, 1, 3).

| Stage | Reviewer | Standard | Child session | Wait outcome |
| --- | --- | --- | --- | --- |
| 5 | egm-zoom-out | zoom-out-standard | 5b9709bb-f0bc-4714-adf8-2a534e12f02c | settled completed, timedOut=false |
| 5 | egm-inventive-catalyst | none | 169505b6-21e2-4999-ac66-fa4435489644 | settled completed, timedOut=false |
| 6 | egm-comprehension | none | 481100b8-d68f-4b4a-be1e-ccbd69016746 | settled completed, timedOut=false |
| 7 | egm-design | feature-spec-standard | 5636d945-6dc0-4b73-9fb8-fb3572a8ece1 | settled completed, timedOut=false |
| 7 | egm-structural | feature-spec-standard | 2c84d294-19ce-4cce-bccb-1bd4bfed10c0 | settled completed, timedOut=false |
| 7 | egm-style | none | 87662c68-d82e-4a97-a878-bd54699a6335 | settled completed, timedOut=false |
| 8 | egm-zoom-out | zoom-out-standard | 8d6784c7-2398-4a59-859e-0b894a7e9a54 | settled completed, timedOut=false |
| 9 | egm-implementation-readiness | implementation-readiness-standard | c0756125-a2d5-4ca9-9270-590e1fa8c478 | settled completed, timedOut=false |
| 9 | egm-codebase-details | implementation-readiness-standard | 49dc410c-d3b7-484f-a627-fed0cc3786b0 | settled completed, timedOut=false |
| 9 | egm-style | none | 0cd598e4-745f-47f1-8391-69337cd88281 | settled completed, timedOut=false |

## Deviations and final status

- All ten requested reviewers settled completed, `timedOut=false`; zero retries, time-checks,
  interruptions or `not run` results. Every complete response is preserved in the stage reports.
- Reviewer-reported tool anomaly: the Stage-5 zoom-out, the Stage-8 zoom-out and the Stage-9
  codebase-details reviewers report that `grep_files` returned zero matches for patterns that exist
  (for example `readJournalHeaderFacts`, `#reload`, `sessionHeaders`, `readOnlyRecovery`). Each says
  it verified its code claims by direct `read` of the cited lines. The parent's own `grep` calls found
  the patterns. The anomaly is recorded because a reviewer that silently misses a file reviews less
  than it reports; the findings themselves do not rest on it.
- Reviewer claims the parent checked and rejected: the Stage-7 structural reviewer's "no Risks and
  Mitigations section" (its range ended at line 288; the section is line 359); the Stage-7 design
  reviewer's P4-citation claim (the citation names `2026-11-20-instant-startup.md`, whose Overview
  line 15 and Alternatives line 180 record the P4 observations); the Stage-9 codebase reviewer's
  "`packages/client-connection` does not exist" (it does); and the Stage-5 zoom-out's "second
  process" reading of the boot scan. All are listed under "Rejected claims" in the consolidated
  report; none became an action.
- Scope note: the Stage-7 critic reviewers reviewed lines 1-288 only, by design; the Stage-9
  reviewers reviewed lines 289-394. The Stage-7 structural reviewer's conformance summary therefore
  judged the required H2 set from the feature range and could not see the closing sections.
- Post-review snapshot 2026-11-22T10:48:56+02:00: the target SHA-256 is still
  `f0e2026f019395f7ca6e182b02f863bcb62a32d490391d624fab3066cf87ed1e`, blob still
  `984609d0e81be828391623694cf24b8dec5346fd`, and HEAD is still `9fb6ad56`. The only
  `git status --porcelain` entry outside the target is the untracked cycle folder itself. At intake
  the status was empty; the cycle folder is this cycle's own evidence and is committed alone.
- No production test, build, measurement or `pnpm verify` run was made over the repository; they are
  not required for a review-evidence cycle and the target is unchanged.
- Custody note added after the evidence commit `4c93f591` (10:49:15): between 10:50:18 and 10:53:42
  a concurrent session modified ten files under `apps/web/app/features/ai/ui/` and
  `docs/reference/hermes/ui-interactions-and-surfaces.md`. Those files are neither the target nor a
  supplied source for the frozen evidence; all ten reviewers had settled and the evidence folder was
  committed while the tree outside it was clean. This session did not author, edit, revert or stage
  those changes; they are left intact for their owning session. The note is recorded because the
  changes postdate the evidence commit, not because they change the review of the frozen target.
