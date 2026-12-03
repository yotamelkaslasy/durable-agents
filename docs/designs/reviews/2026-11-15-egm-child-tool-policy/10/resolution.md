# Resolution — cycle 10

Cycle 10 reviewed SHA-256 `2fbbf55479a25457edbd5440997c95fc89543eba3a575d3715beb72ebc8a0ada` (308
lines). The consolidated preset makes no target edits, so every row is `deferred` and the design remains
`proposed`.

**Gate result: the pass criteria are not met — seven blockers, eleven majors.** Unlike cycle 09, no
blocker questions a decision; one is a factual error to delete, one an unresolved semantic contradiction,
one an ownership question, and four are plan-execution gaps.

| Item | Disposition | Recommendation |
| --- | --- | --- |
| B1 | deferred | State `inherit = parentAllowed − excluded`; record the change in Risks; test a generic child under a `read-only` parent at depth 2. |
| B2 | deferred | Name the one owner of the `modelTools` read (a `host-subagent` port or a `host-plan` export) and delete the other copies. |
| B3 | deferred | Name the error carrier for each refusal and write the literal messages the tests assert. |
| B4 | deferred | Add `open/subagents.ts`, `frontmatter.test.ts` and the fakes; spell the four `modelTools` forms; name how `maxDepth` reaches the fixture (`host.updateSettings`). |
| B5 | deferred | Place the source refusal before prompt composition; give the new `AGENT_PARAMETER_DESCRIPTION` text; keep `#invalidPolicyCandidate` out of the source rule. |
| B6 | deferred | Delete the artifact-isolation sentence; state the shared namespace as the residual. |
| B7 | deferred | Replace "focused prefix" with what each block runs; make the verification row match the Technical Plan's cases. |
| M1 | deferred | Give each adapter rule as a label→phrase entry; reconcile the flat-swarm phrase with the existing row; drop the EGM-1 reference from ADAPTER. |
| M2 | deferred | Add the provenance and manifest files, or require them byte-identical. |
| M3 | deferred | Give the exact orchestrator guidance paragraph and its `manager.test.ts` assertions. |
| M4 | deferred | Name the fixture definition files and the reply routing. |
| M5 | deferred | Assert the arm as a list of present names. |
| M6 | deferred | Express the arm as `readOnly` + `write`, `edit` and the five delegation tools. |
| M7 | deferred | Fold the six adapter facts into the two ADAPTER sections that own them. |
| M8 | deferred | Update `host-subagent/src/README.md` and `host-agent-definitions/README.md`; name the corrected guidance paragraph. |
| M9 | deferred | Give the model-facing copy change. |
| M10 | deferred | Keep the test cases in the verification table only. |
| M11 | deferred | State the sample size and make the comparison directional. |
| Nits | deferred | Editorial pass. |

## Assessment for the user

Three cycles (08–10) have held the same decisions: one value, one arm, creation-time composition, the
project-root gate, no durable ceiling, no grant store, no transport work. Cycle 10's remaining items are
implementation annotation at a granularity review keeps finding because the plan specifies to the line:
which class carries an error, which setting seeds a test, which of three READMEs owns a sentence.

Two honest paths, both requiring the user:

1. **One mechanical pass and one more cycle.** Apply the seven blockers as stated decisions (they are all
   short), then run cycle 11 against the same criteria. The risk is a further layer of the same kind of
   finding, because the plan is now specified below the altitude a design normally holds.
2. **Approve with a plan-delta checklist.** The design's decisions have survived three independent
   reviews; the residual items are implementation annotations whose correct answers are discoverable in
   the same files the plan names. Approving with this report's blockers as a mandatory implementation
   checklist moves the remaining decisions into the commits, where they are testable, instead of another
   review round.

This record does not choose between them; the user is the decision-maker for scope and governance.

## Implementation checklist (approved 2026-11-16)

The user approved the design with this checklist as the mandatory implementation gate. Each cycle-10
blocker was closed in the approved target (`db1aec8e…`); each major below is either applied or is a
check the commits must satisfy.

Closed in the target: B1 (`inherit` semantics stated, CUJ 2 and a depth-2 test row), B2 (single
`toolNamesAllowedBy` owner in `host-session`), B3 (carriers and messages per refusal), B4 (`open/subagents.ts`,
`frontmatter.test.ts`, the fake key, four `modelTools` forms, `maxDepth` seeding), B5 (source refusal
placed before prompt composition, model-facing copy given), B6 (false artifact-isolation claim deleted,
shared namespace stated), B7 (check blocks described truthfully, `pnpm verify` once).

Applied while closing them: the arm is `readOnly` minus eight named tools (M6), the orchestrator
guidance is a full paragraph with assertions (M3), the adapter rules are a label→phrase table (M1), the
model-facing copy is given (M9), commit 2 owns the regenerated file and manifest bytes (M2), the fixture
names its definition files (M4), the arm is asserted as present names (M5), the README owners are listed
(M8), the roadmap back-references are re-pointed (M8/M11).

Still open, as implementation checks:

1. **M7 — adapter proportionality.** Six `ADAPTER_RULES` entries are added; if a reviewer or maintainer
   judges them disproportionate to a workflow measured once, fold the facts into the two ADAPTER
   sections that already own them rather than adding rules.
2. **M10 — test-case ownership.** Keep the case list in the Verification table; if the commit file list
   and the table drift, the table wins.
3. **M11 — sample size.** The comparison is directional from one baseline run; report it as such.
4. **Nits.** One figure per measurement, heading symmetry, "no threshold reverses the decision" phrased
   as intent, and the `pnpm verify` spelling under `vp run` where the script allows it.

The commits are accepted when `pnpm verify` passes with the Verification Plan's six rows present as named
tests, and when a review of the diff against this list finds no unapplied item.
