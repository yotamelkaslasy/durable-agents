# Resolution — cycle 02

This record disposes the consolidated report's items for `docs/designs/2026-11-17-worktrees.md`. The
user directed an interactive blocker pass, then a majors pass in batches of ~5, on 2026-11-17. All
38 items are resolved; the user approved the design on 2026-11-17.

## Decision log — blockers

| Gate | Question | Answer |
| --- | --- | --- |
| CR-1 | How should the header fact be owned in the roadmap? | **Widen D8** to own the tool, the directory move, the observed `checkout` field and the header chip; Decision 9 records the real sources; D9's source is marked historical. |
| CR-2 | Accept the read-lane pinning? | **Accept.** `checkoutRootFor`; `rememberGitFacts(id, cwd, options?)`; the `gitFactsWrites` counter and `ViewCache.rememberGitFacts`; the four feed sites; `Presentation.gitChanges`; `extrasFor`; segment-aware containment; canonical-at-write; the chrome dependency array; the contracts barrel. |
| CR-3 | Accept the test-ownership fix? | **Accept.** `host-view.test.ts` owns the end-to-end field; `presentation.test.ts` (create) owns the facts; `view.test.ts` stays pure. |
| CR-4 | Accept the change-object helper signature? | **Accept.** `DirectoryChange { previous, next, recovered }`; `create_worktree` passes `previous = storedDirectory(api, context) ?? root`. |
| CR-5 | Accept the worktree-root verification? | **Accept.** A candidate must be a worktree root; a plain directory under the pool yields the field absent, with tests. |

## Decision log — majors, batch 1 (the scope choices)

| Gate | Question | Answer |
| --- | --- | --- |
| CR-7 | Dedicated tool or shell guidance? | **Dedicated tool.** The tool owns the pool and ignore file, the name grammar, the typed refusal, the `da.working-directory` commit and the notice; the shell alternative stays rejected. |
| CR-8 | Which header surface? | **The existing changes chip with a checkout suffix.** It reads the effective directory, shows the checkout's branch and dirty count with a `· worktree` suffix, and renders while a checkout is clean; no second chip. |
| CR-9 | Pool only, or any checkout? | **Any checkout of the bound repository.** The read resolves the root with `rev-parse --show-toplevel` and `git worktree list --porcelain`; the lexical `checkoutRootFor` is dropped. |
| CR-10 | Fourteen codes or five? | **Five codes:** `NO_WORKSPACE`, `INVALID_INPUT`, `EXISTS`, `UNRESOLVED`, `COMMAND_FAILED` with `retained?` and the bounded diagnostic. |
| CR-12 | Sandbox exemption, or routed mutation? | **Route through the sandbox-aware exec.** The add calls `confinedEnv(root).exec`; under sandbox `read-only` it creates no checkout. |

## Decision log — majors, batch 2

| Gate | Question | Answer |
| --- | --- | --- |
| CR-11 | Keep `findPoolCheckout`? | **Drop it; keep the count.** One pool reader; the count is best-effort and unbounded; a conflict names the branch or path, not the existing checkout. |
| CR-13 | Add Limits and record the filter decision? | **Accept.** A `## Limits` section names the ceilings; the tool does not sandbox repository filters and is not a security boundary; the filter risk gains a trigger. |
| CR-14 | Move the mechanism to the Detailed Plan? | **Accept.** The Technical Plan keeps the interface, the order and the safety rules; the ordered mechanism moves to Phase A step 2; the bounds sit next to their numbers. |
| CR-15 | Cut the restatements? | **Accept.** The Open Questions section is a one-liner; the Alternatives a Goal or Non-Goal already excludes are deleted; the Files table stays the owner of file changes. |
| CR-17 | Keep `repositoryRoot`? | **Drop it** (mechanical). Under Goal 8 it always equals the workspace root. |

## Decision log — majors, batch 3

