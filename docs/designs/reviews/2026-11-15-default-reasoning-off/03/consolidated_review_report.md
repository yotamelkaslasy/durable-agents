# Consolidated review report — EGM default reasoning off, cycle 03

Target: `docs/designs/2026-11-15-default-reasoning-off.md`, blob
`2719934f76e52667fa498549d0f1d05ba51533f4`, 232 lines, `Status: proposed`.
Preset: consolidated (five stages, one flat swarm per stage, definition dispatch, no rounds, no
`egm-resolve`). The parent wrote every report; the target was not edited.

Ten reviewers over eight personas, ten settlements, no retries and no `not run` rows.

Raw observations: 91 (7 stage 5, 13 stage 6, 25 stage 7, 9 stage 8, 37 stage 9). Consolidated to
3 Blocker, 12 Major and 4 Nit action items.

## Verdict

The decisions are sound and have now survived three cycles. The seam is right, the reuse is right, and
the per-creation-kind rule is the correct shape. The design is **not implementation-ready as written**:
the plan leaves the builder's type and the fork expression unspecified, the test fixtures cannot host
the assertions the plan names, and the verification still cannot discriminate a recorded level from an
inherited one for the definition child. Those are precision defects, not a reason to change the
decision.

## Blockers

### C1 — The plan is not executable: the builder's type, import and construction line are unspecified

Sources: R1, B1, B2, Y6, B12.

Step 1 says to add `thinkingLevel?: ThinkingLevel | null` and to type it "through
`AgentChange["thinkingLevel"]`", but never says what `ThinkingLevel` refers to. `agent.ts` imports only
from pi-durable; the identifier lives in `@durable-agents/contracts`
(`packages/contracts/src/session/index.ts:671`), which `host-session` already depends on and imports in
`definition.ts` and `lifecycle.ts`. The plan also gives no construction line, so the three arms
(omitted -> `off`, `null` -> omit the key, a level -> that level) are left to the implementer.

Step 3 has the same gap on the model-absent branch: `{ ...(root === undefined ? {} : { cwd: root }) }`
produces `{ cwd?: string }` or `{}`, and adding `thinkingLevel` needs a restructure or a widening.
`agent.thinkingLevel` is a harness string, so `?? "off"` may widen to `string` and break `AgentChange`;
the repo forbids `as unknown` outside tests.

Required: name the import, give the literal return expression, give the exact expression for both fork
branches, and state that no other `newSessionAgent` call site changes (there are exactly four:
`lifecycle.ts:304`, `fork.ts:133`, `root.ts:38`, `subagents.ts:369`).

### C2 — The test fixtures cannot host the assertions the plan names

Sources: R2, R3, R4, B3, B4, B8, B9, Y3, Y8.

- `subagents.test.ts` has no harness; its cases build a hand-made fake whose storage stub is only
  `{ sessionIdFor }`. The plan asks for a committed `pi.agent` read without saying what the test
  creates, how the parent is set to High, how the fork-provider case gets a seed entry, or how the
  document is read.
- `fork.test.ts` does not exist and `forkSession`'s `change` is a local `const`; the plan does not say
  whether the test uses a fake runtime that captures `parent.fork`'s `agent` argument or a real host.
- `host-session.test.ts` has no `openSessionStorage`/`findDocument` usage and opens the host without
  `sessionStorage: { compression: "none" }`.
- `session-lifecycle.test.ts` needs `openTestHost({ reasoning: true })` to raise High, and the
  "source still records high" assertion needs a raw-document read.

Required: name the fixture for each test, the exact assertions per provider, and the storage options.

### C3 — The verification cannot discriminate recorded from inherited for the definition child

Sources: B3, B4, B15, Y7.

For the generic child, the level reaches the document only through pi-durable's copy, so the assertion
tests the dependency, not the host; it must assert the key is present and equals the parent's level. For
the definition child, `"off"` is also what `storedThinking` returns for an absent key, so the test must
assert `stored.value["thinkingLevel"] === "off"` on the raw document. The plan says the committed
document is the discriminating evidence but does not say the key must be present.

## Majors

### M1 — The document welds two decisions, and the reader cannot follow the part that matters

Sources: Z1, Z2, D3, Y1.

G1 (fresh and root record `off`) has no user-visible delta and the design says so. G2/G4 carries all the
behavior. Comprehension fails on the words that describe G2/G4 and never on G1. The reviewer recommends
splitting: G1 as a one-line amendment to the agent-creation row plus the `agent.test.ts` expectation,
G2/G4 as its own design.

