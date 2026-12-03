# Consolidated EGM review — Pi ecosystem 1.6.0

## Verdict

**Not ready for implementation approval. Amend the proposal before changing the pins or code.**

The component architecture can stay: existing journals, tool wrappers, gateway contracts, model
catalog and retry loop. The review does not justify a new storage layer, suspendable-job executor,
browser-version handshake or optional feature adoption. The gaps are in the promised behavior,
ownership and executable acceptance criteria.

All five stages ran. All **10 reviewer activations** completed, covering eight persona definitions.
There were **0 timeouts, retries, interruptions, required-read failures or not-run stages**. Reviewers
reported target/standard accessibility; that is self-reported evidence, not independent read tracing.
The comprehension response retains both full paraphrases in its stage report.

The **39 raw findings** (2 Blocker, 25 Major, 12 Nit) consolidate into **16 actions: 2 Blocker,
8 Major, 6 Nit**. Repeated observations are not additional independent defects. Raw responses and
severities are retained; the traceability matrix below maps every finding, including split items.
The inventive-catalyst reviewer returned no false-compromise finding, not a missing review.

## Frozen scope and evidence

- Target: `docs/designs/2026-11-22-pi-ecosystem-1-6-0.md`, proposed, 370 lines.
- Feature range: 1–262. Detailed range: 263–370.
- SHA-256: `eeb57044db5dfabf0ee52ff7af79f5575bb29310c47263a4466fd039c70a18ab`.
- Baseline HEAD: `fe1c73df5c55be2724635aab39b55f6d4135352d`.
- [Intake](intake.md) records dispatches, baseline/post-review state, controls and validation.
- [Approved source snapshots](sources.md) contain the release, seven pinned source files and six
  Gitea issue/comment snapshots. The earlier npm tarball comparison claims were not independently
  repeated by this review; release/source snapshots alone do not prove tarball byte identity.
- No target, dependency, production-code or sitemap content was changed during the cycle. No resolver,
  remediation loop or second review cycle ran. The [disposition record](resolution.md) defers the
  actions to an author amendment; no action is marked resolved or implementation-approved.

## Blockers

### R01 — Resolve the removed-model policy conflict by owner

**Target:** 113–114, 230–233, 275–277, 311–312, 367.  
**Sources:** S7-T1, S8-Z5, S9-B1; model-policy part of S9-R6.

The design describes unknown configured models as always failing explicitly with no fallback, while
claiming to preserve existing policy. Existing saved host settings do something different:
`apps/backend/src/host-settings.ts:603–619` substitutes the runtime fallback, rewrites `settings.json`
and emits `onModelMigrated`. `open/settings.ts:37–46` supplies the fallback and warning. First-boot
seeds, settings updates and explicit runtime model lookup have separate rejection paths. This was
confirmed by the codebase reviewer and the parent's read of `host-settings.ts:580–674`.

**Required amendment:** Separate persisted host-settings migration, first-boot/runtime selection,
settings writes and session/request selection. For a compatibility-only upgrade, preserve each
existing owner's behavior and test it. Removing the saved-settings migration would instead be a
product behavior change requiring an explicit decision and corresponding source/doc/test scope.
Do not implement the unqualified no-fallback sentence as an incidental upgrade correction.

**Exit evidence:** An owner-specific matrix states the expected warning/error, selected model and
whether the settings file is rewritten. The removed-model fixtures exercise each applicable path.

### R02 — Supply an exact per-phase write manifest and helper ownership

**Target:** 149–152, 174–180, 267–280, 298–313.  
**Sources:** S9-R1, S9-B2; ownership detail S7-T3.

The readiness standard explicitly requires operation-labelled repository-relative paths. Workstream
names, wrapper basenames and “relevant” READMEs are not an enforceable write boundary. The new park
predicate, tests, old-version fixture generator/data, mixed-version probe and evidence destination
are unnamed. A new error code and the retained kill-hook claim may affect owners beyond tracking.