| Gate | Question | Answer |
| --- | --- | --- |
| CR-18 | Pin the runner semantics and the failure shape? | **Accept.** `timeoutMs`/`maxBuffer`/`optionalLocks`/`signal` pinned; `extraConfig` dropped; `GitFailure` union; `createGitWorktree` takes `timeoutMs`; the fake-git fixture dispatches on the subcommand. |
| CR-19 | One interface or a discriminated union? | **One interface with per-code required fields.** The primitive produces four codes; the tool produces `NO_WORKSPACE` and maps the commit failure to `COMMAND_FAILED`. |
| CR-20 | Pin the copy? | **Accept.** A `### Copy` section: the approval with the `HEAD` fallback, the success line, the refusal templates and the notice. |
| CR-21 | Schema `pattern`/`maxLength`? | **No pattern.** The description states the grammar; an invalid name reaches `execute` and returns the typed refusal. |
| CR-22 | Name the factory seam? | **Accept.** `CreateWorktreeToolOptions` with the primitive `Pick`; the single `onDirectoryChanged` → `onChanged` mapping. |

## Decision log — majors, batch 4

| Gate | Question | Answer |
| --- | --- | --- |
| CR-23 | Add the real-harness seams? | **Accept.** A failing-commit `Storage` wrapper, a fake-git `PATH` override with an abort trigger, the harness callbacks and a tool-surface accessor. |
| CR-24 | Name the three symlink cases? | **Accept.** Pool symlink → `WORKTREE_EXISTS`; root symlink to the repo root → accepted; elsewhere → `WORKTREE_UNRESOLVED`. |
| CR-25 | Tighten the Verification Plan? | **Accept.** The `retained` clause, the ref-backstop inputs, the row-test owner, the split suite bullets, the doc gates and the roadmap row text. |
| CR-26 | Reword Goal 7 and add the risk? | **Accept.** Surface-only wording; Risks owns the two-children-one-checkout case. |
| CR-34 | Sanitized verdict? | **Sanitize the failure diagnostic.** The success text stays excepted; the diagnostic is stripped of ANSI/control characters. |

## Decision log — majors and nits, batch 5

| Gate | Question | Answer |
| --- | --- | --- |
| CR-27 | Formatting? | **Accept.** One blank line before Risks; the Phase A step 2 sub-steps are bullets. |
| CR-28 | Build the approval case or accept the fallback? | **Keep the approval case.** The Copy section owns the sentence; the permission bullet points at it. |
| CR-29 | Trim the `fenced` verdict? | **Already one line** after the CR-12 edit; no further change. |
| CR-35 | Add the missing READMEs and the cache row? | **Accept.** `host-workspace` and `view` READMEs join the files table; the Host view cache row joins Phase C. |
| CR-38 | State the membership truth? | **Accept.** The verdicts filter hand-kept lists; this tool is `excepted` for all three. |

## Decision log — nits, batch 6

| Gate | Question | Answer |
| --- | --- | --- |
| CR-30 | Drop "no revocation rule"? | **Yes.** The Non-Goal keeps "no second positive root and no durable grant". |
| CR-31 | Drop "No file is deleted"? | **Yes.** Every row is `modify` or `create`; the sentence is deleted. |
| CR-32 | Cut the repetitions? | **Yes.** The CUJs say "before creating anything"; the cancel round trip says what it aborts; the hand-off note, the critical-section opener, the traceability qualifier and the untested durability path are fixed. |
| CR-33 | Record the writing-rule challenge? | **Recorded.** The owning docs are not edited by this cycle. |

## Dispositions

