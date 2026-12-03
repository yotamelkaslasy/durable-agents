# A measured system-health programme

* **Author:** Yotam Elkaslasy
* **Date:** 2026-11-17

## Overview

The starting request was a whole-system sweep across three tracks: end-to-end performance, code organization, and Pi/example adoption. Seven fresh-context lenses kept the problem and rejected the umbrella. The problem is real: the path from a durable commit to a painted React row is not measured, the repo has no trigger for organization work, and "Pi used to its full potential" has no finish line. The umbrella is not: two tracks are unbounded, the third duplicates owners that already exist, and a standing debt register would become a second backlog next to the roadmap.

This brief proposes a smaller programme that is harder to fake. It opens with two behaviour-free first bets that can land in parallel: the measurement contract and baseline that PERF-2 already owns, and an organization foundation — a generated ownership and duplication census, a report-only source index, and the errorMessage fix. Structure and adoption work then run only as triggered batches against measured seams or census evidence. Completion is not "the code looks better"; it is a batch contract, a stop rule, and a ratchet that makes the next regression visible. The programme is the health check, not the cleanup.

## Terms used here

* **Pi**: the five pinned @earendil-works packages at 1.5.2 (pi-durable, pi-ai, pi-codemode, pi-telemetry, Chord).
* **Host**: apps/backend plus the host-* packages. **Client**: apps/web plus the client-* packages.
* **Commit**: one durable write to the session journal. "Pi commit" below means that write, never a git commit.
* **Frame**: one SessionView published by the host and delivered to the page over Chord.
* **Presenter**: presentSessionView, the fold that turns committed entries into a SessionView.
* **Seam**: a named boundary where one component hands data or control to another and a contract is enforced. The ownership table and the package src/README.md module maps name them.
* **PERF-2**: the roadmap row for an opt-in whole-path performance baseline.
* **Ratchet**: a check that stops a measured property from regressing. Deterministic checks run in pnpm verify; timing budgets run only in the opt-in perf lane.

## Analysis

Seven lenses reviewed the problem statement: design, codebase details, zoom out, comprehension, implementation readiness, structural, and inventive catalyst. The findings below are merged and deduplicated; no single lens is quoted verbatim. Evidence was re-checked against the working tree before writing.

### What the lenses agreed on

* The reported lag is a symptom, not evidence. No artifact measures the path from a durable commit through the host frame and Chord to a React commit and a paint.
* PERF-2 already owns that baseline, and R-PERF-1-A already names the host work the current lane does not price.
* Organization work needs a generated ownership census and a source index, not a line-count target.
* Adoption work needs a finite inventory and the existing survey verdicts, not a new survey.
* The single backlog, the design gate and the one-owner rule are constraints to work with, not obstacles to route around.
* A programme without a stop rule cannot end. That is how a refactor becomes partial.

### The central contradiction and its resolution

The request wants a committed whole-system programme. The repository gives every fact one owner and every unfinished item one backlog. An umbrella programme with its own register, ratchets and batches would be a second owner of work the roadmap and design records already own. That is the contradiction: more programme coverage buys less authority over the work, because the decisive moves (a new package, an ownership row, a dependency, a wire or journal format) are user-gated and cannot land inside a batch that promised to "land complete."

The resolution is segmentation, not a larger umbrella:

1. **One design record** owns the measurement contract, the organization census method, the batch template and the stop rule. It extends PERF-2; it is not a peer track.
2. **The roadmap and its residuals** remain the only list of unfinished work. A finding is either fixed in the batch, promoted to a roadmap row or residual with a trigger, or rejected with a one-line reason. No standing register. The design record carries a one-time disposition table for the programme, and a script regenerates the census and a health report so the state is visible without a second list.
3. **Existing gates** own deterministic checks (dependency direction, package constraints, docs budgets); **the opt-in perf lane** owns timing. No new CI gate without its own design.
4. **Ownership and package moves** are separate user-gated designs. A batch that discovers one stops and asks.

The inventive lens's Ideal Final Result follows from this: the programme is the ratchet, not the cleanup. It ships a health report, a trigger-bearing residual set, and a check that future work cannot regress the measured path or the ownership map without a visible failure. The one-time cleanup is whatever the first measured bets fire.

### What the evidence corrects

