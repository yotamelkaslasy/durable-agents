# Final disposition — per-file LSP diagnostics and the read-only navigation additions (directed cycle 03)

Cycle 03 reviewed target blob `7f81c42d8fb6f5e16160c7069af9f11810779882`, SHA-256
`34fef627a7c2b267c0805d38ce78e530e68a4bba3c288b0e0c0f4fd8d4da5b66`, 764 lines, `Status: proposed`.
The review edited nothing: the target is byte-identical to the version the ten reviewers read.

**Gate result: not approvable as written.** Six blockers, five majors, editorial nits, from 168 raw findings.
Recommendation: return to author for the six blockers; they are contract, file-list and stage-boundary
clarifications, not new product decisions.

## Reading this record

- `resolved` means applied and recorded; nothing is resolved in this cycle, because the review does not edit
  the target and the user has not yet chosen the closing path.
- `deferred` means open, with the recommended change named.
- `rejected` means this record does not accept the finding, with the reason.

## Dispositions

| Item | Priority | Disposition | Change or reason |
| --- | --- | --- | --- |
| CR1 — the command route's owner | Blocker | deferred | One stage-1 section owning the client→server route, the `executeCommandProvider` check, the allow-list, the two switch rows, the envelope validator, the mixed-success rule and the unknown-category rule; name the functions and codes. |
| CR2 — `settle` against the instance | Blocker | deferred | Define the per-query deadline against the memoized promise, the queue position, the ready fast path, the quiet-window repayment, navigation's use, the never-ending-token bound, and one numeric budget the tool timeout must exceed. |
| CR3 — stage boundary and file lists | Blocker | deferred | Restate "complete per stage, extendable later"; move `documentSymbol` wholly to stage 2; one commit for items 24–25, consumer first; define the family switch; add `package.json`, the fixture server, `client.tsx`, the route, the page fixture, the contracts test and the wire cases. |
| CR4 — settings ownership | Blocker | deferred | One call-site table for `parseDocument`, `hostSettingsProblem`, `settingsPatchProblem`, `update` and `checkSettingsDocument`; state the `lsp: {}` round trip; choose the contracts↔host-lsp dependency and the surviving validator; move or structurally detect `SettingsError`; drop `droppedIds` or give it a producer. |
| CR5 — tool and card types | Blocker | deferred | Keep `LspToolInput` in `host-tools` and map it to the seam; extend the client tuple and name the static equality gate or accept a documented duplicate; define `LspSymbol.kind`, the flat depth and the clamp rule. |
| CR6 — tree truth and gate | Blocker | deferred | R-LSP-2 at stage 1; the README invariant per stage; the exact README list and grep tokens; the composite gate (or a named subset) per stage; define `test:real-lsp` outside `verify`. |
| CR7 — log, probe and latency truth | Major | deferred | Replace "spills whole" with the boundary's actual rule; state the program-state ordering; commit the probe transcript; add the 200-diagnostic boundary case; restate latency as the tool budget with the measured fact deferred to the lane. |
| CR8 — D4 criterion, recovery, extension map | Major | deferred (user for the map) | State the criterion against R-LSP-1 and the hand-editing recovery; the extension map's ownership is the user's decision: move it beside the command constants, or keep it and say why a configurable selection key does not contradict D4. |
| CR9 — D4/D1/D5/D8 re-litigation | Major | rejected | Z5-1, Z5-2, Z5-3, I5-3, Z8-8 argue again for the smaller settings shape, the `position?:` request, the `completeness` field and deferring `documentSymbol`. The user decided those four after cycle 02; a reversal needs a user direction, not a review finding. |
| CR10 — self-containment | Major | deferred | Name the lifecycle's layers, the command route, "quiet", `parseDocument`'s shape, `LSP_UNAVAILABLE`'s reach, and the family rule's order and texts; label decision rows by who decided; move history to the review folder; fix the title and the "operational stage" term. |
| CR11 — layout and register | Nit | deferred | `## Decisions` after the required opening or clearly labelled as an extra section; fold "Tool, renderer and card" into stage 1; retire the duplicated facts in items 7/12, 7/8, 6/17 and 27/36; make the Risks section one hypothetical plus one mitigation. |
| Rejected raw | — | rejected | S7-18/A1 (no canonical skeleton — the template is `docs/designs/README.md`, not supplied; `verify-designs` passes), Y7-1 (an extra section may sit anywhere among the required ones; the required order is intact), Y7-3 (the D4 answer is in cycle 02's `resolution.md`; the record must cite it — folded into CR10). |

## Counts and state

- Deferred: **10** (CR8's map reserved to the user); rejected: **1 item plus three raw findings**; resolved:
  **0**.
- Ten reviewers completed plus one retry (Stage 7 structural attempt 1 declared an incomplete review because
  two existing files appeared missing; the retry read every path). No time-checks, interruptions or `not run`
  rows.
- `vp run verify-designs`, `vp run verify-docs-index` and `git diff --check` pass; `vp run verify-md-links`
  fails on 30 pre-existing links outside this design. Design tier at close: 60 files and 14,796 lines.
- Outside-cycle difference: another session committed the repeat-call-reminder design's evidence and approval
  during the window; the target is byte-identical and all reviewers completed. The adapter's rule leaves the
  acceptance to the user.
- No approval, commit, roadmap edit or implementation followed this review. The record stays `proposed`.
- **Next step is the user's.** The two honest options are: apply CR1–CR7, CR10 and CR11 and approve (the
  fixes are contract and file-list clarifications; the approved text would cite this cycle's findings and
  this record as the applied changes), or apply them and run a fourth full cycle so the approved text is
  itself reviewed. A reversal of D4, D1, D5 or D8 is a separate user direction and would reopen cycle 02's
  answers.

## Applied revision and approval

On 2026-11-17 the user chose "apply the six fixes, then approve". The author applied, to the record:

- **CR1:** one stage-1 command-route section owning the client→server route, `supportsServerCommand`, the
  allow-list, the `requestMethod`/`capabilityValue` `undefined` arms and `supportsOperation`'s ungated rule,
  `readCommandBody`'s envelope checks, the mixed-success rule and the unknown-category rule.
- **CR2:** `settle` replaces the memoized promise with a cached quiet result plus a per-query deadline; the
  queue position, ready fast path, navigation behaviour, the never-ending-token remedy (`lsp.restart`) and
  the `DEFAULT_LSP_TOOL_TIMEOUT_MS` bound are stated.
- **CR3:** the stage rule is "complete for that stage, extendable by a later one"; `documentSymbol` moved
  wholly to stage 2; items 24–25 are one commit, consumer first; the family switch, `package.json` (no new
  dependency, structural type), the fixture server, `client.tsx`, the route, the page fixture, the contracts
  test and the wire cases are in the lists.
- **CR4:** a call-site table for `parseDocument`, `hostSettingsProblem`, `settingsPatchProblem`, `update` and
  `checkSettingsDocument`; `lsp: {}` validity and its round trip; the contracts↔host-lsp decision (structural
  type, no dependency); `SettingsError`'s stable `settings_invalid` code and the gateway's code match; the
  two-entry refusal owned by the normaliser; the notice open-only; `droppedIds` removed.
- **CR5:** `LspToolInput` stays in `host-tools` and is mapped to the seam; the client tuple is extended and
  the equality gate is `scripts/check-lsp-tuples.ts` run in `verify`; `LspSymbol.kind`, the flat depth, the
  clamp with a truncated count, the `details` arm and `assertNeverResult` are defined; the formatters are
  symmetric.
- **CR6:** R-LSP-2 is rewritten in stage 1; the README invariant is stage-scoped; the docs list includes the
  two page READMEs and the DSH reference; the doc-truth command names its tokens and files; each stage runs
  `pnpm verify`; `test:real-lsp` is a root script outside `verify`.
- **CR7:** the `details` boundary is stated as it behaves (strings bounded, array complete, no aggregate
  spill); the probe transcript is committed; the program-state ordering, the 200-diagnostic case and the
  unmeasured-latency risk are stated.
- **CR8:** the refusal criterion is narrowed against R-LSP-1, the hand-editing recovery is stated, and the
  extension map stays as the admission table with its query-time failure named.
- **CR10/CR11:** the behavioural problem paragraph, the decision labels with the cycle-02 record cited, the
  operational-stage term, the README counts and the risky duplications are fixed.
- **CR9** remains rejected: the four scope reversals are the user's, not a review's.

The record is `Status: approved` with `Reviewed: docs/designs/reviews/2026-11-17-lsp-diagnostics-navigation/03`
(blob `8b18a8907da69b336b67b78da10ae065bf1554ae`, SHA-256
`aa82081c3081ca0bee06fb70adc43fac146794026c7433a8326477c761b6b586`, 876 lines). The review evidence is
commit `ed058a7`; the approval commit is the commit that carries this header change and keeps only this
cycle's `intake.md`, `consolidated_review_report.md` and `resolution.md`, with cycles 01 and 02 and the five raw stage reports in git history
(`ed058a7`; cycle 01 also in the earlier approval commit). `pnpm run update-design-sitemap` regenerated the sitemap for `approved`.
