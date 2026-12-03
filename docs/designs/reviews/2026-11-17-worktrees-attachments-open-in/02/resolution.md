# Resolution — cycle 02

Parent's disposition record for `consolidated_review_report.md`. The target is unchanged at the
reviewed revision (400 lines, SHA-256 `a0229ee7…ead47e7`); editing it would have invalidated this
cycle's evidence, so no consolidated item is marked `resolved`. Each `deferred` row states the change
the author must make and whether it waits on the user's decision.

| Item | Disposition | Change or reason |
| --- | --- | --- |
| CR2-01 | deferred (user decision) | User: keep the bundle or split it. If kept, author adds one end-to-end CUJ (worktree → present → delete → Open In) and a cut point where a partial ship is useful. Recommended: keep with the CUJ and cut point. |
| CR2-02 | deferred | Author: name one host read for a session's declared digests (source, bound, "live", deleted-lineage order, fork copy versus reference), share it between Open In and the sweep, and add the out-of-window CUJ. |
| CR2-03 | deferred | Author: make retention delete-triggered only, or define a mark/quarantine window with unarchive re-adoption; make Decision 4 and CUJ 2 state the same rule. Recommended: delete-only in this cut. |
| CR2-04 | deferred | Author: name the lock and its scope, state the uncommitted-object rule and the partial-`put` outcome, and verify the object at commit (or move `put` inside the lock). |
| CR2-05 | deferred | Author: name the store's owner module, construction and disposer; state its relation to `sweepArtifactStore` and the sweep order; add the two-retention-rules residual with its trigger. |
| CR2-06 | deferred | Author: write the TypeBox result union (success and each failure arm), the digest schema, malformed-digest behavior, the check order, the binder's `Pick<HostServices>` and the `OPENER_*`→`OPEN_IN_*` mapping; record why a union survives Chord. |
| CR2-07 | deferred (in part user decision) | User decides the verb if it changes (open the file versus a neutralized copy or reveal). Author states the safety rule, the opened path and extension, the port type and wiring, the timeout arm and the Windows result. |
| CR2-08 | deferred | Author: one closed error type and code table (branch versus path, invalid name, not a repo, unresolvable `from`, timeout, output too large, registration, cancellation), the `from` reject list, branch reuse, detection and allocation primitives, and the `AbortSignal` signature. |
| CR2-09 | deferred | Author: state how the worktree tool emits the `DirectoryChange` notice through the working-directory seam, or give the writer that seam, and correct the `writeWorkingDirectory` claim. |
| CR2-10 | deferred | Author: write the eight classification verdicts, the `read-only` fence and refusal, the four registration edits, the output/description/refusal details, the child rule and the prompt-guidance rule. |
| CR2-11 | deferred | Author: state the read (after the secret gate, from the resolved target), the output-schema owner, the per-call bound, the duplicate-path rule, the over-cap `pinned: false` result and `PRESENT_PIN_FAILED` details; keep one owner for the rule. |
| CR2-12 | deferred | Author: add a Create/Modify/Delete file table, phase the plan at buildable checkpoints, name the architecture rows and package README edits in step 7, and move the restated rationale out of the plan. |
| CR2-13 | deferred | Author: state `(path, digest)` identity, replace on a same-path re-present, and make the card render the recorded declaration's own digest. |
| CR2-14 | deferred (user decision in part) | User decides whether `.agents` is reserved for user config. Author records the discovery, `@`-index and D7 effects, the branch/checkout accumulation residual and its trigger, and gives the `.gitignore` rule one owner. |
| CR2-15 | deferred | Author: name the callback chain and type, the transient-message state owner, the single show-if-`digest` gate, the `callSession` versus `client-connection` choice, and the card/architecture comment updates; decide the client tool row. |
| CR2-16 | deferred | Author: mark each test file new or extended, name the case or assertion changed in each existing suite, add the harness data-directory seam, and state the store option's required/optional choice. |
| CR2-17 | deferred | Author: name each architecture row and README edit by capability and file, state one rule for the model- and client-facing descriptions, and state the roadmap edit as removal on ship or a separate change. |
| CR2-18 | deferred (user decision) | User: keep the typed tool or cut it to guidance. If kept, author justifies it against `bash git worktree add` and states the guidance sentence. Recommended: keep the tool and state the guidance rule. |
| CR2-19 | deferred | Author: reword the model-visible paragraph to the fact, state the secret gate on the pin read, state whether `OPEN_IN_*` refusals reach the model, and correct the `present` classification rationale. |
| CR2-20 | deferred (user decision) | User: choose a dedicated delivered-file bound or the borrowed constant. Author corrects the line citation, states the per-call total and the over-cap result, and decides the over-cap fallback. Recommended: a dedicated constant in `presented.ts`. |
| CR2-21 | deferred | Author: one editing pass for definitions, ownership, terminology, tense and duplication; no behavioral change. |

## Rejected reviewer claims

The consolidated report's table lists the eleven reviewer claims the parent verified as wrong,
including the `Session` parameter-shape claim, the missing architecture row 83, the nonexistent
"delivered" absence in `host-view.test.ts`, the `present.test.ts` existence claim, the `vp run test`
runner claim and the `attachments.ts:39` anchor. They are not author actions.

## Reviewer limitation

`egm-codebase-details` self-reported that its optional source-file reads failed; its findings were
kept only where the parent verified them and are marked partial in the stage report. All required
reads (target and standard) succeeded.

## Cycle close

- Review-evidence commit: this folder (intake, five stage reports, consolidated report, resolution)
  records this cycle. The target is unchanged between intake and close. The concurrent
  `2026-11-17-lsp-diagnostics-navigation` work and the generated sitemap change are outside this
  folder and are not this session's writes; they are recorded in the intake and consolidated report.
- The design stays `proposed` with no `Reviewed:` line until the user approves it. Approval is a
  separate commit after the author revises the record and a further cycle runs on the revised
  revision; the tier's one-cycle rule makes that further cycle the user's direction.
