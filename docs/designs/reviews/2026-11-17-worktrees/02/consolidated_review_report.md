# Consolidated Review Report — cycle 02

Target: `docs/designs/2026-11-17-worktrees.md` (759 lines, SHA-256
`f67a337cb612aaea55101a5eb0738b46a817122ccaa6281a1615f638343555dd`, `Status: proposed`)
Preset: `uninterrupted` (consolidated report with all review rubrics)
Stages: 5 Initial Zoom Out, 6 Comprehension, 7 Critic, 8 Intermediate Zoom Out, 9 Implementation
Readiness — ten reviewers dispatched across five flat swarms; ten reports (the `egm-codebase-details`
report was recovered from its session log after the wait delivered no closing message)
Reports: `zoom_out_report.md`, `comprehension_report.md`, `critic_report.md`,
`intermediate_zoom_out_report.md`, `implementation_readiness_report.md`

## Verdict

**Not approvable as written.** The reviewers agree on the shape: the nested pool adds no confinement
change, `runGit` gains options instead of a second runner, `commitDirectoryChange` is real reuse, the
generic structured card is enough for the row, and the observed branch beats a derived one. The
Problem section is honest that the tool is not a security boundary, and the refusal table is the
strongest prose in the record.

They also agree on five blockers. Two are in the record's own facts: the header fact is new scope the
roadmap does not carry, and its provenance claim contradicts the record's own account of the split;
and the checkout field's read lane is written with two owners, no cache write path, and a force path
with no home. Three are plan-level: the tests are assigned to files that cannot carry them, the
extracted directory helper cannot emit the notice it exists for, and the observed branch can be wrong
for an ordinary directory under the pool. Five more majors are user-choose scope items (the tool
versus the shell, the second chip, the pool-only rule, the refusal union, the sandbox exemption); the
rest is plan precision and one-owner clean-up.

The recovered `egm-codebase-details` report confirms three of the five blockers (`view.test.ts`,
`commitDirectoryChange`, `cache.test.ts`), adds the `gitChanges` contradiction to CR-2, and adds five
majors: the `sanitized` verdict is wrong for the failure arm (CR-34), the file table and architecture
update list omit the two module READMEs and the Host view cache row (CR-35), the presenter's
canonical premise is not guaranteed (CR-36), the chrome publisher's dependency array omits the
checkout field (CR-37), and the "verdicts decide membership" claim is only vacuously true (CR-38).

The design is close: the bones are right, and most of the work is deciding the scope questions and
pinning the mechanisms the plan already names.

## Counts

- 🔴 Blocker: **5**
- 🟡 Major: **26**
- 🟢 Nit: **7**
- Rejected or not carried: **6** (below, with reasons)

## 🔴 Blocker

### CR-1 — The header fact is new scope the roadmap does not carry, and Decision 9's provenance is circular

- **Affected scope:** Overview L20–29, Goal 5, Decision 9 L148–150, Phase C step 12 L670–671;
  `docs/roadmap.md:48` (D8) and `:49` (D9); the superseded design's header.
- **Finding:** D8 is scoped as "a `create_worktree` tool … and moves the effective directory". This
  design adds `SessionView.checkout` (a wire contract field), `SessionChrome.checkout` and a
  `chromeKey` entry, a `Presentation.rememberGitFacts` cache lane, a new header chip component and
  its stylesheet, and ~10 client/backend files. That is a client-surface item, and the roadmap's
  client-surface section (D2, B15) exists to hold it. The provenance is circular: Decision 9 says
  "Decisions 1–8 are the user's answers to the drafting gates", but the Overview (L29) says the only
  thing the user directed was the split, and cycle 01's `resolution.md` records the header surface as
  the *design's* D2/D9/D10 answers. Cycle 01's ZO2-01 asked for exactly this to be fixed and cycle 02
  did not reopen it. Separately, the old design's header now reads `superseded` while D9 still links
  to it as a live `needs decision` source, and this record calls it "the record of those two pieces".
  A superseded file cannot be the live owner of a `needs decision` row.
- **Action:** add a roadmap row (or a named owner in the client-surface section) for the header fact;
  rewrite Decision 9 to list each decision's real source, with the D4 → D8 amendment marked; give D9
  a live owner (a design or the roadmap row itself) or keep the old file out of the supersession
  chain until D9 ships; add a short "what changed from the superseded record" note (name generation,
  `boundedCandidates`, prompt guidance) so the old file is not a stale second owner.
- **Raw findings:** ZO5-B1, ZO8-Z1, DS-5, ST-2, ST-13, SY-16, IC-note.

### CR-2 — The checkout field's read lane is not implementable as written

- **Affected scope:** Decision 7 L139–143, "The session checkout field" L417–444, `feed.ts`,
  `presentation.ts`, `cache.ts`, `present.ts`, `wire/project.ts`.
- **Finding:** the same "is this a pool checkout?" rule has two owners: `rememberGitFacts` "maps it
  to its checkout root" and `present.ts` "owns the lexical rule". No function that picks `<name>`
  from the relative path is named. `rememberGitFacts(id, options?)` has no `cwd`/view input, so it
  cannot do the mapping the text assigns it. The cache has no per-conversation generation for these
  facts (only `summaryWrites` for the session-list memo) and no write API for the three facts
  (`CachedViewFacts` is private). "`gitChanges` passes `{ force: true }`" has no implementation home:
  `gitChanges` is on `ViewCache` and is called from `wire/project.ts`, while `Presentation` wraps the
  cache. `feed.ts`'s rebind refresh (L170) re-presents without awaiting `rememberGitFacts`, and the
  `emit` frame is not forced, so a branch changed by `bash git checkout -b other` never re-reads. The
  presenter inputs are never wired from the cache through `extrasFor`. The lexical prefix check is a
  raw-prefix bug (`/ws` matches `/ws2/.agents/worktrees/x`) unless it is segment-aware. (The
  ordinary-directory case is CR-5.)