| Item | Disposition | Change or reason |
| --- | --- | --- |
| CR-1 | resolved | D8's row widened; Decision 9 rewritten (real sources, the widening, the header surface's D2/D7/D9 answer); D9's source marked historical and its own design named; Phase C step 12 updated. |
| CR-2 | resolved | The read lane is pinned: `rememberGitFacts(id, cwd, options?)`; `gitFactsWrites` + `ViewCache.rememberGitFacts`; the four feed sites (`reloadPresentation`, `emit`, `registerRefresh`); `Presentation.gitChanges`; `extrasFor`; canonical-at-write; the chrome dependency array; the contracts barrel row. Also closes CR-6, CR-36 and CR-37. The CR-9 decision replaced the lexical `checkoutRootFor` with the git resolver. |
| CR-3 | resolved | `presentation.test.ts` (create) and `host-view.test.ts` (modify) added; `cache.test.ts` dropped; `view.test.ts` keeps the pure presenter cases; the Verification Plan names the same owners. Also closes the `view.test.ts` part of CR-25. |
| CR-4 | resolved | `DirectoryChange { previous, next, recovered }` in the seam and Phase A step 1; the tool's call site and `create_worktree`'s `previous` read are stated. |
| CR-5 | resolved | The worktree-root check is in the field rule; a plain directory under the pool yields absent; the end-to-end test names the case. |
| CR-6 | resolved | `CheckoutView` is exported from the contracts barrel (the CR-2 row). |
| CR-7 | resolved | The dedicated tool stays; Decision 9 records the choice; the "Shell guidance only" alternative stays rejected. |
| CR-8 | resolved | The changes chip gains `checkout`, the `· worktree` suffix and the clean-checkout render; the second chip and the field-without-chip alternatives are recorded; Goal 5, Decision 7, the field section, the files table, the phases and the verification plan follow. |
| CR-9 | resolved | Any checkout of the bound repository: the read resolves the root with git and the worktree list; the presenter assembles the field; Goal 5, Decision 7, the field rule and the tests follow. |
| CR-10 | resolved | Five codes: the type, the refusal table, the tool mapping, the CUJs, the phases and the refusal tests follow. |
| CR-12 | resolved | The add runs through `confinedEnv`; the registration bullet and the `fenced` verdict follow; the real-composition test pins that a sandbox `read-only` session creates no checkout. |
| CR-11 | resolved | `findPoolCheckout` and `existingPath` are removed from the primitive, the tool, the type, the refusal table, the files table, the phases and the tests; the count is stated as best-effort and unbounded. |
| CR-13 | resolved | A `## Limits` section names the ceilings; the Safety bullet and the Risks filter bullet record the filter position and its trigger; the NFR Bounds points at Limits. |
| CR-14 | resolved | The Technical Plan's mechanism prose is replaced by the contract, the invariants and a pointer to Phase A step 2, which now carries the name grammar, the `from` mapping, the add argv and the failure mapping; the 64/400/300_000 bounds sit next to their definitions. |
| CR-15 | resolved | The Open Questions narration is a one-liner; five duplicate Alternatives are deleted; the Technical Plan's mechanism moved out (CR-14); the Files table remains the file-change owner. |
| CR-17 | resolved | `repositoryRoot` is removed from Goal 4, `WorktreeResult`, the structured output, Phase A step 7 and the NFR Traceability line. |
| CR-18 | resolved | `GitRunOptions` is pinned (4 s/8 MiB/`GIT_OPTIONAL_LOCKS`; `extraConfig` dropped); `GitFailure` is a six-arm union; `createGitWorktree` takes `timeoutMs` (default 300_000); the fake-git fixture dispatches on the subcommand and the timeout arm uses `timeoutMs: 50`. |
| CR-19 | resolved | The "produced in one place" claim is corrected; the table states the required field per code; the one-interface shape stays. |
| CR-20 | resolved | The `### Copy` section pins the approval (with `HEAD`), the success line, the five codes' messages and the notice; the permission bullet points at it. |
| CR-21 | resolved | The schema carries no `pattern`/`maxLength`; the description states the grammar and the primitive owns the typed refusal. |
| CR-22 | resolved | `CreateWorktreeToolOptions` names the primitive `Pick` and the callbacks; `createHostTools` maps `onDirectoryChanged` → `onChanged` once; Phase A step 4 follows. |
| CR-23 | resolved | Phase B step 10 names the failing-commit `Storage` wrapper, the blocking fake-git `PATH` override and the tool-surface accessor; the `test-harness.ts` row follows. |
| CR-24 | resolved | Phase B step 10 names the three symlink cases and their expected codes; the `git.test.ts` pool case already matches. |
| CR-25 | resolved | The `retained` clause is corrected; the ref-backstop inputs are named; the row test points at `tool-record-view.test.ts`; the suites are split into host and client bullets; the doc gates and the D8 row text are added. |
| CR-26 | resolved | Goal 7 says "not offered (surface only)"; CUJ 9 says "no lock"; Risks gains the two-children-one-checkout residual. |
| CR-34 | resolved | The `sanitized` verdict narrows to the success text; the Copy section states the failure diagnostic is sanitized. |
| CR-27 | resolved | The double blank line is gone; the Phase A step 2 sub-steps are bullets. |
| CR-28 | resolved | The approval case stays; the Copy section is its only owner. |
| CR-29 | resolved | The `fenced` verdict is one line after the CR-12 edit. |
| CR-35 | resolved | `packages/host-workspace/src/README.md` and `apps/backend/src/view/README.md` join the files table; Phase C step 11 names the Host view cache row. |
| CR-38 | resolved | The membership claim is restated: the verdicts filter `boundedCandidates`/`FENCED_TOOL_NAMES`; this tool is `excepted`. |
| CR-16 | resolved (incidental) | The stale `draft` sentence was removed in the CR-1 Overview edit; the header remains the single status fact. |
| CR-36 | resolved | The canonical-at-write rule replaces the "already canonical" premise (the CR-2 row). |
| CR-37 | resolved | The chrome publisher's dependency array includes `view.checkout` (the CR-2 row). |
| CR-30 | resolved | The "no revocation rule" clause is deleted. |
| CR-31 | resolved | The "No file is deleted" sentence is deleted. |
| CR-32 | resolved | The CUJs say "before creating anything"; the cancel round trip names the abort; the hand-off note is deleted; the NFR opener names the risk; the traceability qualifier is split; the durability path is marked untested. |
| CR-33 | resolved (recorded) | The challenge is recorded here: "state the current fact" presses on a proposed design's plan sections, and the tier's "extra sections anywhere" licence is why Decisions precede the CUJs and the NFR restates Risks; the owning docs are not edited by this cycle. |