**Required amendment:** Add Create/Modify/Delete entries per phase for production, tests, fixtures,
documentation and generated sitemap; map each to its action and focused check. Name unchanged seams
and require a scope amendment before adjacent edits. Keep Pi-specific narrowing local to its owners
or select a justified existing lower seam. `host-jobs` must not import a `host-tools` helper against
the current dependency direction; a new shared abstraction is not justified merely to remove two checks.

**Exit evidence:** Every intended write has a concrete allowed path, and both tool/job park detection
have an explicit owner. The standard, rather than change size alone, makes this an approval blocker.

## Major actions

### R03 — Bound the park → wake → terminal compatibility promise

**Target:** 107–108, 143–170, 300–308.  
**Sources:** S5-Z1, S8-Z1.

Unchanged park returns and suppressed terminal side effects cover only the first half of execution.
Upstream wakes a parked call by invoking `execute()` again with checkpoint state. Existing wrappers
can therefore repeat approval and other pre-execution policy checks. The proposal does not say
whether that re-entry is intentional or what happens if policy changes while external work exists.

**Required amendment:** State whether this upgrade provides only defensive handling for currently
unused variants or a full resumed lifecycle guarantee. Define policy re-entry without introducing
approval persistence or a general resume framework. Include composed and nested park → wake → terminal
coverage and a representative gated path; explain changed/refused policy and cancellation outcomes.

**Exit evidence:** The eventual result commits once, terminal side effects happen only at completion,
and the chosen approval/policy behavior is asserted rather than inferred.

### R04 — Narrow shell cleanup to a valid, bounded ownership contract

**Target:** 174–190, 271–273, 305–306.  
**Sources:** S7-D2, S8-Z2, S9-R3, S9-B3.

A held Chord context is not a live Durable invocation API. After background/promoted handoff,
`capturingApi` still contains invocation-bound methods from an execution that has ended. Upstream's
cancel path creates a fresh invocation and blocks task/nested-call creation; replacing checkpoint
and wake fields on an old spread does not recreate it. An awaited callback that never settles also
conflicts with unconditional release claims. The current catch path gives a concurrent kill different
settlement precedence, and existing `JobError` represents retryable refusals, not necessarily this
invariant failure.

**Required amendment:** Select the supported non-parking producer boundary, error class/export/code
and location, local cleanup obligations and kill/teardown precedence. Do not promise arbitrary
Durable cancellation from a saved API. Either constrain supported cleanup capabilities or identify a
valid existing seam; avoid building a second cancellation executor. If callbacks remain, specify their
API/context, deadline and incomplete-cleanup reporting. Guarantee local settlement/listener/timer
release independently of callback behavior; distinguish that from best-effort external cleanup.

**Exit evidence:** Sleep/wait, delayed return after handoff, callback success/throw/non-settlement,
already-aborted context and kill/teardown races preserve the primary failure and the defined resource
bounds. A retained display row must not be confused with live owned work.

### R05 — Turn old-task fixture categories into expected recovery outcomes

**Target:** 77, 105–106, 194–202, 267–268, 274–275, 307–308.  
**Sources:** S6-C1, S8-Z4, S9-R4; terminology S7-E2.

Forward decoding, logical task migration and permission to execute are separate. “Replay-safe
continuation” and explicit stop/resubmit requirements do not tell a fresh implementer which captured
states migrate, resume, stop or refuse. A tool name alone is not a replay-safety classification.

**Required amendment:** Define the old task version/phase, whether execution/effect/result commit
occurred, replay policy, expected task/submission/transcript after open/recovery/second reopen, exact
invocation counts, queued-input disposition and journal encodings. Name a deterministic capture
procedure and provenance. Refer to existing recovery owners; no product-owned journal transformation
is implied by exercising upstream task migration.

