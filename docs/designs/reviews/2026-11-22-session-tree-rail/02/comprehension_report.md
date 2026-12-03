## What this proposes

Add a client-derived Session Tree grouping alongside the two workspace groupings, presenting leads, forks, and subagents in one lineage forest while preserving original ancestry separately from archive-filtered display relationships. Roots with session descendants receive textual family summaries; active descendants drive default disclosure and bounded automatic overflow, while explicit navigation reveals an uncapped path and page-lifetime state preserves manual choices across temporary view changes. Expanded nonleaf sessions show their own live schedules, and eligible completed unread rows gain host-backed acknowledgement without navigation or optimistic unread changes; workers otherwise remain structurally read-only. The detailed plan assigns pure derivation, persistent rail state, controlled rendering, and mutation handling to explicit files, then sequences implementation through preference compatibility, acknowledgement, atomic tree integration, and documentation, with focused tests, whole-suite gates, and separate browser evidence.

## How the existing system works, per this document

The existing rail groups sessions by workspace, supports saved ordering and pin/archive state, hides subagents from those groupings, and exposes delegation through the session header and settlement notices. Existing session feeds, schedule indexing, host-owned unread summaries, and acknowledgement calls provide the facts needed for this feature without a new connection, host method, or storage format. Preferences already have a cookie-based first-paint mirror and legacy-storage migration, while workspace watermark and drag hooks retain their own state and must continue doing so when Session Tree is selected. An unapproved prototype already contains some tree files and obsolete behavior, so the implementation must migrate its producers, consumers, styling, and assertions together rather than treat the prototype or its passing tests as proof of the proposed contract.

## Findings

### 1. Root-summary status is required, but its meaning is not specified

- **Severity:** Major
- **Affected Scope:** Lines 158–162, 373–390, 418–422, 551–557 — root summary and status aggregation.
- **Discrepancy Description & Rationale:** The document requires a textual family status in the root summary and specifies how to collect family status counts, but it does not explain how those counts become that status. For example, a completed root could have one failed fork, one running worker, and one waiting worker; the reader cannot determine whether the strip reports Running, a mixed state, multiple status counts, or another result. Lines 418–422 define priority for the row’s activity mark, but do not say that this rule governs the separate summary strip—and that rule deliberately preserves some own-session outcomes over descendant activity. Define what the strip reports for mixed families, or explicitly connect it to an existing rule. This is a user-visible semantic gap rather than a request for exact markup or code.

### 2. A mandatory implementation prerequisite has no discoverable entry point

- **Severity:** Nit
- **Affected Scope:** Lines 293–300 — “Read the package owner chain before implementation.”
- **Discrepancy Description & Rationale:** “Package owner chain” is a project-specific prerequisite that is neither defined nor linked elsewhere in the document. The allowlist identifies files to change, but does not explain which ownership documents must be read or how to locate the chain. A brief definition and an entry-point path or link would make this instruction actionable for a new implementer.
