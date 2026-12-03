# Initial Zoom Out Review — Session Tree Rail, Cycle 02

Mode: interactive working review. Stage: 5 only. This report is not consolidated design-gate evidence.

Target: docs/designs/2026-11-22-session-tree-rail.md, lines 1–610.
Revision: eb1bfa9a425d08cb79550141ea7fbed4ba286c9c.
SHA-256: 74755e4724de75b8fb7ff073cf403d3b8c478811c93682fad7db97c147f6f67b.

## Parent stage summary

- Requested reviewers: 2. Completed with recoverable reports: 2. Not run: 0.
- Actionable findings: 0 Blocker, 0 Major, 0 Nit.
- Both reviewers self-report complete target and convention reads. The Zoom Out reviewer also
  self-reports reading its complete required standard; the catalyst has no mapped standard.
- No required-read failure, retry, timeout, interruption, or lost report occurred in Stage 5.
  Definition dispatch does not independently verify read-tool evidence; these are reviewer
  completion statements, not a claim of stronger harness verification.
- The assessments below concern the proposal. They neither implement/test the prototype nor
  retroactively complete another reviewer's historical evidence. No target changes were applied.
- Next: explicit user checkpoint before Stage 6 Comprehension. No automatic advancement or approval.

## Reviewer: egm-zoom-out

Child: 2d7bcb71-af1c-4061-b0b2-5375fe733a59.
Required standard: .agents/egm/resources/document_standards/zoom-out-standard.md.
Wait result: settled, completed, full report recovered without truncation.

## Review outcome

**No Blocker or Major findings. No actionable Zoom-Out nits identified.**

The proposal provides sufficient context, addresses workflow navigation rather than merely decorating existing workspace rows, and keeps the new capability within the app-owned session rail.

### Simplicity and boundaries

- **Client-only derivation is appropriate** (lines 111–126, 276–278). Existing feeds contain the required relationships and status facts; the design avoids adding host materialization, wire methods, storage, or another connection.
- **The model/state/renderer separation is justified** (lines 113–116, 167–204). A pure forest model and rail-owned transient hook address different responsibilities. Keeping state above temporary view branches directly solves the stated retention problem without introducing a persistent store.
- **Host facts remain host-owned** (lines 219–233). Acknowledgement reuses the existing operation, waits for published summaries, and does not introduce an optimistic unread mirror or promise stronger host atomicity.
- **Scope reductions are meaningful** (lines 263–289). Removing segmented usage visualization, speculative host metrics, tree manual ordering, and durable unread overrides avoids substantial unnecessary machinery.

### Reuse verified in source

- `session-schedule-facts.ts` already provides `targetSessionIdOf`, `indexSchedulesBySession`, `liveScheduleCount`, and `scheduleCardOrder`. The proposed reuse matches their actual responsibilities.
- `session-list-watermark.ts` already provides the five-row baseline, automatic cap, slicing, and monotonic raising helpers. Generalizing the slice type is a small extension rather than a new paging framework.
- `use-session-list-mutations.ts` is the existing mutation and refusal/status owner. Extending it for acknowledgement admission and pending state avoids creating a competing action controller.
- The existing `use-session-list-watermarks.ts` is workspace-specific and has different collapse/reveal semantics. Reusing its pure helpers while retaining a distinct tree-state hook is more appropriate than forcing both behaviors through a generic tree-state abstraction.
- The header’s `subagent-catalog.ts` and `subagent-tree-level.tsx` cover direct-subagent indexing and catalog presentation, not mixed fork/subagent lineage, archive-owner filtering, or rail row actions. A separate rail forest and controlled renderer are justified; sharing the entire catalog implementation would couple distinct policies.

The additional schedule rows, all-mode acknowledgement, and unlimited indentation increase scope, but the supplied resolution records them as explicit user decisions. The proposal contains their consequences rather than introducing speculative infrastructure to support them.

### Read completion and limits

Read the complete target, **lines 1–610**, the complete supplied Zoom-Out standard, and all three supplied convention files. No required read was inaccessible, empty, or unrecoverably truncated.

This is a design assessment, not confirmation that the prototype implements the proposal. No tests, builds, or browser checks were performed.

---

## Reviewer: egm-inventive-catalyst

Child: 7e6bc5a7-a230-40b3-996c-c38d5f4af8f6.
Required standard: none.
Wait result: settled, completed, full report recovered without truncation.

No false compromise detected.

Read the complete target (lines 1–610) and all three required convention files. Also read the architecture and cycle-01 resolution. No required reads were inaccessible, empty, or truncated.

The proposal already separates the principal competing concerns rather than treating them as unavoidable compromises:

- **Lineage versus archive visibility** (lines 130–144, 361–372): recorded ancestry, owner-based inclusion, display reattachment, and navigation eligibility remain distinct. This preserves descendants without inventing parents or inherited archive facts.
- **Automatic attention versus user control** (lines 167–204): defaults, explicit overrides, and one-shot navigation reveal have separate authority. Late data can reveal newly available ancestry without continually reopening manually collapsed branches.
- **Convenient acknowledgement versus authoritative state** (lines 219–233): per-session admission guards and explicit outcomes provide interaction feedback without creating a second unread-state owner. The existing host method’s run-identity limitation is disclosed, not misrepresented as eliminated.
- **Rich navigation versus implementation overhead** (lines 249–257, 276–284, 354–391): existing feeds, indexed iterative passes, fixed-size aggregates, and controlled rendering avoid introducing a host materialization service, another connection, or redundant descendant collections.

The remaining compromises are explicit decisions, not missed architectural contradictions: unlimited indentation, potentially large expanded DOMs, full-roster derivation, and acknowledgement without conditional run identity. Virtualization, host indexing, or a revised acknowledgement contract would introduce additional mechanisms and liabilities; this document does not establish that those mechanisms are necessary for v1.

This is a strategic assessment of the proposed architecture, not validation of its prototype, performance, browser usability, or historical review evidence.
