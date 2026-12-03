# Resolution record — Pi ecosystem 1.6.0, cycle 01

## State

R01 and R02 were resolved by the blocker amendment. The user then explicitly accepted the eight Major findings as Gitea follow-ups and approved the bounded implementation. That code is now implemented in the checkout; **8 Major and 6 Nit dispositions remain deferred, not relabelled fixed**. The user subsequently chose **“Commit code; leave the running host unchanged”**. No live reload or deployment success is claimed, and the global gate is not green. The later records below preserve the sequence of approval and delivery.

The five stage reports, consolidated report and intake remain evidence for the original 370-line target with SHA-256 `eeb57044db5dfabf0ee52ff7af79f5575bb29310c47263a4466fd039c70a18ab`. Their finding text, counts, line references and review verdict are not rewritten to describe the amended document. This disposition record owns the later author changes. No second review cycle was requested or run.

## Dispositions

| Item | Priority | Disposition | Change or reason |
| --- | --- | --- | --- |
| R01 — Removed-model policy by owner | Blocker | resolved | Author amendment: replace the blanket no-fallback promise with the model-owner matrix under “Models and request preparation”; preserve the warned saved-settings migration, reject invalid new selections, and keep stored ordinary-session routes unchanged. Specify file writes, callback/warning counts and provider-call outcomes plus exact test owners. Production policy is not changed. See amendment evidence below. |
| R02 — Exact phase/file write manifest | Blocker | resolved | The initial blocker amendment supplied 103 exact rows and validated their then-current existence. Subsequent compiler/tooling discoveries added four existing test-helper M paths and one backend-owned capture C path before writing them; the owning design records these amendments. Discrimination stays package-local. The user's later approval accepts the bounded R03–R10 residuals as #214–#221, not unresolved implementation gates. |
| R03 — Park/wake lifecycle boundary | Major | deferred | Narrow the guarantee or define re-entry and terminal behavior; add composed/nested gated lifecycle assertions without a resume framework. No target edit applied in this cycle. |
| R04 — Valid bounded shell cleanup | Major | deferred | Resolve error type, non-parking producer boundary, API lifetime, local versus external cleanup, deadlines if applicable, and kill/teardown precedence. No saved invocation API may masquerade as fresh cancellation. No target edit applied in this cycle. |
| R05 — Concrete migration/recovery fixture outcomes | Major | deferred | Specify phases/effects/result commits and exact outcomes/counts across open, recovery and reopen; keep upstream migration distinct from product execution admission. No target edit applied in this cycle. |
| R06 — Probe matrix and enforceable cutover | Major | deferred | Name setup/operations/deadlines, classify warnings versus delivery stops, and define an operator sequence that prevents old-tab reconnect during replacement. No target edit applied in this cycle. |
| R07 — Call-window risk and performance commitment | Major | deferred | Keep the selected 10,000 default; document its scope and downstream bounds, proportionate cancellation/resource evidence and accepted residuals. Do not add an admission/benchmark project. No target edit applied in this cycle. |
| R08 — Rollback and external-effect reconciliation | Major | deferred | Limit the restored-state claim, distinguish actual workspace files from metadata, preserve upgraded evidence and reconcile unsafe effects before resubmission. No target edit applied in this cycle. |
| R09 — Buildable phase exits | Major | deferred | Combine pin/minimum compatibility fixes into a stable phase and mark the pre-fix typecheck as an internal diagnostic rather than a shippable boundary. No target edit applied in this cycle. |
| R10 — Explicit request/retry/catalog vectors | Major | deferred | Choose concrete positive/negative requests, expected fields/arrays and retry counts/delays with deterministic captured-request tests. No target edit applied in this cycle. |
| R11 — Architecture/checklist separation | Nit | deferred | Move helper-level syntax and sequencing into the detailed plan without introducing another document or abstraction. No target edit applied in this cycle. |
| R12 — Code Mode preservation explanation | Nit | deferred | Explain nested IDs, flat description schema and the existing grammar omission so preservation is not mistaken for new behavior. No target edit applied in this cycle. |
| R13 — Maintenance motivation | Nit | deferred | State the user-directed maintenance benefit before the artifact inventory; do not invent urgency or a new capability. No target edit applied in this cycle. |
| R14 — Observable precise prose | Nit | deferred | Replace slash shorthand, undefined location/exhaustiveness wording and motive claims with exact observable assertions. No target edit applied in this cycle. |
| R15 — Exact real-harness commands | Nit | deferred | Replace abbreviated suites with full repository-relative test paths and their executable command. No target edit applied in this cycle. |
| R16 — Administrative history placement | Nit | deferred | Retain follow-up ownership but move completed issue-administration narration out of the execution plan. No target edit applied in this cycle. |