- **Action:** export one `checkoutRootFor(cwd, workingDirectory)` from `host-session-view` (and add
  it to `packages/host-session-view/src/index.ts`) and use it in both places; pass `cwd` into
  `rememberGitFacts`; name the cache counter (mirroring `summaryWrites`), its bump sites and the
  write method; choose the `gitChanges` force-path owner (a `Presentation`-level method or a
  cache-level read) and list the files; name the four `present` sites and the rebind await; state
  that `extrasFor` copies `workingDirectory`/`checkoutBranch` into the presenter input; make the
  containment segment-aware (reject `..` and absolute results).
Also: `gitChanges` is a `ViewCache` method that never presents a frame and has no reference to
`Presentation`, so it cannot call `rememberGitFacts` without a new dependency edge; the forced read
that exists is `refreshGit(id, cwd, force)`. `feed.ts` already has `reloadPresentation`, which serves
the load and watch-open re-reads; the plan should add the call there rather than at two separate
sites.

- **Raw findings:** ZO5-B2, ZO8-Z2, CP-2, CP-3, CP-15, DS-11, IR-4, IR-5, IR-6, IR-18, IR-9, SY-4.

### CR-3 — The tests are assigned to files that cannot carry them

- **Affected scope:** Files table L574–575, Phase B step 7 L642–645, Verification Plan L687–690.
- **Finding:** `apps/backend/src/view.test.ts` is the pure presenter fixture suite: it imports
  `presentSessionView` and builds `SessionViewPresenter` inputs; it constructs no Harness, no feed,
  no `openTestHost`. The claim that it "drives the real feed through two `working_directory` calls"
  and owns "the field end to end" is false. The real feed is exercised in
  `apps/backend/src/host-view.test.ts` / `working-directory.test.ts` through
  `openTestHost(...).snapshot()`/`watchSession`. `apps/backend/src/view/cache.test.ts` does not exist
  (the view tests are `presentation-cache.test.ts` and `refresh-coalescer.test.ts`), and the branch
  read lives one layer up in `presentation.ts`, so a cache test cannot assert the hit/root-change
  rule as written.
- **Action:** move the end-to-end field assertion to `apps/backend/src/host-view.test.ts` or extend
  `apps/backend/src/working-directory.test.ts`; keep `view.test.ts` for the pure presenter-rule
  cases; create `presentation.test.ts` (or `cache.test.ts`) for the fact/generation tests and say
  which layer owns what; add the chosen files to the table.
- **Raw findings:** IR-2, IR-3, SY-2.

### CR-4 — `commitDirectoryChange` cannot emit the notice it is extracted for

- **Affected scope:** L385–398, Phase A step 1 L599–603.
- **Finding:** the helper is pinned as `commitDirectoryChange(api, context, next, options):
  Promise<void>`, but `notice` is built from `previous` and `next` (`working-directory.ts:314-334`),
  and `readOrRecover` must emit `directoryRecoveryNotice` (`recovered: true`). With only `next` the
  helper cannot produce either sentence; moving `changeDirectory`/`readOrRecover` onto it changes
  their behavior. `create_worktree` also needs `previous` = the current effective directory (a
  session already inside checkout A creates B), which the tool never reads in the plan.
- **Action:** pin the helper as a change object (`{ previous, next, recovered }`); state that the
  tool computes `previous` from `storedDirectory(api, context) ?? root`; state that `readOrRecover`
  passes `recovered: true`.
- **Raw findings:** IR-1.

### CR-5 — The observed branch can be wrong for an ordinary directory under the pool

- **Affected scope:** L418–441, Verification L701.
- **Finding:** the pool is inside the primary work tree. `git rev-parse --abbrev-ref HEAD` run at
  `<workspace>/.agents/worktrees/<name>` returns the **primary's** branch when that path is a plain
  directory, not a registered worktree; the read does not fail, so "a failed read leaves the field
  absent" never fires and the header shows a false checkout branch. The design only rules out
  sibling/outside paths, not non-worktree pool entries.
- **Action:** before naming a checkout, verify the root is a worktree root (`rev-parse --show-toplevel`
  equals the checkout root, or membership in `git worktree list --porcelain`); state that an ordinary
  directory under the pool yields the field absent.
- **Raw findings:** IR-8.

## 🟡 Major

### CR-6 — `CheckoutView` is not exported from the contracts package root

- **Affected scope:** Files table L567; `packages/contracts/src/index.ts:260-277`.
- **Finding:** the contracts barrel lists session exports by name; adding `CheckoutView` to
  `packages/contracts/src/session/index.ts` does not make it importable as
  `@durable-agents/contracts`. `session-chrome.tsx`, `session-title.ts`, `chat-checkout-chip.tsx` and
  `present.ts` all consume contracts through the package root, and the table has no
  `packages/contracts/src/index.ts` row.
- **Action:** add `CheckoutView` to the barrel's `export type { ... } from "./session/index.js"`
  list and to the Files table (and any session README export list).
