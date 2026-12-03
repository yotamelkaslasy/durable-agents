# Consolidated review report — the repeat-call reminder (cycle 05)

Target: `docs/designs/2026-11-17-repeat-call-reminder.md` (579 lines, SHA-256
`718dd48…08a417`, `Status: draft`)
Cycle: `docs/designs/reviews/2026-11-17-repeat-call-reminder/05/`
Preset: consolidated (all five stages, one flat swarm per stage, no resolution edits)
Stage reports: `zoom_out_report.md`, `comprehension_report.md`, `critic_report.md`,
`intermediate_zoom_out_report.md`, `implementation_readiness_report.md`
Reviewers: ten dispatches, all settled on first dispatch, none `not run`. Roster and read limits in
`intake.md`.

## Verdict

**Approvable as the design; not executable as a plan.** No product or architectural question remains
open: the channel, the placement, the reset rule, the D1 row, the verbatim copy, the single-slot
detector and the constructor test seam are all decided and survive the cycle. The plan has two blockers
— step 13 cannot drive `submitText` through the harness, and step 4 does not say how its surface and
gate refusal are opened — and ten majors that are plan, test and prose precision. They change no
behaviour; apply them in the implementation commit, or run a short cycle 06 if the user wants them
reviewed first.

The one Stage 5 stage-level objection (reject and re-decide the feature) is contested and not carried:
it asks to remove the reader row and the scored copy that D1 and the user's copy decision require.

## Blockers

### CR5-1 — Step 13 has no executable reader-submit path

- Sources: IR5-1, CD5-5.
- Evidence: `openToolHarness` drives runs with `harness.run` (a direct `conversation.submit`); it never
  routes through the host-session provider, so "a reader submit through `submitText`" cannot happen in
  that suite without importing `submitText` and supplying runtime, publish, view reader and context.
  Case 3 as written cannot run.