## Parent calibration

- R01 was a Blocker in the frozen review because the policy contradiction could cause an unapproved settings behavior change. The author amendment now preserves the observed behavior by owner; no settings migration branch is removed or extended to session routes.
- R02 was a Blocker under the implementation-readiness standard's exact-allowlist requirement. The author amendment supplies the bounded file operations and package-local ownership. This does not claim that the remaining zero-decision gaps in R03–R10 are resolved.
- R07 remains Major despite Stage 8's Nit calibration of a combined item: the changed production resource envelope needs a stated risk contract. The report rejects interpreting this as a demand for a new framework or an exhaustive 10,001-call benchmark. Helper placement from that same raw item maps separately to R11.
- R04 recommends narrowing unsupported producer cleanup rather than recreating Durable cancellation. Typed failure and unconditional local cleanup are not proof that arbitrary external work can be terminated after handoff.
- Editorial findings R11–R16 do not independently establish a runtime defect. They remain visible rather than inflating the Blocker count.
- No raw finding was discarded. The 39-row matrix in [the consolidated report](consolidated_review_report.md) maps split and duplicate findings. The catalyst's no-finding response is retained in its stage report.

## Approval and delivery boundary

The author amendment addresses only the two requested Blockers. The remaining 14 actions still need disposition before implementation approval. The proposal stays `Status: proposed`; no `Reviewed:` field or implemented status is added. Raw stage reports and external snapshots remain in this in-flight cycle. The review-evidence/approval commits and approval-time retention cleanup have not been performed. The 22 D entries are future retention instructions, not files deleted by this amendment.

Known independent gate defect #213 remains recorded by the proposal. The review's full-gate recheck passed formatting/analysis and knip, then failed on 405 existing nested-worktree link violations. Its runtime suites and build were not reached. The amendment's focused checks below exercise current 1.5.2 behavior, not the future 1.6.0 upgrade. See [validation.log](validation.log) for the full-gate attempts.

## Author amendment — R01 and R02 only (2026-11-22)

### Scope and evidence

- Direct user request: “Let's resolve blockers”; no implementation or re-audit was requested.
- Amended target: `docs/designs/2026-11-22-pi-ecosystem-1-6-0.md`, 600 lines, SHA-256 `9772f304f53b26eb55db40a765063533f1dda5e894fb988ce0d7b4fc068150b2`.
- R01 changes CUJ-6, the explicit non-goal, model policy/acceptance matrix and matching risk row. The saved-document fallback is the already validated runtime model, not a newly chosen replacement. Normal serialization/default normalization remains allowed; a no-op second model migration is not invented.
- R01 matrix distinguishes explicit runtime selection, unknown first-boot seed, obsolete saved default with a known fallback, both saved/fallback ids unknown, settings update, session model selection and an unavailable stored ordinary-session route. It states settings-byte/callback/route effects and preserves Durable's `no_model` outcome without provider substitution.
- Source evidence was re-read: `apps/backend/src/host-settings.ts:534–553,603–619,660–665`; `apps/backend/src/open/settings.ts:37–46`; `apps/backend/src/openrouter.ts`; `packages/host-session/src/lifecycle.ts:381–397`; `apps/backend/src/view/presentation.ts:509–533`; installed 1.5.2 `generation.js:430–442` and saved 1.6.0 `generation.ts:670–684`.
- R02 adds exact production, test, capture, fixture, probe, documentation and approval-retention paths; no application source is changed now. The existing numbered work ordering is retained, so R09's stable-phase issue remains open. No behavior in R03–R10 is deemed selected merely because its future file paths are reserved.
- Read-only implementation inventory child `pi-manifest-scout` (`da414dbe-c7eb-41ec-955e-ae6492bb9e82`) settled completed without retry/interruption. It was a repository fact scout, not an EGM reviewer or another cycle. It confirmed that existing partial API casts do not all require new members; production spreads retain them, `JobHold` has no release method, and the registry retains its kill closure. These facts inform the exact boundary without resolving R04's cleanup semantics.
- Manifest validation checked all 103 exact paths: zero missing M/D files and zero already-existing C files. Both discriminators remain package-local; `host-jobs` never imports `host-tools`, and no dependency-free shared leaf acquires Pi types.
- No SDK pins, lockfile, production source, raw review response, consolidated finding or intake was changed. No approval-retention file was deleted. No optional follow-up was implemented.

### Focused verification