- **Raw findings:** IR-7.

### CR-7 — The tool-versus-shell scope choice is not offered to the user

- **Affected scope:** The Problem L41–47, Alternatives "Shell guidance only" L519–521.
- **Finding:** the design lists what the shell cannot do — the pool and its ignore file, the name
  grammar, a stable refusal, the `da.working-directory` commit, the notice. The last is one
  `working_directory { cd }` after a `bash git worktree add`; the other three are a `*` file and a
  description paragraph. The model already runs both tools with gating and logging. The tool costs
  ~8 production files, a 14-code union and 6 pool verdicts. That is a legitimate choice, but the
  design does not present it as one.
- **Action:** state the minimal shape (scheme B: one description sentence plus one `TOOL_ROW_MAP`
  entry, with `runGit` gaining one mutation arm) as an explicit alternative and let the user choose.
- **Raw findings:** ZO5-M3, ZO5-M5, ZO8-Z3.

### CR-8 — The header surface is heavier than the fact it carries; the two-chip outcome is the expensive way out

- **Affected scope:** Goal 5, the checkout-field section L446–459, Decision 7, Alternatives.
- **Finding:** the field's only live value is "this conversation is not at the root". The build adds
  a cache lane with generation checks, a `force` flag, a new chip component, a stylesheet, a test,
  and a `basename(path)` title/`aria-label` that repeats a filesystem path in header chrome. The
  existing changes chip already renders a branch from `GitSummaryView.branch` but is silent while
  the tree is clean, which is the design's real justification for a second chip. Both chips then
  show different branches and are distinguished only by `title`.
- **Action:** let the user choose between (a) the field without a chip, (b) the existing chip reading
  the effective directory with a checkout suffix, or (c) the new chip as designed; state the chosen
  consequence in Risks.
Also: the chip's `basename(path)` helper does not exist in `apps/web` (`node:path` is not in the
browser bundle; `tool-record-view.ts` has a private one), and the generic card's title is the raw
tool name (`create_worktree`), not the row's `Worktree` label.

- **Raw findings:** ZO5-M1, ZO8-Z4, IC-5, DS-12.

### CR-9 — The pool-only rule and the non-root refusal leave two workspace shapes without a path

- **Affected scope:** L435–438 versus Decision 7 L139; Decision 8 and CUJ 8; the catalyst's Finding 1.
- **Finding:** a session that `cd`s into a sibling or out-of-pool worktree shows nothing, which
  contradicts Decision 7's premise ("the checkout is visible where the session is"). A workspace
  bound above a repository root (e.g. `~/Projects`) can never create a checkout and gets a refusal
  that names the problem but offers no path forward; the refusal message does not name the repository
  root it found.
- **Action:** choose "any checkout git reports" or "pool only" and align the Goal; have the
  `WORKTREE_WORKSPACE_NOT_REPOSITORY_ROOT` message name the repository root so the model can `cd`
  there and retry.
- **Raw findings:** ZO5-M2, ZO8-Z5, IC-1.

### CR-10 — The refusal union is larger than its consumers and smaller than its claim

- **Affected scope:** Refusals L321–345, Decision 2, the `WORKTREE_COMMAND_FAILED` row.
- **Finding:** 14 codes, but the client row shows only a string and `genericCard` renders the
  structured fields. `WORKTREE_NOT_A_REPOSITORY` and `WORKTREE_UNRESOLVABLE_FROM` can both come from
  the same `notRepository` failure, so the discriminator does not reliably tell a vanished repository
  from a bad `from`. `WORKTREE_COMMAND_FAILED` is a catch-all that absorbs a missing git, a filter
  failure, a permission/ENOSPC failure and a mid-add spawn failure, each naming a different file,
  while Goal 2 promises every refusal names its field or file. "git is unavailable" is a host
  condition already distinguished by `readGitSummary`'s `spawnFailed`.
- **Action:** state the minimum union (five codes: `NO_WORKSPACE`, `INVALID_INPUT`, `EXISTS`,
  `UNRESOLVED`, `COMMAND_FAILED` with `retained?`) and let the user add detail; or keep 14 and carve
  out `WORKTREE_GIT_UNAVAILABLE`, and state that `COMMAND_FAILED` is the residual carrying the
  diagnostic's first line.
- **Raw findings:** ZO5-M4, ZO8-Z6, DS-3, CP-11.

### CR-11 — `findPoolCheckout` is speculative scope and the pool count is a weaker signal than its risk claims

- **Affected scope:** Decision 6, `countPoolCheckouts`/`findPoolCheckout`, Risks L719.
- **Finding:** Goal 6 and Decision 6 justify `findPoolCheckout` as "names the checkout that already
  holds it", but a failed read leaves `existingPath` absent, and the Risks section says the count only
  makes growth "visible in the transcript". Two optional facts were added to compensate for a hidden
  directory. If the user wants a "don't forget to prune" signal, a fixed count sentence in the result
  does that; a second pool reader does not.
- **Action:** drop `findPoolCheckout`, or make the count mandatory when the list read is part of the
  create path anyway; state the count is unbounded (visible, not capped).