**Long files are not the debt.** The lenses sampled the largest sources and found most to be one-owner units: present.ts is one presenter with memoized folds, session-journal.ts is one journal format and parse unit, settings.ts is the one settings contract, and chat-tool-call-row.tsx is one tool-row renderer. Warm presenter frames are already measured at 0.14-0.23 ms at 3k/6k entries in the opt-in lane. Nothing supports splitting present.ts first; its length is review cost, not a demonstrated runtime cost. A file becomes a split candidate when its module map must name two owners or its history shows two unrelated change reasons, not when it crosses a line count. The census pre-classifies the top files and the maintainer approves the split list. A soft review-size report (changed lines per changed file) is the only size signal; a hard line-count ratchet is out. If a specific file is still wanted, it can be scheduled as a user-directed cleanup, not sold as debt.

**The one confirmed canonical duplication is errorMessage.** packages/shared owns it as its only export. The same helper is reimplemented in host-tools/src/goal.ts, host-tools/src/schedule-tools.ts and apps/backend/src/goal-gate.ts. The many local assertNever and isRecord declarations are idioms or boundary copies; the repo's rule is to validate real boundaries, so consolidating them would add coupling without changing an owner.

**The unmeasured cost is on the host frame path.** watchSession's emit does ten remember* reads plus the transcript read, git refresh, status repair, request observations and the presenter, then the gateway copies the whole SessionView and serializes it per frame. The view cache keeps every opened conversation's committed transcript in a map that dispose does not clear. R-PERF-1-A and R-QW5-A name two of these costs. The baseline should price them before anyone splits a file.

**React Router is not the session-data path.** The dashboard loaders read first-paint cookie preferences only; session data arrives through the Chord view watch. Moving live data into loaders would create a second read path and fight the reconnect model. If the client is the cost, the lever is render fan-out between frame receipt and DOM commit, not the loader and not a split wire. The client-store invariant fixes the shape of that fix: stores hold browser-local UI state only and never mirror SessionView or Directory, so a derived selector layer must stay ephemeral and recompute from the frame instead of becoming a cache of host data.

**The input's line-count table was a snapshot, and it moved.** settings.ts went from 1,672 to 1,743 and host-tools/index.ts from 1,353 to 1,360 while this brainstorm ran. That is not a counting mistake; it is what a transcribed inventory does between count and review. Any inventory used for a decision must be generated at a named commit, not copied into a document.

**The examples are references, not templates.** pi-pocket 0.28.2 pins Pi 1.5.2 but also depends on pi-coding-agent and pi-mcp; it is Preact/htm, multiplayer and auth-shaped. Its bounded patterns (stream timing, a CDP measurement client) are usable; its transport, auth and multiplayer are rejects. The DSH survey names the parts worth copying (sharper contracts) and the parts that do not fit (plugin market, presets, telemetry, multi-process machinery). The Hermes tier is still recorded at 1.5.0, so a Hermes candidate is re-checked before it drives anything. DEC-1 already owns the fresh DSH pass. "DSH-level standards" therefore means named contract properties (typed boundary failures, append/flush separation, one seam per capability, an owner map), not product parity.

### What the programme is

**B0a - Measurement contract and design (no production change).** Extend PERF-2 into a design record that defines the unit (one committed entry to one frame to one paint), two-clock measurement (host stages and browser stages joined by a stable key, never one wall-clock subtraction), the fixture matrix (1, 2 and 5 concurrent streaming sessions; 1k, 3k and 6k entries; a 100-turn window; a 5 MB tool result; the 4 MiB frame cap; the 256-call Chord window), the host stage timings, a jsdom React onRender measurement, the debt disposition rule and the stop rule. The real-browser harness is a named decision in this design: a dev-only CDP lane is a tooling decision, not a silent dependency. Add the capacity statement: one host process, one data-directory writer, one page; capacity is frames and sessions, not web QPS.

**B0b - Organization foundation (no behaviour change).** Generate the ownership and duplication census against the architecture table; add a two-way source index (every source file named by its package src/README.md, every entry naming a real file) as a report-only check first; fix the confirmed errorMessage duplication. Pre-classify the top ten files as one owner, a boundary copy, or a mixed owner, and put the split list to the maintainer. Add the soft review-size report. No package or ownership-row change.

