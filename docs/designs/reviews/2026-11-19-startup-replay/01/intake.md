# Startup replay review — cycle 01 intake

## Request and frozen target

- Request timestamp: 2026-11-19T14:30:26+02:00 (Asia/Jerusalem).
- Target: `docs/designs/2026-11-19-startup-replay.md`, proposed, 450 lines.
- Target revision: HEAD `65dba57acb76b86d414b3709e00edf51b7d63e53` plus the untracked proposed target.
- Target SHA-256: `f7453c1fc49880c77de9e3add54628a519a6cfd233724c582d851cb1f89020d9`.
- FeatureRange: 1–337. DetailedRange: 338–450. FullRange: 1–450.
- Preset: user selected consolidated full review; five sequential stages, no resolution loop or target edits.
- Context: user explicitly chose no additional context; seven in-repository linked files added automatically.
- Effective cwd: `/home/you/Projects/durable-agents`.
- Session model: `openai/gpt-6.1-sol`; definition model overrides, if any, remain definition-owned.
- Permission preset: `auto`; workspace file policy: `workspace-write`.

## Dispatch and control

Fresh-context `subagent(agent: <egm-id>)` definition dispatch, not forks or generic fallback.
Each prompt begins `Mode: REVIEW`; absolute target/standard/source paths are supplied. The installed
reviewer definitions remove all tools except read/list/glob/grep and omit instruction-file injection.
This is tool-level read-only control, not filesystem isolation. Required target/standard reads are
reviewer-reported; no claim of independently audited read-tool evidence is made.

The parent writes all reports in this folder. No report or source change outside this folder is
allowed during the cycle. Approval and implementation are not implied by running the review.

## Linked context

- `/home/you/Projects/durable-agents/docs/roadmap.md`
- `/home/you/Projects/durable-agents/apps/backend/src/host.ts`
- `/home/you/Projects/durable-agents/packages/host-storage/src/session-journal.ts`
- `/home/you/Projects/durable-agents/packages/host-storage/README.md`
- `/home/you/Projects/durable-agents/docs/designs/2026-11-17-storage-recovery.md`
- `/home/you/Projects/durable-agents/docs/designs/2026-11-15-session-delete-references.md`
- `/home/you/Projects/durable-agents/packages/host-storage/src/session-search.ts`

All realpaths are within the repository. No external links were found. Stage 6 gets no context.
Stage 8 also receives earlier stage reports. No backup or live-store access is authorized.

## Pre-review working tree

```text
 M docs/designs/SITEMAP.md
 M docs/roadmap.md
?? docs/designs/2026-11-19-startup-replay.md
```

SHA-256 of `git diff --binary HEAD` excluding this cycle directory:
`02f93902eb167a4af01f953cc6a287fcb8cf5cd98b10c3a79105aa8dace0e692`.
The target hash separately covers its untracked bytes. These pre-existing documentation changes
are the baseline, not changes introduced during review. Previous `pnpm verify` failed in the
unchanged idle-badge UI test (isolated 30 pass / 1 fail); that is not a checkpoint feasibility result.

## Reviewer ledger

Planned: 10 invocations, 8 unique personas, maximum parallel width 3.

| Stage | Persona | Standard | Child id | Wait outcome |
| --- | --- | --- | --- | --- |
| 5 | egm-zoom-out | zoom-out-standard | 70450850-210f-467e-b4b5-8288a2a67e53 | settled/completed; full report |
| 5 | egm-inventive-catalyst | none | f331967a-5889-40a1-8b16-9418f591aa41 | settled/completed; full report |
| 6 | egm-comprehension | none | f071a96e-86e4-4265-a184-41c83d3169c5 | settled/completed; full paraphrases and findings |
| 7 | egm-design | feature-spec-standard | 760ce808-ea3f-4bf8-82a6-078495a45904 | settled/completed; full report |
| 7 | egm-structural | feature-spec-standard | 09990b86-4ee4-46a4-88a4-e161ece89547 | settled/completed; full report |
| 7 | egm-style | none | 9f0392cb-ddff-474d-8fcc-fea1921b6dc6 | settled/completed; full report |
| 8 | egm-zoom-out | zoom-out-standard | 9da6d7c4-4b64-43ea-9f89-a343c23c40cd | settled/completed; full report |
| 9 | egm-implementation-readiness | implementation-readiness-standard | 0625b1e0-dcc4-4798-aed6-41e2729c32d5 | settled/completed; full report |
| 9 | egm-codebase-details | implementation-readiness-standard | 7f1e3ea5-9ffe-4563-ab19-384acc235f41 | settled/completed; full report |
| 9 | egm-style | none | 66a4655c-bbc0-4e5e-b49b-2f52304b7c1e | settled/completed; full report |

## Deviations and retries

No reviewer timeouts, time-checks, interruptions, retries, required-read failures or not-run outcomes.
All 10 invocations settled completed; full output was recovered directly without artifact overflow.

Markdown LSP diagnostics were attempted on each written artifact but returned
`LSP_MALFORMED_RESPONSE`; these are tooling failures, not clean diagnostic results. Repository
Markdown/design validators provide the relevant documentation checks. No design, source or store
was edited as review remediation.

## Post-review integrity

All five stages completed. Post-review checks produced:

```text
 M docs/designs/SITEMAP.md
 M docs/roadmap.md
?? docs/designs/2026-11-19-startup-replay.md
?? docs/designs/reviews/2026-11-19-startup-replay/
```

The target SHA-256 remains
`f7453c1fc49880c77de9e3add54628a519a6cfd233724c582d851cb1f89020d9`.
The outside-cycle tracked-diff SHA-256 remains
`02f93902eb167a4af01f953cc6a287fcb8cf5cd98b10c3a79105aa8dace0e692`.
Untracked inventory contains only the pre-existing target and this cycle's eight required files.
No outside-cycle change or target revision drift was observed. No stores were accessed.

Finding accounting was computed from the report tables: 33 raw findings (stage counts 4, 2, 7, 6,
14), 16 consolidated items, 15 deferred/unresolved and 1 rejected. Deferred findings are not accepted
residuals or permission to implement. Target remains proposed; STORE-1 remains gated; IM-1/IM-2 unchanged.

## Validation and closure state

`vp run verify-designs`, `vp run verify-md-links`, `vp run verify-docs-index` and `git diff --check`
passed after writing the reports. No design header changed, so sitemap regeneration was unnecessary.
Markdown LSP diagnostics failed as described above.

`pnpm verify` was attempted again as job `job-05b5979a-14` and collected after settlement: exit 1.
It reached the tests, then reproduced the unchanged web idle-badge assertion at
`apps/web/app/features/ai/ui/chat-session-status.test.tsx:115`: expected zero children, got one.
Web: 74 passed / 1 failed test files; 885 passed / 1 failed tests. Fail-fast interrupted host-tools:
546 passed / 0 failed / 1 cancelled / 0 skipped; the interrupted file was
`src/terminal.integration.test.ts`. Visible host-terminal summary had 2 skips. No global test/skip
total is claimed: background output dropped its oldest portion. The final failure and local counts
were retained in this intake. Sandbox/build gates after the failed test stage did not run.
No source fix was attempted; the same assertion had already reproduced in isolation before review.

The consolidated verdict is not ready for approval/implementation. The cycle remains in flight;
no evidence/approval commit has been made. Retain every raw report while the target remains proposed.
A further cycle requires an explicit user request.