Also: `findPoolCheckout`'s branch matching is unspecified: the porcelain line is `branch
refs/heads/<name>`, so the prefix must be stripped and a detached `HEAD` entry has no branch line.

- **Raw findings:** ZO5-N3, ZO8-Z7.

### CR-12 — The sandbox fence exemption is a deliberate position, not a recorded decision

- **Affected scope:** "Registration and policy" L476–495; `docs/architecture.md:55`.
- **Finding:** `createGitWorktree` spawns git with `execFile` in `host-workspace`, not through
  `ConfinedEnv.exec`. Under a host-wide `read-only` sandbox mode with an `auto` permission preset,
  the tool still creates a branch and a checkout; the real-composition test pins that absence of a
  fence. The design calls the permission preset "the refusal lever", but the preset and the sandbox
  mode are independent settings, and `docs/architecture.md` says "a confined command never runs
  unconfined". This grants a file-mutating path outside the sandbox and is not among Decisions 1–9.
- **Action:** either route the mutation through the sandbox-aware exec, or record an explicit user
  decision (and a test) that `auto` + sandbox `read-only` still mutates through this tool, and state
  the consequence in Risks.
- **Raw findings:** IR-19, IC-7.

### CR-13 — No Limits statement, and the filter exposure is stated without a decision

- **Affected scope:** Risks L704–743, NFR L745–758, Safety L284–286.
- **Finding:** the design requires "a trigger" for a residual but three residuals end in an
  unmitigated fact with no actionable trigger: `.agents` definitions divergence (a branch can carry
  `.agents/skills`/`.agents/agents` that a session in that checkout loads), smudge filters (a
  repository-chosen program runs; the residual names "filters the user disabled", which is the
  condition, not the consequence), and submodules (a consequence with no behavior). The design
  disables `core.hooksPath` and `core.fsmonitor` but does not decide the filter path; "would run on
  any checkout" conflates the agent's operation with the user's.
- **Action:** add a `## Limits` section (extra sections are allowed) naming the ceilings; make the
  filter execution an explicit decision (the tool does not sandbox filters; it is not a security
  boundary) and pair it with a trigger or remove it from Risks.
- **Raw findings:** DS-1, DS-2, SY-5, IC-6.

### CR-14 — The Technical Plan is below design altitude, and the numbers have no single owner

- **Affected scope:** "The git primitive" L281–319, the classification row L485–493, Phase A step 2
  L604–619, NFR "Bounds" L751–752.
- **Finding:** `extraConfig: ["-c", "core.fsmonitor=false", "-c", "core.hooksPath="]`,
  `GIT_ERROR_MAX_CHARS`/400, the `optionalLocks` inversion and the seven-step numbered
  pseudo-algorithm repeat the "contract + one mutation call" at a lower level. The `git.ts` interface
  block is acceptable; the prose body is not. The `fenced` verdict text is two sentences where the
  family keeps one-line reasons. "The Technical Plan owns the numbers" points at no location; the
  64-character name, the five-minute timeout and the 400-character diagnostic live in three places.
- **Action:** move the mechanism to the Detailed Plan and keep the contract, order and safety
  invariants in the Technical Plan; trim `fenced` to one line; name each bound next to its number.
- **Raw findings:** ZO5-N4, ZO8-Z8, SY-3, SY-7.

### CR-15 — Duplicated rules and a hand-written inventory: one fact, several owners

- **Affected scope:** the whole document, especially the Overview, Goals, Decisions, CUJs, Technical
  Plan, Files table, Verification Plan, Risks and NFR.
- **Finding:** the same rules are stated three to six times: the nested pool path (L12, 63, 114, 157,
  211, 220, 605, 720), the `*`-only-when-created rule (L70–72, 119–122, 222–233, 613–614, 634–635,
  706–708), the cancel/retained behavior (L187–191, 314–319, 340–345, 626, 692–694, 733–734), the
  observed field (L20, 74, 139–143, 442, 757–758), the fork rule (L98–99, 426–427, 529–531,
  735–736), the subdirectory refusal (L82–83, 144–147, 193–195, 331, 532–534, 697, 741–743). The
  Files table (43 rows) duplicates the phase steps; the Verification Plan restates step 10's
  assertions; the NFR section restates Risks; the Alternatives repeat Non-Goals; the Open Questions
  section is narration. The design's own words — "each stated once" (L279), "no second list is
  edited" (L631) — show it knows the rule.
- **Action:** keep one owner per fact (Technical Plan for the mechanism, Detailed Plan for what
  changes, Verification Plan for the evidence, Risks for the residual); cut the restatements; keep
  the Files table as the single owner of "which file changes and how" and cut the matching detail
  from the phase steps (or the reverse); delete the Open Questions narration; delete the
  Alternatives that a Goal or Non-Goal already excludes.
- **Raw findings:** SY-1, SY-2, SY-6, SY-15, SY-17, ST-4, ST-5, ST-7, ST-8, DS-8, DS-9.

### CR-16 — The header says `proposed` while the body says the design has not left `draft`

- **Affected scope:** L3 and L29; Decision 9.
- **Finding:** the header reads `Status: proposed`, but L29 says "This design leaves `draft` only
  when the user sets `proposed`." A fresh reader cannot tell which state is current. The status
  vocabulary is what gates implementation.
- **Action:** delete the L29 sentence (the header is the owner) and keep the header as the single
  status fact.
- **Raw findings:** ST-1, DS-5, SY-16, CP-10.

### CR-17 — `repositoryRoot` is redundant

- **Affected scope:** Goal 4, `WorktreeResult`, the structured output, NFR Traceability.
- **Finding:** Goal 8 refuses unless the workspace root *is* the repository root, so
  `repositoryRoot === workspaceRoot` always. The field is returned anyway, and the NFR section does
  not say why.