### M2 — The vocabulary is undefined

Sources: C2, C3, C4, C9, Y2, Y4, Y5.

"root session" versus "new session", "definition child" versus "generic child", the three meanings of
"fork" (session fork, fork-provider child, `asOf` copy), and `reasoning` versus `thinkingLevel` are all
used without definition. The fork-provider child is the most likely place an implementer misapplies the
rule.

### M3 — The `null` tri-state is a fourth value convention, and the two `null`s are conflated

Sources: D1, Z2, C6.

The builder's `null` (omit the key) is not pi-durable's `configure` `null` (clear the field), and the
document uses `null` for both. The tri-state is a fourth value convention alongside `configure`'s and
`modelTools`'s. The design should either reuse a named type or state in `agent.ts` why the second
tri-state exists.

### M4 — G3 has no enforcement

Sources: Z2, D2.

A fifth creation kind that omits the option records `off` and passes every per-path test. Either make
omission impossible at the type level, add a test that walks every caller, or downgrade G3 to a Risks
sentence.

### M5 — The model-change-then-stale-level risk is missing

Sources: D4, Z5.

`setSessionModel` (`lifecycle.ts:377-390`) writes the model and never touches `thinkingLevel`. After this
change, a recorded `high` survives a switch to a non-reasoning model. The Risks section covers creation
but not later model changes.

### M6 — The definition-child rationale is the weakest argument, and the predicate has three sources of truth

Sources: Z3, D6, C3.

`subagent-definitions.test.ts:522-534` already says the child must not inherit the parent's `medium`
because "a fork would carry it; a fresh spawn must not", and line 558-559 says the generic case stays
inherited "until a design decides otherwise". The design should cite those lines rather than argue from
"read-only reviewer". The predicate `definition !== undefined` competes with `toolPolicy === "read-only"`
and the read-only removal set; a future writable definition silently gets `off`.

### M7 — The docs step gives no replacement text and creates three owners for one rule

Sources: B5, Y5, S6, Z7.

`apps/backend/src/README.md:29` is the stale sentence, but the plan gives no new sentence and does not
delete the "harness default `off`" clause. "extend the subagent row" is the row at line 58, whose
sentence is about the resolved provider and model. The plan updates the `subagents.ts` comment, the
backend README and the architecture row: three owners for one rule. The README invariant should keep the
contract; the source comment should point at it.

### M8 — The residual population omits definition children and is stated twice

Sources: B14, S6, Y4.

The list is "every existing session, the root, every fork of them, and every generic child of them". It
omits definition children created before this change, which record no key today and also resolve through
the fallback. The list appears verbatim in the Technical Plan and Risks.

### M9 — The EGM citation overstates the source

Sources: Y1.

The design says the EGM design "states that a definition child is a fresh spawn with its own
`newSessionAgent` facts". The source says "A definition child is a fresh spawn, not a fork:
`newSessionAgent` does not copy the parent's thinking or generation overrides"
(`2026-11-15-egm-implementation.md:111`). Quote it, and state that the code satisfies the intent by
clearing one copied key.

### M10 — The Problem's "only a definition-started child clears" is imprecise

Sources: Y2.

`subagents.ts:381-384` clears only when `input.provider === "spawn" && input.definition !== undefined`. A
definition child started with the `fork` provider does not clear. The Problem and the Technical Plan
describe different current states.

### M11 — The reference-page citation does not support the fallback claim

Sources: Y3, Z8.

`docs/reference/pi/pi-durable.md` has zero "thinking" occurrences, so the Overview's link does not
support the `off` fallback. The `dist/harness/agent.js` citation is the real evidence and should stand
alone. The parent verified the installed package: `resolveAgent` folds
`state?.thinkingLevel ?? "off"`, `createAgent` copies the owner's `pi.agent` for a task-owned child and
returns early for a fork, `configure` replaces a field, clears on `null` and ignores `undefined`, and
`generation.js` omits `reasoning` when the level is `off`.

### M12 — The fresh-session CUJ does not test the change

Sources: Y7, D7.

"The composer's reasoning control reads Off" passes before and after the change. The CUJ should name the
committed `pi.agent` document.

### M13 — The verification commands and gate list are incomplete

Sources: B7, Y9.

`vpx --test <file>` is correct (the parent checked `package.json`), but the `pnpm verify` description
omits `knip`, `verify-egm` and `check-workspace-constraints`, and a new `fork.test.ts` or a changed
import can trip `knip`. The plan should list the full gate and state the working directory for Phases 2
and 3.

