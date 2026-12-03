# Comprehension Report — Session Tree Rail, Cycle 04

## What this proposes

Add a third rail grouping, **Session Tree**, next to the two existing workspace-grouped modes. It renders every session as a node in a lineage tree: a session with no recorded parent is a "lead", a session with a recorded parent that is not subagent-origin is a "fork", and a subagent-origin session is a "worker". Workers are navigation-only rows (Open, Copy ID, Mark as read) and are never editable. The tree is built client-side from existing feeds: the full roster is indexed, archive filtering is applied (a worker's inclusion follows its nearest non-subagent "owner", not its own archived bit), excluded nodes are reattached to their nearest included ancestor or promoted to a display root, and cycles are cut deterministically. Each display root with descendants gets one textual summary strip (execution counts, unread count, fork/worker counts, live schedule count, recorded tokens with a "partial" label). Branches auto-open when a descendant is running or waiting, lists start at five rows and can be raised automatically (capped at 50) or by explicit reveal (uncapped), and an expanded non-leaf target shows its own active/paused schedule rows. A new rail-owned hook holds all disclosure/overflow/reveal state for the page session; the renderer is controlled. Mark as read is offered on eligible unread completed rows in every grouping, reusing the existing host acknowledgement with a per-ID pending guard and no local unread mirror. The plan is phased (menu → acknowledgement/row seam → atomic tree integration → docs/evidence) with named verification groups V1–V5, T, D, F and a browser check B.

## How the existing system works, per this document

The rail today has two groupings, `WorkSpace` and `Workspace Tree`, both workspace-grouped: they own registry management, drag/manual order, and a running count that excludes subagents and archived sessions. Each workspace group shows a base of five session rows, raised automatically by attention-bearing rows up to a cap of 50, with a "Show N more sessions" control; this is the `watermarkRows`/`raiseWatermarks`/`requiredWatermark` helper family. Subagents are deliberately hidden from the rail (decision D12) and are reached through the session header's delegation catalog instead. Sessions carry host facts the design reuses: `runStatus` (running, interrupted, failed, aborted, completed, idle), `completionUnread`, `updatedAt`/`createdAt`, `usageTokens`, archive and pin membership, and a schedule index. The view preference is a `view_options` pair (grouping + order) mirrored in a `da-view-options` cookie for first paint; the codec already accepts `session-tree`. Mark as read is an existing host call returning a `SessionCall<void>` result of `ok`/`failed`/`skipped`.

## Findings

### 1 — Severity: Major
**Affected Scope:** "Scoped change to the existing rail decisions" (lines 32–40); "Header" (188–199); "File boundary" row for `docs/architecture.md` (481).

**Discrepancy Description & Rationale:** The design's central justification for a third mode is that it preserves D12 and the delegation-surface decision, and it says the architecture change is "an in-place qualifier, not a `Supersedes`". A fresh reader cannot check that claim: the link target `../architecture.md#named-deviations` is not described, D12 is never restated in this document, and the "delegation statement" is never quoted. The reader is told a rule is being qualified without being told what the rule says. Either quote D12 and the delegation sentence inline (one line each) or state explicitly that the reader must open `architecture.md` to understand the scope of the change. As written, the "scoped change" section is a pointer, not an explanation.

### 2 — Severity: Major
**Affected Scope:** "Tree state, overflow, and reveal" (265–319), especially `baseline(list)` (277–278) and `autoLimit` (279–280); "Overflow arithmetic" (775–788).

**Discrepancy Description & Rationale:** The overflow model is the most load-bearing new mechanism and it is not fully derivable from the text. `baseline(list) = max(5, min(50, index + 1 of the last attention-bearing entry among the first 50 sorted entries))` is written as a formula over an undefined "index"; a reader must infer that it means the 1-based position of the last entry in the first 50 whose `attention(node)` is true. The interaction between `autoLimit` (a stored monotonic mark) and `effectiveLimit = max(5, autoLimit, manual/reveal limit)` is stated, but the document never says what happens when attention *disappears* (e.g. a running worker completes): `autoLimit` is monotonic and only "Show less" resets it, so a list that auto-raised to 30 stays at 30 after the work finishes. That is a deliberate-looking consequence, but it is never stated as a rule, and the verification bullet "auto30/manual5 becoming visible35 and auto50 becoming manual55" (964) is the only place a reader can reverse-engineer the arithmetic. Add one worked example (list of 40, attention at position 30, user clicks Show more, then attention clears) and state the "autoLimit does not fall on its own" rule explicitly.

### 3 — Severity: Major
**Affected Scope:** "Product contracts — Identity and inclusion" (155–164); "Pure-model execution contract" steps 2–3 (505–512); CUJ 5 (123–127).

**Discrepancy Description & Rationale:** The owner rule is stated three times with slightly different wording and the reader has to reconcile them. The contract says a worker is included when "a worker's nearest recorded non-subagent owner passes it", then "Without an available owner, retain workers under default/show; under only require the worker's own archived membership." The phrase "under only require the worker's own archived membership" is ambiguous: it can be read as "under the `only` filter, a worker with no owner is included iff its own archived bit is set" or "…iff its own archived bit is unset". The verification bullet (944–946) says "Cover missing-owner default/show and independently archived-only workers", which does not disambiguate. A fresh reader cannot implement the `only` filter for ownerless workers from this text. State the three filter cases (default / show / only) for an ownerless worker as a small table.

### 4 — Severity: Major
**Affected Scope:** "Product contracts — Summary" (200–208); "Family aggregation contract" (217–263); `SessionTreeNode` fields (585–596).

**Discrepancy Description & Rationale:** The summary is described as "one strip per display root with session descendants", but the model exposes `familyStatusCounts`, `familyUnreadCount`, `familyForkCount`, `familySubagentCount`, `liveScheduleCount`, `familyUsageTokens`, `usageKnownMemberCount` on **every** node, and the renderer is told to show the strip only on roots. The document never says whether a nested node's family counts are its own subtree (needed for `defaultOpen`/`attention`) or the whole root family. Step 5 says "Include own status in family totals, but retain descendant-only running/interrupted counts for expansion defaults", which implies per-node subtree aggregation, but the field names (`family*`) and the summary prose ("Counts cover the included family, including the root once") read as root-scoped. A reader implementing `SessionTreeNode` cannot tell whether `familyMemberCount` on a nested fork means "this fork's subtree" or "the root's family". Rename or define the per-node fields as subtree-scoped in one sentence.

### 5 — Severity: Major
**Affected Scope:** "Product contracts — Header" (188–199); CUJ 1 (104–109); V1 harness bullet (922–930).

**Discrepancy Description & Rationale:** The header contract says "The menu shows three grouping choices and three filters, no order radio, and a static Last updated caption", and the verification says "the Session Tree menu shows six radios (three grouping, three filters)". A fresh reader does not know what the "three filters" are (the archive filter default/show/only is implied only by the inclusion contract), nor what the "eight radios" in workspace modes are composed of (three grouping + three filters + two order). The design never enumerates the filter set or the order set. Add one sentence naming the three filters and the two order options, or link to the view-options module that owns them.

### 6 — Severity: Major
**Affected Scope:** "State, mutation, and presentation interfaces" (543–720); "Producers, consumers, and gestures" (722–773).

**Discrepancy Description & Rationale:** The interface block is presented as "the final cross-file contracts", but several types it references are never defined or linked: `SessionRunStatus`, `ArchivedFilter`, `WorkspaceRowView`, `ScheduleTaskView`, `SessionRefusal`, `SessionRowDrag`, `SessionCall`, `SessionRailMark`, `SessionListMutationDeps`, `SessionListMutations`. The block says "Import types from the existing contracts/local modules", which is a pointer, not a definition. For a fresh reader this is acceptable only if the document states where each lives; it does not. At minimum, add a one-line note naming the owning module for the non-obvious ones (`ArchivedFilter`, `WorkspaceRowView`, `ScheduleTaskView`, `SessionRailMark`).

### 7 — Severity: Major
**Affected Scope:** "Fixed-target schedules" (321–333); CUJ 3 (114–118); `SessionTreeNode.schedules` / `liveSchedules` (583–584).

**Discrepancy Description & Rationale:** The design says inline schedule rows appear only for "an expanded display root or branch (lead or fork) with at least one session descendant", and that "Inline schedules are never duplicated under ancestors". But the model carries `schedules` and `liveSchedules` on every node, including workers and leaves, and the summary counts "roll up all included family live schedules, including leaf targets". A reader cannot tell whether a worker's own schedules are ever rendered inline (the text says no, because workers are not "lead or fork"), or whether they are only counted. State explicitly: "a worker's own schedules are counted in its root's summary but never rendered inline."

### 8 — Severity: Major
**Affected Scope:** "Completion acknowledgement and row presentation" (335–365); "Acknowledgement settlement" (814–819); V2 harness bullet (931–941).

**Discrepancy Description & Rationale:** The `ok` case says "The row may keep its unread reminder until the host-published summary arrives; that stale window is expected, not a failure." The document never says how long that window is or what the user sees in the meantime — the row still shows unread and the Mark as read action is re-enabled (pending released), so a user can click it again and get a second `ok` with no visible change. The design calls this "expected" but does not describe the user-visible affordance (e.g. is the action disabled until the summary changes, or does it stay enabled?). A fresh reader cannot tell whether the stale window is a bug the user will report. Add one sentence on the intended user-visible state during the stale window.

### 9 — Severity: Nit
**Affected Scope:** "Goals" (52–77), first bullet.

**Discrepancy Description & Rationale:** "The six CUJs are the scope boundary; each added surface maps to one" — the mapping is never given. A reader has to infer which surface maps to which CUJ. A one-line table (surface → CUJ) would make the claim checkable.

### 10 — Severity: Nit
**Affected Scope:** "Open Questions" (90–100).

**Discrepancy Description & Rationale:** "R06 is an evidence-completeness item about that cycle's reviewer reads" — R06 is an undefined identifier. A fresh reader cannot tell what R06 is or why it is mentioned. Either define it in one clause or drop the sentence.

### 11 — Severity: Nit
**Affected Scope:** "Non-Functional Requirements" (367–388), first bullet.

**Discrepancy Description & Rationale:** "Budget O(N + W + S + sibling sort costs) time" — "sibling sort costs" is not a term with a defined bound; the reader cannot tell whether the budget is O(N log N) or O(N). State the sort cost explicitly (e.g. "O(N log N) for sibling sorts").

### 12 — Severity: Nit
**Affected Scope:** "Buildable phases" (826–852), phase 1.

**Discrepancy Description & Rationale:** "Check V1 and T" — T is defined later (891) as typecheck/build, but the phase list uses T before its definition. A reader following the phases in order hits an undefined label. Move the T definition above the phases or spell it out in phase 1.

### 13 — Severity: Nit
**Affected Scope:** "Verification Plan — Command inventory" (862–918).

**Discrepancy Description and Rationale:** The commands use `vp test run`, `vp run --no-cache --filter …`, and `pnpm verify` without saying what `vp` is or how it relates to `pnpm`. A fresh reader who has not used this repo's tooling cannot run the verification plan. Add one sentence naming the tool (Vite+) and its relationship to the package manager.

### 14 — Severity: Nit
**Affected Scope:** "File boundary and execution ownership" (435–494).

**Discrepancy Description & Rationale:** "The four existing Create entries are a discarded, unapproved prototype; three entries are genuinely absent." The reader is told a prototype exists and is not evidence, but the table then lists the prototype files under "Create — existing untracked prototype files, to revise after approval". The distinction between "Create" and "Modify" for untracked files is clear enough, but the sentence "three entries are genuinely absent" is not tied to the table rows; a reader has to count. Minor, but it costs a re-read.

## Review coverage

**Review completeness caveat.** I read the full target (1–1035), `docs/designs/README.md`, and `docs/AGENTS.md`. I could **not** verify the cross-references the design leans on: `docs/architecture.md` (the `#named-deviations` anchor, D12, the delegation-surface sentence) and `packages/host-session/src/usage.ts` / `docs/reference/pi/pi-durable.md` were not read. I also read `apps/web/app/features/ai/ui/session-list-watermark.ts` and confirmed `session-tree` is already in `view-options.ts`. Findings below are limited to what I could check.

**Summary for the orchestrator:** The document is largely self-contained for a reader who already knows this repo's rail, but it has four places where a fresh implementer would have to guess: the D12/delegation rule being qualified (finding 1), the overflow arithmetic and its non-falling `autoLimit` (finding 2), the ownerless-worker `only` filter (finding 3), and the per-node vs root-scoped family counts (finding 4). Findings 5–8 are secondary but each blocks a specific implementation decision. Findings 9–14 are polish. I could not verify the architecture anchor or the usage producer; those should be checked by an agent with access to those files.