- **Action:** drop `repositoryRoot` from the result and the structured output, or state the one case
  where it can differ (it cannot under Goal 8).
- **Raw findings:** ZO5-N2, ZO8-Z12, CP-25.

### CR-18 — `GitRunOptions` semantics, the failure classification and the test seam are unpinned

- **Affected scope:** `GitRunOptions` L254–260, Safety L293–320, Phase A step 6 L632–638.
- **Finding:** `optionalLocks: false` vs "no optional-locks variable" is unresolved (does the
  mutation omit `GIT_OPTIONAL_LOCKS` or set it to `"0"`?); `maxBuffer` units/encoding are unstated;
  `GitRun`'s failure record exposes only `message`/`notRepository`/`spawnFailed`, so distinguishing
  `WORKTREE_TIMEOUT`, `WORKTREE_OUTPUT_TOO_LARGE`, `WORKTREE_CANCELLED` and `WORKTREE_COMMAND_FAILED`
  needs a new discriminated failure shape; `runGit` already prepends `-c core.fsmonitor=false`, and
  the design's `extraConfig` repeats it without saying whether it is prepended, appended or replaces
  the hard-coded flag. The timeout arm cannot be tested: the add hardcodes `timeoutMs: 300_000` and
  `createGitWorktree` has no timeout override, so the test would take five minutes, and the existing
  `withFakeGit` replaces all of git rather than one subcommand.
- **Action:** pin the option semantics and the extended failure type; state the `extraConfig`
  placement; add an injectable runner/timeout option (or export `runGit`) and specify the
  multi-command fake-git fixture.
Also: `runGit` already prepends `-c core.fsmonitor=false`, so the plan's `extraConfig` emits it
twice; the `GIT_NO_LAZY_FETCH`/`GIT_TERMINAL_PROMPT` scope (add-only or lane-wide) is ambiguous; and
`git.test.ts` already has `tempDir`, `runGit`, `commitAll` and `withFakeGit`, so the plan should
reuse them rather than add a fixture.

- **Raw findings:** CP-6, DS-10, IR-11, IR-12.

### CR-19 — `WorktreeError`'s TypeScript shape and the `details` projection are not pinned

- **Affected scope:** L242–291, L321–345.
- **Finding:** only the code table exists. Whether the union is one interface with optional fields or
  a per-code discriminated union, and which field is required for which code (`name` for
  `INVALID_NAME`, `path` for `PATH_EXISTS`, `poolFailure` only for `POOL_FAILED`), is left to the
  implementer, while the tool tests assert `details` and the consumer ends in `assertNever`.
- **Action:** write the exact union/interface members and the `details` projection, code by code.
Also: `WORKTREE_NO_WORKSPACE` and `WORKTREE_REGISTRATION_FAILED` are produced by the tool, not the
primitive, so "every code is produced in one place" is false for two codes; `assertNever` is a
private per-module helper, not a shared export.

- **Raw findings:** CP-1, IR-13.

### CR-20 — The user-facing copy is not pinned

- **Affected scope:** L342–345, L363, L371–373.
- **Finding:** the design pins only the approval sentence's shape, and even that leaves `from`
  undefined when omitted (is the approval "Create branch x from HEAD" or "Create branch x"?). The 14
  refusal messages, the one-line success sentence and the notice text are left to the implementer
  although the tests assert them.
- **Action:** provide exact templates (with the `HEAD` fallback) for the success line, the refusal
  messages (including the conflict sentence with `existingPath`) and the notice.
Also: the absent-`from` case is unspecified: `from` defaults to `HEAD`, so the approval text must
say "from HEAD" or omit the clause.

- **Raw findings:** IR-14.

### CR-21 — The tool schema's name constraints are unpinned

- **Affected scope:** L349–353, L302–306.
- **Finding:** if `parameters.name` gets a `pattern`/`maxLength`, an invalid name is rejected by the
  harness before `execute`, so the CUJ's typed `WORKTREE_INVALID_NAME` never appears; if it does not,
  only the description guides the model. Both are defensible, but it is a decision with an observable
  error contract.
- **Action:** state explicitly whether the schema carries `pattern`/`maxLength` (recommended: no
  pattern; the primitive owns the grammar and the typed refusal) and that `from` carries no pattern.
- **Raw findings:** IR-15.

### CR-22 — The tool factory's options type and callback mapping are unspecified

- **Affected scope:** L368–370, L622–624, L472–474.
- **Finding:** "the factory takes a `primitive` seam … the tool takes the same
  `WorkingDirectoryToolOptions` callbacks … the factory passes `onDirectoryChanged` and `onReport`"
  leaves the implementer to invent `CreateWorktreeToolOptions` and reconcile `onDirectoryChanged`
  (the `createHostTools` option) with `WorkingDirectoryToolOptions.onChanged`. The primitive seam's
  exact type is unstated. The callback wiring is also stated three times (L368, L473, L663).
- **Action:** name the options type and its fields, the primitive type (or `Pick`), and the exact
  mapping from `HostToolsOptions`; keep one statement of the callback wiring.
- **Raw findings:** IR-16, SY-15.

### CR-23 — The two hardest real-harness cases have no designed mechanism

