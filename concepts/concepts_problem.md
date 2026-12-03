# System health sweep: structure, whole-path performance and Pi adoption

* **Author:** Yotam Elkaslasy
* **Date:** 2026-11-17
* **Status:** brainstorm input (not a design record)

## Problem

durable-agents has grown feature-first and has never run a tech-debt or code-organization sweep. The result shows in three places.

1. **Organization.** Some backend, client and package files carry several responsibilities. Shared helpers are duplicated instead of owned once, and components or packages are extracted late. The only roadmap row about code layout is TEST-3, a test-directory move gated on a build change. There is no debt register, no ratchet and no completion rule for a cleanup.
2. **Performance.** The maintainer reports that the web UI sometimes lags and that the Node host sometimes stalls. This is not modeled end to end. `scripts/perf.ts` measures the presenter fold (cold and warm), the view schema check, the transcript layout, journal replay and one journal commit, the tool-result boundary and view bytes. It does not measure the path from a Pi commit through host projection and Chord to a React commit, and it does not model long real sessions.
3. **Platform use.** Pi 1.5.2 (pi-durable, pi-ai, pi-codemode, pi-telemetry, Chord v2) is pinned and documented, and the DSH and Hermes survey tiers are complete, but those surveys do not drive implementation. A second local Pi Durable application, pi-pocket, has not been read for patterns.

The success bar the maintainer named: a clear repository structure and thoughtful design at DSH-level standards, Pi used to its full potential, and a React web client that stays performant without end-to-end lag.

## Anchored hypothesis

durable-agents needs a measured, staged system-health sweep that ends at a clear repo structure and no measured end-to-end lag, bringing design to the DSH/Hermes bar and using Pi 1.5.2 to its full potential — not a file-length cleanup. It runs three connected tracks: whole-path performance from the Pi commit through host projection and Chord to the React commit (React Router data flow, subscription granularity, render cost), code organization (shared utilities, DRY inside a seam, splitting mixed-owner files into components or packages, with long files treated as evidence), and Pi/example adoption (pi-pocket, DSH and Hermes patterns or Pi primitives that replace custom layers). Each batch lands complete with a debt register, ratchet checks and measured before/after, and any change to the ownership table or package set is its own user-gated design decision.

## Evidence in the tree

Largest tracked non-test sources by line count (2026-11-17):

| Lines | File |
| --- | --- |
| 3,336 | `packages/host-session-view/src/present.ts` |
| 1,996 | `packages/host-storage/src/session-journal.ts` |
| 1,672 | `packages/contracts/src/settings.ts` |
| 1,593 | `packages/client-trajectory/src/chat-trajectory-inspector.tsx` |
| 1,501 | `packages/client-transcript/src/trajectory-record.ts` |
| 1,489 | `packages/contracts/src/session/index.ts` |
| 1,353 | `packages/host-tools/src/index.ts` |
| 1,111 | `packages/host-subagent/src/manager.ts` |
| 1,093 | `packages/client-chat/src/ui/chat-tool-call-row.tsx` |
| 1,081 | `packages/client-tools/src/tool-record-view.ts` |

- Perf lane as recorded in `scripts/perf.ts`: warm presenter frames 0.14–0.23 ms at 3k/6k entries, cold 5.6–11.2 ms, one appended entry 1.4–1.7 ms, a live token stream 0.50–0.55 ms, plus a 10k-entry journal replay, a ~2 KB commit, the 5 MB result boundary and view bytes.
- Roadmap: TEST-3 (package tests into `packages/*/tests/`, gated on a build or project-reference change) and PERF-2 (an opt-in whole-path performance baseline, design first).
- Reference tiers: `docs/reference/pi/` (pinned 1.5.2), `docs/reference/dsh/` and `docs/reference/hermes/` (foreign-product surveys with adopt/improve/decide/diverge/reject verdicts).
- Local checkouts: pi-pocket at `/home/you/Projects/pi-pocket` (0.28.2) and DSH at `/home/you/Projects/deepseek-harness`.

## Rules that constrain the sweep

- One owner per fact. Shared utilities are not automatically a fix; a second owner is.
- The package-split programme is complete. A new package or a changed ownership row needs its own design decision.
- No new runtime dependency, no Pi fork, no second transport, no TUI, no auth or multi-user surface without a user decision.
- Anything a model can see must be reconstructable from the committed session log.
- A change to behavior, architecture, contracts, tooling or a testing strategy needs a design record; `pnpm verify` is the gate.

## Scope

Three connected tracks:

1. **Whole-path performance.** Model and measure the host and browser path, then fix the dominant costs. React Router data flow, subscription granularity and render cost belong here.
2. **Code organization.** Shared utilities and DRY inside a seam; splitting a mixed-owner file into components or packages. A long file is evidence, not a verdict.
3. **Pi and example adoption.** Pi 1.5.2 primitives and pi-pocket/DSH/Hermes patterns where they replace custom layers rather than add a second one.

## Non-goals

- A file-length target, a formatting sweep, or a rewrite for its own sake.
- Copying DSH or Hermes wholesale. Both surveys record product-shape mismatches; the repo's own reference tier says what does not apply.
- New dependencies, a Pi fork, a second transport, a TUI, or multi-user support.
- Breaking committed-log reconstructability or the one-owner rule without a named design decision.

## Questions the lenses should stress

- Is "system-health sweep" the right unit of work, or should it be a smaller set of measured workstreams with one first bet?
- Where do DRY and "one owner per fact" conflict? Which duplicated helpers are legitimate boundary copies and which are debt?
- Which long files are cohesive and should stay, and which carry more than one owner? What evidence decides, beyond line count?
- What is the smallest end-to-end measurement that can land first, and how does it relate to PERF-2?
- Which Pi, pi-pocket, DSH or Hermes patterns are actually applicable here, and which are product-shape mismatches?
- How does each batch land complete: acceptance criteria, ratchets, rollback, design-record updates, docs?
- What would make this another partial programme, and what in the design prevents that?

## Sources

Absolute paths; read the target first and only what your lens needs.

- `/home/you/Projects/durable-agents/concepts/concepts_problem.md` (this file)
- `/home/you/Projects/durable-agents/docs/architecture.md`
- `/home/you/Projects/durable-agents/docs/roadmap.md`
- `/home/you/Projects/durable-agents/docs/reference/pi/README.md`
- `/home/you/Projects/durable-agents/docs/reference/dsh/README.md`
- `/home/you/Projects/durable-agents/docs/reference/hermes/README.md`
- `/home/you/Projects/durable-agents/scripts/perf.ts`
- `/home/you/Projects/durable-agents/packages/host-tools/README.md`
- `/home/you/Projects/durable-agents/packages/host-session/README.md`
- `/home/you/Projects/durable-agents/apps/web/app`
- `/home/you/Projects/pi-pocket`
- `/home/you/Projects/deepseek-harness`