## Revision

- Before the blockers pass: 759 lines, SHA-256 `f67a337cb612aaea55101a5eb0738b46a817122ccaa6281a1615f638343555dd`.
- After the blockers pass: 797 lines, SHA-256 `4c3c9e79e6dc7643b2537a3642b2589883e43442f45b74ccdd97f11d9c18aa46`;
  the semantic split moved from line 545 to line 570.
- After the majors batch 1: 838 lines, SHA-256 `09bea0c25e0c92ddfc81a90cb338c2a9aa168c147b85bcb11457f47849d782b4`.
- After the majors batch 2: 812 lines, SHA-256 `e5d8ec8b69f8743132792575ae656066cc144cb646b3f0aa85272526c0cd67ea`.
- After the majors batch 3: 860 lines, SHA-256 `c1d69364eb0d98272ea79ad800fb72ae0d5bd9704021719c6afbd21d235215e5`.
- After the majors batch 4: 877 lines, SHA-256 `7c7bc4168eb9f1989630a13e2ef8eb7d4c08bd844cb916adcea112f371741363`.
- After batch 5: 883 lines, SHA-256 `d8be059684a48c19d5cd3373e2d453a9736f3af0e9993343da2b022b5ee855ae`.
- After the nit batch: 882 lines, SHA-256 `51ad4d1f9842fb467cc63c1a687ef4170219947b4e57835281b711b83e763009`.
- `pnpm run verify-designs`, `pnpm run verify-docs-index` and `pnpm run verify-md-links` pass; the two
  child-tool-removal links were fixed in `61c0008`.
- The target is `Status: approved` (the user's 2026-11-17 decision).
