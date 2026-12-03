# Consolidated review — per-file LSP diagnostics and the read-only navigation additions (directed cycle 03)

## Result and evidence validity

**Not approvable as written.** The revision did what cycle 02 asked: the probe's facts are in the record, the
settings reach has its reason and cost, call hierarchy is deferred, and the diagnostics details are uncapped.
The third cycle finds the next layer down: the plan still leaves the command route, the settlement mechanism,
the stage boundary and the settings ownership to the implementer, and several file lists omit files the
change breaks.

**Six blockers, five majors, editorial nits.** From **168 raw findings**. Dispositions are in
[resolution.md](resolution.md).

The reviewed target was byte-stable for the whole window: blob `7f81c42d8fb6f5e16160c7069af9f11810779882`,
SHA-256 `34fef627a7c2b267c0805d38ce78e530e68a4bba3c288b0e0c0f4fd8d4da5b66`, 764 lines. No outside-cycle
change was written by this review; the concurrent worktrees session committed before intake (HEAD
`32f3a3d`), which the intake records.

**Two reviewer deviations, both recorded.** The Stage 7 structural reviewer's first child
(`0821e695-9315-474a-813e-481de704f451`) declared an incomplete review because two files it was given
`brand.ts` and `open/settings.ts` appeared missing; both exist, so it was retried once with the same target
and standard and the retry (`1cb50060-3d80-4959-a936-374552fcc591`) read everything. The Stage 5
inventive-catalyst result arrived artifact-truncated and was recovered with `read_tool_output` before its
report was written. Ten reviewers completed; no `not run` rows.

## Scope and execution

- Full target 1–764; feature 1–528; detailed 529–764. `Status: proposed`; `Reviewed:` removed while the
  record is in flight.
- Consolidated preset, five sequential stages, flat swarms of 2, 1, 3, 1, 3; no synthesizer, no
  `egm-resolve`, no target edits.
- Raw findings: 17 (Stage 5), 9 (Stage 6), 52 (Stage 7: 16 design, 18 structural, 18 style), 10 (Stage 8),
  80 (Stage 9: 24 readiness, 19 codebase-details, 14 style, plus nits) — **168**.
- Parent verification during consolidation: `bound-results.ts` (strings inside `details` are bounded
  individually, an aggregate is not spilled, the artifact store is optional and a failed save is swallowed);
  `instance.ts` (readiness budget set at construction, memoized `settled`, queue-serialised queries);
  `package.json` (no `check` script, no `test:real-lsp`, `verify` is the composite); `wire/services.ts`
  (`HostServices.lspStack`); `client.tsx` and the route's LSP methods; `host-settings.ts`'s `parseDocument`,
  `checkSettingsDocument` and `update`; `host-gateway/src/errors.ts`'s code switch; `brand.ts` and
  `open/settings.ts` exist; `lsp-settings-page.test.tsx` exists.

## Blockers

### CR1 — The command route, its capability check and its switch rows have no single owner