- Existing owner tests: `vpx --test --test-name-pattern='an unknown default model is refused|update merges, preserves unknown keys|a default-model change reaches|invalid patches and unknown models|an unknown model id is refused' apps/backend/src/host-settings.test.ts apps/backend/src/settings.test.ts apps/backend/src/openrouter.test.ts` — **5 passed, 0 failed, 0 skipped, 0 cancelled**.
- Two additional isolated-settings checks passed against the existing implementation: (1) an obsolete saved model migrates to the known runtime id, preserves other parsed values/unknown keys, invokes the callback once and does not rewrite or warn on a second open; (2) unknown saved and fallback ids throw `UnknownModelError`, leave bytes unchanged and invoke no migration callback. Temporary roots were verified and removed; the live data directory was not accessed. These were one-off checks, not new committed tests or a claim that the future matrix suite exists.
- `vp run verify-designs`, `vp run verify-docs-index` and `git diff --check` pass after the design amendment. Both amended Markdown files have zero link violations; the primary corpus has 250 checked files and zero violations.
- Full `pnpm verify` was rerun for this amendment: formatting passes for 1,568 files; analysis reports zero warnings/lint/type errors in 1,368 files; knip completes. The command then exits 1 on the known 405 link violations, all in existing `.agents/worktrees/` (4,523 total scanned files, #213). The later full-suite/sandbox/build stages are not reached. This does not negate the separately run five focused tests, and it is not a green full gate.
- Structural check: the proposed design has 103 exact manifest rows; this record has 2 resolved and 14 deferred rows. The original raw/consolidated reports and intake remain untouched. The tracked diff hash stays `d963f4f8d6f3584a0d45157e813f4596aae0065b960a17cc9fc288c85fc92137`, matching the baseline outside the existing untracked design/review artifacts. No code/configuration change was introduced by the amendment.

### What remains open

R03–R10 (8 Major) and R11–R16 (6 Nit) remain deferred with their original evidence. Some named paths and test commands improve nearby clarity, but no other action is marked resolved. The upgrade issue remains gated; the five installed/catalog pins remain 1.5.2. A separate user decision is required for any deliberate deviation from existing model behavior or for starting another review cycle.

## User implementation approval and accepted residuals (2026-11-22)

The user explicitly instructed: “defere majors to gitea for follow ups. let's proceed to implementation”.
R01/R02 remain resolved. R03–R10 remain **deferred, not fixed**, now owned respectively by #214, #215,
#216, #217, #218, #219, #220 and #221. The approved design records the bounded guarantees and residuals.
The six nits are non-blocking editorial work. This direction approves implementation without a new
review cycle; earlier “not implementation-ready” text describes the frozen review, not an ignored gate.

Full review evidence is committed at `f622ba87ed8136a51b14e4198b0132997a52a327`. The evidence commit
used a one-command Git whitespace setting for byte-exact raw upstream HTML and original Markdown
line breaks; hooks still ran and no repository configuration changed. Approval retention keeps only
intake, the consolidated report and this resolution; original snapshots/raw reports/validation remain
in that evidence commit. Historical links to removed cycle files refer to that committed evidence.

Production behavior remains bounded: stock non-parking jobs only; no fabricated cancellation API or
new resume framework, no automatic model-policy change, no old/new rolling support and no live data
upgrade without the clean-stop backup/matching-page window. Required safety regressions still block
delivery. No deferred Major is relabelled resolved merely because it was accepted for later work.

## Repository implementation delivery (2026-11-22)

The user selected “Commit code; leave the running host unchanged” after receiving the validation
summary. The owning [implemented design](../../../2026-11-22-pi-ecosystem-1-6-0.md) contains the exact
commands, final counts, dependency/fixture hashes and accepted scope. All five pins and transitive
schema resolve1.6.0 with one active copy; no runtime dependency was added. Required old-task safety,
model-owner and matching-version transport checks passed. The full gate remains non-green due to
#213; the concurrent stylesheet failure is #222 and was not edited or reverted by this upgrade.

The initial capture-tool root dependency warnings were fixed by a backend-owned implementation behind
the unchanged root CLI, with no Knip ignore or extra root package. Compiler-required terminal helper
adaptations and that source-ownership change were added to the exact manifest before their writes.
The raw captured1.5.2 fixture was not regenerated after installation.

This is repository delivery only. No reload_host call, host restart, page-server replacement or live
data migration is performed. Backup and matching-build cutover are not assumed complete. The eight
Major follow-ups remain open under their existing issue status; unrelated global-gate fixes and any
later operator activation are still unfinished work, not a claim of a passing release gate. Remaining
non-blocking editorial actions R11–R16 are tracked together in #223 rather than a second backlog in
this disposition record.