### M14 — The fork rule writes over a copy it trusts, and `?? "off"` is dead code

Sources: Z6, Z8, D5.

`forkSession` relies on the `asOf` copy for model, tools, instructions and compaction, then writes
`thinkingLevel` back. Either the copy is trusted (no write) or it is not (one `forkAgent` for every
inherited field). Because `Conversation.agent()` returns the resolved agent, `agent.thinkingLevel` is
always present, so `?? "off"` is dead code and should be dropped.

### M15 — The seam sentence overclaims

Sources: S3, Y4.

The Technical Plan calls `newSessionAgent` "the one creation-change builder used by ... session forks",
but the model-absent fork branch builds its change inline. The design's own consequence 3 admits this.
The seam sentence must state both paths.

### M16 — G4 restates the plan

Sources: S2, Y6.

G4 and the table are the same rule written twice. Keep the table as the one owner and let G4 point at
it.

## Nits

### N1 — Terminology and filler

Sources: Y5, Y9, Y10, Y11, C11, C12, C13.

"fresh" versus "new", "raise a level", "ceiling", "the leak", "(the fact owner)", the repeated
copy-then-apply sentence, the process narration in Open Questions, and the plan/verification phase
counts.

### N2 — The Risks section repeats the plan and has a tautological fork bullet

Sources: Y12, S4.

The fork bullet states nothing the reader must decide. The "no measured saving" sentence is a
disclaimer against an argument the design never makes. The Risks & Limits obligation is claimed away by
a heading rather than argued.

### N3 — "every path is marked Modify" conflicts with the new file

Sources: B10, Y1.

Step 3 adds `packages/host-session/src/fork.test.ts`, which is a Create.

### N4 — The `subagents.ts` edit understates the change

Sources: B11.

The code's condition includes `input.provider === "spawn"`; the proposed expression keys only on
`definition`, so the edit removes the provider guard, which is what changes the fork-provider definition
child. The plan should say the `const agent` wrapper goes away.

## Traceability matrix

| Consolidated item | Raw findings |
| --- | --- |
| C1 | R1, B1, B2, Y6, B12 |
| C2 | R2, R3, R4, B3, B4, B8, B9, Y3, Y8 |
| C3 | B3, B4, B15, Y7 |
| M1 | Z1, Z2, D3, Y1 |
| M2 | C2, C3, C4, C9, Y2, Y4, Y5 |
| M3 | D1, Z2, C6 |
| M4 | Z2, D2 |
| M5 | D4, Z5 |
| M6 | Z3, D6, C3 |
| M7 | B5, Y5, S6, Z7 |
| M8 | B14, S6, Y4 |
| M9 | Y1 |
| M10 | Y2 |
| M11 | Y3, Z8 |
| M12 | Y7, D7 |
| M13 | B7, Y9 |
| M14 | Z6, Z8, D5 |
| M15 | S3, Y4 |
| M16 | S2, Y6 |
| N1 | Y5, Y9, Y10, Y11, C11, C12, C13 |
| N2 | Y12, S4 |
| N3 | B10, Y1 |
| N4 | B11 |

## What the review endorses

- The seam: `newSessionAgent` is the single creation-change builder, called from exactly four places
  (`lifecycle.ts:304`, `fork.ts:133`, `root.ts:38`, `subagents.ts:369`) and nowhere else.
- The reuse: `AgentChange`, `ThinkingLevel`, `isThinkingLevel`, `storedThinking` and
  `setSessionThinking` already exist. The design adds no union, no level list, no new read path and no
  settings surface.
- The per-creation-kind rule is the correct shape, and the three product decisions are recorded.
- The pi-durable mechanism claims are correct: the parent verified `resolveAgent`, `createAgent`,
  `configure` and `generation.js` in the installed package.
- Every path, symbol and line reference in the detailed range exists and matches the code.

## Limits

- No reviewer could read the installed pi-durable package; the parent verified it directly.
- Three reviewers reported that content search failed on `docs/architecture.md`,
  `apps/backend/src/README.md` and `docs/designs/2026-11-15-egm-implementation.md`. The parent checked
  each: `architecture.md:308` has the derivation rule, `apps/backend/src/README.md:29` has the stale
  sentence, and the EGM design line 111 has the fresh-spawn sentence. Those "cannot locate" findings are
  rejected.
- This cycle did not edit the target, so the reviewed blob and the post-review blob are the same and the
  cycle is gate evidence.