- **Affected scope:** L601–603, L661–662, L590.
- **Finding:** `openToolHarness` hardcodes `MemoryStorage`; nothing lets a test make `api.commit`
  fail, so "a failed `api.commit` reports `WORKTREE_REGISTRATION_FAILED`" (and the Phase A assertion
  that `working_directory` still rejects on a failed commit) has no trigger. The cancel round trip
  needs a fake git that blocks while the tool's context aborts, but the harness accepts no `PATH`/env
  override and the plan names no fixture or abort trigger. The unit suite is also told to inject a
  primitive that *throws* `WORKTREE_CANCELLED`, which bypasses the `Result` mapping.
- **Action:** add a commit-failure seam (a `Storage` wrapper that throws on the next commit) or move
  the registration-failure assertion to the unit suite with a fake `api`; name the fake-git fixture,
  how the test waits for git to start and how the abort is fired; inject `err({ code:
  "WORKTREE_CANCELLED", retained: true })`, not a throw.
Also: `openToolHarness` passes neither `onDirectoryChanged` nor `onReport` to `createHostTools`, and
`ToolHarness` exposes no tool-surface accessor; the plan must name the new `ToolHarnessOptions`
members and the accessor, mirroring `apps/backend/src/open/tool-surface.ts:173-192`.

- **Raw findings:** IR-17, IR-20.

### CR-24 — The symlink test contradicts Decision 8 and Risks

- **Affected scope:** Phase B step 10 L657 vs L218–219, L741–743; the `git.test.ts` list.
- **Finding:** the test list says "a symlinked workspace root is refused"; the design says a root
  that resolves to the repository root is **accepted**, and only a mismatch refuses. The `git.test.ts`
  list separately has a symlinked **pool**. An implementer cannot know which expectation is the
  contract.
- **Action:** name the three cases explicitly (pool symlink → `WORKTREE_POOL_FAILED`/`occupied`;
  workspace-root symlink resolving to the repo root → accepted; resolving elsewhere →
  `WORKTREE_WORKSPACE_NOT_REPOSITORY_ROOT`) and put each in its named suite.
- **Raw findings:** IR-10.

### CR-25 — The Verification Plan's assertions are imprecise

- **Affected scope:** Verification Plan L673–701.
- **Finding:** the refusal test assigns `retained: true` to `WORKTREE_REGISTRATION_FAILED`, which the
  refusal table says carries only `path`; "the backstop it claims" does not state what the test
  asserts; "no new decoder" is a negative assertion a test cannot prove; the focused-suite bullet is
  a ten-line sentence naming eleven suites and their owners, which later bullets restate; the doc
  gates (`verify-md-links`, `verify-docs-index`, `verify-designs`) are not named; the roadmap edit
  gives no replacement row text.
- **Action:** correct the `retained` clause; state the ref-backstop inputs; replace "no new decoder"
  with the row assertions and the existing `tool-record-view.test.ts` owner; split the focused-suite
  bullet; name the doc gates; provide the roadmap row text.
- **Raw findings:** SY-10, SY-11, SY-12, SY-17, IR-24, IR-25.

### CR-26 — The child exclusion and the shared-checkout rule are asserted without an owner

- **Affected scope:** Goal 7 L80–81, Decision 5, CUJ 9 L197–200, Risks.
- **Finding:** Goal 7 says a child "cannot" call the tool while Decision 5 correctly says the tool is
  not a security boundary (a child can run `git worktree add` in `bash`); CUJ 9 says two children in
  one checkout share it with no rule for what happens when they write simultaneously, and no Risks
  entry owns it.
- **Action:** reword Goal 7 to "the tool is not offered to a delegated child (surface only; a child
  can still run `git worktree add` in `bash`)"; add the shared-checkout rule to Risks.
- **Raw findings:** DS-6.

## 🟢 Nit

### CR-27 — Formatting

- **Affected scope:** L703; Phase A step 2.
- **Finding:** two consecutive blank lines before `## Risks and Mitigations`; the Phase A numbered
  list nests ordered items under item 2 and then continues at 3, so steps 2 and 3 are hard to scan.
- **Action:** one blank line; flatten the numbering.
- **Raw findings:** ST-14, ST-15, SY-18.

### CR-28 — Two approval sentences for one tool

- **Affected scope:** `permission.ts` `approvalSummary`, L371–374.
- **Finding:** `approvalSummary` already falls back to `Run <toolName>`. A `create_worktree` case is
  defensible under `ask`, but it is a second place of copy that must stay in sync with the
  description, and the design says the description is the model's only guidance.
- **Action:** either build the case or accept `Run create_worktree`; do not do both.
- **Raw findings:** ZO8-Z10.

### CR-29 — The `fenced` verdict text is an essay

- **Affected scope:** L485–493.
- **Finding:** `classification.ts` keeps each verdict's reason to one line; the `fenced` exception
  spans two clauses with a semicolon and repeats the prose paragraph at L479–483.
- **Action:** trim to one line ("read-only preset refuses; not a file fence") and let the paragraph
  own the rest.
- **Raw findings:** ST-11, ZO8-Z8.

### CR-30 — "no revocation rule" has no referent

- **Affected scope:** Non-Goals L92–93.
- **Finding:** the phrase refers to a rejected alternative, not a goal, and reads as if a revocation
  surface exists today.
- **Action:** drop the phrase or name the alternative it refers to.
- **Raw findings:** ST-10.

### CR-31 — "No file is deleted" is a table summary

- **Affected scope:** L549.
- **Finding:** every table row reads `modify` or `create`; the sentence adds no decision.
- **Action:** drop the clause; keep the three-phase sentence.
- **Raw findings:** SY-1.

