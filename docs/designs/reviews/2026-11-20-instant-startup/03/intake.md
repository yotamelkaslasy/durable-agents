# Consolidated review intake — instant startup, cycle 03 (P1 gate)

## Request and frozen input

- Intake timestamp: 2026-11-22T03:17:50+02:00 (Asia/Jerusalem). The user directed a further
  cycle: `/egm-review` of the drafted P1 scope, "the review either approves it as-is or amends
  it". The design rules allow a further cycle only when the user directs one; this is that cycle.
- Preset: consolidated / Step uninterrupted. It is the only preset that gates a design record;
  the interactive presets edit the target and cannot supply gate evidence, so no preset question
  was asked. Five sequential stages, one flat definition swarm per stage, no review loop, no
  `egm-resolve`, and no target edits during the cycle.
- Target: `docs/designs/2026-11-20-instant-startup.md`; header status `approved`, but only P0 is
  approved scope and P1 remains a proposal. Baseline commit
  `ce536f3fd59760cb5249049c2e6c9736bdd3d626` (P0 shipped); target blob
  `240a7d36de39ae96e6b019c0461e296484e2d4a2`; SHA-256
  `c9d0b1d2c9045958a18534a77e69ed7230d29867cec2bf2b1be111192505ea57`.
- FeatureRange 1-180; DetailedRange 181-378 (`## Detailed Implementation Plan` is line 181).
  Stage 5 and Stage 8 read the full file; Stage 6 reads both ranges with the target alone.
- Decision at stake: whether P1 may begin as drafted — the bounded boot source, one starting
  runtime, the rail snapshot, client starting state and the first-rail measurement path — or
  whether it is amended. P0 is shipped and frozen; P2 stays behind P1.
- Pre-review `git status --porcelain`: empty. HEAD `ce536f3f`. The target and every file outside
  this cycle must stay unchanged for the folder to be valid gate evidence.
