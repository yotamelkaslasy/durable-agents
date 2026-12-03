# Startup replay — cycle 01 disposition

## Status and evidence boundary

The consolidated review found the original design **not ready for approval or implementation**.
That verdict remains a historical fact about reviewed SHA-256
`f7453c1fc49880c77de9e3add54628a519a6cfd233724c582d851cb1f89020d9`.
The original intake and consolidated report are preserved in the evidence commit. Approval adds
only retention/approval navigation to the retained consolidated report; its findings and verdict are
not rewritten. To satisfy the evidence-commit whitespace gate,
five trailing Markdown-space lines in the raw critic report were normalized; no finding or verdict
changed. The other four raw stage reports are unchanged.

The user subsequently asked to resolve the findings while keeping the design lean, requested reusable
scripts where worthwhile, and answered four structured policy questions. This disposition now records
**author revisions after review**, not new reviewer verdicts. The parent is the orchestrator writing
for the design's author. No second cycle, implementation, prototype, timing experiment or store
mutation has occurred.

User-approved [design](../../../2026-11-19-startup-replay.md), before approval-header/status edits, SHA-256:
`378b8589988deef656a3a500edd1b367fbb6af0c0e33ec680754133ab50e5b2f`.
`resolved` below means **addressed in that written proposal**. It does not mean implemented, tested,
benchmarked, independently re-reviewed or accepted as a shipped residual. The user's subsequent
design approval is recorded separately below. Source safety and
performance still require the named implementation gates. There are 15 design-level resolved items,
one reasoned rejection, and no deferred original item.

## User decisions after review

- Small-store startup: ≤7 s on every one of five clean starts, including completed readiness probes.
- Commit/settlement/shutdown: baseline/candidate measurements require the user's explicit acceptance
  before shipping; no invented numerical regression limits.
- Disk: 1 GiB available-space reserve plus calculated transaction/WAL headroom; stop optional growth
  and safely reclaim incomplete owned cache files. Other applications can still consume the disk.
- Cache-only failure: at most one verified memory downgrade per generation; detached inputs may be
  reattempted only with proved zero journal appends/public receipts. Never rerun tools/callbacks;
  uncertain source restoration remains fatal.

These are recorded in the owning design's Decisions section, not inferred from recommendations.

## Item dispositions

| Item | Review priority | Disposition | Author correction / proposal location |
| --- | --- | --- | --- |
| R-01 | Blocker | resolved | Technical Plan D retains raw Hash state from validated bytes, advances copies only for accepted exact append frames, and compares expected inventory/hashes with disk at close. Unexpected history prevents sealing and preserves unclean ownership. Runtime same-size/mtime edit tests are mandatory. No close-time historical decompression is introduced. |
| R-02 | Major | resolved | Technical Plan B/C/F defines typed phases, one generation-wide downgrade, writable-reopen fallback, strict restore and one detached-call reattempt only before any append/receipt. Post-append restore never reattempts stored writes. Unknown defects/unproved resource disposal remain fail-closed. |
| R-03 | Major | resolved | C/G separates projection-only errors from unusable serving connections. Isolated search failure rolls back its chunk, marks stale and forbids sealing; it does not replay the main engine or turn a stored commit into failure. |
| R-04 | Major | resolved | User-selected reserve in Decisions 7 and G: 1 GiB plus explicit D/B-based headroom, statfs checks/chunks, SQLite page cap, safe incomplete-file reclamation and one downgrade under pressure. No promise to defeat unrelated disk users or automatic journal pruning. |
| R-05 | Major | resolved | P1–P2 exit gate measures full validation/readiness/sound sealing plus replay phase attribution before permanent production use. Root-validated benchmark-only candidate wiring reuses final modules; ordinary callers stay on the old path until the gate passes. No separate prototype framework or silent architectural substitution. |
| R-06 | Major | resolved | Decisions 6 and Performance/Lifecycle require the user's explicit acceptance of measured 1/10/100-entry commit, flush and orderly shutdown results before shipping. Startup success cannot waive this gate. |
| R-07 | Major | resolved | User selected ≤7 s for every one of five small-store runs, with the same completed-probe endpoint as the large store. Decisions/NFR/Performance define both ceilings explicitly. |
| R-08 | Major | resolved | Verification names one reusable perf:startup command and startup-fixture helper, exact prepare/run/compare grammar, explicit operator-supplied offline copy inputs, hashed manifests, deterministic registry/transcript/search probes and parent-observed completion endpoint. Missing small snapshot refuses rather than substituting live data. |
| R-09 | Major | resolved | Technical Plan E defines full seal/state types, minimal da_state/da_journals/FTS DDL, keys/constraints, canonical JSON/digest encodings, bounds, provenance/referential checks, compatibility values and concrete hash vectors. Invalidation replaces cache migration. |
| R-10 | Major | resolved | B/C defines ReplayEngine/StageResult, copy canonicalization, refusal/error/receipt ownership, external read leases, internal ungated reads, queued writer drain and engine disposal. Source inspection's barrier-versus-drain gap is specified with mandatory fault tests; those tests are not implemented yet. |
| R-11 | Major | resolved | G defines async SearchPort, owned-memory/borrowed-cache constructors, read-only attachment, single owner of Pi connection close, chunk transaction boundaries, stale rebuild and no nested transaction/partial query behavior. |
| R-12 | Major | resolved | H/P1 specifies exported CacheEvent/Diagnostic, optional open sink/checkpoint control, pre-open backend wiring, default warning, cause bounds/aggregation, phase measurements and reporter-exception containment. Contained cache reports cannot trigger runtime-health failure. |
| R-13 | Major | resolved | Detailed Plan contains exhaustive phase-assigned exact Create/Modify paths, no source deletes/globs, stable intermediate modes and focused commands. Later required owners need an explicit manifest amendment. |
| R-14 | Major | resolved | F6 defines unsampled finite comparison of every record and historical document boundary, original entry sequences/fork visibility, head markers, all maps/digests/floors, with paged canonical stream comparison and a no-switch failure path. Query-filter permutations remain separately covered by synthetic conformance tests. |
| R-15 | Nit | rejected | A separate external issue/PR is not required for direct user decisions recorded in the owning design. Technical alternative rationales stand independently; a local Decisions anchor has nevertheless been added for navigation. Raw structural Major retained with explicit parent downgrade/rejection. |
| R-16 | Nit | resolved | Alternatives now states the concrete unsupported-public-API/restore-compatibility limitation, not a subjective maintainability judgment. |

