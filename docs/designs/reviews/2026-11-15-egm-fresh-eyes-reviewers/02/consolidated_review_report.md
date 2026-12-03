# Consolidated EGM review — fresh-eyes reviewers, cycle 02

Target: [`2026-11-15-egm-fresh-eyes-reviewers.md`](../../2026-11-15-egm-fresh-eyes-reviewers.md), blob `930f19ba19c7dcb79f7408026fdd6b9e8407b2ca`. Consolidated preset; five sequential stages, ten completed fresh-context reviewer calls, no retries or interruptions. The target was not edited. These findings are not approval; the author must decide and resolve them before an approval commit.

## 🔴 Blockers

**B1 — Name the actual single generator and its implementation boundary.** The proposal describes a shell-renderer branch if this design lands first and a TypeScript branch if the related EGM design lands first. That design has already landed; `scripts/egm/definitions.ts` currently owns `buildDefinitionPlan` and `renderDefinition`, but is missing from the exact write allowlist. Update the technical and detailed plans to name the TypeScript renderer, its staging/update flow, and its file changes; validate inputs before generated files are replaced. Decide whether reviewer classification belongs in a shared policy input or a separate file, but do not make two independent renderers. Evidence: target lines 278–312, 479–508; `scripts/egm/definitions.ts:170–240`.

**B2 — Define what counts as a required read and a completed review.** The target and each supplied standard are required; optional supporting sources are not. A prompt-level instruction cannot establish that the reviewer actually read them, and the current `not run` path only reacts to self-reported failure. Either narrow G4 and the claimed outcome to self-reported incompleteness, or design evidence checking as a separate explicit decision with its costs and false-negative rules. If a required file is inaccessible, narrowing optional sources cannot remedy it; specify immediate `not run` or a bounded retry only for a plausibly transient cause, recording the path and failure. Align CUJ 5 and the mapping. Evidence: target lines 103–107, 124–126, 164–167, 261–276.

## 🟡 Majors

**M1 — Prevent corrupt policy from silently reversing isolation.** `da.instruction-policy` reading currently treats absent and present-malformed documents identically, restoring inherited workspace instructions even after an isolated child was created. Distinguish ordinary absence from invalid presence; choose and document the failure behavior (for example a typed refusal naming the document), recovery path, and test. If silent inheritance is deliberately retained, weaken the lifetime-isolation claim rather than calling it fail-safe. Also address a missing committed policy for a child known to have been isolated. Evidence: target lines 95–98, 223–253, 562–569.

**M2 — Define the compatibility boundary for moving all definitions to agent instructions.** The proposed tool change applies to every definition child, not just EGM reviewers. Even with the isolation flag absent, moving the persona from a user message to an agent-instruction section changes its precedence. Either opt in only EGM reviewers or state and test the intended general behavior, migration and compatibility criteria; revise G5/CUJ 2. This is an author scope choice, not a wording-only correction. Evidence: target lines 99–110, 151–155, 189–221.

**M3 — Specify first-request ordering, reconstruction, and failed-creation state.** State when `pi.agent.instructions` and `da.instruction-policy` commit relative to activation and first request. Test the *reconstructed effective request* after host reopen and changes to the definition and `AGENTS.md`, not only direct document reads. After a policy write failure following `createConversation`, specify whether the child is removed or remains durably unpublished; verify no runnable/discoverable child and a typed `CHILD_UNAVAILABLE`. Define registration and reader/writer integration for the new document. Evidence: target lines 209–250, 425–477, 530–542.

**M4 — Specify an independent reviewer-inventory check.** Merely checking every id listed in `reviewer-personas.txt` exists cannot detect a valid upstream reviewer omitted from it. Identify the independent eight-reviewer authority, validation before replacing outputs, and negative tests for missing, extra, duplicate, dangling ids and forbidden orchestrator flags/suffixes. Explain how pinned upstream persona files feed the existing TypeScript renderer; preserve orchestrator *body* bytes and omit their reviewer policy. Evidence: target lines 255–312, 479–508, 543–547.

