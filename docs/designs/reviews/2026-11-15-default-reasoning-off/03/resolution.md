# Review resolution — EGM default reasoning off, cycle 03

Status: approved — the user accepted the decisions and directed approval with the three blockers
recorded as a binding pre-implementation checklist. The design is `Status: approved`.

Target: `docs/designs/2026-11-15-default-reasoning-off.md`, blob
`2719934f76e52667fa498549d0f1d05ba51533f4` (232 lines) at HEAD `af80a26`. The reviewed blob and the
approved blob are the same: this resolution did not edit the design body, only its header.

## Decisions accepted

| Decision | Answer |
| --- | --- |
| Fresh conversations | A new session and the root record `off`. |
| Child reasoning | A definition child records `off`; a generic child keeps the delegating level. |
| Session fork | Continue the source's resolved level. |
| Backfill | None; the residual population is scoped in the design. |

## Required before implementation starts

These three items are binding. The implementer must resolve each in the code and the tests before
writing the change; they do not change the decision, so they need no further design cycle.

1. **C1 — name the type and the expressions.** Import `ThinkingLevel` from
   `@durable-agents/contracts` (already a `host-session` dependency, used in `definition.ts` and
   `lifecycle.ts`). Give the builder's return expression so the three arms are explicit: omitted ->
   `"off"`, `null` -> omit the key, a level -> that level. Restructure the model-absent fork branch so
   it can carry `thinkingLevel` without widening to `string`; `agent.thinkingLevel` is always present
   because `Conversation.agent()` returns the resolved agent, so drop the `?? "off"`. No other
   `newSessionAgent` call site changes: `lifecycle.ts:304`, `fork.ts:133`, `root.ts:38`,
   `subagents.ts:369`.
2. **C2 — name the fixtures.** `subagents.test.ts` needs a real store (temp `dataDir`,
   `sessionStorage: { compression: "none" }`, `openTestHost({ reasoning: true })`, a High parent through
   `host.setThinking`, and the two-submit sequence for the fork provider). `fork.test.ts` needs a stated
   harness: a fake runtime that captures `parent.fork`'s `agent` argument, or the real host. The root
   assertion needs a raw-document read in a file that has none today.
3. **C3 — make the assertions discriminate.** The generic-child test must assert the key is present and
   equals the parent's level, not only that the effective value is high. The definition-child test must
   assert `stored.value["thinkingLevel"] === "off"` on the raw document, because `storedThinking` also
   returns `off` for an absent key.

## Dispositions

| Consolidated item | Disposition | Change or reason |
| --- | --- | --- |
| C1 — plan not executable: type, import, construction line | deferred (binding) | See the checklist above. |
| C2 — test fixtures cannot host the assertions | deferred (binding) | See the checklist above. |
| C3 — verification cannot discriminate recorded from inherited | deferred (binding) | See the checklist above. |
| M1 — two decisions welded together | deferred | The user approved the combined record; the split is a documentation preference, not a decision change. |
| M2 — undefined vocabulary | deferred | Define root versus new session, definition versus generic child, the three meanings of fork, and `reasoning` versus `thinkingLevel` in the implementation notes. |
| M3 — the `null` tri-state and the two `null`s | deferred | State in `agent.ts` why the builder's `null` means "omit" while `configure`'s means "clear". |
| M4 — G3 has no enforcement | deferred | Add the caller-walk test or record G3 as a convention in Risks. |
| M5 — model-change-then-stale-level risk | deferred | Add the Risks bullet and decide whether `setSessionModel` revalidates. |
| M6 — definition-child rationale and the predicate | deferred | Cite `subagent-definitions.test.ts:522-534` and 558-559; consider keying on `toolPolicy`. |
| M7 — docs step has no replacement text and three owners | deferred | Quote the replacement sentence; keep the contract in the package README and point the source comment at it. |
| M8 — residual list omits pre-change definition children | deferred | Add them to the list and state it once. |
| M9 — EGM citation overstates the source | deferred | Quote `2026-11-15-egm-implementation.md:111`. |
| M10 — "only a definition-started child clears" is imprecise | deferred | State the `spawn` plus definition predicate. |
| M11 — reference-page citation does not support the fallback | deferred | Drop the reference link for the fallback claim; keep the `dist/harness/agent.js` citation. |
| M12 — fresh-session CUJ does not test the change | deferred | Name the committed `pi.agent` document. |
| M13 — verification commands and gate list incomplete | deferred | List the full `pnpm verify` chain, including `knip`, `verify-egm` and `check-workspace-constraints`. |
| M14 — fork writes over a copy it trusts; `?? "off"` is dead code | deferred | Covered by C1. |
| M15 — seam sentence overclaims | deferred | State both fork paths. |
| M16 — G4 restates the plan | deferred | Keep the table as the one owner. |
| N1 — terminology and filler | deferred | Implementation notes. |
| N2 — Risks repeats the plan; tautological fork bullet | deferred | Implementation notes. |
| N3 — "every path is marked Modify" conflicts with the new file | deferred | Mark `fork.test.ts` Create. |
| N4 — the `subagents.ts` edit understates the change | deferred | Say the `const agent` wrapper goes away and the provider guard is removed. |

## Findings rejected after checking the tree

| Finding | Reason |
| --- | --- |
| M5 (cycle 02) — `storedThinking` is in `apps/backend/src/view/presentation.ts` | It is defined at `packages/host-session-view/src/present.ts:1813` and re-exported by the package index; `presentation.ts:447` is its caller. |
| `vpx --test` is not the test runner | `package.json`'s `test:sandbox` and the root `test` task both use `vpx --test`. |
| `docs/architecture.md` has no derivation rule | `docs/architecture.md:308` contains "it derives deterministically from durable state on every attempt". |
| `apps/backend/src/README.md:29` cannot be located | It reads "so `createChild` clears the copied `thinkingLevel` for `spawn` plus definition only (harness default `off`). Generic spawns and forks keep the inherited level". |
| The EGM design has no fresh-spawn sentence | `2026-11-15-egm-implementation.md:111` has it. |
| The installed pi-durable package is absent | It is at `node_modules/.pnpm/@earendil-works+pi-durable@1.5.2_.../dist/harness/agent.js`; the parent verified `resolveAgent`, `createAgent`, `configure` and `generation.js`. |
| `createSession` is not exported | It is exported at `packages/host-session/src/lifecycle.ts:292`. |

## Limits and evidence

- This cycle is definition-dispatch gate evidence: ten reviewers over eight personas, every one a
  read-only definition child, the target unchanged, the parent wrote every report.
- The approval commit keeps this cycle's retained set (`intake.md`, `consolidated_review_report.md`,
  `resolution.md`) and removes cycles 01 and 02 and this cycle's five stage reports.
- No fresh Goldfish re-validated the header edit; the body is unchanged from the reviewed blob.