### CR-32 — Repetition and self-referential claims in the detailed range

- **Affected scope:** Verification Plan, NFR, Risks, Phase B step 10.
- **Finding:** "before any allocation" is repeated six times; "the cancel round trip" is described
  twice without saying what it cancels; "the field's end-to-end fact belongs to `view.test.ts`" is a
  hand-off note the Verification Plan already owns; the NFR opener declares the section critical
  without naming the risk; "Traceability" hangs the count qualifier on the whole list; the
  "Concurrency" one-winner claim is untested; the "Durability" crash-recovery claim is untested.
- **Action:** delete the repetitions and self-referential claims; state the untested paths as
  untested or move them to Risks with a trigger.
- **Raw findings:** SY-8, SY-9, SY-10, SY-11, SY-12, SY-13, SY-14, SY-16, SY-19, SY-20.

### CR-33 — Two writing-rule challenges

- **Affected scope:** `docs/AGENTS.md` "state the current fact"; `docs/designs/README.md` "extra
  sections may appear anywhere".
- **Finding:** "state the current fact" is applied to a proposed design's plan sections, which
  pushes status narration ("the design ships no removal verb", "this design leaves `draft` only
  when…"); the tier's "extra sections anywhere" licence is what lets Decisions sit before the CUJs
  and NFR restate Risks.
- **Action:** for the consolidated report, record the challenge; the owning docs are not edited by
  this cycle.
- **Raw findings:** SY standards challenges.

### CR-34 — The `sanitized` verdict is wrong for the failure arm

- **Affected scope:** classification row L488; `WORKTREE_COMMAND_FAILED` details.
- **Finding:** the success text is a one-line record, but the failure text carries the first line of
  git's stderr (`errorDiagnostic`, capped at `GIT_ERROR_MAX_CHARS`), which is repository-controlled
  and can contain ANSI/control characters — exactly what the sanitize pass strips. `bash` is
  `sanitized: included` for the same reason.
- **Action:** narrow the exception to the success arm and sanitize the failure diagnostic, or make
  the verdict `included` (and note that `sanitizedOnly` is built only from `codingTools` +
  `readToolOutput`, so the tool would also need `boundedCandidates` membership).
- **Raw findings:** CB-M2.

### CR-35 — The file table and architecture update list omit two READMEs and the Host view cache row

- **Affected scope:** Files table L591–594; Phase C step 11.
- **Finding:** step 11 says "update the module READMEs", but the table lists only
  `packages/host-tools/src/README.md`, `packages/host-session-view/src/README.md` and
  `packages/contracts/src/session/README.md`. `packages/host-workspace/src/README.md` enumerates
  `git.ts`'s exports and the fixed 4 s / 8 MiB spawn (both changed), and
  `apps/backend/src/view/README.md` enumerates `ViewCache`/`Presentation` members (both changed). The
  architecture row that owns the change is "Host view cache (per-conversation fact)"
  (`docs/architecture.md:79`), whose rule is "a new per-conversation cached fact is a partition on
  that one owner, re-read by its `remember*`"; the plan updates four other rows but not that one.
- **Action:** add both READMEs to the table and the Host view cache row to the architecture update
  list.
- **Raw findings:** CB-M7, CB-M8.

### CR-36 — The presenter's "already absolute and canonical" premise is not guaranteed

- **Affected scope:** L430–440.
- **Finding:** `readWorkingDirectory` returns the stored `cwd` verbatim; only `lookupDirectory`
  canonicalizes, and `readOrRecover` commits `root` (`agent.cwd`) uncanonicalized; `storedCwd` on the
  presenter side is also verbatim. For a symlinked binding the two strings can differ in canonical
  form and the prefix check silently yields "absent" — the field disappears in a checkout.
- **Action:** canonicalize both sides (a new read the plan says it does not do) or state that the
  stored value is canonicalized at write time.
- **Raw findings:** CB-M9.

### CR-37 — The chrome publisher's effect dependency array omits the checkout field

- **Affected scope:** L578; `use-session-chrome-publish.ts:104–117`.
- **Finding:** the publish effect's deps list `view.sessionId`, `blank`, `title`, `workspace`, `git`,
  `gitError`, `jobs` and `todos`; adding `view.checkout` to the published object without adding it to
  the deps means a checkout change alone never republishes. A `create_worktree` changes the effective
  directory but not the bound `workspace` or the root `git` summary, so the chip would not appear
  until some other dep changes.
- **Action:** add `view.checkout` to the deps array (and say so in the plan).
- **Raw findings:** CB-N6.

### CR-38 — "The verdicts decide membership" is only vacuously true

- **Affected scope:** L494–495, L630–631.
- **Finding:** `bounded` and `sanitized` membership is decided by `boundedCandidates`, a hand-kept
  list in `index.ts:742–763`, filtered by the verdicts; a tool absent from it is never bounded or
  sanitized. `fenced` is `codingTools.filter(FENCED_TOOL_NAMES)`, so a non-coding tool can never be
  fenced. The claim holds here only because the plan chooses `excepted` for all three.
- **Action:** say that, or a later tool with `bounded: included` will silently skip the boundary.
- **Raw findings:** CB-M11.

## Rejected or not carried

- **The comprehension reviewer's filter claim (CP-7).** It says `git worktree add` "typically does
  not run arbitrary filters on checkout in all cases". The design's stated exposure (a configured
  smudge filter runs) is plausible and is carried as a decision in CR-13, not as a defect.