**B1 - Baseline and one incident.** Run the lane; publish a stage-by-stage top-cost table and bytes, diff ops, DB reads, frames in flight and dropped frames per frame; measure retained heap and file handles after open/close and 10k replay. Reproduce the reported lag once (session id, operation, duration) or declare the synthetic endpoints the stand-in. Surface and record the telemetry recorder's dropped-span counters with every run; a run with recorder loss is invalid, not noisy. If no incident reproduces, add one bounded liveness line (uptime, open sessions and feeds, last frame age, event-loop delay, heap) under a debug flag and make pnpm doctor print it; that is an observability residual, not always-on instrumentation. No code changes.

**B2 - One dominant cost.** Fix the highest measured cost, one variable, with before/after and a rollback commit. If the baseline ranks a client stage first, run B3 before B2; the rule is one variable, not the label. If the cache retention is the cause, prove it with heap and handle numbers before pruning. Re-rank.

**B3 - Client render, only if measured.** Profile the transcript and rail subtrees. If render fan-out dominates, add memoized derived row projections between the frame and the DOM, keyed on frame identity; keep one frame and one feed. Per-field or per-entry subscriptions are a wire change and are deferred until a measurement shows they pay and the call count stays well under 256.

**B4 - Organization splits, census-driven.** Work the split list approved from B0b's census. Split only gate-free intra-package files whose exports serve two owner rows or whose module map must name two owners; prove behaviour with the owning suite and the characterization corpus; no format or wire change. Promote the source index from report-only to a ratchet for new unmapped modules once the baseline is clean. Package splits and ownership-row edits wait for a separate approved design.

**B5 - One Pi layer replacement.** From the existing survey verdicts and DEC-1, pick one candidate that deletes a custom layer without a new dependency or a second transport. Removal checklist, single switch-over commit, revert as rollback. "Full potential" becomes a finite primitive inventory (used, not used, why), not an open-ended adoption pass.

Every batch carries the same record: one outcome, exact files or packages, ownership/package delta (none, or a linked approved design), durable/wire/config format delta (default none), measurement (fixture version, baseline commit and machine, p50/p95/MAD), tests, ratchet delta and where it runs, debt disposition (fixed, a roadmap row, a residual with a trigger, or rejected with a reason), docs and roadmap updates, rollback commit, and the stop rule that a discovered governance decision ends the batch instead of improvising.

### Risks and trade-offs

* The first bets are mostly diagnostic; the one code change is small. If visible progress is demanded first, the programme drifts back to cleanup; the design must make the baseline and the census the deliverables.
* The census can become a second hand-maintained inventory. Generate it from the tree or delete it; never update it by hand.
* A real-browser lane is a tooling and possibly dependency decision. Without it the honest claim is "host path plus jsdom React commit", not paint. The brief names that limit rather than pretending.
* The view-cache retention is a hypothesis, not a diagnosis. It must be measured before it is fixed.
* Timing noise can make any refactor look like a win. One variable per batch, a production build, repeated or interleaved runs, and a minimum detectable effect; below-noise changes are not "measured".
* Telemetry is useful but separate. Host spans and dropped-span counters (Hermes OBS-2/6/9) are an observability decision, not this programme's acceptance evidence. No permanent hot-path marks, no wire timestamps, no browser-to-host telemetry.
* The reporting burden can become the project. One record per batch, reused, not a new document per reviewer.

## Goals vs. Non-Goals

**In-scope goals**

* A measurement contract and a reproducible baseline for the committed-entry-to-paint path, with a named harness decision and a capacity statement.
* One dominant measured fix (host, gateway or client), chosen by the baseline.
* A generated ownership and duplication census, a report-only source index, the errorMessage fix, and gate-free intra-package splits where ownership demands them.
* One Pi layer replacement that deletes a custom layer, chosen from existing survey verdicts.
* A completion mechanism: batch contract, stop rule, a one-time disposition table, a generated health report, deterministic ratchets in existing gates, and a trigger-bearing residual for anything left open.

**Out-of-scope non-goals**