## Approval and roadmap state

- The user explicitly approved the revised design on 2026-11-19 (approval request sampled at
  16:22:29+02:00, Asia/Jerusalem). The target is **approved**, with Reviewed pointing to cycle 01.
  This accepts the author revision after resolution, not a second independent review.
- STORE-1 is **ready** for P1; feasibility/fault/timing gates and explicit lifecycle-result acceptance
  remain mandatory. No implementation was started as part of recording approval.
- IM-1 and IM-2 remain unchanged.
- Only two reusable script modules and co-located tests are designed, not implemented: startup-bench
  orchestrates/compares; startup-fixture owns copy safety/manifests/probes. Reuse existing statistics,
  machine identity and error helpers; no benchmark framework, browser lane or dependency addition.
- No second review cycle runs without explicit user direction. The revised target must not be
  represented as having been reviewed at the original cycle hash.
- Review-evidence commit: `3deab9e44f511c4e1100a65ffe670c6287797752`, containing the complete cycle
  and the revised proposed design. The approval commit retains intake/consolidated/disposition only;
  five raw stage reports are removed from the current tree and remain available in that commit.
  No previous cycle exists. The original intake's in-flight statements describe its capture time.

## Author-revision verification

Documentation gates (`verify-designs`, `verify-md-links`, `verify-docs-index`) and `git diff --check`
passed. The sitemap is current; no header metadata changed in this author revision. Markdown LSP
queries returned `LSP_MALFORMED_RESPONSE`, not clean diagnostic evidence.

`pnpm verify` was attempted as job `job-05b5979a-22` and collected after settlement, exit 1. It reproduced
the previously isolated idle-badge assertion in
`apps/web/app/features/ai/ui/chat-session-status.test.tsx:115` (expected zero children, got one).
Web: 885 passed / 1 failed tests, 74 passed / 1 failed files. Host-tools: 546 passed / 0 failed /
1 cancelled / 0 skipped after fail-fast; visible host-terminal summary had 2 skips. No global total
is claimed because older background output was dropped. The subsequent sandbox/build gates did not run.
No unrelated source fix was attempted.

At final status inspection, additional web edits not made by this author session were present in
`apps/web/app/features/ai/README.md`, `apps/web/app/features/ai/use-skill-catalog.test.tsx`,
`apps/web/app/features/ai/use-skill-catalog.ts`, and
`apps/web/app/routes/dashboard/chat/$sessionId.tsx`. They were left untouched. The verification run
is not represented as a clean-checkout result or proof of those concurrent edits.

At author-resolution completion, intake SHA-256 was
`d9e9ba21802467aa0b21898f2807337c14cb8695df483c0e9fcc570102553f09`; consolidated report was
`52f145570803a62b55540addf0931737c5ec66d26f89e458ac27ad509a791efd`.
Those originals are preserved in the evidence commit; approval adds historical navigation to the
retained consolidated report. Only the proposal, roadmap and this author disposition were intentionally
edited for issue resolution; approval additionally updates header/sitemap and required retention.
No scripts/source, live or backup stores were modified by this session.

Approval validation: sitemap regenerated; design/link/index and whitespace gates passed. The full
`pnpm verify` attempt `job-05b5979a-31` again exited 1 on the same idle-badge assertion. With the
concurrent web test additions, this run reported 887 passed / 1 failed web tests (74 passed / 1 failed
files), host-tools 0 failed / 1 cancelled / 0 skipped, and visible host-terminal 2 skipped. No global
total is inferred from truncated background output; sandbox/build after the test stage did not run.
Approval records the user's design decision, not a claim that the unrelated full gate is green.