**M5 — Make intermediate phases buildable and check the exported seams.** The plan changes shared types and activation behavior across phases, but focused tests alone do not establish each phase builds. Add a typecheck/build gate to each phase and name safe intermediate behavior before isolation and generated reviewer contracts are both installed. The final reference search is too late to validate Phase 2. Evidence: target lines 406–518.

**M6 — Match the claimed isolation to the actual instruction-file boundary.** A parent can repeat text in task context, while skill catalog, memory and runtime sections remain. Test that the *host-composed instruction-file baseline* is absent, not that a canary cannot occur anywhere in the transcript; describe broader context isolation as a separate decision. Qualify claims of reviewer independence and unmeasured latency/token parity. Evidence: target lines 9–20, 90–111, 119–126, 142–150, 345–352.

**M7 — Make malformed-definition diagnostics actionable.** The proposed discovery warning and subsequent `AGENT_UNKNOWN` do not tell an operator whether the id is unknown or the definition was rejected for a malformed `omit-instructions` field. Specify the diagnostic that names the offending file and field and the path from dispatch error to that diagnostic, consistent with existing typed host boundaries. Evidence: target lines 160–163, 178–186, 419–423.

## 🟢 Nits

**N1 — Tighten prose and verification claims.** Replace metaphors such as “fresh eyes” and “earned verdict” with the actual guarantees; replace “measured” and “net change is neutral” unless supported by data. Name both forwarded fields and their owners, clarify orchestrator *body* preservation, split the dense gate sentence, and make request/reopen assertions observable. State upstream persona bytes are unchanged *but* reviewers gain a suffix. Evidence: target lines 9–20, 216–221, 300–306, 345–352, 445–451, 501–508, 557–575.

**N2 — Reduce repeated implementation inventory without losing the necessary write boundary.** The per-file plan and verification plan repeat several cases. Keep the mandatory file ownership, propagation and decisive tests; consider compressing routine test matrices and phase narration. Explicitly update the `subagent` tool’s module comment and model-facing parameter copy, and trace `onFileTouched` registration as well as its implementation. Evidence: target lines 400–549.

## Traceability matrix

Raw finding labels below refer to the numbered items in each stage report; `Z5` = Stage 5 zoom-out, `I5` = inventor catalyst, `C6` = comprehension, `D7` = design, `S7` = structural, `T7` = style, `Z8` = Stage 8 zoom-out, `R9` = implementation-readiness, `K9` = codebase-details, `T9` = style. For unnumbered catalyst findings, the topic names identify the raw entry.

| Action | Source findings |
| --- | --- |
| B1 | Z5-3; S7-3; Z8-4; R9-1; K9 Blocker |
| B2 | Z5-1,4; I5 Required-read; C6-1,4; D7-3,4; S7-1; T7 Required file; Z8-2,3 |
| M1 | Z5-2; I5 Durable policy; C6-2; D7-2; S7-2; T7 Policy; Z8-1; T9 Corruption |
| M2 | D7-5; Z8-5 |
| M3 | C6-3; R9-2,3; K9 Rollback, Policy document; T9 Phase 2, Phase 3, Replay |
| M4 | C6-6; R9-6; K9 Reviewer list; T9 Reviewer list, Orchestrators |
| M5 | R9-4; K9 Phase checkpoints |
| M6 | I5 Reviewer context; D7-1,6; T7 Goals, Non-functional; Z8-6 |
| M7 | C6-5 |
| N1 | C6-7; S7-4,5; T7 Overview, Non-functional, Prose, Transient wording, Alternatives; R9-7; T9 Phase 2, Risks, Publication |
| N2 | Z5-5; Z8-7; K9 `onFileTouched`; R9-7 |

## Adjudication notes

- `R9-5` claims the eight generated definition paths are missing from the source write allowlist. This part is **not supported**: the exact eight paths appear at target lines 485–492. Its separate advice to clarify orchestrator body preservation and pinned regeneration is retained under M4. No target change is justified by the missing-path claim.
- `I5 Required-read` suggests inspecting committed child read-tool calls. That is a possible *new decision*, not an already available enforcement seam demonstrated by this review. B2 asks the author to choose between a bounded claim and a separately designed evidence check; it does not quietly expand this proposal.
- The earlier interactive cycle `01` reports similar issues but is not part of this cycle’s traceability or gate evidence.