- **The structural reviewer's "Non-Functional Requirements comes last" hierarchy finding (ST-3).**
  The tier allows extra sections anywhere and the section's content is required when a critical risk
  exists; the duplication is carried in CR-15/CR-32.
- **The style reviewer's proposal to delete the Files table (SY-11).** The plan needs a file list;
  the fix is one owner per fact (CR-15), not deletion.
- **The style reviewer's proposal to drop the Non-Functional Requirements section (SY-15).** The tier
  requires it when a critical non-functional risk exists, and the design has one; the duplication is
  carried in CR-15/CR-32.
- **The catalyst's `da.checkout` document proposal (IC-4).** The observed field is the user's
  D7/D9 answer; it remains an alternative if CR-2's cost is judged too high.
- **The catalyst's "make the repository the workspace" inversion (IC-1).** It changes the workspace
  model for every user, which is a larger decision than this cut; the message-only interim fix is
  carried in CR-9.

## Traceability matrix

| Consolidated item | Raw findings |
| --- | --- |
| CR-1 | ZO5-B1, ZO8-Z1, DS-5, ST-2, ST-13, SY-16, IC-note |
| CR-2 | ZO5-B2, ZO8-Z2, CP-2, CP-3, CP-15, DS-11, IR-4, IR-5, IR-6, IR-18, IR-9, SY-4 |
| CR-3 | IR-2, IR-3, SY-2 |
| CR-4 | IR-1 |
| CR-5 | IR-8 |
| CR-6 | IR-7 |
| CR-7 | ZO5-M3, ZO5-M5, ZO8-Z3 |
| CR-8 | ZO5-M1, ZO8-Z4, IC-5, DS-12 |
| CR-9 | ZO5-M2, ZO8-Z5, IC-1 |
| CR-10 | ZO5-M4, ZO8-Z6, DS-3, CP-11 |
| CR-11 | ZO5-N3, ZO8-Z7 |
| CR-12 | IR-19, IC-7 |
| CR-13 | DS-1, DS-2, SY-5, IC-6 |
| CR-14 | ZO5-N4, ZO8-Z8, SY-3, SY-7 |
| CR-15 | SY-1, SY-2, SY-6, SY-15, SY-17, ST-4, ST-5, ST-7, ST-8, DS-8, DS-9 |
| CR-16 | ST-1, DS-5, SY-16, CP-10 |
| CR-17 | ZO5-N2, ZO8-Z12, CP-25 |
| CR-18 | CP-6, DS-10, IR-11, IR-12 |
| CR-19 | CP-1, IR-13 |
| CR-20 | IR-14 |
| CR-21 | IR-15 |
| CR-22 | IR-16, SY-15 |
| CR-23 | IR-17, IR-20 |
| CR-24 | IR-10 |
| CR-25 | SY-10, SY-11, SY-12, SY-17, IR-24, IR-25 |
| CR-26 | DS-6 |
| CR-27 | ST-14, ST-15, SY-18 |
| CR-28 | ZO8-Z10 |
| CR-29 | ST-11, ZO8-Z8 |
| CR-30 | ST-10 |
| CR-31 | SY-1 |
| CR-32 | SY-8, SY-9, SY-10, SY-11, SY-12, SY-13, SY-14, SY-16, SY-19, SY-20 |
| CR-33 | SY standards challenges |

### Codebase-details traceability

| Raw finding | Consolidated item |
| --- | --- |
| CB-B1 | CR-3 |
| CB-B2 | CR-4 |
| CB-B3 | CR-2 |
| CB-B4 | CR-24 |
| CB-B5 | CR-3 |
| CB-M1 | CR-2 |
| CB-M2 | CR-34 |
| CB-M3 | CR-25 |
| CB-M4 | CR-23 |
| CB-M5 | CR-23 |
| CB-M6 | CR-18 |
| CB-M7 | CR-35 |
| CB-M8 | CR-35 |
| CB-M9 | CR-36 |
| CB-M10 | CR-20 |
| CB-M11 | CR-38 |
| CB-M12 | CR-18 |
| CB-M13 | CR-11 |
| CB-N1 | CR-2 |
| CB-N2 | CR-8 |
| CB-N3 | CR-19 |
| CB-N4 | CR-19 |
| CB-N5 | CR-8 |
| CB-N6 | CR-37 |
| CB-N7 | CR-18 |
| CB-N8 | CR-2 |

## What the cycle did not reopen

No reviewer reopened the nested pool placement, the observed-field direction (as opposed to its
mechanism), the named client row, the read-before-allocate order, the no-force rule, the child
exclusion as a surface rule, the split, or the supersession cross-reference (only its ownership,
CR-1). The alternatives the design rejects for the right reasons stand: sibling placement plus a
writable root, a derived branch, a per-frame git read, a mode on `working_directory`, a second git
runner, `--force`, a dirty-index refusal, a subdirectory-following destination, and a fork reset.

## Coverage and limits

- The `egm-codebase-details` report was recovered from its session log after the wait delivered no
  closing message; it is included in the Stage 9 report and counted as a completed review. Its lens
  (the named files and symbols against the codebase) confirms three of the five blockers and adds
  CR-34–CR-38.
- The parent ran the docs gates and re-read the design and the reports; it did not run a test suite,
  `pnpm verify` or a build. This cycle is document-review evidence only.
- The target is byte-identical to the intake revision (SHA-256 `f67a337c…555dd`); the cycle folder is
  the sole new path.
