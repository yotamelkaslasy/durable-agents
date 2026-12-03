# Cutover record — Gitea work tracking

Status: CUT OVER

- User instruction and time: “next step is the runbook’s preflight/freeze/import phase - go”,
  2026-11-19T22:19:35+02:00 (Asia/Jerusalem).
- Operator: the root agent session executing this turn; approval commits `1ffdb444` (review evidence)
  and `d462fed7` (design approval). Exact session id is in the host session log.
- User GO: 2026-11-19T22:30:05+02:00 (Asia/Jerusalem), selected **Record GO — Gitea PR**. Landing is a PR
  from `gitea-work-tracking-cutover` to `main`; required CI must pass; the merge preserves `600cf464`.
- Reviewed design: `c1d73c1aeb957f301405effa5799a35c9dc6655b`.
- Manifest: `8b1f07e709b2ba6017b8986aded9cf946bbe791b`.
- File map: approved `e980e9619558db88d9c460521314417fd3624082`; pre-cutover correction
  `ce8999d869ccf31b179d71ce2e14a10b926c6df6` (the AGENTS replacement was compressed to five lines to stay
  within the docs verifier; no policy change).
- Prompt file: `97f8f3b7da892edc4f20a95f40331e118077521c` (3,972 characters including its final newline).
  Installed payload: 3,971 characters, SHA-256
  `ea7798ef2670988e8cd04f2d7df7f0d8c2b2170844000ae35642c9700a05407b`, byte-identical to the file without
  that newline.
- Runbook: `2f7e1e94066b5d04f1dcc0c3a089842e52db73f7`.
- Frozen roadmap blob: `63535bb29e7830d33bb794500a06e65ff042c54b`.
- Freeze scope acknowledged: `docs/roadmap.md`, all issue/label/project writes and any competing backlog
  artifact. The Issue scan task `45f2aa38-1b30-47e6-b33d-1f9dc6ad6333` was active and is now **paused**;
  its target remains `session-c0368cc3-b3a9-4225-bd3a-95e577c80f4d`, its timing remains weekdays 10:00
  Asia/Jerusalem, and at freeze its stored prompt was the old 1,379-character text (replaced at G4 while
  paused). No competing write was observed.