**Exit evidence:** At least old terminal tasks, interrupted unsafe execution, replay-safe execution,
generation and queued input have distinct outcome rows. No accepted submission or unsafe external
effect is duplicated. Vocabulary distinguishes submission, execution and external effect.

### R06 — Specify the mixed-version probe and an enforceable cutover

**Target:** 97–99, 211–226, 256–257, 274–275, 281–285, 309–310, 365.  
**Sources:** S6-C2, S7-D1, S8-Z3, S9-R5, S9-B4, S9-E1.

An old tab can retain old JavaScript and reconnect after host restart but before refresh. Matching-build
support is not an operational cutover mechanism. Nor does “warning or block rollout” provide a
reproducible verdict. A handshake-only probe would miss the actual client's health/runtime references,
state subscriptions, methods and release/rebinding behavior.

**Required amendment:** Name the probe/setup/evidence paths, isolated published-version resolution,
both version directions, operation matrix, deadlines and cleanup. Classify clean bounded incompatibility
separately from duplicate/corrupt/ambiguously accepted mutation or unbounded retention. State which
outcomes block delivery and how safe cutover is established. Define how clients are closed/prevented
from reconnecting before replacement and reopened against matching page assets. This does not require
a product-level handshake or a mixed-version support promise.

**Exit evidence:** Probe results are classified against predetermined rules, matching-build operation
passes, and the deployment instructions cannot themselves leave an unsupported stale tab active.

### R07 — State the call-window resource envelope and actual performance commitment

**Target:** 19–21, 120–126, 211–219, 366.  
**Sources:** S7-D3, S7-T2, S7-E1; capacity portion of S8-Z7.

The user's choice of 10,000 stands. It is not evidence of a host-wide resource bound. The upstream
window is per origin on an untrusted link; multiple clients multiply it. Small-window tests prove
queue semantics but not the retained resources of expensive calls. “Preserve baseline performance
expectations” names no measurement or acceptance condition.

**Required amendment:** Describe the window's scope, applicable downstream admission limits and any
absence of aggregate bounds. Identify representative expensive operations and proportionate evidence
for cancellation/shutdown/resource release. State accepted amplification risk and a stop condition;
name existing performance checks actually retained or narrow the performance claim.

**Calibration:** Keep Major because a deliberately changed production envelope needs a stated risk
contract. Do not infer that a 10,001-call benchmark, new admission framework or a new benchmark
programme is required. Stage 8's lower-severity caution against scope inflation remains valid.

### R08 — Limit rollback guarantees and reconcile effects outside the data directory

**Target:** 115–116, 240–247.  
**Sources:** S7-D4, S8-Z6.

Restoring application data does not undo workspace edits, commits, running processes or remote
mutations. It may erase receipts while those effects remain. The design acknowledges loss of newer
work, but not the resulting danger of replaying actions whose receipts were removed.

**Required amendment:** Distinguish workspace metadata from actual workspace content. Limit the
restoration guarantee to application/runtime state. Preserve a separate copy of upgraded data and
require reconciliation of post-backup unsafe effects before affected sessions resume. Warn against
blind resubmission; do not add automatic world-state rollback or a downgrade converter.

**Exit evidence:** The operator sequence identifies the backup boundary, retained evidence, external
non-rollback effects and the decision needed before resuming work.

### R09 — Make pin installation plus minimum seam fixes one stable phase

**Target:** 267–273.  
**Source:** S9-R2.

The current second step installs the new SDK before required return-type/API-test-double changes in
the third step. A diagnostic failing typecheck is useful, but it is not a stable phase exit under the
readiness standard.

**Required amendment:** Group the pin change and minimum compatibility edits into one buildable phase,
with pre-fix typecheck explicitly internal/diagnostic. Name buildable exit gates and whether intermediate
failures may be committed. Do not imply every intermediate diagnostic must pass before fixes can begin.

### R10 — Enumerate request, retry and model test vectors

**Target:** 230–238, 276–277, 311–312.  
**Source:** S9-R6, with the policy conflict separated into R01.