**Raised by:** D7-5, D7-12, S7-5, S7-8, IR9-7, IR9-9, CB9-6, Z8-1 (#2), C6-2, Y9-3 (part).

`packages/host-lsp` has no `executeCommand` path today. Stage 1 adds three things — the client→server route,
the server-capability check (`executeCommandProvider.commands` contains `typescript.tsserverRequest`), and
the allow-list — and the record names one. The `requestMethod`/`capabilityValue` `undefined` arms and the
`supportsOperation` "ungated" rule are assigned to stage 2 (item 34) while stage 1 needs them, so a stage-1
build either fails `assertNever` or refuses every diagnostics query with `LSP_UNSUPPORTED_OPERATION`. The
envelope checks (`success !== true`, missing/non-array `body`), the mixed-success rule (syntactic succeeds,
semantic throws) and the unknown-category rule have no assigned function. The `capabilityValue` blanket pass
also contradicts the probe's finding that vtsls advertises mutating commands.

**Action:** one stage-1 section that owns the route, the capability predicate, the allow-list, the two switch
rows, the envelope validator, the mixed-success rule and the unknown-category rule; name the functions and
the codes.

### CR2 — `settle` is specified against a mechanism the instance does not have

**Raised by:** D7-3, D7-6, S7-7, IR9-5, Y9-3, Z8-1 (#5), C6-3, C6-4.

`readinessExpiresAt` is set once at construction, `settled` is a memoized promise, and the queue serialises
whole queries. The record says the budget is "measured from the query's start" and "every query awaits it",
but no item says how a per-query deadline replaces the memoized promise, where the wait sits relative to
queue admission and `supportsOperation`, whether navigation queries pay the wait (and what that does to
R-LSP-2), what happens when the instance is already ready, whether the 50 ms quiet window is re-paid, or what
the model gets when a token never ends (a permanent refusal with a retry instruction that never becomes
true). The 30 s readiness + 60 s tool budget arithmetic is two independent bounds, not one fit.

**Action:** define `settle(signal)` as the cached promise when it resolved quietly and a budget-relative wait
otherwise, give its queue position, the ready-state fast path, the never-ending-token bound (restart or a
named remedy), and the one numeric budget the tool's timeout must exceed.

### CR3 — The stage boundary splits one behaviour, and the file lists are incomplete

**Raised by:** S7-13, IR9-4, IR9-6, IR9-8, CB9-1, CB9-2, CB9-15, Y9-2, Y9-13, Z8-1 (#1, #3), C6-1.

Items 24 and 25 split the seam's producer and consumer across the stage line. The `documentSymbol` request
arm lands in stage 1 while the `symbols` result arm lands in stage 2, so a result switch has no arm for it in
between, and stage 2 rewrites the positionless dispatch item 25 adds. The dispatch shape itself is unstated
(`sendRequest` unconditionally emits `position`). Missing from every list: `packages/host-lsp/package.json`
(if the contracts dependency is added), `packages/host-lsp/src/stdio/fixtures/lsp-server.mjs` (no
`executeCommandProvider`, no command capture), `apps/web/app/client.tsx` and the LSP settings route (the
id-taking methods), the page test fixture, `packages/contracts/src/settings.test.ts`, and the wire
`lsp`/`settings` cases that pass an id.

**Action:** restate the stage rule as "complete for this stage; a later stage may extend a file it names",
move `documentSymbol` wholly to stage 2, put items 24 and 25 in one commit consumer-first, define the family
switch once, and add every listed file.

### CR4 — The settings migration still has no agreed owner or call site

**Raised by:** IR9-1, IR9-2, IR9-3, IR9-13, IR9-14, S7-1, S7-2, S7-4, D7-9, CB9-3, CB9-4, CB9-5, IR9-21.

Three contradictions: (a) item 7 says `hostSettingsProblem`, `update` and `settingsPatchProblem` call the
normaliser, item 8 says it lives in `parseDocument`, and line 281 says `hostSettingsProblem` never validates
the legacy shape; (b) `SettingsError` is app-local and cannot be named by `host-gateway`; (c)
`createVtslsServer`/`createConfiguredLsp` need a contracts type that `host-lsp` does not depend on. Also
unstated: whether `lsp: {}` survives the new schema on the next open (the round-trip test), who enforces the
two-entry refusal after the seam's `validate` goes, what `update` does with the notice, and why `droppedIds`
exists when no case populates it.

**Action:** one call-site table (input, output, error, prefix) for `parseDocument`, `hostSettingsProblem`,
`settingsPatchProblem`, `update` and `checkSettingsDocument`; state the `lsp: {}` round trip; choose the
contracts/host-lsp dependency direction and the surviving validator; move or structurally detect
`SettingsError`; name the test files; drop `droppedIds` or give it a producer.

### CR5 — The tool and card types are still split across packages and stages

**Raised by:** S7-6, IR9-11, IR9-12, IR9-18, CB9-9, CB9-12, IR9-22, D7-7, D7-15.

"`parseLspArgs` returns the arm minus `workspaceRoot`" makes `host-tools` the producer of a host-lsp union;
today `LspToolInput` is local and `LspClient`/the card have their own tuple. The client's local tuple must
gain `diagnostics` in item 29 or `parseQuery` returns null for every diagnostics call, and "kept equal by
test" cannot be tested across the package boundary. `LspSymbol.kind`'s type, the flat-fallback depth, the
clamp's drop-versus-flatten rule, the `details` union choice and the two formatters' symmetry are all
unstated.

**Action:** define the tool's own input type and the mapping to the seam; extend the client tuple and name
the static gate or accept a documented duplicate; define `LspSymbol.kind` and the symbol omission rule.

### CR6 — The tree is false for a stage, and the gate is not executable as written

**Raised by:** S7-14, S7-15, IR9-15, IR9-16, IR9-17, CB9-13, CB9-14, Y9-1, Y9-6, Y9-7, Y9-8, Y9-9, Y9-10,
Y9-14, Y7-5, Y7-8.

R-LSP-2 becomes false at the end of stage 1 and is rewritten at stage 2; the README invariant sentence is
installed at stage 0 before the behaviour it describes; the architecture tool row goes stale for a stage; the
docs list omits two page READMEs and the DSH reference; three different README counts appear; the doc-truth
"grep" names no command, pattern or exit condition; the verification runs `pnpm verify` only at the end, so
`knip`, the docs gates, the constraints and the build never see stages 0 and 1; and `pnpm test:real-lsp`
does not exist yet.

**Action:** one roadmap edit per stage where the behaviour lands; state the README invariant and its
replacement per stage; give the exact README list and the exact grep tokens; run the composite gate (or a
named subset) per stage; define `test:real-lsp` and say it is outside `verify`.

## Major items

### CR7 — The log, probe and latency claims still outrun the code

**Raised by:** Z8-5, IR9-24, D7-4, D7-8, D7-11, D7-10, Z8-4, Y9-11, C6-9, D7-14.

`bound-results.ts` bounds each *string* inside `details` and does not spill an aggregate, so "the entry is
the boundary's head+marker+tail above the boundary" describes a different mechanism; the record must say the
array stays complete and an over-long message is truncated with its own marker, or name the change. The probe
pins the shape but not tsserver's program-state ordering, the transcript is not committed, the 200-diagnostic
boundary case is missing, the latency claim is unmeasured, and `LSP_UNAVAILABLE`'s message is unspecified.

### CR8 — D4's criterion, the operator's recovery and the extension map are still open

**Raised by:** D7-2, Z8-2, Z8-3, I5-1, I5-4, Z5-1, Z8-6, C6-5.

The criterion ("a silently withheld capability is the loss the rule prevents") contradicts R-LSP-1's shipped
state; a refused open has no stated recovery (the page needs the host that refuses); and the
`extensionToLanguage` map remains user-editable on a one-backend product, which the same reasoning says
should go. The section reach is the user's D4 answer; the map's ownership is not covered by it.

### CR9 — Two scope reversals and one settlement re-look are re-litigated, not re-opened

**Raised by:** Z5-1, Z5-2, Z5-3, I5-3, Z8-6, Z8-8.

The tighter settings shape, the `position?:` request shape, the `completeness` result field and deferring
`documentSymbol` are all argued again. The user decided D4, D1, D5 and D8 after cycle 02; these are recorded
and rejected as reversals, not as findings, unless the user says otherwise.

### CR10 — Self-containment and register

**Raised by:** C6-1, C6-2, C6-3, C6-4, C6-6, C6-7, C6-8, Y7-2, Y7-7, Y7-12, Y7-13, Y7-14, Y7-16, Y7-17,
Y7-18, Y7-15, Z8-9, Z8-10, S7-10, S7-16, S7-17.

The lifecycle's layers, the `executeCommand` route, "quiet", `parseDocument`'s shape, `LSP_UNAVAILABLE`'s
reachability and the family rule's order and texts are still unexplained. The decision table should label
which rows are user answers and which are record decisions. History narration stays in the body; the title
does not name the two operations; "launder", "settled before Terms" and "operational stage" need one
definition each; the Problem has no behavioural statement for diagnostics; the README list and the diff
counts are wrong in three places.

### CR11 — Structural layout and the plan's altitude

**Raised by:** S7-18, S7-10, Y9-4, Y9-5, Y9-12, Y9-13, Z8-9, Z8-10.

`## Decisions` before `## The Problem` is allowed by the tier but costs clarity (D-ids used before the
table); "Tool, renderer and card" sits at H3 between the stages and reads as a fourth stage; stage and plan
item headings repeat; items 7/12, 7/8, 6/17 and 27/36 duplicate facts; `validateVtslsSettings` is test
scaffolding with no live caller; the Risks section narrates process. Editorial, with one structural fix (the
plan preamble and the stage headings).

## Traceability

| Item | Raw findings |
| --- | --- |
| CR1 | C6-2, D7-5, D7-12, S7-5, S7-8, IR9-7, IR9-9, CB9-6, Z8-1, Y9-3 |
| CR2 | C6-3, C6-4, D7-3, D7-6, S7-7, IR9-5, Y9-3, Z8-1 |
| CR3 | C6-1, S7-13, IR9-4, IR9-6, IR9-8, CB9-1, CB9-2, CB9-15, Y9-2, Y9-13, Z8-1 |
| CR4 | IR9-1, IR9-2, IR9-3, IR9-13, IR9-14, IR9-21, S7-1, S7-2, S7-4, D7-9, CB9-3, CB9-4, CB9-5 |
| CR5 | S7-6, IR9-11, IR9-12, IR9-18, IR9-22, D7-7, D7-15, CB9-9, CB9-12 |
| CR6 | S7-14, S7-15, IR9-15, IR9-16, IR9-17, CB9-13, CB9-14, Y9-1, Y9-6, Y9-7, Y9-8, Y9-9, Y9-10, Y9-14, Y7-5, Y7-8 |
| CR7 | Z8-5, IR9-24, D7-4, D7-8, D7-10, D7-11, Z8-4, Y9-11, C6-9, D7-14 |
| CR8 | D7-2, Z8-2, Z8-3, I5-1, I5-4, Z5-1, Z8-6, C6-5 |
| CR9 | Z5-1, Z5-2, Z5-3, I5-3, Z8-6, Z8-8 |
| CR10 | C6-1, C6-2, C6-3, C6-4, C6-6, C6-7, C6-8, Y7-2, Y7-7, Y7-12, Y7-13, Y7-14, Y7-15, Y7-16, Y7-17, Y7-18, S7-10, S7-16, S7-17, Z8-9, Z8-10 |
| CR11 | S7-18, S7-10, Y9-4, Y9-5, Y9-12, Y9-13, Z8-9, Z8-10 |
| Rejected | A1/S7-18 (the template is `docs/designs/README.md`, which was not supplied; verify-designs passes), Y7-1 (the rules allow an extra section anywhere), Y7-3 (the answer is cycle 02's resolution, which the record should cite — folded into CR10) |

Every raw finding is represented. Stage counts: 5 → 17, 6 → 9, 7 → 52, 8 → 10, 9 → 80; total 168.

## Verification and closure state

- `vp run verify-designs`: passed (12 designs, sitemap current, tier within budget).
- `vp run verify-docs-index`: passed. `git diff --check`: passed.
- `vp run verify-md-links`: failed on 30 pre-existing links outside this design.
- Design tier: 74 files and 18,356 lines, within the 200/60,000 caps.
- No target edit, roadmap edit, approval, commit or reload occurred in this review. The target is
  byte-identical to the reviewed version.
- Gate result: **not approvable as written**. The record needs a sixth revision focused on CR1–CR6; CR8's
  extension-map and criterion questions are the author's, and CR9's reversals are the user's to re-open.
