# Instant startup: the rail before the store

Status: approved
Date: 2026-11-20
Author: Yotam Elkaslasy
Supersedes: (2026-11-19-startup-replay.md)
Reviewed: docs/designs/reviews/2026-11-20-instant-startup/03

## Overview

P0 is the approved standalone change: eligible normal admission now retains its first replay instead of unconditionally running `#reload(true)`. Repair/refusal fallback and existing admission/recovery rejection remain intact. The P0 section records tests and five-pair storage-only measurements; no end-to-end host-ready or UI timing gain is claimed.

The later, unapproved P1 proposal starts the gateway before the journal store is open, serves the session rail from headers plus a disposable snapshot, and reconciles at authoritative readiness. Journals remain the only authority; no materialized store, byte-verified cache or storage redesign is part of P0.

Tracking: [INSTANT-1 (#182)](https://github.com/yotamelkaslasy/durable-agents/issues). This design supersedes the approved [journal-verified SQLite checkpoint](2026-11-19-startup-replay.md). The supplied P4 report records 1.43–1.50 s hits and a 112 s miss on its measured fixture, ~5× commit latency, ~6× shutdown, an unsupported large store and an unresolved intermittent SIGSEGV; these are reported observations, not universal costs or measurements repeated here; it also no longer has a startup goal the unmodified baseline does not already meet on the small fixture. The evidence is in `.agents/worktrees/wt-cd9f3d43/.scratch/store1-evidence/P4-evidence.md` and the reports under `/home/you/startup-fixtures/store-1-p4-20261119/`.

## Approved delivery scope

On 2026-11-22 the user explicitly approved **P0 only**: apply the three-outcome admission clarification, implement eligible single-pass normal opening in an isolated worktree, add focused regressions and measure disposable copies. P1/P2 and the early rail remain proposals, not approved implementation scope. Stop with P0 results for the user's continuation decision.

On 2026-11-22 the user received the cycle-03 consolidated P1 review and did **not** approve P1. The next decision is the storage shape: an authoritative materialized store, lazy closed-subgraph open, or the status quo plus a smaller header-only rail. No early-gateway, rail-snapshot or boot-list implementation is authorized; P1/P2 remain unapproved.

The user also explicitly accepted the cycle-02 gate exception: two unrelated prompt-guidance files changed outside the review folder while its target stayed frozen. This is a narrow user waiver for that recorded cycle, not a claim the strict no-outside-changes rule passed or a general process change. Full raw evidence is preserved in commit `1a571469`; the retained resolution records the exception and the P0 interpretation.

## The Problem

Today the first useful frame is gated on the entire committed history. `apps/backend/src/main.ts:108` opens the whole host generation before `serveGateway` at `:189`; `apps/backend/src/host.ts:194` passes `beforeMutations`; `packages/host-storage/src/session-journal.ts:832` runs the read-only `#recover(false)`, admission runs at `:841`, and `#reload(true)` at `:843` replays every journal a second time before the gateway can listen. The page has no session list to render until then, and a page opened earlier paints blank ([WEB-1](https://github.com/yotamelkaslasy/durable-agents/issues)).

Measured on 2026-11-20 with current `main` on a copy of the live store (160 journals, 184,526,647 on-disk bytes, 548,423,576 JSONL bytes, 139,223 commits):

| measure | value |
| --- | --- |
| one replay (`SessionJournalStorage.open`) | 4,633 / 4,449 ms |
| the host path, two replays | 8,447 / 8,860 ms |
| peak RSS after open | ~1.5 GB |
| derived listening / probes | ~9.0–9.8 s / ~9.7–10.4 s |

The design's own fixture measurements agree with this shape: 791 journals / 541,875,348 bytes / 997,702 commits replay twice to 41.8–44.3 s of probes at 4.2–4.3 GB; 99 journals / 112,693,607 bytes / 166,496 commits reach 6.33–6.70 s. The origin session measured the 939-journal store at 26.5–28.5 s for one pass and 55.2–58.8 s for the full host (`.scratch/audit/report-origin-session.md`). A ~6 s store is acceptable; a 40 s store is not.

The rail does not need the committed history. It needs a row per session and a few display facts. DeepSeek Harness makes the same distinction: its 1,585-session / 1.28 GB store boots without decoding a single log body — 346,388 compressed header-frame payload bytes (0.025% of log bytes), approximately 12.25 MiB of cold prefix reads from 8 KiB read buffers, plus a 100.2 MiB fail-soft projection cache (7.7%) parsed at domain open; these are prior corpus observations, not a DSH server-startup timing, while opening one session reads that session's log (`.scratch/dsh-research/dsh-session-store-brief.md`).

Copying DSH literally is not possible: durable-agents' store is one global document/conversation graph, and a session may need documents written by other sessions. The export design's replay closure names the reason, and a 100-session subset refuses replay with `Unknown document: 15650`. This design does not remove that constraint — it keeps the full replay for session work and stops making the *rail* wait for it.

## Goals

- On each described 160-, 791- and 99-journal fixture within the boot budgets, every one of five valid runs has `spawnToFirstRailRowMs` ≤1.5 s: parent-clocked backend spawn to first observed DOM rail row, a documented proxy for paint, not actual paint. Eligible readable candidates receive one provisional row each; a matching snapshot enriches last-known display facts. Wire delivery, gateway listening, host readiness and first selected authoritative transcript are separate reported endpoints. No result is claimed until the combined path is measured.
- The rail scales with session count and header bytes, never with committed history; a `watchSession`-style probe must prove no journal body was decompressed for the boot list.
- Reconciliation preserves row identity for surviving sessions, the selected route and a scroll anchor without duplicate IDs or a skeleton flash. Authoritative ordering, grouping, pin/archive visibility and provisional/refused membership corrections may move, add or remove rows without a new creation/deletion. If a selected candidate does not survive admission, retain its route and show its unavailable/refused result rather than silently selecting another session.
- No new authority: journal bytes are unchanged and the snapshot is derived and discardable. Missing, corrupt, incompatible or identity-mismatched enrichment falls back to header-only rows where inventory budgets permit. Merely old matching display hints remain usable until readiness; never use them for a durable answer.
- A fast-path failure never blocks or fails the authoritative open; today's behavior remains the fallback.
- Writes and runs are refused with a typed `HOST_STARTING` result until the host is ready; no cached fact can authorize a mutation.
- One reusable measurement: first rail, host-ready and reconcile timings reported by the existing browser perf lane.

## Non-Goals

- C2: authoritative SQLite/materialized storage, lazy per-session open, or any derived materialized engine. This design keeps one global replay for session work.
- Any byte-verified cache, seal, exhaustive equivalence oracle, or history hashing at boot (the superseded design's mechanism).
- Changing the journal format, the session header, the Chord WebSocket transport, or the rule that the browser never opens the data directory.
- Search, schedules, settings, models, artifacts, recovered inputs, export/import or delete **before** the host is ready; those calls wait and the client shows the starting state.
- Migrating snapshot versions; a version/format mismatch is ignored and rebuilt.
- Retention/pruning (IM-2) and the selfdev supervisor.
- A browser-local rail cache. It is considered under Alternatives; v1 keeps the display snapshot host-side.

## Open Questions

The user accepted the Stage-7 and Stage-9 document repairs. On 2026-11-21 the user also selected the lean continuation: first deliver one safe replay with measurements (P0), then consider the early responsive list (P1). The accepted cache defaults are last-known identity-matching display hints regardless of age and atomic replace with tolerated cache loss (9–10). The later explicit P0-only approval is recorded in Approved delivery scope; no P1 implementation is authorized. Other original P1 entries remain proposed; they do not expand P0. No dedicated provisional section, worker, pagination, dependency or storage-authority change is added.

1. **Rail ceiling — accepted in Stage-7 resolution.** `spawnToFirstRailRowMs` ≤1.5 s on each described fixture, for every one of five valid runs; the endpoint is the first observed DOM rail row, a paint proxy. Include title facts when a matching snapshot exists. Report wire delivery and gateway listening separately, without another implicit threshold. The user's feel acceptance is an additional gate.
2. **Cached facts.** May `title`, `runStatus`, `completionUnread`, `updatedAt`, `usageTokens`, workspace grouping, pin and archive facts all be last-known at boot? Proposed: yes, all are display facts; the rail is labeled as opening and every mutation is refused until ready.
3. **Open before ready.** A row clicked while starting should navigate, show "opening the store", and open automatically when the host is ready (proposed), rather than disabling rows.
4. **No snapshot.** Show header-only rows (id/createdAt, ungrouped and with explicit unknown role) without titles (proposed), rather than a skeleton or waiting, provided the independent boot-inventory budgets hold.
5. **Snapshot medium.** One atomically replaced `rail.v1.json` under the store root (proposed) rather than one document per session; it is ~80 KB for 160 sessions and the whole file is a single consistent cut.
6. **Single replay — accepted 2026-11-21.** P0 is the first standalone deliverable: retain the admission pass only when eligible, preserve all repair/refusal/recovery fallback, test it and measure the candidate. Present the measured result before starting P1. No “2× faster” claim before candidate evidence.
7. **Refused journals.** A journal whose header cannot be read is omitted from the boot rail and appears with its refusal when the host is ready (proposed); the rail must not invent a row it cannot name.
8. **Boot-row contract — accepted in Stage-7 resolution.** Keep ready `SessionSummary` unchanged and introduce `BootSessionSummary` for starting list reads, with `role: "session" | "worker" | "unknown"`; the shared `RailSessionSummary` union covers both. A matching snapshot may retain last-known role/workspace from the authoritative summary. A header-only row uses `role: "unknown"` and omits workspace; the client renders unknown-role rows without asserting session/worker ownership and permits selection but no mutation. No separate provisional section is required. Ready adoption replaces every provisional classification. This explicitly changes the Directory read contract and requires schema, gateway and client transition tests.

9. **Snapshot age — accepted 2026-11-21.** A structurally valid, version-compatible, identity-matching snapshot may supply last-known display hints regardless of age. Ready data always supersedes it; hints never authorize actions. Missing, corrupt, incompatible or identity-mismatched enrichment falls back as specified. No TTL, historical hashing or freshness verification.
10. **Cache durability — accepted 2026-11-21.** Require complete old-or-new atomic replacement, but tolerate a lost or outdated display snapshot after a crash. Do not require file/directory fsync, a final snapshot capture or a cache-freshness shutdown barrier. Close the temporary file before rename, keep the owner-only file mode, and retain bounded ignore-and-rebuild reads. Shutdown/recovery stops scheduling, drops queued optional writes and disposes owned subscriptions/timers; join already-started file I/O only to release resources, not to guarantee a fresh cache. Journals, tombstones and authoritative shutdown durability are unchanged.

## Critical User Journeys (CUJs)

- **CUJ-1 Warm start.** The backend starts its gateway and the DOM-observed rail meets the named first-row ceiling with previous rows and titles where a matching snapshot exists. A small "opening the store" state is visible; actions are disabled. When the host is ready the rows reconcile (running dots, counts, titles) and actions enable.
- **CUJ-2 Cold start (no snapshot).** The rail paints rows from journal headers alone, titles appear at ready. No blank page, no manual refresh.
- **CUJ-3 Damaged or partial snapshot.** A corrupt or half-written snapshot is ignored and reported; the header-only rail still paints; the host opens normally and the next write replaces the snapshot.
- **CUJ-4 Open before ready.** Clicking a row navigates and shows the opening state; the transcript opens automatically at ready. Submitting before ready is refused with a typed "starting" result and the composer states it.
- **CUJ-5 Older snapshot.** A version or format mismatch is discarded without migration; the header-only rail paints and the snapshot is rebuilt by the next host.
- **CUJ-6 Fast-path failure.** An unreadable store directory or snapshot leaves the gateway waiting for the host (today's behavior) and reports; the authoritative open is never affected.
- **CUJ-7 Recovery.** A failed or recovering host publishes its real health; cached rows stay visible but disabled and never claim to be live.

## Non-Functional Requirements

- **Startup.** The normative timing gate is `spawnToFirstRailRowMs` ≤1.5 s, as defined in Goals and Open Question 1, on each described fixture and every one of five valid runs. It is a DOM proxy for paint. Report wire delivery, gateway listening, host-ready and first selected authoritative transcript separately. C1 improves startup visibility/navigation, not history-independent session usability; P0's host-ready improvement requires its own candidate evidence. The existing browser lane owns measurement.
- **Read budget.** Boot inventory reads the existing deletion ledger, a bounded prefix containing each admitted journal's first header frame, and one bounded snapshot document. It never decompresses an event body or constructs a `MemoryStorage`. Attribute header-frame, filesystem-byte and body-decompression counters to the boot path separately from legitimate authoritative replay; only the boot body-decompression counter must be zero.
- **Bounds (accepted boot-only limits).** Snapshot and deletion-ledger reads each cap at 4 MiB before JSON parsing. Header compressed/plain prefix and decompressed output each cap at 64 KiB; at most 8 header file handles are open concurrently. Boot candidate count caps at 10,000, and accumulated row data plus the serialized boot response each cap at 4 MiB. Use bounded enumeration/accumulation, not an unbounded array followed by a size check. An oversized or undecodable header is omitted and reported; an invalid/over-budget ledger or exceeded aggregate limit withholds the whole boot inventory, shows the opening state, and leaves authoritative open unchanged. These limits do not restrict the authoritative store.
- **Ownership and failure.** Single writer; the snapshot is written only by the host; failures are reported with a stable code and never fail a turn, the open, or a stored commit.
- **No new dependency and no new transport.** The gateway stays the localhost Chord WebSocket; the snapshot is a plain host-side file.

## Technical Plan (Architecture)

### A. Owners

- `@durable-agents/host-storage` owns the journal header read. `readJournalHeaderFacts` (`packages/host-storage/src/session-journal.ts:473`) is not the boot reader: it calls `readFile` (`:478`) and scans the whole file, and `inspect.ts` also reads whole files. Add one bounded, read-only `scanJournalHeaders(config)` that reads a small prefix per journal, takes the first Zstandard frame with `inspectZstdFrames` (`packages/host-storage/src/zstd-frames.ts:51`), parses the header line with the existing parser, and never decompresses a body frame. Reserve the snapshot directory name so the inspector, repair and delete paths ignore it (the superseded design already proved this reservation list is needed).
- `@durable-agents/host-session` owns the four rail facts (`SessionSummaryFacts`, `packages/host-session/src/definition.ts:140`) and the publisher hooks that re-read them (`rememberTitle`/`rememberStatus`/`rememberUsage`, `refreshSessions`). The snapshot writer consumes `Host.listSessions()`; the package gains no file format.
- `@durable-agents/host-workspace` owns the workspace registry state the rail groups by; the boot source reads its last committed `WorkspaceState` from the snapshot, never the live registry.
- `@durable-agents/host-gateway` owns the wire surface: the `starting` admission for the Directory (sessions) and Workspaces facets, and the refusal of every other facet until ready. It gains no second server.
- `@durable-agents/contracts` owns the `HostHealthView` extension and a boot-capable `RailSessionSummary` read contract: ready rows remain the unchanged `SessionSummary`; starting rows use `BootSessionSummary`, whose required `role` also permits `"unknown"`. Directory list/watch consumers handle this union and its schema in the same change. No ready result may contain `"unknown"`, and a boot row never authorizes session operations.
- `@durable-agents/client-connection` and `apps/web` own the starting phase: rail render, "opening" state, action gating, automatic session attach, and the WEB-1 reconnect fix.
- `apps/backend` owns the boot sequence and the two new modules: `src/open/rail-snapshot.ts` (format, atomic write, read, throttle) and `src/open/boot-host.ts` (the read-only `GatewayHost` subset). It also owns `runtime-controller.ts`'s starting state and `main.ts`'s ordering (claim → controller(starting) → gateway → open → adopt).

### B. The rail snapshot

`<sessions-root>/.rail/rail.v1.json`, file mode 0600, replaced atomically (write temp → close temp → rename). This disposable cache has no fsync or crash-freshness guarantee. The document is versioned host-only JSON:

```ts
interface RailSnapshotV1 {
  format: "da.rail"; version: 1;
  writtenAt: number;
  workspaces: WorkspaceState;
  sessions: RailRow[];
}
interface RailRow {
  sessionId: string; conversationId: string;
  createdAt: number; cwd?: string; parentId?: string; origin?: "subagent";
  role?: "session" | "worker"; workspace?: WorkspaceView;
  title?: string; runStatus?: SessionRunStatus; completionUnread?: boolean;
  updatedAt?: number; usageTokens?: number; archived?: boolean;
}
```

- **Write points.** Subscribe once to the existing `view.subscribeSessions` and `view.subscribeWorkspaces` hints and use one serialized trailing-throttled (1 s) writer, plus an initial ready write. Capture only ready host data; do not hook individual status/title mutations. On shutdown/recovery stop scheduling, dispose subscriptions/timers and discard queued optional work. Do not sample a final view or delay shutdown for cache freshness. Join already-started I/O only to settle file ownership. A write failure logs `RAIL_SNAPSHOT_WRITE_FAILED`, leaves the prior snapshot where possible and never fails a turn, commit, authoritative open or close.
- **Read.** At boot, bounded-read and validate the snapshot shape, version and identity before enrichment. Missing, malformed or incompatible files are reported and ignored; row identity mismatches omit that enrichment. Age alone does not invalidate display hints. No migration or historical verification. The file never authorizes anything.
- **Row set.** Host-storage owns a provisional boot inventory: read and validate the existing deletion ledger first, then exclude tombstoned identities from bounded header candidates using the authoritative deletion rules. A missing ledger follows the existing parser's absent-ledger policy; an invalid, unreadable or over-budget ledger withholds the boot inventory and reports the failure while authoritative open proceeds unchanged. Header presence cannot prove committed creation: interrupted creations and refused/partial-scan omissions may be corrected at ready. Join snapshot enrichment only to matching sessionId/conversationId and header-witnessed lifecycle fields; do not resurrect absent or tombstoned candidates.
- **Size and safety.** Snapshot enrichment caps at 4 MiB / 10,000 rows. An oversized snapshot is discarded; a header-only rail is permitted only if the separate boot-inventory budgets also hold. Above an aggregate boot limit, withhold boot rows and show the opening state until the authoritative host is ready. Paths are fixed under the claimed root, never taken from the file.

### C. The boot list

`scanJournalHeaders` applies the storage-owned tombstone policy before reading admitted journals' first frames with the existing layout/compression rules and returns `{sessionId, conversationId, createdAt, cwd?, parentId?, origin?}` per readable journal; unreadable journals are omitted (and named in the report). The boot list joins those rows with the snapshot, sorts with the host's one comparator (`pagePosition`/`compareSessionRows`, `packages/host-session/src/lifecycle.ts:188-202`: served rows by `createdAt` then id, refused rows last), and serves `RailSessionSummary` rows where every snapshot-derived field is last-known and starting-only unknown roles are explicitly represented. Refused journals and candidates omitted by a partial scan may appear only at ready; interrupted creations may disappear. These are explicit provisional-membership corrections, not new creations or deletions. `workspaces`, `archivedSessionIds`, `pinnedSessionIds` and `home` come from the snapshot; with no snapshot the boot list serves sessions with no workspace grouping and empty registry sets.

Estimated scan cost: one bounded prefix read sequence per admitted journal, one bounded deletion-ledger read and one snapshot parse (previously estimated at ~80 KB for 160 sessions). Report actual filesystem bytes separately from compressed/decompressed header bytes and snapshot bytes; the 791-journal fixture remains an unmeasured combined-path acceptance case. Complete bounded boot metadata acquisition and publish its initial state before starting full host replay; yield the event loop after publication, without waiting for a browser connection. Then start authoritative open. An early combined-path feasibility gate measures first-row delivery, Directory/health round trips during replay, and spawn-to-first-selected-authoritative-transcript on the described fixtures, including a large individual journal. If synchronous decoding/application prevents responsive delivery, stop and return to the user with measurements before adopting bounded cooperative scheduling or worker/process isolation; neither mechanism is approved merely by calling startup concurrent. Starting rows use the explicit boot-row contract in Open Question 8: matching snapshot role/workspace are last-known display hints; header-only role is `"unknown"` and workspace is absent. Ready rows always regain the authoritative contract.

### D. Starting gateway and controller

- `HostHealthView` gains `{ kind: "starting"; generation: string; phase: "claim" | "headers" | "open" }` (the closed recovery-phase vocabulary is reused where it fits). The client health banner and `client-connection` handle it.
- `createRuntimeController` gains an initial `starting` state carrying a `GatewayBootHost`: `listSessions`, `watchSessionsChanged`, `listWorkspaces`, `watchWorkspacesChanged` — **four** methods. `pageSessions` is refused while starting because no web path calls it (`apps/web/app/client.tsx:317-322`). `main.ts` creates the controller **before** `openHostGeneration`, starts the gateway, then runs the open and calls `controller.adopt(opened)`. One gateway lives for the process lifetime.
- **The starting generation is distinct from the host generation.** Chord's `retryOn` retries only a failed attempt, never a live one, and the gateway's ready-only cleanup guards (`packages/host-gateway/src/gateway.ts:231-233`, `:274-276`) invalidate a feed by generation. Distinct generations invalidate boot feeds at adoption but do not by themselves admit them while starting. Change both watcher cleanup and followed-attachment invalidation guards to a shared generation-scoped admission predicate: matching starting generations admit only the four boot-read operations; matching ready generations admit their authoritative operations. Failure, closing, recovery or generation replacement invalidates the old feeds exactly once. Test that a boot feed survives multiple starting-state updates before adoption and is disposed on adoption or failure. `adopt` publishes `ready` (or `unavailable`) with the new host generation, so the client releases and re-acquires handles (`packages/client-connection/src/connect.ts:185-199`), the gateway stops the boot feed, and Directory/Workspaces re-open against the real host.
- The gateway's Directory and Workspaces facets open while health is `starting` (`gateway.ts:336-343`, `:433-440`); every other facet stays `runtimeUnavailable`. The boot host services only the four methods. Prohibited method calls that reach `invoke` yield `HOST_STARTING` through the existing PluginError application-refusal channel; the client readiness gate produces the same observable starting code for the matching generation. Facet activation retains retryable transport unavailable and is classified as starting from matching generation/health, not discarded `details.reason` or free-form text. Stale/unavailable remain distinct and mutations are never automatically replayed. `recover()` is refused while starting. The controller already rejects stale generations and non-ready invokes (`runtime-controller.ts:212-219`).
- `main.ts`'s `onStarted` splits into gateway-listening and host-ready receipts (host-recovery tests depend on the current meaning: `apps/backend/src/host-recovery.test.ts:389`, `:476`). A gateway bind failure still releases the claim and closes the boot source; a host-open failure after the gateway starts publishes `unavailable` (not `starting`) so recovery is admitted.
- Recovery keeps the same shape: a failed or recovering host is `unavailable`/`recovering`, and the boot rows cannot be read while it is not ready. A successful recovery adopts a ready host and reconciles.

### E. Client

- The real gate is below `apps/web`: `packages/client-connection` acquires runtime handles only when health is ready (`connect.ts:151-173`, `:185-199`) and binds the session/workspace watches only when ready (`client.ts:329-343`, `:359-425`). It must acquire **Directory and Workspaces only** while starting (never Settings, Schedule or Lsp, whose facets refuse), and allow those two watches and their frames while starting.
- `ClientValue.runtimeReady` stays false for writes; add `railAvailable = starting || ready` for the rail/skeleton gate (`apps/web/app/features/ai/ui/chat-session-list.tsx:535-545`) and the chat-index spinner (`apps/web/app/routes/dashboard/chat/index.tsx:122-130`). `HostHealthBanner` gains a non-failure starting branch (`apps/web/app/components/layout/host-health-banner.tsx:47-54`).
- The compositor settles onto a starting rail: allow the `subscribeSessions`/`subscribeWorkspaces` setters while starting (`apps/web/app/client.tsx:233-244`), and let the session route show the opening state until the ready transition opens the view (`$sessionId.tsx:161`). On adoption the client releases and re-acquires handles; it keeps the `sessions` array while `listed` is true, so there is no skeleton flash (pin that with a test).
- Actions that write or run (`submit`, `rename`, `archive`, `pin`, `delete`, `fork`, `create session`, models, search) stay behind `requireReady` and are refused by the host if reached. Viewing and opening a session is allowed: the route navigates, shows the opening state, and opens when the host is ready — this is also the WEB-1 fix. Reconciliation keys surviving rows by `sessionId`, preserves the selected route and scroll anchor, and applies authoritative ordering/grouping/pin/archive facts and membership corrections. A selected candidate removed at admission shows its unavailable/refused result; it is not silently replaced by another selection.
- The client never persists the rail. The snapshot stays on the host.

### F. P0: one replay instead of two

Independent of the rail and useful even if the rail is rejected. After the read-only admission pass, retain the replayed state only when the storage-owned open-effects result proves no deferred repair/refusal is pending; otherwise use today's full `#reload(true)`. The restoration-snapshot assertion is not that eligibility signal. Admission stays before mutation; explicit recovery keeps its strict path. P0 must show one corpus replay and storage source-byte reads, measured separately from later boot-list I/O. Existing single-pass versus full-host timings are baseline comparisons, not a measured P0 result. The exact eligibility and fallback cases are owned by the P0 implementation section below.

### G. Failure and fallback

| Failure | Action |
| --- | --- |
| Snapshot missing / corrupt / older version | Header-only rail; one operator report; host open unchanged. |
| Header scan fails or is partial | If deletion-ledger validity is established and aggregate budgets hold, serve readable provisional candidates and report omissions; otherwise withhold the boot inventory. Authoritative open is unchanged and replaces the list at ready. |
| Boot host/controller wiring fails | Do not serve a boot list; the gateway waits for the host and health reports `starting`/`unavailable` as today. |
| Host open fails | Health `unavailable`/`recovering` as today (never `starting`); boot rows stay disabled and are not presented as live. |
| Gateway bind fails | Release the claim and close the boot source, as the pre-gateway failure path does today. |
| Snapshot write during close/recovery | No new sampling or scheduling; discard queued optional writes and dispose subscriptions/timers. Join only already-started I/O for resource release, not a final publication or freshness guarantee. |
| Snapshot write fails | One stable diagnostic; the previous file remains; no turn, commit or close is affected. |
| Directory claim fails | The process fails before any gateway, exactly as today. |

## Alternatives Considered

- **Authoritative materialized store (pi-pocket shape, C2).** Pi `SqliteStorage` with open = migrations + one metadata row and transcripts on demand is the evaluated alternative that avoids replaying all history at startup and removes the derived-cache dual-store burden. It reverses the journal authority and needs a migration of recovery, rollback, delete references, tombstones and export/import; it is the strategic option, not this design.
- **Header-only boot list (no snapshot).** Smallest possible server change and no derived file, but rows lose titles, activity, usage and pin/archive grouping until ready. Without cached titles, users identify sessions from IDs and creation metadata until replay completes. The snapshot is proposed to preserve title-based identification on warm starts; header-only rendering remains the automatic fallback when its boot-inventory budgets and deletion checks hold.
- **Browser-local last-rail cache.** Instant on a warm browser with no backend change, but it fails on a fresh profile and duplicates display state in the browser; not the base design. It can be added later if the window before the gateway listens is judged too large.
- **Keep the superseded derived checkpoint.** Rejected following the supplied P4 observations on its measured fixtures: a 112 s miss, increased commit/shutdown latency, unsupported large-store results and intermittent SIGSEGVs. Those reported costs are fixture-specific; C1 does not need a materialized replay cache to provide an early rail.
- **Lazy per-session open.** Existing session files cannot be replayed independently because of the cross-session document closure. Dependency indexing, graph partitioning or another storage redesign might preserve journal authority, but none is designed or validated here. Such larger redesigns, including C2, are outside this C1 increment.

## Detailed Implementation Plan

The user approved P0 only, and its isolated implementation/tests/measurements are recorded below. P1/P2 remain later phases; do not build their gateway, cache, wire, UI or browser-measurement machinery to deliver P0. Review the standalone P0 result with the user before continuing. The full file manifest is an upper bound for all phases, not a checklist for this first change. No worker, paging, persistence framework or adjacent refactor is authorized.

### P0 — one eligible replay, independently testable

Admission is the backend beforeMutations check of the persisted storage-recovery checkpoint against a read-only replayed view; normal startup rejects an active checkpoint. A per-journal refusal records one unreadable/unsupported session and may occur in an otherwise completed normal replay. Strict recovery additionally rejects refusals and may compare accepted journal-prefix/logical state with a prior trusted-generation snapshot. That trust snapshot is not the rail cache or an adoption-eligibility flag.

For normal initial admission only, retain an internal open-effects result alongside the existing replayed indexes. Mark deferred effects where they are detected, even if only memory was repaired. A completed pass containing a refusal, torn tail/salvage, tombstoned directory awaiting purge, interrupted creation or other deferred physical cleanup is ineligible for adoption. Missing-header/catalog/conversation conditions that currently throw during read-only replay must continue to throw before beforeMutations; do not turn them into successful virtual repairs or fallback eligibility.

Preserve three outcomes: (1) completed clean replay plus accepted admission retains the engine, routing/reference indexes and allocation floors, finishing only existing root/project/session mkdir/chmod and open metadata finalization without another history read/replay; (2) completed but ineligible replay plus accepted admission uses today's complete reload(true); (3) any existing replay or callback exception performs existing failed-open handle cleanup and propagates unchanged, with no mutating repair/reload. Admission always precedes physical mutation. Explicit recovery and trusted-snapshot recovery keep their strict paths; no-options opens already replay once and remain unchanged.

Gate: one journal-body replay and journal sourceBytesRead equal to one corpus pass for eligible normal opens, separately attributed from boot scanning. Ineligible paths retain full fallback. Report candidate admission/adoption and host-ready timings; there is no additional undefined “one-replay ceiling.” Existing standalone-versus-host timings remain baseline comparisons.

Tests cover clean adoption retaining all indexes/floors, completed-but-ineligible passes taking fallback, existing replay exceptions rejecting before callback, callback rejection leaving journal bytes unchanged, admission-before-mutation and unchanged explicit recovery semantics. P0 writes are limited to its four storage manifest paths plus the existing backend host-open/host-recovery tests if needed for regressions. Run those owning suites. Measure before/after on identical disposable fixture copies with the existing hermetic test hooks or a bounded scratch harness; no committed benchmark framework, browser startup child or P1 API is required for P0. Report every attempt, corpus identity, replay/source-byte counts and admission-open latency; report host-ready time only when actually observed, otherwise mark it unmeasured. Never use the live store or execute recovered work. Present results and stop for a continuation decision before P1.

### P0 implementation and measurements (2026-11-22)

The isolated P0 implementation retains eligible normal-admission replay state and finalizes directory permissions without rereading history. It marks deferred cleanup conservatively and preserves both the full fallback and existing replay/callback rejection. No wire/client/rail behavior, dependency, storage authority or public instrumentation API changed. Eighteen added regression cases cover clean plaintext/Zstandard adoption, empty-root/permission ordering, accepted/rejected cleanup, fatal admission errors and strict recovery. The owning checks passed: 171 storage tests and 26 backend open/recovery/reload tests, each with 0 failures and 0 skips. Full `pnpm verify` passed (exit 0), including format/lint/types, dependency/docs/contract checks, all test lanes and build. The recursive run reported 5 existing skips (four sandbox-runner probes and the opt-in real-vtsls test); the separately invoked sandbox lane then passed 4 tests with 0 failures/0 skips. No test policy was changed. Full log: local `.scratch/p0-evidence/verify.log`.

Measured on the existing offline 160-journal copy: 184526647 compressed journal bytes, 139,223 committed records. Five interleaved baseline/candidate pairs each used a fresh process and fresh marker-owned disposable copy; every attempt was valid and cleanup completed (10/10, 0 failures). Input journal hashes were identical before/after and the original offline copy stayed unchanged. No live data, providers, recovered tasks, host generation or browser was opened.

| Pair | Baseline admission/open (s) | P0 admission/open (s) |
| --- | --- | --- |
| 1 | 8.573 | 4.284 |
| 2 | 8.426 | 4.341 |
| 3 | 8.368 | 4.341 |
| 4 | 8.638 | 4.624 |
| 5 | 8.761 | 4.550 |

Median storage admission/open: **8.573 s → 4.341 s** (49.36% less elapsed time; 1.975×). Every baseline read each journal twice (320 reads; 369053294 journal bytes; 278,446 replay applications); every candidate read it once (160 reads; 184526647 bytes; 139,223 applications). All normalized trusted-state digests matched. This is storage admission/open with an identical read-only callback, **not** measured host-ready, transcript or UI startup time; those endpoints remain unmeasured by P0.

Environment: v26.13.1, 13th Gen Intel(R) Core(TM) i9-13900KS, linux/x64; filesystem cache warm/uncontrolled, not a cold-cache claim. Baseline source is commit `0a608011b10b53427992678f39eba179cc73f2e9` (SHA-256 `3b82d27f338800e7cd649fd0d216a105c8f91bf34b1979750eb64f83d6b89675`); only four scratch-copy relative import locations were redirected to unchanged storage siblings. Candidate source SHA-256 `28f49fc506c3cdfeebb97cb09efcb8f17540e48bc93782c18f912690aed8f674`. Fixture inventory digest `c9253fed5d3f5bd9d7fe0f2a13fe1b465bdf30d8501c7b752f61b7fab9e98999`. Temporary readFile/MemoryStorage.prepareCommit counters lived only in the scratch harness and were restored; no instrumentation was added to production.

Local reproducibility/evidence: `vpx packages/host-storage/.scratch/measure-p0.mjs`, raw `.scratch/p0-evidence/report.json`. The bounded scratch harness, raw report and offline corpus are local artifacts, not a committed benchmark framework. This establishes the first P0 result only; P1 remains unapproved and no issue is closed on these storage-only numbers.

### P1 — bounded boot source and one starting runtime

1. **Storage discovery.** In session-journal.ts, add the exported scanJournalHeaders over SessionStorageConfig under the already-claimed root. Its closed result is available with validated headers, diagnostics and boot counters, or withheld with a stable reason, diagnostics and counters. Factor the existing tombstone validation into one pure parser used by authoritative reads and bounded boot acquisition; do not duplicate semantics or change authoritative ledger limits. Read the ledger before admitting both directory and parsed-header identities. Missing ledger follows the existing empty-ledger rule; malformed, unsupported, unreadable or over-budget ledger withholds boot inventory. Headers remain provisional evidence of creation. Reserve .rail in layout/discovery/inspection/repair/delete handling and export the scanner through the existing storage barrel.
2. **Limit ownership.** The scanner owns bounded directory iteration, pre-parse ledger acquisition, both header-prefix and decoded-output limits and concurrent handles from Non-Functional Requirements. Decoder output must be bounded during decoding, not checked only after unrestricted allocation. The boot host owns candidate-count, accumulated-row and serialized-response caps. Over-limit individual headers are omitted with diagnostics; invalid ledger or aggregate overflow returns withheld, never an over-limit or silently truncated rail. Snapshot-only rejection allows header-only rows only while independent inventory budgets hold. Do not construct MemoryStorage or decompress a body on this path.
3. **Snapshot and identity projection.** rail-snapshot.ts owns the specified schema, bounded read, atomic replacement and serialized throttled writer. host.ts supplies a detached-input closure using ready listSessions rows plus existing storage header/conversation mappings and the registry view. Omit and diagnose refused/missing/mismatched identities; do not add conversation IDs to the browser. Map header.id/conversation/createdAt/cwd/parentSession/origin to snapshot sessionId/conversationId/createdAt/cwd/parentId/origin, and copy display facts plus role/workspace from the ready summary. Next-boot joins use that same header-witnessed tuple. Matching display hints may be old; cache loss is tolerated. No expiry, history verification or stronger cache durability is needed.
4. **Boot host and contract propagation.** boot-host.ts exposes exactly the four rail-read methods, deletion-filtered provisional candidates, snapshot enrichment and reported withheld state. Construct comparator arguments as [0, row.createdAt, row.id] and call the already-exported compareSessionRows; no new comparator helper or host-session API is needed. Update health, session, export and Directory wire schemas together: BootSessionSummary and RailSessionSummary carry the accepted starting role unknown without weakening ready SessionSummary. Gateway publication/copy, connection subscriptions and web rail state use the boot-capable row type. Ready producers still return only known roles. No separate provisional UI section.
5. **Typed invocation, startup order and ownership.** In host-gateway/port.ts name the four boot-read operations and GatewayBootHost. Make GatewayInvocation generic in the operation: boot-read callbacks receive the four-method rail-read port; other callbacks receive full GatewayHost only after ready admission. RuntimeController.invoke retains that generation lease; do not cast a boot subset to GatewayHost or implement dummy mutations. Install stop/reload handling and retain the directory claim before starting process-visible work. Create the starting controller and one gateway, finish bounded boot acquisition or its reported withheld result, publish initial boot state, yield without waiting for a browser, then begin authoritative open. Keep starting and authoritative generations distinct. Both watcher cleanup and followed-attachment invalidation use one operation/generation-scoped admission predicate. Matching boot feeds survive repeated starting updates and invalidate exactly once on adoption, failure, closing or replacement.
6. **Initial-open shutdown.** The controller retains the initial-open promise and any eventual candidate as process-owned work, like the existing recovery ownership. Stop/reload during metadata/open closes admission and prohibits later adoption. Cancel bounded metadata I/O where supported, but join an uncancellable open; close late successful candidates through normal generation teardown and retain/report late failures and pending cleanup. Never publish ready after closing or automatically restart a candidate. Retain the claim until gateway, boot source, initial-open candidate and tracked cleanup settle; unproved cleanup uses the existing incomplete-cleanup policy, not a successful release claim. Bind failure and failed host open retain their specified cleanup/health behavior. Split test receipts into gateway listening and host ready.
7. **One snapshot lifetime.** The generation owns the two existing view-subscription disposers, timer and serialized writer. Shutdown/recovery stops new sampling/scheduling, disposes subscriptions/timers and discards queued optional publications. Do not add captureRailForClose, a final ready-state sample or another controller lifecycle hook for this disposable file. Settle already-started file I/O in ordinary resource teardown; its failure remains diagnostic-only and cannot change authoritative teardown success. Reuse existing hints and generation teardown.
8. **Observable starting refusal.** Add HOST_STARTING to controller invocation errors and client-local readiness refusal when the matching generation is starting. Prohibited method calls reaching the gateway use the existing PluginError application-refusal channel with code HOST_STARTING, tested over Chord. Facet activation stays retryable transport unavailable; classify it as starting only from matching captured generation plus current starting health, never from discarded details or free-form text, and never relabel a stale generation. Export a narrow client predicate for the composer/banner. A refused mutation is not automatically replayed at ready. Directory/Workspaces alone acquire and watch while starting; all other capabilities remain behind ready admission.
9. **Client reconciliation.** Assign rail reconciliation to chat-session-list.tsx and session-list-groups.ts, and the removed-selection outcome to the existing $sessionId route. Before an accepted list change capture the first visible session id, its pixel offset in the existing scroll container and the selected route. After React commits grouping/order corrections, find the surviving anchor by id and restore its offset in a layout-phase adjustment. If it vanished, use the next surviving id from the captured visible order; otherwise clamp the old scrollTop. Never select another route to conceal removal. A candidate not admitted keeps its URL and displays the authoritative unavailable/refused result. Ready-only helpers receive narrowed ready rows; display-only consumers widen only fields/types needed by the rail. No virtualization, browser cache, new pane or general scroll framework.

**Early stop/go checkpoint.** After the minimal gateway/client first-rail slice, before broader enablement, run the accepted combined-path measurement below. It must cover first-row delivery, Directory/health round trips during replay and first selected authoritative transcript, on the described store copies including a large individual journal. Report responsiveness for the user's explicit feel acceptance; no extra numeric ceiling is invented. If simple metadata-first ordering fails, stop and return measurements to the user before scheduling or process redesign.

### P1 measurement — existing browser lane, real startup child

Use scripts/perf-browser.ts as parent and private child entrypoint, not the static-ready fixture controller. Add a private --first-rail-child request-file mode invoking real runMain(test). The public startup case is:

~~~~text
vp run perf:browser -- --case first-rail --store-copy <offline-data-dir-copy> --repeat 5 --out <new.json>
~~~~

Each described fixture is a separate five-attempt population; all five attempts must be valid and meet the DOM ceiling. Record every failure, never retry until five passing samples appear. Existing browser fixture cases retain their >=10 repetition rule.

The parent canonicalizes an explicit already-offline source, records count/bytes and source journal inventory hashes, and makes one fresh marker-owned clone per run before timing. Reject the canonical configured/default live data root, the preserved backup root ~/durable-agents-backup/20261119-1306/data-dir, symlinks and overlapping source/destination/checkout paths. Never open or mutate the source with Host APIs. Copy only journals/ledger and composition settings required by that fixture, never provider secrets. Do not rewrite committed history/provider IDs to make a fixture open; refuse unavailable/mismatched inputs. No general fixture framework or new prepare command.

Private request files stay in the owned run root. Supply the child clone, ephemeral Chord port, hermetic Documents/skill roots, createMockModels runtime, a test-only paused-execution mode and a stop channel. Paused execution must not run providers/tools, schedules, goals or recovered tasks; any attempted execution invalidates the sample, and no committed session data is changed to obtain it. Production startup is unchanged by this measurement option. The parent owns only lane-created child/browser/web processes and reuses existing perf-cdp deadline, validation and cleanup helpers; it does not replace the user's GUI server.

MainTestOptions supplies separate gateway-listening, boot-metadata-published, host-ready and post-adoption receipts/counters. Use bounded, schema-validated JSONL control envelopes with a fixed first-rail tag, run id, receipt kind and payload; ordinary logs are not metric records. The parent validates receipt order/generation, records monotonic receipt times and takes t0 immediately before spawn. Missing/invalid receipts fail the run rather than inventing a duration.

Install the existing CDP pre-navigation MutationObserver before navigation. A first-row witness is a nonempty stable session-id row. Reconciliation is witnessed by ready generation plus authoritative selected-session attachment and list update, not a timer. Fix an eligible selected session id during untimed fixture inspection/reference opening on a disposable copy; do not choose another easy session after a failure.

Report gatewayListeningMs, spawnToFirstRailRowMs (the sole <=1.5 s numeric ceiling), hostReadyMs, firstSelectedAuthoritativeTranscriptMs, reconcileMs and during-replay Directory/health round-trip samples. Separate boot.headerFramesRead, boot.headerCompressedBytes, boot.headerDecodedBytes, boot.filesystemBytesRead and boot.bodyFramesDecompressed=0 from replay.sourceBytesRead and replay.replayedCommits. Include snapshot bytes, RSS, fixture identity, every invalid attempt and cleanup outcome. Missing witnesses, attempted execution, deadline or cleanup failure invalidates the run. Use existing lane deadlines/owned-child cleanup without silently extending them. Update perf-report.ts/test for this startup case, not a report framework. Real fixture execution remains opt-in with explicit user acceptance.

### P2 — hardening and evidence-scoped enablement

Complete the named crash, shutdown, reconciliation and fixture cases; update the owning documentation and enable the measured list-first path after its tests, first-rail gate and explicit user feel acceptance. Close only issue criteria actually demonstrated, including the separately verified WEB-1 automatic-attach behavior. C1 does not establish history-independent authoritative startup: preserve that unresolved outcome in the owning Gitea issue instead of declaring STORE-1 solved or adding C2, retention or lazy-open work. This document repair itself changes no issue.

### Exact implementation file boundary

C = Create; M = Modify. This is the accepted upper bound, not a requirement to churn every file. Existing tests with sufficient coverage need not be rewritten. Type-propagation-only UI paths permit only required row/common-field signatures and ready narrowing, not feature or presentation redesign. No deletes, dependency/config/theme edits, source globs, generated source or adjacent refactors. If another path proves necessary, stop and ask instead of widening the allowlist. The two planned backend modules and their tests are the only new files.

| Phase/owner | Kind | Exact repository-relative path | Allowed purpose |
| --- | --- | --- | --- |
| P0 | M | packages/host-storage/src/session-journal.ts | Eligibility effects, safe finalization and existing fallback assertions |
| P0 | M | packages/host-storage/src/session-journal.test.ts | Eligibility effects, safe finalization and existing fallback assertions |
| P0 | M | packages/host-storage/src/session-journal.recovery.test.ts | Eligibility effects, safe finalization and existing fallback assertions |
| P0 | M | packages/host-storage/src/session-journal.durability.test.ts | Eligibility effects, safe finalization and existing fallback assertions |
| P1 storage | M | packages/host-storage/src/session-layout.ts | Bounded scanner/export, shared ledger parser, reserved path and boot counters; authoritative behavior unchanged |
| P1 storage | M | packages/host-storage/src/session-layout.test.ts | Bounded scanner/export, shared ledger parser, reserved path and boot counters; authoritative behavior unchanged |
| P1 storage | M | packages/host-storage/src/zstd-frames.ts | Bounded scanner/export, shared ledger parser, reserved path and boot counters; authoritative behavior unchanged |
| P1 storage | M | packages/host-storage/src/zstd-frames.test.ts | Bounded scanner/export, shared ledger parser, reserved path and boot counters; authoritative behavior unchanged |
| P1 storage | M | packages/host-storage/src/index.ts | Bounded scanner/export, shared ledger parser, reserved path and boot counters; authoritative behavior unchanged |
| P1 storage | M | packages/host-storage/src/open.ts | Bounded scanner/export, shared ledger parser, reserved path and boot counters; authoritative behavior unchanged |
| P1 storage | M | packages/host-storage/src/inspect.ts | Bounded scanner/export, shared ledger parser, reserved path and boot counters; authoritative behavior unchanged |
| P1 storage | M | packages/host-storage/src/inspect.test.ts | Bounded scanner/export, shared ledger parser, reserved path and boot counters; authoritative behavior unchanged |
| P1 storage | M | packages/host-storage/src/session-repair.test.ts | Bounded scanner/export, shared ledger parser, reserved path and boot counters; authoritative behavior unchanged |
| P1 storage | M | packages/host-storage/src/session-lifecycle.test.ts | Bounded scanner/export, shared ledger parser, reserved path and boot counters; authoritative behavior unchanged |
| P1 backend | C | apps/backend/src/open/rail-snapshot.ts | The two already-proposed modules and their focused tests |
| P1 backend | C | apps/backend/src/open/rail-snapshot.test.ts | The two already-proposed modules and their focused tests |
| P1 backend | C | apps/backend/src/open/boot-host.ts | The two already-proposed modules and their focused tests |
| P1 backend | C | apps/backend/src/open/boot-host.test.ts | The two already-proposed modules and their focused tests |
| P1 contracts | M | packages/contracts/src/host-health.ts | Starting health and accepted boot-row schema/export propagation |
| P1 contracts | M | packages/contracts/src/host-health.test.ts | Starting health and accepted boot-row schema/export propagation |
| P1 contracts | M | packages/contracts/src/session/index.ts | Starting health and accepted boot-row schema/export propagation |
| P1 contracts | M | packages/contracts/src/session/index.test.ts | Starting health and accepted boot-row schema/export propagation |
| P1 contracts | M | packages/contracts/src/wire/index.ts | Starting health and accepted boot-row schema/export propagation |
| P1 contracts | M | packages/contracts/src/wire/index.test.ts | Starting health and accepted boot-row schema/export propagation |
| P1 contracts | M | packages/contracts/src/index.ts | Starting health and accepted boot-row schema/export propagation |
| P1 gateway | M | packages/host-gateway/src/port.ts | Typed boot read admission, both feed guards, copy and transport refusal coverage |
| P1 gateway | M | packages/host-gateway/src/index.ts | Typed boot read admission, both feed guards, copy and transport refusal coverage |
| P1 gateway | M | packages/host-gateway/src/gateway.ts | Typed boot read admission, both feed guards, copy and transport refusal coverage |
| P1 gateway | M | packages/host-gateway/src/copy.ts | Typed boot read admission, both feed guards, copy and transport refusal coverage |
| P1 gateway | M | packages/host-gateway/src/errors.ts | Typed boot read admission, both feed guards, copy and transport refusal coverage |
| P1 gateway | M | packages/host-gateway/src/copy.test.ts | Typed boot read admission, both feed guards, copy and transport refusal coverage |
| P1 gateway | M | packages/host-gateway/src/errors.test.ts | Typed boot read admission, both feed guards, copy and transport refusal coverage |
| P1 gateway | M | packages/host-gateway/src/feeds.test.ts | Typed boot read admission, both feed guards, copy and transport refusal coverage |
| P1 gateway | M | packages/host-gateway/src/recovery.test.ts | Typed boot read admission, both feed guards, copy and transport refusal coverage |
| P1 lifecycle | M | apps/backend/src/main.ts | Initial-open ownership, pre-closing capture, hermetic measurement hooks and lifecycle tests |
| P1 lifecycle | M | apps/backend/src/runtime-controller.ts | Initial-open ownership, pre-closing capture, hermetic measurement hooks and lifecycle tests |
| P1 lifecycle | M | apps/backend/src/runtime-controller.test.ts | Initial-open ownership, pre-closing capture, hermetic measurement hooks and lifecycle tests |
| P1 lifecycle | M | apps/backend/src/host-contract.ts | Initial-open ownership, pre-closing capture, hermetic measurement hooks and lifecycle tests |
| P1 lifecycle | M | apps/backend/src/host.ts | Initial-open ownership, pre-closing capture, hermetic measurement hooks and lifecycle tests |
| P1 lifecycle | M | apps/backend/src/open/close.ts | Initial-open ownership, pre-closing capture, hermetic measurement hooks and lifecycle tests |
| P1 lifecycle | M | apps/backend/src/open/close.test.ts | Initial-open ownership, pre-closing capture, hermetic measurement hooks and lifecycle tests |
| P1 lifecycle | M | apps/backend/src/host-open.test.ts | Initial-open ownership, pre-closing capture, hermetic measurement hooks and lifecycle tests |
| P1 lifecycle | M | apps/backend/src/host-recovery.test.ts | Initial-open ownership, pre-closing capture, hermetic measurement hooks and lifecycle tests |
| P1 lifecycle | M | apps/backend/src/reload-restart.test.ts | Initial-open ownership, pre-closing capture, hermetic measurement hooks and lifecycle tests |
| P1 connection | M | packages/client-connection/src/client.ts | Starting grants/watches, typed local/transport refusal and exported predicate |
| P1 connection | M | packages/client-connection/src/connect.ts | Starting grants/watches, typed local/transport refusal and exported predicate |
| P1 connection | M | packages/client-connection/src/index.ts | Starting grants/watches, typed local/transport refusal and exported predicate |
| P1 connection | M | packages/client-connection/src/client.test.ts | Starting grants/watches, typed local/transport refusal and exported predicate |
| P1 connection | M | packages/client-connection/src/connect.test.ts | Starting grants/watches, typed local/transport refusal and exported predicate |
| P1 web | M | apps/web/app/client.tsx | Starting rail/route state and accepted anchor/selection/reconciliation tests |
| P1 web | M | apps/web/app/client-health.test.tsx | Starting rail/route state and accepted anchor/selection/reconciliation tests |
| P1 web | M | apps/web/app/components/layout/host-health-banner.tsx | Starting rail/route state and accepted anchor/selection/reconciliation tests |
| P1 web | M | apps/web/app/components/layout/host-health-banner.test.tsx | Starting rail/route state and accepted anchor/selection/reconciliation tests |
| P1 web | M | apps/web/app/features/ai/ui/chat-session-list.tsx | Starting rail/route state and accepted anchor/selection/reconciliation tests |
| P1 web | M | apps/web/app/features/ai/ui/chat-session-list.test.tsx | Starting rail/route state and accepted anchor/selection/reconciliation tests |
| P1 web | M | apps/web/app/features/ai/ui/session-list-groups.ts | Starting rail/route state and accepted anchor/selection/reconciliation tests |
| P1 web | M | apps/web/app/routes/dashboard/chat/index.tsx | Starting rail/route state and accepted anchor/selection/reconciliation tests |
| P1 web | M | apps/web/app/routes/dashboard/chat/index.test.tsx | Starting rail/route state and accepted anchor/selection/reconciliation tests |
| P1 web | M | apps/web/app/routes/dashboard/chat/$sessionId.tsx | Starting rail/route state and accepted anchor/selection/reconciliation tests |
| P1 web | M | apps/web/app/routes/dashboard/chat/$sessionId.test.tsx | Starting rail/route state and accepted anchor/selection/reconciliation tests |
| P1 display type propagation only | M | apps/web/app/components/layout/tab-title.ts | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/hooks/use-session-worktree.ts | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/chat-header-title.tsx | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/chat-session-row.tsx | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/chat-session-search.tsx | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/chat-session-status.tsx | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/chat-subagents.tsx | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/chat-workspace-item.tsx | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/schedule-list-model.ts | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/session-list-watermark.ts | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/subagent-catalog.ts | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/subagent-tree-level.tsx | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/use-session-list-drag.ts | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/use-session-list-mutations.ts | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/use-session-list-watermarks.ts | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/ui/use-subagent-menu.ts | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 display type propagation only | M | apps/web/app/features/ai/utils/relative-time.ts | Only required rail-row/common-field type propagation and ready narrowing; no feature, schedule, grouping or presentation redesign |
| P1 measurement | M | scripts/perf-browser.ts | First-rail private child, existing lane CLI, fixture ownership, receipts and metric tests |
| P1 measurement | M | scripts/perf-browser.test.ts | First-rail private child, existing lane CLI, fixture ownership, receipts and metric tests |
| P1 measurement | M | scripts/perf-report.ts | First-rail private child, existing lane CLI, fixture ownership, receipts and metric tests |
| P1 measurement | M | scripts/perf-report.test.ts | First-rail private child, existing lane CLI, fixture ownership, receipts and metric tests |
| P2 documentation | M | README.md | Update existing owners after demonstrated outcomes; no hand-edited sitemap or issue closure assumption |
| P2 documentation | M | apps/backend/src/README.md | Update existing owners after demonstrated outcomes; no hand-edited sitemap or issue closure assumption |
| P2 documentation | M | apps/backend/src/open/README.md | Update existing owners after demonstrated outcomes; no hand-edited sitemap or issue closure assumption |
| P2 documentation | M | packages/host-gateway/README.md | Update existing owners after demonstrated outcomes; no hand-edited sitemap or issue closure assumption |
| P2 documentation | M | packages/host-storage/README.md | Update existing owners after demonstrated outcomes; no hand-edited sitemap or issue closure assumption |
| P2 documentation | M | packages/host-storage/src/README.md | Update existing owners after demonstrated outcomes; no hand-edited sitemap or issue closure assumption |
| P2 documentation | M | packages/contracts/README.md | Update existing owners after demonstrated outcomes; no hand-edited sitemap or issue closure assumption |
| P2 documentation | M | packages/client-connection/README.md | Update existing owners after demonstrated outcomes; no hand-edited sitemap or issue closure assumption |
| P2 documentation | M | scripts/README.md | Update existing owners after demonstrated outcomes; no hand-edited sitemap or issue closure assumption |
| P2 documentation | M | docs/architecture.md | Update existing owners after demonstrated outcomes; no hand-edited sitemap or issue closure assumption |
| P2 documentation | M | docs/designs/2026-11-20-instant-startup.md | Update existing owners after demonstrated outcomes; no hand-edited sitemap or issue closure assumption |

## Verification Plan

- **P0 storage.** Clean eligible normal open retains engine/routing/reference/allocation state with one corpus replay. Successfully replayed but ineligible inputs take existing reload only after admission accepts. Existing replay exceptions still reject before callback; callback exceptions reject before mutating repair. Both failures preserve journal bytes and perform existing failed-open handle cleanup. Strict recovery remains unchanged. Attribute source-byte/replay counts to storage, not the boot scanner, and report candidate host-ready gains without assuming the baseline difference is a candidate result.
- **Discovery and bounds.** Tombstoned directory/header still present, interrupted creation, missing/invalid/unsupported/unreadable/oversized ledger, refused/partial scan, mixed encoding, reserved .rail handling and no source mutation. Test exactly-at-limit and limit-plus-one for each accepted byte/count budget, bounded decompression against an adversarial header, no more than eight simultaneous header handles, bounded enumeration/accumulation and no boot body decompression. Distinguish snapshot-only enrichment rejection from whole-inventory withholding.
- **Snapshot.** Schema/round-trip, version mismatch, corrupt/partial file, safe identity join and writer-to-next-boot mapping. Test valid old matching hints without a TTL, omission/diagnosis of refused/missing/mismatched identities and exclusion of deleted candidates. Atomic replacement exposes only a complete old/new file during normal operation; after a crash a missing/invalid cache falls back. Capture only ready views. No cache fsync or shutdown-freshness guarantee.
- **Gateway and contracts.** Unknown boot roles cross real Directory transport; ready summaries reject unknown. Only four read operations receive a typed boot lease; other facets/mutations are refused. Both boot feeds survive repeated starting updates, then invalidate/dispose exactly once on adoption/failure/closing/replacement, with removal observed. A same-generation adoption is refused. Metadata completion/publication/yield precede delayed authoritative open without waiting for a browser.
- **Lifecycle.** Stop during metadata or initial open, reload, late success/failure, mismatched adoption, no late ready publication, exactly-once candidate cleanup and claim release. No sampling after closing/recovery; observe subscription removal, timer cancellation, queued-write discard and already-started I/O cleanup without a final publication barrier. Cache errors are fail-soft. Bind/open failure preserves authoritative ownership/recovery behavior.
- **Client and reconciliation.** Real gateway/client starting mutations yield browser-observable HOST_STARTING and call no Host mutation. Cover local refusal, reached-gateway refusal, facet activation, stale/unavailable distinctions and no automatic replay. Test starting-only Directory/Workspace grants, opening route auto-attach, no skeleton flash/duplicate ids, cross-workspace regrouping, stale pins/archive/order correction, anchor-removal fallback, surviving route selection and removed candidate unavailable/refused outcome. No boot row enables an action.
- **Measurement scripts.** Test public/private CLI modes, startup-only five-attempt rule without changing other cases, hermetic copy/root boundaries, immutable source checks, paused execution, request/receipt validation/order, metrics attribution, DOM/reconcile witnesses, failure populations and owned process/port/browser/root cleanup. The existing browser lane runs the real startup child on each named fixture and a large individual journal; it reports all accepted endpoints and boot versus replay counters, not a process-wide zero-decompression claim.
- **Compatibility.** Health and Directory-row changes ship in one matching host/web build; mixed versions are unsupported and already-open tabs need manual refresh. No negotiation or automatic reload is introduced. Schema, copy, feed and client transition tests cover both changed contracts.
- **Focused suites.** Use the exact manifest's storage journal/recovery/durability/layout/zstd/inspect/repair/lifecycle tests; contracts health/session/wire tests; gateway copy/errors/feeds/recovery; backend runtime-controller/close/host-open/host-recovery/reload-restart; client connect/client; named web route/banner/rail tests; and perf-browser/perf-report script tests. Follow existing vpx Node-test versus web Vitest ownership. Run vp check and vp run test as appropriate, then pnpm verify once before completion. Real fixture measurements and the user's feel acceptance are separate opt-in gates. Report failures, skips, unavailable readings and cleanup results, not just exit status.

## Risks and Mitigations

- **Display hints read as live.** Boot membership is provisional and validated tombstones exclude deleted identities even if directories survive. Ready admission may remove interrupted creations or add refused/omitted rows. Identity-matching hints may be old, are labeled last-known and never authorize mutation; ready facts supersede them.
- **Contract drift.** Ready SessionSummary remains unchanged; boot reads use the accepted BootSessionSummary/RailSessionSummary distinction with a required explicit role. Unknown is not a guessed session/worker classification or permission to mutate. Session/Directory schemas, exports, gateway copy/port and client types change together.
- **Upgrade compatibility.** Starting health and boot-capable Directory rows ship in one host/web revision. Mixed versions are unsupported; refresh already-open tabs to the matching build. No version negotiation or automatic browser reload is added.
- **Startup and shutdown races.** The controller owns starting work and late candidates, closes admission before teardown and retains the claim through tracked authoritative cleanup. Snapshot shutdown only disposes its subscriptions/timers, drops queued work and settles already-started I/O; it neither samples a final view nor adds a freshness barrier. Cache errors do not alter authoritative teardown results.
- **Snapshot corruption or partial publication.** Bounded parse, identity checks and complete-old-or-new atomic replacement protect normal reads. A crash may lose the newest file; ignore missing/invalid cache data and rebuild it. That accepted loss avoids fsync and final-publication shutdown machinery without changing journal or tombstone durability.
- **Measurement false comfort.** The normative 1.5-second gate is spawn-to-DOM-row, a paint proxy rather than paint. Report wire/gateway/host-ready/first-authoritative-transcript separately and measure Directory/health responsiveness during replay. User feel acceptance remains separate; no unmeasured result is claimed.
- **Replay contention.** Metadata-first publication and an event-loop yield are the selected simple ordering, not proof of responsiveness. Synchronous decode/application may still stall the gateway. An early combined-path failure stops integration and returns evidence to the user before any scheduling or process redesign.
- **Large-store and malformed-input cost.** The 791-journal combined path must demonstrate the DOM ceiling. Bounded prefix reads scale with admitted journal count. Snapshot over-budget discards enrichment only; inventory/ledger over-budget withholds boot rows until authoritative readiness. Boot limits do not restrict the authoritative store.
- **Generation adoption.** Both feed guards use the same operation/generation admission rule, so feeds survive starting but stop exactly once on adoption or failure. A distinct starting generation remains required; tests cover same-generation refusal and repeated starting updates.
- **Visible authoritative corrections.** Stable ids do not prevent changed grouping/order/archive visibility. Preserve the selected route and scroll anchor with the stated fallback, render removed candidates unavailable/refused, and allow truthful membership corrections without a separate provisional section.
- **Scope creep.** This is list-first visibility/navigation plus independently measured P0, not C2, retention, lazy authoritative open, a browser cache, worker isolation or a report/reader/lifecycle framework. Issue closure follows demonstrated criteria, not rail timing alone.