- Tracker action outside the evidence: issue #182 moves `gated` -> `needs-decision` because its
  original gate (design approval) is satisfied and P0 has shipped. That is not review evidence
  and does not authorize P1.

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
- Linked-file handling (Step 1.3): the one in-repository link,
  `docs/designs/2026-11-19-startup-replay.md`, is included automatically. Two URLs
  (issues #182 and #108) resolve outside the working directory; no approval could be obtained in
  this unattended run, so both are left out and no page was fetched. The locally named evidence
  paths (P4 report, origin-session audit, DSH brief, P0 report) exist inside the workspace and
  are supplied as optional sources to the stages below.
- Stage 6 receives the target alone, as the comprehension test requires. Cycle 02 findings and
  dispositions are deliberately not passed to any fresh critic; the reviewer input is the current
  document and the current code.

## Reviewer roster and counts

Ten dispatches, eight distinct personas, one flat swarm per stage (2, 1, 3, 1, 3).

| Stage | Reviewer | Standard | Child session | Wait outcome |
| --- | --- | --- | --- | --- |
| 5 | egm-zoom-out | zoom-out-standard | a829d57b-3693-4400-bad9-1b74b58a24ae | settled completed, timedOut=false |
| 5 | egm-inventive-catalyst | none | c2dc3c29-527a-474e-83d1-57ffebd57973 | settled completed, timedOut=false |
| 6 | egm-comprehension | none | a962ec0d-cbd0-46b7-931d-9b229b4aafa3 | settled completed, timedOut=false |
| 7 | egm-design | feature-spec-standard | 83690043-014e-4077-9427-dc5e850faf9d | settled completed, timedOut=false |
| 7 | egm-structural | feature-spec-standard | e067ace8-c04a-4456-a512-17f31e8cb265 | settled completed, timedOut=false |
| 7 | egm-style | none | e7e2a636-46f7-4d20-89ab-8e1b8c384577 | settled completed, timedOut=false |
| 8 | egm-zoom-out | zoom-out-standard | 96a46d6f-2c85-4116-b03b-0b421e682ac6 | settled completed, timedOut=false |
| 9 | egm-implementation-readiness | implementation-readiness-standard | 5514c8e9-664d-43d1-bd46-f72ce0aff4cd | settled completed, timedOut=false |
| 9 | egm-codebase-details | implementation-readiness-standard | 17298298-8648-4397-9728-feff8496c70f | settled completed, timedOut=false |
| 9 | egm-style | none | 31ade854-477c-4a3f-8119-a2bb3caa3a26 | settled completed, timedOut=false |

## Deviations and final status

- All ten requested reviewers settled completed, `timedOut=false`; zero retries, time-checks,
  interruptions or `not run` results. Every complete response is preserved in the stage reports.
- The Stage-5 inventive catalyst reported that it also read the four bundled standards, the cycle-02
  consolidated report and resolution, and this cycle's `intake.md` on its own initiative. The parent
  supplied none of those. The adapter forbids *passing* prior-cycle findings to a fresh critic; the
  reviewer reaching them through its own read tools is the recorded residual. Its findings are kept
  with that provenance; nothing was passed in either direction during the cycle.
- The Stage-7 structural reviewer reported `P4-evidence.md` as unreadable ("path is outside the
  session workspace") although the file is readable in this workspace. P4 was an optional source;
  the reviewer then quoted the design's P4 numbers rather than the report. Its finding 3 (a
  `BootHostDirector`, `level: "observed"` strategy and recipe cache) is not present anywhere in this
  repository or the design; the parent verified the absence and excluded the invented mechanism
  from consolidation. The verifiable generation question is R06.
- The Stage-9 style reviewer reported two stalled large-file reads and said it re-read in smaller
  windows with a partial grep; it bounds its own claims accordingly.
- Workspace anomaly: between 03:18 and 03:20 `intake.md`, `zoom_out_report.md` and
  `comprehension_report.md` were moved (not edited) by an unexplained process into
  `03/tmp-cycle-03/`. No reviewer report references a write. The parent restored the three files
  byte-for-byte from that folder and removed it; sizes and content match the parent's writes. The
  frozen target was not involved. This is recorded because a moved evidence file is a custody
  defect even when the bytes are unchanged.
- Post-review snapshot 2026-11-22T03:28:38+02:00: target SHA-256 still
  `c9d0b1d2c9045958a18534a77e69ed7230d29867cec2bf2b1be111192505ea57` and blob still
  `240a7d36de39ae96e6b019c0461e296484e2d4a2`. At intake HEAD was
  `ce536f3fd59760cb5249049c2e6c9736bdd3d626`; while the review ran, another session committed
  `e882adb4` ("docs: reconcile the work-details record...", 03:24:56+02:00), changing
  `docs/designs/2026-11-18-work-details-parity.md`, `packages/client-chat/src/ui/chat-message-list.test.tsx`
  and `packages/client-transcript/src/layout.ts`. None is a supplied source and the target stayed
  frozen, but under the strict rule that a difference outside the cycle invalidates it, this cycle
  is **not valid approval-gate evidence**. The user did not approve P1 on it, so no approval is
  recorded and no waiver is needed; the rejection finding stands. The source files were not
  authored, edited, reverted or staged by this session.
- Checks: `pnpm run verify-docs-index` passed; `git diff --check` passed; `pnpm run verify-md-links`
  failed only on existing documents under unrelated worktrees (`wt-settings-gate-1-issue-112` and
  others), with no match under this cycle. `pnpm run verify-designs` fails on exactly two
  retention items that the approval commit owns: `Reviewed` still names cycle 02 while the latest
  cycle is 03, and the tree retains both cycle 02 and cycle 03. The raw stage reports in cycle 03
  and the earlier cycle are removed in the approval commit per `docs/designs/README.md`; this
  in-flight state is not a passing design gate.
- No production test, build, measurement or `pnpm verify` run was made over the repository; they are
  not required for a review-evidence cycle and the target is unchanged.