- G0 design and inputs approved: yes; see the approval commit and the approved blobs above.
- G1 freeze: recorded here before the first issue write; the roadmap remains authoritative.
- Status labels created: `ready` id 25 (#0e8a16), `needs-decision` id 26 (#5319e7), `gated` id 27
  (#fbca04), `residual` id 28 (#6e7781), with the descriptions in the runbook.
- G2 manifest and import: complete on branch `gitea-work-tracking`. 98 receipts in
  `import-receipts.jsonl`; issue numbers #80–#177; 33 open (15 `ready`, 10 `needs-decision`, 8 `gated`) and
  65 closed `residual`; the only other issue is Renovate #41; zero project cards. The full audit checked each
  issue's exact title, normalized body SHA-256, state and label set against the manifest and receipts, with
  no collision, extra migrated ID or card.
- G3 cutover branch: complete on `gitea-work-tracking-cutover`. The cutover commit `600cf464` diff is
  exactly the 21-path allowlist (20 modified files plus `D docs/roadmap.md`); no file is added. Six inserted issue URLs
  (`EGM-2`, `EGM-3`, `DSR-D5`, `D9`, `STORE-1`, `R-QW5-A`) all resolve to the right issue; the pinned
  snapshot returns HTTP 200. `verify-docs-index` passes, `verify-designs` passes, `verify-md-links` has
  only the same 15 ignored-worktree failures, and `vp check` passes.
- G3 correction: the AGENTS bullet could not stay at six lines without exceeding the docs verifier's line
  count, so the applied replacement is five lines and the file map was corrected as above. The approved
  design, manifest, prompt and runbook blobs are unchanged; only the file-map correction is new.
- G4 scan precheck: complete. The task remains **paused**; target `session-c0368cc3-b3a9-4225-bd3a-95e577c80f4d`
  and weekday 10:00 Asia/Jerusalem timing are unchanged. The exact prompt is installed as the payload
  above. A supervised disposable child (`fb7b599d-7dfe-480d-99bc-a4bb60bbdd18`) ran the exact prompt
  read-only. It observed: a late 36 h 25 m window; 34 open issues (33 migrated + #41), 0 PRs; 33 changed
  open issues; the 20-body cap with 13 omitted and a requested follow-up; 0 comments so the 50-comment cap
  did not bind; the 65 created-and-closed-in-window residuals as a disclosed blind spot; all four project
  columns empty; the decision queue separated from implementation candidates; 2 Bugs, 11 Requests, 10
  decision items and 13 unclassified; no duplicates; and the bounded residual keyword lookup. It made no
  mutations; the post-run audit still shows 98 receipts and zero cards. **Untested branches:** the 250-open
  cap, the 50-comment cap, authentication/pagination failure, the exact-ID residual lookup, and any
  mutation path (the prompt is instruction, not enforcement). The dry run also reported `#95 LSP-CALL-1`
  as labeled `ready` while its body says it is deferred until a caller request; that is the source
  roadmap's wording and the label was not changed.
- G5 final re-read: complete before the merge. The pre-merge `main` roadmap blob was
  `63535bb29e7830d33bb794500a06e65ff042c54b`; the inventory was 99 total issues (98 migrated + #41), 33
  open and 65 closed, with zero cards; the cutover commit's diff was the 21-path allowlist; the approved
  design, manifest, prompt and runbook blobs still matched. The only new pre-cutover path was the corrected
  file map.
- G6 decision: **GO** recorded at 2026-11-19T22:30:05+02:00; landing via Gitea PR from
  `gitea-work-tracking-cutover`, with required CI before merge.
- Seal: the cutover commit `600cf464` is merged into `main` through PR #178 at
  2026-11-19T22:42:43+02:00; merge commit `0f8f6b9d8c5bf310db3ab2fdcce9e55812eb096f`. Its message names
  this record blob `89a0d84e81187152a371f1729ce335823ccfd7ae` and the frozen roadmap blob. `main` no
  longer contains `docs/roadmap.md`; `600cf464` is an ancestor of `main`; Gitea issues are authoritative.
- Landing attempt 1: PR #178, head `21ee5d04`, CI run 526. `ci / check` and `ci / build` succeeded; `ci / test`
  failed at `apps/web/app/features/ai/ui/chat-session-status.test.tsx:115` (`ChatSessionStatusDot > draws
  nothing for idle…`, expected zero dot spans, got one), followed by a backend test cascade. The same web
  test failed on the prior `main` push run 525, so the failure predated this docs-only cutover. No merge was
  performed.
- Repair: the user chose a separate fix. PR #179 (`fix-chat-session-status`) changed the row `idle` branch
  of `StatusMark` from a neutral `StateDot` to `null`; focused test 31/31, full web suite 888/888 and
  `vp check` passed; CI run 527 passed check/test/build; PR #179 squash-merged as `28342c29` on `main`.
  The cutover branch merged that `main` as `f63f3a8e`, preserving `600cf464`.
- Landing attempt 2: PR #178, head `111c9ff8`, CI run 529 passed check/test/build; merged as `0f8f6b9d`.
- Post-handoff verification: `main` = `0f8f6b9d`; `docs/roadmap.md` absent; 98 migrated issues plus
  Renovate #41; 33 migrated open (15 `ready`, 10 `needs-decision`, 8 `gated`) and 65 closed `residual`
  (34 total open including #41); zero project cards.
- Post-handoff scan state: **active**; target `session-c0368cc3-b3a9-4225-bd3a-95e577c80f4d`, weekdays
  10:00 Asia/Jerusalem, next `2026-11-20T08:00:00.000Z`, installed prompt 3,971 characters.
- Design: marked `Status: implemented` in the completion commit; the later unattended writer remains a
  separate design.

Preflight observations at the freeze: only issue #41 exists; existing labels are `bug`, `ci`,
`dependencies`, `docs` and `enhancement`; none of `ready`, `needs-decision`, `gated` or `residual` exists;
the four project columns are empty; the manifest parses as 98 rows (15 `ready`, 10 `needs-decision`,
8 `gated`, 65 `residual`).