* A standing debt register, a second backlog, or a new ID space.
* A file-length target, a formatting sweep, or splitting cohesive files to reduce line counts.
* A new package, ownership row, runtime dependency, Pi pin, transport, TUI, auth or multi-user surface without its own user-gated design.
* Permanent telemetry, wire timestamps, browser-to-host spans, or committing real session logs.
* Wholesale DSH, Hermes or pi-pocket adoption; reopening Diverge or Reject survey rows without new evidence at a named revision.
* React Router loaders for host facts, a second feed, or per-entry subscriptions before a measured render cost.
* "Zero lag" claims. The bar is declared p95 budgets on declared fixtures, plus named residuals.

## Alternatives Weighed

1. **The original three-track umbrella sweep.** Rejected in this brainstorm: the tracks share no unit or prioritization, organization and adoption are unbounded, and the umbrella duplicates PERF-2, DEC-1 and the survey tiers while creating a second backlog. It also cannot "land complete" because its decisive moves are user-gated.
2. **PERF-2 only, with no programme.** Rejected: it fixes the measurement gap but leaves organization and adoption without a trigger or a completion rule, which is the partial-commit complaint this brainstorm started from.
3. **Organization-first, driven by line count.** Rejected: the warm presenter is already fast, the largest files are one-owner units, and splitting the journal or contracts carries wire and format risk. Line count is not mixed ownership.
4. **Adoption-first (Pi, DSH, Hermes, pi-pocket).** Rejected: the surveys are lookups, not backlogs; DEC-1 already owns the DSH pass; the Hermes tier is stale at 1.5.0; pi-pocket depends on forbidden packages; and there is no measured layer to replace yet.
5. **A new debt register plus a new ratchet layer.** Rejected: it would be a second backlog and a second gate, with a docs-budget cost, while the roadmap, residuals and existing gates already own those facts.
6. **Browser telemetry or wire timestamps for measurement.** Rejected: permanent telemetry on the hot path, a contract change, and a cross-process clock. Opt-in measurement, two clocks, no wire field.
7. **React Router loaders for session data.** Rejected: loaders carry first-paint preferences; session data is Chord; a second read path is the exact duplication the architecture forbids.
8. **Per-field or per-entry subscriptions now.** Deferred, not rejected: it may multiply Chord calls and references. It becomes eligible only if the baseline shows render cost dominates and the frame's call count stays well under the 256-call window.

## Key Decisions & Staging for Next Steps

**Resolved in this brainstorm**

* The programme is evidence-first. The first cycle has two behaviour-free bets: B0a measurement and B0b organization foundation (census, source index, errorMessage).
* The roadmap plus its residuals are the only debt list. A finding is fixed, promoted with a trigger, or rejected; there is no standing register. The design record's disposition table is evidence, not a backlog.
* Deterministic ratchets belong in existing gates; timing budgets stay in the opt-in perf lane and are report-only on developer machines.
* Organization is driven by ownership, not line count. The census and source index are generated; errorMessage is the first confirmed fix; package and ownership moves are separate designs.
* Adoption is finite and survey-driven: no sixth pin, no wholesale port, pi-pocket only as a bounded pattern source.
* Measurement adds no wire field, no permanent telemetry and no browser-to-host path. Host and browser clocks stay separate.
* Every batch uses the same record and stop rule. A discovered governance decision stops the batch.

**Carried to /egm-draft as open decisions**

* Programme unit: PERF-2-first programme with B0a and B0b (recommended) or one umbrella design.
* Debt disposition home: roadmap rows and residuals plus a one-time table in the design record (recommended), or a new docs page that consumes a remaining slot under the 43-file budget.
* Ratchet enforcement: existing constraints and docs gates plus the opt-in perf lane (recommended), or a new CI lane.
* Browser measurement: host stages plus jsdom React commit first, with a dev-only CDP lane later (recommended), or a browser runner now.
* Package and ownership moves: out of scope unless separately approved (recommended), or a named pre-approved list, each with its own design.
* The bar: maintainer-set p95 budgets on declared fixtures (recommended), or a qualitative target that cannot be evaluated.
* Pi pins: the five packages at 1.5.2 only (recommended); a bump remains its own decision.

**First step**

Write the charter design record (for example docs/designs/2026-11-17-whole-path-performance-baseline.md) as the PERF-2 extension, covering B0a and B0b: the measurement contract, fixture matrix, harness decision, census and source-index method, batch template, disposition rule and stop rule. Submit it to /egm-review. No code movement before approval.