“Positive/negative” classification and “used request roles/schemas” do not choose test inputs and
expected bodies. The host already fixes four total attempts and 2/4/8-second backoff in
`apps/backend/src/request-retries.ts:43–58`; the plan should make that an explicit assertion.

**Required amendment:** List the relevant new socket/connection messages, non-retryable controls,
expected attempts/delays, actually used routes/schema shapes/roles and captured-request expectations.
Name the changed alias, a concrete no-`off` model, effective thinking arrays and removed-model inputs
for each owner in R01. Keep output-margin expectations unless artifact evidence proves a change.

**Exit evidence:** Implementers can write the assertions without choosing what counts as coverage;
no live model call or second retry loop is needed.

## Editorial actions

### R11 — Move helper-level prescriptions into the detailed plan

**Target:** 149–169, 179–189. **Sources:** S5-Z2; placement portion of S8-Z7. **Priority:** Nit.

Keep the control/result invariant and ownership exception in architecture. Put exact predicate
expressions, identifier syntax, annotation instructions and cleanup steps under the implementation
manifest/checklist. This is relocation, not another abstraction or document.

### R12 — Explain the existing Code Mode preservation contract

**Target:** 157, 168–170. **Source:** S6-C3. **Priority:** Nit.

Explain parent/nested IDs and the observation lookup, and that the current wrapper already requires a
description, rebuilds a flat schema and omits a grammar declaration. Distinguish preserving that
omission from introducing a new removal during this upgrade.

### R13 — State the maintenance motivation before the research inventory

**Target:** 9–12, 25–28, 47–71. **Source:** S7-T4. **Priority:** Nit.

Say plainly whether this is user-directed dependency maintenance and which relevant fixes/maintenance
benefits motivate it. Do not invent a new product capability or claim urgency unsupported by evidence.

### R14 — Replace compressed or motive-based prose with observable assertions

**Target:** 80, 122, 145–147, 300–312, 351.  
**Sources:** S7-E3, S7-E4, S9-E2, S9-E4. **Priority:** Nit.

Use “run focused tests and record results,” define failure location, update exhaustive consumers of
closed unions, call wrappers by name and write explicit assertion lists rather than slash chains.
Replace “to hide the failure” with an observable statement that the verifier/worktrees were unchanged.
These are clarity changes, not authorization for new behavior.

### R15 — Give the real-harness tests exact executable paths

**Target:** 332–334. **Source:** S9-E3. **Priority:** Nit.

Replace shorthand with the actual `vpx --test` command for
`apps/backend/src/tools/pi-write-admission.test.ts`, `boundary.test.ts`,
`structured-details.test.ts`, `jobs.test.ts` and `file-observation.test.ts` in that directory.
Keep the justified distinction between `vp test` and the complete `vp run test` task.

### R16 — Keep issue administration history out of implementation instructions

**Target:** 291–294. **Source:** S9-E5. **Priority:** Nit.

Keep owner links and scope exclusions; leave the completed posting/relabel history in issues or
review/delivery evidence. Do not delete the actual follow-up decisions or reopen residuals.

## Recommended next action

Resolve the design in an author amendment, not by starting implementation. Preserve current owners
and the selected call window unless the user explicitly changes them. Keep the architecture bounded;
prefer narrowing unsupported cancellation guarantees over adding a second execution lifecycle.
The retained disposition record must say which items were actually resolved, deferred or rejected
with evidence before design approval. This single consolidated review does not authorize a re-audit;
a further cycle requires a user request.

The known Markdown-verifier worktree defect #213 remains a separate implementation-delivery gate
concern. This review does not fix it, waive `pnpm verify`, or claim runtime tests passed.

## Cross-stage traceability

The generated table below accounts for every raw finding. “Deferred” means amendment pending, not
that a blocker or Major action may be silently moved into an optional post-upgrade backlog.

