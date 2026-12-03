# Consolidated review — cycle 10

**Verdict: changes required; the pass criteria are not met.** Ten reviewers completed all five stages
against SHA-256 `2fbbf55479a25457edbd5440997c95fc89543eba3a575d3715beb72ebc8a0ada` (308 lines). The
criteria were zero blockers, at most three majors, all majors editorial. Measured: **seven blockers and
eleven majors.**

The character of the findings changed again. Stage 8's own verdict is "zero blockers, one major"; no
reviewer challenges a decision the record makes. Every remaining blocker is either a one-line correction
or a decision the plan states in prose but does not pin:

- **one factual error** in the design (B6);
- **one unresolved semantic contradiction** (B1);
- **one ownership question** (B2);
- **four plan-execution gaps** (B3, B4, B5, B7).

## Blockers

### B1 — The `inherit` arm is described two ways

Steps 3–5 compute a removal list for every arm, but the text says "a generic spawn stamps nothing" and
"the child's filter is the parent's filter minus the arm, at every depth". With `armAllowed` = every
composed name, `childAllowed = parentAllowed`: the arm is a no-op for `inherit`, and the sentence
describes `orchestrator`. Today `inherit` writes only the standing exclusions, so the new rule is a
behaviour change to every generic spawn and fork. Stage 8 argues the change is *warranted* — at
`maxDepth: 2`, a generic grandchild of a `read-only` child regains `bash` today — so the fix is to state
it as `inherit` = `parentAllowed − excluded`, record it in Risks, and test a generic child under a
`read-only` parent.

### B2 — The `modelTools` read has no single owner

`host-plan` already reads and interprets both filter shapes (`provider.ts:88–92`). The plan adds a third
copy in the backend. Name the owner (export from `host-plan`, or a `host-subagent` port beside `facts`)
and say which copy disappears.

### B3 — Error carriers and refusal strings are unspecified

Every step runs before `createConversation`, so the "failure after creation" sentence is unreachable, and
the plan never says which error class carries the source refusal and the empty-intersection refusal, nor
the exact strings the tests assert. Add the carriers and the literal messages.

### B4 — The Commit-1 check cannot run in this tree

`ChildToolPolicies` gains a required member used by fakes (`subagents.test.ts:615-616`);
`open/subagents.ts`'s forwarding type is not in the allowlist; `frontmatter.test.ts` is cited by the
verification table but not listed; and `openTestHost` seeds only the sandbox mode, so `subagent.maxDepth`
needs `host.updateSettings(...)` or a settings write, named. The four `modelTools` forms must be spelled
literally.

### B5 — The user-root refusal has no step

The refusal is a dispatch decision in `subagent.ts`, but the plan does not say where in the call order it
happens (before prompt composition, to match CUJ 4's "no child is created"), what `AGENT_PARAMETER_DESCRIPTION`
says afterwards, or that `#invalidPolicyCandidate` must not become a second owner of the source rule.

### B6 — The artifact-store isolation claim is false

"A child's `read_tool_output` … pages its own results and not its parent's" is contradicted by
`resolveArtifact`'s bounded sweep over every session directory and by the module's own comment that a
session directory is "a namespace, not a boundary" (`artifact-store.ts:20–25,466–510`); the fork-seeded
test depends on the sweep. Delete the sentence and state the shared namespace as the residual.

### B7 — The check blocks' "focused prefix" claim is false, and one verification row is unauthorized

`pnpm verify` begins with `vp check` and `knip`, includes the full test task and `test:sandbox`; the
blocks omit and duplicate steps. Replace the claim with what each block runs and that `pnpm verify` runs
once at the end. The verification table's first row also claims cases (`true`, empty, a list) the
Technical Plan never states, and cites a test file the commit list omits.

## Major findings

1. **Adapter rules are prose, not `ADAPTER_RULES` label→phrase entries**, and the flat-swarm phrase
   collides with the existing "leave `maxDepth` at 1" row; ADAPTER line 173 still names EGM-1 after the
   plan removes the roadmap row.
2. **`update-bundle.sh` rewrites provenance and the bundle manifest**, neither in the allowlist; say they
   must be byte-identical or add them.
3. **The reply contract has no assertion**: give the exact guidance sentence and the
   `manager.test.ts` expectations, including the absence of "no messaging tools".
4. **The nested fixture is unrunnable as described**: name the definition files it writes and the reply
   routing, and that the backend test does not depend on committed EGM definitions.
5. **The arm must be asserted as present names**, not only absent ones, or the test passes vacuously.
6. **Express the arm as a delta from `readOnly`** (Stage 8): `write`, `edit`, and the five delegation tools
   added to the four read tools, rather than a fifth hand-kept inventory. This also fixes the missing
   `lsp` in the removal prose.
7. **The six adapter rules are disproportionate** to a workflow measured once (Stage 8); fold the facts
   into the two ADAPTER sections that already own them.
8. **Three README owners exist** for the policy union and the guidance; update `host-subagent/src/README.md`
   and `host-agent-definitions/README.md` too, and say which guidance paragraph is corrected.
9. **`AGENT_PARAMETER_DESCRIPTION`'s replacement text** is not given; the model-facing sentence must
   change with the policy.
10. **The verification table duplicates the file list's case lists**; keep the cases in one place.
11. **"No threshold reverses the decision"** is a policy assertion with no owner; state the sample (one
    run) and make the comparison directional.

## Traceability

`S5-Z`/`S5-I` Stage 5, `S6-C` Stage 6, `S7-D`/`S7-R`/`S7-S` Stage 7, `S8-Z` Stage 8,
`S9-I`/`S9-C`/`S9-S` Stage 9.

| Raw findings | Item |
| --- | --- |
| S7-D3; S9-I1; S9-I2; S9-C3; S5-I6 | B1 |
| S9-C2 | B2 |
| S9-I3; S9-I6; S9-C6 | B3 |
| S9-I4; S9-C1; S9-S2; S9-C14 | B4 |
| S7-D7; S9-C9 | B5 |
| S5-I5 | B6 |
| S9-S1; S9-S7; S9-I10 | B7 |
| S7-D1; S8-Z3; S5-Z6; S9-I8; S9-C8 | M1 |
| S9-C10 | M2 |
| S7-D5; S9-I12; S8-Z1 | M3 |
| S9-C7; S9-I11 | M4 |
| S9-I7; S9-C13 | M5 |
| S7-D2; S8-Z1 | M6 |
| S8-Z3 | M7 |
| S9-C5; S9-C11 | M8 |
| S9-C6; S9-S13 | M9 |
| S9-S6 | M10 |
| S7-S12; S9-S3 | M11 |
| S5-Z7–Z8; S6-C1–C14; S7-S1–S11; S9-S8–S24 | Nits |

## What this cycle did not establish

No code and no tests ran. Two claims were checked by the orchestrator against the tree and are recorded:
`observedFiles` is keyed by conversation, not per surface; and the arm remains twelve names (five read,
`write`, `edit`, five delegation) — a Stage 6 miscount of thirteen is refuted. Stage 8 read this cycle's
reports and did not self-report a missing-context fallback. The artifact-store claim (B6) was refuted
from the module's own comment and `resolveArtifact`, not by execution.