- What the author must change: either drop case 3 (the reset trigger is step 7's `submitText` unit and
  the port is step 9's) and keep step 13 to the wrap→admission path, or call `submitText` explicitly
  with the harness's conversation; the plan must choose one.

### CR5-2 — Step 4's fixture is unspecified

- Sources: IR5-2, CD5-2, S5-1.
- Evidence: the step drives a gate-refused result and a throwing hook through `index.test.ts`, but never
  says the surface is opened with `onRepeatCall`/`onRepeatCallError`, nor that a gate refusal needs the
  `decisions` broker and a preset that yields the refusal.
- What the author must change: name the surface options (`openSurface(createPromptRegistry(), {
  decisions: new Decisions(), onRepeatCall, onRepeatCallError })` or a local helper), the preset, and
  the pass/fail oracle for each assertion.

## Majors

### CR5-3 — The optional coalesce key needs the `exactOptionalPropertyTypes` expression

- Sources: IR5-4, CD5-4.
- `admitNotice` passes `{ coalesceKey, surface }`; making the parameter optional yields
  `string | undefined` where `string` is required. The plan must give the conditional (omit the property
  when undefined) and name `admitMemorySnapshot` and the directory notice as the keyed callers that keep
  their keys.

### CR5-4 — Step 15 must delete the two order sentences, not only add a module

- Sources: IR5-3, CD5-3, R8-9.
- `docs/architecture.md:67` and `createHostTools`'s JSDoc (`index.ts:113-121`) both restate the order
  ("second-to-last"). Step 15 says the architecture row "does not restate the order" while leaving the
  sentence live, and does not list the JSDoc at all. Replace both sentences with the new order (or a
  pointer to the package README), and add the sentence that the copy is per-call evidence, not a prompt
  section.

### CR5-5 — D3's backstop is stated as existing when it is undecided

- Sources: R8-7, CY5-3, CS5-4.
- D3 and Risks say "the run's turn and budget limits are the backstops" while HERM-2 is undecided and
  no turn bound exists. State "nothing bounds the loop today other than a reader interrupt; the
  reminder stops at 8 by decision", and point HERM-2 at that sentence once.

### CR5-10 — A parallel step's identical calls count as a streak

- Sources: CD5-1, IC5-1.
- The chain has no round id and counts observations in completion order; a same-step fan-out of
  identical read-only calls can reach a threshold. The record must name the edge, say whether it is
  intended (identical calls emitted together are a repeat), and add it to the CUJ/risk register. No
  round id exists (roadmap TT-3), so it cannot be excluded.

### CR5-7 — Identity over "validated arguments" leaves schema defaults unstated

- Sources: CM5-7, CD5-7.
- A call with an omitted optional argument and one with the materialised default are, or are not, the
  same digest depending on when validation runs. State that the wrap receives the schema-validated
  arguments (defaults materialised), or define the identity over the raw call.

### CR5-8 — The reset's extra edges

- Sources: R8-2, CS5-8, CD5-1.
- A refused `edit`/`steer` replacement, a `withdraw` that throws, and an `ensureSessionContext` throw
  each leave or clear the chain without reader input being admitted. D2 names only the queued-steer
  cost; name the rest or move the reset to the first statement of `submitText`.

### CR5-9 — The unkeyed admission and the label pair need an observable

- Sources: CD5-8, CD5-9, S5-5.
- The record says an unkeyed `admit` cannot return `undefined` and that the source/label pair must
  match, but no test observes either: step 9 has one reminder, and the card test uses the literal.
  Assert two firings call `submit` twice (no coalescing), and assert `data.source === "loop-hygiene"` in
  the host-session suite as the cross-check of the client literal.

### CR5-11 — Step 16 leaves LOOP-2's source dangling

- Sources: CD5-10.
- `LOOP-2`'s source cell is "same as LOOP-1"; removing LOOP-1 leaves it dangling. Step 16 must rewrite
  LOOP-2's source or state the rule for a shared source.

### CR5-12 — The Risks section and the plan prose need one calibration pass

- Sources: CY5-1…6, S5-1…6, R8-5.
- The Overview retells D1–D3 and drifts on D2 ("clears when the reader sends input" vs at admission);
  the sweep/DSH history is cited twice; "Decided as D1 / No observation" is status narration; "Mitigated
  by the name-and-index tests" does not prove counting (step 4's gate case does); the compaction
  "allowlist" is unnamed (the required-context guard); the request id's Pi dedupe is unstated. Rewrite
  each as risk → trigger → action, and point at the owning section instead of restating it.

### CR5-6 — The card test's click has no query, and step 7's assertion has no receiver

- Sources: CD5-2, CD5-1.
- The card test's click needs the accessible-name query the existing tests use; step 7 must say
  "before `conversation.submit`", name `FakeConversationContext` and add `resetLoopHygiene` plus a
  submission record.

## Nits

- N1 — Step 15's five dense clauses: name the package README invariant line and the architecture cell,
  and the exact sentence to remove.
- N2 — Step 2's astral case should assert the code-point count (`Array.from(preview).length`), not a
  split.
- N3 — Step 3's export block should be shown (value export and `export type`).
- N4 — Step 4's coverage count can reuse `installedToolNames()` and `APP_INSTALLED_TOOL_NAMES`
  (`index.test.ts:843`, `:1551`).
- N5 — Step 9's request id hides the empty-surface `?? 0`; give a non-empty surface and the formula.
- N6 — Step 13's "fourth result is unchanged" needs the first result as the oracle.
- N7 — Step 3's `isNestedToolCall` replaces only `code-mode-results.ts:29`; line 78's template stays.
- N8 — `LoopHygieneOptions` needs its defaults stated (empty options = constants; invalid values are a
  test bug).
- N9 — The failure-rule assertion must say the submit failure is **not** rethrown to the tool.
- N10 — Name the `layout.test.ts` `da.context` fixture; the file has no helper for it today.

## Traceability

| Item | Raw findings |
| --- | --- |
| CR5-1 | IR5-1, CD5-5 |
| CR5-2 | IR5-2, CD5-2, S5-1 |
| CR5-3 | IR5-4, CD5-4 |
| CR5-4 | IR5-3, CD5-3, R8-9 |
| CR5-5 | R8-7, CY5-3, CS5-4 |
| CR5-6 | CD5-1, CD5-2 |
| CR5-7 | CM5-7, CD5-7 |
| CR5-8 | R8-2, CS5-8, CD5-1 |
| CR5-9 | CD5-8, CD5-9, S5-5 |
| CR5-10 | CD5-1 (design), IC5-1 |
| CR5-11 | CD5-10 |
| CR5-12 | CY5-1…6, S5-1…6, R8-5 |
| N1–N10 | the nit lists in the stage reports |

## Rejected or contested reviewer additions

- **Reject the feature and re-decide it (Stage 8 verdict, R8-1).** Contested. It removes the reader row
  and the scored copy D1 and the user's copy decision require, and re-opens the detector shape the user
  kept in this revision.
- **Log-derived chain / lazy seed (ZO5-3, IC5-3, R8-13).** Contested. It moves the detector to a durable
  read on the tool path; the user kept the process-local chain. The restart limit stands with its
  trigger.
- **Changed-result signal (IC5-1).** Rejected for this design: it changes the detection shape and adds
  an output-shape coupling; the poll cost is accepted with the verbatim copy.
- **Per-tool window / per-script chain (IC5-2, IC5-5).** Rejected: the mixed-progress miss is owned in
  Non-Goals by the user's decision; the Code Mode question is roadmap work.
- **Chain in `host-session` (IC5-8).** Rejected: the wrap and detector are tool-surface concerns.
- **Delete the layout cases (R8-5).** Rejected: they pin the routing against a future presenter arm;
  the form-independent case is cheap.
- **Delete the 256-session bound (R8-3, R8-4).** Deferred to the author: either delete it (the
  file-observation map precedent has no bound) or own it as a memory policy with an eviction trigger.
- **Replace `isNestedToolCall` with `api.getTask` (IC5-4).** Deferred: it adds a seam and an async read
  on the hot path; the `/` predicate is the current choice with its risk.
- **Delete the index pins (ZO5-2, R8-6).** Rejected: the placement is load-bearing; the three existing
  tests must move regardless.
- **The `#dependency-direction` anchor is missing (earlier cycles).** Rejected: `architecture.md:131`.

## Severity disagreements recorded

- The Stage 9 readiness reviewer calls step 13's harness commit model a Blocker; the parent verified the
  postTools placement (the reminder commits mid-run at the boundary) and keeps only the `submitText`
  path as the blocker (CR5-1).
- The Stage 9 codebase reviewer calls four items blockers; the parent keeps CR5-2 and folds the other
  three into CR5-3, CR5-4 and CR5-11 as majors.
- The Stage 8 reviewer's verdict is reject-at-altitude; the consolidated report keeps approval as the
  design verdict and records the rejection as contested.

## Evidence limits

- Every reviewer was read-only with no shell: the DSH checkout, git objects and the sweep record are
  unreachable; the copy provenance and the sweep's rules remain unverified.
- The roadmap is modified by concurrent work; HERM-2 is at `:49` now and the design cites the row by id.
- The Stage 8 reviewer did not read `pi-write-admission.test.ts`; it accepted the parent's placement
  reversal on the parent's word. No reviewer ran the suites.
- The parent verified the postTools placement, the wrap order, `admitNotice`'s keyed callers, the
  `createHostTools` JSDoc, the `LOOP-2` source cell and the harness exposure. It did not run the test
  suites, `vp check` or `pnpm verify`; this cycle changed nothing outside its own folder.