| Raw finding | Raw severity | Consolidated action(s) | Disposition |
| --- | --- | --- | --- |
| [S5-Z1](zoom_out_report.md) | Major | R03 | deferred: author amendment pending |
| [S5-Z2](zoom_out_report.md) | Nit | R11 | deferred: author amendment pending |
| [S6-C1](comprehension_report.md) | Major | R05 | deferred: author amendment pending |
| [S6-C2](comprehension_report.md) | Major | R06 | deferred: author amendment pending |
| [S6-C3](comprehension_report.md) | Nit | R12 | deferred: author amendment pending |
| [S7-D1](critic_report.md) | Major | R06 | deferred: author amendment pending |
| [S7-D2](critic_report.md) | Major | R04 | deferred: author amendment pending |
| [S7-D3](critic_report.md) | Major | R07 | deferred: author amendment pending |
| [S7-D4](critic_report.md) | Major | R08 | deferred: author amendment pending |
| [S7-T1](critic_report.md) | Major | R01 | deferred: author amendment pending |
| [S7-T2](critic_report.md) | Major | R07 | deferred: author amendment pending |
| [S7-T3](critic_report.md) | Nit | R02 | deferred: author amendment pending |
| [S7-T4](critic_report.md) | Nit | R13 | deferred: author amendment pending |
| [S7-E1](critic_report.md) | Major | R07 | deferred: author amendment pending |
| [S7-E2](critic_report.md) | Nit | R05 | deferred: author amendment pending |
| [S7-E3](critic_report.md) | Nit | R14 | deferred: author amendment pending |
| [S7-E4](critic_report.md) | Nit | R14 | deferred: author amendment pending |
| [S8-Z1](intermediate_zoom_out_report.md) | Major | R03 | deferred: author amendment pending |
| [S8-Z2](intermediate_zoom_out_report.md) | Major | R04 | deferred: author amendment pending |
| [S8-Z3](intermediate_zoom_out_report.md) | Major | R06 | deferred: author amendment pending |
| [S8-Z4](intermediate_zoom_out_report.md) | Major | R05 | deferred: author amendment pending |
| [S8-Z5](intermediate_zoom_out_report.md) | Major | R01 | deferred: author amendment pending |
| [S8-Z6](intermediate_zoom_out_report.md) | Major | R08 | deferred: author amendment pending |
| [S8-Z7](intermediate_zoom_out_report.md) | Nit | R07, R11 | deferred: author amendment pending |
| [S9-R1](implementation_readiness_report.md) | Blocker | R02 | deferred: author amendment pending |
| [S9-R2](implementation_readiness_report.md) | Major | R09 | deferred: author amendment pending |
| [S9-R3](implementation_readiness_report.md) | Major | R04 | deferred: author amendment pending |
| [S9-R4](implementation_readiness_report.md) | Major | R05 | deferred: author amendment pending |
| [S9-R5](implementation_readiness_report.md) | Major | R06 | deferred: author amendment pending |
| [S9-R6](implementation_readiness_report.md) | Major | R01, R10 | deferred: author amendment pending |
| [S9-B1](implementation_readiness_report.md) | Blocker | R01 | deferred: author amendment pending |
| [S9-B2](implementation_readiness_report.md) | Major | R02 | deferred: author amendment pending |
| [S9-B3](implementation_readiness_report.md) | Major | R04 | deferred: author amendment pending |
| [S9-B4](implementation_readiness_report.md) | Major | R06 | deferred: author amendment pending |
| [S9-E1](implementation_readiness_report.md) | Major | R06 | deferred: author amendment pending |
| [S9-E2](implementation_readiness_report.md) | Nit | R14 | deferred: author amendment pending |
| [S9-E3](implementation_readiness_report.md) | Nit | R15 | deferred: author amendment pending |
| [S9-E4](implementation_readiness_report.md) | Nit | R14 | deferred: author amendment pending |
| [S9-E5](implementation_readiness_report.md) | Nit | R16 | deferred: author amendment pending |
