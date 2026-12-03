# Storage shape: the small header-only rail

Status: rejected
Date: 2026-11-22
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-22-storage-shape/01

## Overview

The user rejected the header-only rail because it shows session names sooner without opening a
transcript sooner. The proposal below is retained for reference; no implementation or further review
is authorized.

On 2026-11-22 the user chose the storage shape: journals stay authoritative, a small header-only
rail comes first, and lazy closed-subgraph open is the direction for the later store change. Cycle 01
of `/egm-review` then split the record: **this document governs phase 1 only**, and phase 2 becomes
its own design (see [Deferred: phase 2 direction](#deferred-phase-2-the-lazy-closed-subgraph-direction)).
Its R03–R09 findings are applied here; its R10–R16 findings are the phase-2 design's starting list.

Phase 1 is the small rail:

- Before the store opens, a bounded read builds the boot rows (the header-only rail rows) from each
  journal's first frame; the gateway starts with those rows and a `starting` health state.
- The rail appears while the replay runs. A session click in that window gets a typed
  `SESSION_STARTING` refusal and a retry; once the host generation opens, the same directory feed
  replaces the rows with the authoritative list in one frame.
- The blank page is fixed. The wait is not: after starting, a click still waits for the replay
  (42–44 s at 791 journals). That is phase 2's problem, and this record does not claim to fix it.

S2 — an authoritative SQLite/materialized store — is rejected. It reverses journal authority, makes
the migration one-way, and moves recovery, tombstones, the ID high-water, the delete guard,
export/import and inspection into a new store. Phase 1 does not depend on any of it.

## The Problem

The measured cost is the full committed history, not the number of sessions alone. Each figure is
labelled with its fixture and its source; the origin-session audit is gitignored, so these are
supplied observations, not measurements this record re-runs:

- **939 journals / 643 MB.** Three opens at 26,537 / 25,853 / 28,478 ms with 4.30 GB peak RSS; the
  admission path at 52,053 ms against 27,730 ms for one pass; two full `main.ts` opens at 55.24 s and
  58.82 s, both ending at the gateway bind. Source: the origin-session audit
  (`.scratch/audit/report-origin-session.md`, gitignored) and
  [the superseded design](2026-11-19-startup-replay.md).
- **791 journals / 517 MB.** A clicked session waits 42–44 s in the paused fixture reported by
  [cycle 03](reviews/2026-11-20-instant-startup/03/consolidated_review_report.md). No boot-time
  figure is recorded for this fixture.
- **98 journals / about 108 MB.** 5.9 s from spawn to `chord listening`. The P0 copy at 160 journals
  measured 4.341 s of storage admission.
- **One replay profile.** 24% GC, 29% zstd, 12% JSON parsing, 7% sha256, 9% clone/freeze. The
  instant-startup record's P0 one-pass change removes one whole pass, not the pass itself.

Two harms follow. The **blank page**: the gateway starts after the host generation opens
(`apps/backend/src/main.ts:108`, then `:189`), so the browser waits for the replay before it can show
anything. The **unusable session**: even with a rail, a click has no cheaper path to a transcript;
the earlier rail proposal's own 791-journal evidence was a 42–44 s click. Phase 1 fixes the first harm only. Cycle 03
rejected the earlier rail because it moved the wait from the page to the click; this record accepts
that trade explicitly and names the residual instead of hiding it.

A session is not its own journal: a journal can write a document created elsewhere, name another
conversation in an entry, task or submission, and fork a parent. That is why a per-session read needs
a writer-inclusive closure (the session, its descendants, and every session that created or wrote a
document or conversation it references), and why the second harm is a store change (phase 2), not a
rail feature. The
export draft's creator-only closure (9 roots to 98 journals, zero uncreated references) is a floor;
the writer-inclusive distribution is unmeasured.

## Goals

- Serve the rail before the store finishes on the 160, 791 and 939-journal copies.
- Read only a bounded prefix of each journal — never the whole file, never a decoded body.
- Refuse a bad header per row with the store's existing refusal kinds, and never let one row stop
  the scan.
- Report a `starting` health state and refuse a session call in that window with a typed, retryable
  `SESSION_STARTING`.
- Replace the boot rows with the authoritative rows in one feed, one generation, one process; add no
  snapshot, no early writer and no second invocation path.
- Change no admission, recovery, commit or flush path, and no journal byte.
- Measure spawn-to-first-row on the same copies and record the command and copy hash; the numeric
  ceiling is Open Question 1.

## Non-Goals

- S2 or any authoritative SQLite/materialized migration; no dual-write; no second store.
- Lazy closed-subgraph open, a dependency frame, a sidecar index or a search policy — phase 2 and
  its own design own those.
- A snapshot, `rail.v1.json`, a second wire tier, a second generation, a boot host, boot leases or an
  early writer.
- Retention and pruning (IM-2), multi-process access, hosted or multi-user operation.
- A new runtime dependency, a Pi fork, or a change to the Chord transport.
- Reopening P0. Its one-pass admission is the baseline.

## Open Questions

1. **What is the rail target?** Phase 1 needs one numeric acceptance: spawn to first row, with its
   fixture, copy hash and command. The method is fixed below; the ceiling is the user's. A target
   without its fixture is not a gate.
2. **Is a refused click with a retry the accepted starting UX?** The alternative is to queue the
   click and open the session when ready. This record proposes the typed refusal and says the UI
   offers a retry; queueing would need a host-side queue and a second state.
3. **What does a rail row show for a journal the authoritative open refuses?** This record proposes a
   row carrying the existing `refusal` kinds (`unsupported` or `corrupt`) and no title, usage or
   status — the same row the authoritative list already serves for a refused session.

## Critical User Journeys (CUJs)

- **CUJ-1 Boot to the rail.** Start the backend on a large store. The rail appears before the store
  finishes, with header-only rows; health reports `starting`.
- **CUJ-2 Click during starting.** The click returns `SESSION_STARTING` with a retry; the page shows
  the typed state, never a silent hang and never a partial transcript.
- **CUJ-3 Ready.** When the host generation opens, the same directory feed replaces the rows with the
  authoritative list in one frame; a row the open refused stays visible with its refusal.
- **CUJ-4 One corrupt journal at boot.** That row is refused with its kind and file named; every
  other row is served; the authoritative feed keeps the refusal row.
- **CUJ-5 Empty store or first use.** The rail shows the starting state with no rows; the root
  session and the default workspace appear only when the host opens, because the host creates them.
- **CUJ-6 A row that changed before ready.** A session deleted or purged between the scan and the
  open disappears from the authoritative feed; a boot row the open cannot serve is replaced, never
  merged.

## Non-Functional Requirements

- **Startup.** The rail is served before `openHostGeneration`; the read stops inside its byte budget;
  spawn-to-first-row is measured on 160, 791 and 939 with the command and copy hash recorded.
- **Correctness.** Header facts are the only row facts. No title, usage, archive state or run status
  is invented; a missing fact is absent, never a guess.
- **Durability.** The scan opens files read-only, takes no write, and runs after the data-directory
  claim; a failed scan refuses rows, never the process.
- **Compatibility.** Every existing store opens unchanged; a newer-format journal is refused
  `unsupported` per row; a damaged header is refused `corrupt` per row; no journal byte changes.
- **Operability.** `pnpm sessions` inspection, salvage and repair keep their current answers.
- **Single writer.** The data-directory claim and the one-store-per-process rule are unchanged; the
  boot scan runs under the claim and gives the gateway no write path.
- **Memory.** The rail holds one bounded row per journal; it never decodes a body and never builds a
  `MemoryStorage`.

## Technical Plan (Architecture)

**Shape.**

```
headers ──► rail rows (health: starting) ──► [host generation opens] ──► authoritative rows
```

**Ownership.**

- `packages/host-storage/src/session-headers.ts` (new) owns the bounded read and the row facts: walk
  the project/session layout, read each journal's first frame, return a row or a per-row refusal.
- `packages/host-storage/src/zstd-frames.ts` gains the bounded prefix scan and the capped decode; no
  existing caller changes meaning.
- `apps/backend/src/boot-rail.ts` (new) owns the boot handoff: run the scan under the claim, adapt the
  rows to the gateway's boot feed, carry the starting window.
- `apps/backend/src/main.ts` owns the boot order: claim, scan, gateway, open, bind.
- `apps/backend/src/runtime-controller.ts` owns the `starting` state and the `bind` transition to the
  generation; `packages/contracts/src/host-health.ts` owns the health member and its schema.
- `packages/host-gateway` serves the boot rows while starting, the generation feed when ready, and
  the `SESSION_STARTING` refusal; `packages/contracts/src/wire/index.ts` owns the Directory state
  member.
- `apps/web/app/client.tsx`, `apps/web/app/features/ai/ui/chat-session-list.tsx` and
  `packages/client-connection` render the starting rows and the retry; no rail component derives a
  fact the row does not carry.

### The starting state

- `HostHealthView` gains a closed-union member `{ kind: "starting", generation, retryAfterMs }`. The
  client treats an unknown kind as unavailable, so a stale page fails closed rather than guessing.
- `RuntimeController` accepts `initial: { kind: "starting", generation }` and gains `bind(handle)`:
  it publishes `ready` for the opened generation. `invoke` refuses with
  `RuntimeInvocationError("HOST_RUNTIME_STARTING")` while starting; the health `recover` RPC refuses
  with the same code because no generation exists to recover.
- `serveGateway` runs before `openHostGeneration`. The `Directory` service no longer throws
  `runtimeUnavailable()` while starting: it serves the boot rows as `sessions` with `starting: true`
  and opens no generation feed. On `bind`, health publishes `ready`, the service's existing
  `RuntimeWake`/retry opens the generation feed, and the first authoritative frame replaces the rows.
- `Directory.state` gains the optional member `starting: true`. `Directory.version` stays 1: the page
  is shipped with the host (a local, single-user product), an old page fails closed on the new health
  kind and reconnects after reload. No second stream and no second endpoint is added.
- A session call while starting is refused with the plugin refusal `SESSION_STARTING`
  (`field: "runtime"`, `retryAfterMs`); it is the only new wire code in phase 1. The page classifies
  it as retryable and shows the retry.
- The client's `callSession`/`callDirectory` stop short-circuiting to `{status:"skipped"}` while
  health is `starting`; they call through so the host's `SESSION_STARTING` reaches the page. The
  skipped path stays for a lost link. The boot rows are stamped with the starting health's
  `generation`; the ready generation stamps the authoritative frame, so a late boot frame cannot
  overwrite a newer list.

### The boot rows

The bounded read returns the first-frame header. The row is the existing `SessionSummary`; no row
union is added. The mapping is the whole contract:

| Header fact | Row fact |
| --- | --- |
| `id` | `id` (the public session id) |
| `createdAt` | `createdAt` |
| `parentSession` | `parentId` |
| `origin: "subagent"` | `origin: "subagent"` |
| `cwd` | `workspace: { path }` — no reader-typed `name` |
| `id` prefix | `role`: `session-<uuid>` is `session`, a bare UUID is `worker` (the same rule the store's mint follows) |

Declared absences until the session or its carrier opens: `title`, `usageTokens`, `runStatus`,
`updatedAt`, `completionUnread`, `archived`, and `workspace.name`. The rail groups by the header
`cwd` path; a reader-typed workspace label appears only from the registry. A row the scan refuses
carries `refusal: { kind }` with the store's existing kinds.

The reader:

1. Walk the same layout the open walks (project/session directories), never a flat file.
2. For each journal, read a growing prefix — 64 KiB, then 256 KiB, then a 1 MiB cap — and scan the
   Zstd frames in the prefix. A complete frame 0 inside the budget is decoded with an output cap of
   1 MiB.
3. No complete frame 0 at the cap, or a first record that is not a header, is a per-row `corrupt`
   refusal naming the file. A record format this build does not read is a per-row `unsupported`
   refusal. A header that parses is a row.
4. The scan opens files read-only, takes no store open, and never calls `readFile` on the whole
   journal. It reuses `parseSessionRecord` for the header shape and leaves the authoritative open's
   tolerant `readJournalHeaderFacts` path for a refused row's identity.

### Boot order and reconciliation

`main.ts`: prepare the directory, acquire the data-directory claim, run the scan, create the
controller in `starting` with the rows, `serveGateway`, then `openHostGeneration` and `bind`. The
scan holds the claim, so it is not a second process and cannot race another opener. The open may
still purge a tombstoned directory, recreate a header from a catalog record, or create the root
session and default workspace on a clean store. The boot rows are advisory: the authoritative frame
replaces them, and a row the open cannot serve is dropped or replaced by its refusal. On first use
the rail is empty until the root session exists.

### What phase 1 deliberately does not do

No snapshot, no `rail.v1.json`, no second wire tier, no second invocation path, no early writer, no
change to journal bytes, no admission or recovery change. The header scan is O(journals) in files and
O(bytes) only up to the fixed budget per journal. The full replay still opens the store, and a click
after ready still waits for it.

## Alternatives Considered

The shape comparison stands; only S1 is planned here.

| Dimension | S1 — smaller rail (this record) | S2 — authoritative store (rejected) | S3 — lazy closure (direction) |
| --- | --- | --- | --- |
| Boot reads | Each journal's bounded first frame | Migrations plus the session table | Headers plus the carrier |
| Click reads | Every journal (full replay) | Rows and pages on demand | The session's closure |
| Authority | Journals | SQLite | Journals |
| Migration | None | One-way import or dual-write | None, unless a dependency record is added |
| Evidence | Header read unmeasured at scale; the read's bounds are this record's gate | pi-pocket 0.7 s/939 on synthetic rows | Creator-only closure 9→98; writers unmeasured |

- **S2 — authoritative materialized store (rejected).** It fixes the click deterministically, but it
  reverses journal authority and reimplements recovery, drain barriers, checkpoints, tombstones, the
  ID high-water, the delete guard, export/import and inspection. Its 939-conversation evidence is
  synthetic with no documents. The user rejected it on 2026-11-22; a future S2 proposal needs its own
  design and its own gate.
- **Derived replay checkpoint (rejected).** The supplied P4 observations record a 112 s miss, higher
  commit/shutdown latency, unsupported large-store results and intermittent SIGSEGVs; it is a second
  representation and still replays on a miss. The evidence is recorded in
  [instant startup](2026-11-20-instant-startup.md#overview).
- **Memory snapshot / private fields (rejected).** No supported restore API in Pi 1.5.2; a
  parsed-write cache still replays history.
- **A queued click instead of a starting refusal.** Rejected because a queue is host state the
  phase does not otherwise need, and a retry is enough for one user. It stays Open Question 2.

## Deferred: phase 2, the lazy closed-subgraph direction

S3 is not planned here. If the user commissions it, its own design starts from the cycle-01
consolidated findings (`reviews/2026-11-22-storage-shape/01/consolidated_review_report.md`, R10–R16):

- the read model as a `ReplayEngine`/`ReadPort` adapter, one writer and one read surface, with the
  closure memory owner and the global identity index named;
- eager identity, lazy bodies: every session header and the tombstone ledger at open, the carrier
  closure replayed, and a decision on whether recovery admission may read less than every journal
  (today it reads all and fails the whole candidate on one refusal);
- delete and export as one edge store with two traversals, and a post-delete rebuild that is not a
  full `#reload()`;
- which documents are host-global and how the carrier is identified;
- the search policy (the existing incremental index plus a visible partial state);
- a proof that a non-contiguous `seq` subset replays, or the typed failure when it does not;
- the writer-inclusive closure distribution measured p50/p95/max on the same 160/791/939 copies.

## Detailed Implementation Plan

Phase 1 only. One create/modify list; no "or" alternatives.

1. **Bounded read.** `packages/host-storage/src/zstd-frames.ts`: add the prefix scan and the capped
   first-frame decode (the budget and cap live in the reader). Create
   `packages/host-storage/src/session-headers.ts`: layout walk, prefix growth, per-row outcome, row
   facts; export it from `packages/host-storage/src/index.ts`. Tests: torn header, oversized frame,
   newer format, plain `.jsonl`, mixed encoding, a 212 MB journal, and a scan that never reads the
   whole file.
2. **Boot handoff.** Create `apps/backend/src/boot-rail.ts`: run the scan under the claim, adapt the
   rows, keep the starting window. `apps/backend/src/main.ts`: claim, scan, controller (`starting`),
   `serveGateway`, open, `bind`.
3. **Starting state.** `apps/backend/src/runtime-controller.ts`: the `starting` initial, `bind`, and
   `HOST_RUNTIME_STARTING` on `invoke`. `packages/contracts/src/host-health.ts`: the health member
   and schema; `HOST_RUNTIME_STARTING` added to the failure codes. `apps/backend/src/host.ts`: the
   open path hands the handle to `bind`; no other open change.
4. **Feed contract.** `packages/contracts/src/wire/index.ts`: `Directory.state.starting`.
   `packages/host-gateway/src/gateway.ts` and its boot feed: serve the boot rows while starting,
   refuse a session call with `SESSION_STARTING`, and open the generation feed on ready.
   `packages/host-gateway/src/errors.ts`: the refusal factory for `SESSION_STARTING`
   (`field: "runtime"`, `retryAfterMs`).
5. **Client.** `apps/web/app/client.tsx`: accept the boot rows while `starting` (the sessions
   subscription's ready gate gains the starting case), surface the retry, and drop the rows the
   authoritative frame replaces. `apps/web/app/features/ai/ui/chat-session-list.tsx`: render the
   header-only rows and the starting banner; no title, usage or update value.
   `packages/client-connection`: classify `SESSION_STARTING` as retryable.
6. **Tests and gate.** Bounded-reader and torn/oversized/unsupported rows; boot order (rows before
   `openHostGeneration`); the helper's `starting` health and the `SESSION_STARTING` refusal; the
   authoritative replacement and the refused-row case; the empty store and the stale row; the client
   starting render. Measure spawn-to-first-row at 160/791/939 on named copies with their hashes.
   Gate: `pnpm verify`; `git diff --exit-code` on the admission/recovery block of
   `session-journal.ts`, `open/recovery.ts`, and the commit/flush/`#recover` paths; no snapshot, no
   second tier, no journal byte.

## Verification Plan

- **Rail.** The rail is served before the store finishes at 160/791/939; the read stays inside its
  byte budget; a torn, oversized or newer-format header refuses one row with its kind and file; a
  `starting` click returns `SESSION_STARTING` and the retry renders; the authoritative frame
  replaces the rows; the empty store and the deleted-before-ready row behave as CUJ-5 and CUJ-6.
- **No side effects.** Admission, recovery, commit and flush tests are unchanged; no snapshot file is
  written; no second invocation path or generation exists; `pnpm verify` passes.
- **Measurement.** The same copies, the same counter, the command and the copy hash recorded; the
  numeric ceiling is Open Question 1 and every number carries its fixture. A phase that fails its
  gate is recorded as failed, not redefined.

## Risks and Mitigations

- **The header read is not actually bounded.** A `readFile`, an uncapped decode or a first-record
  parse that reads the body defeats the point. Mitigate with the fixed prefix budget, the growing
  read, the 1 MiB decode cap, the typed refusal at the cap and the 212 MB journal test.
- **The boot rows are stale.** The open can purge, recreate or create. Mitigate by declaring the rows
  advisory, replacing them in one frame and testing the deleted-before-ready and empty-store cases.
- **The starting state becomes a second generation.** Mitigate with one controller, one feed and one
  `bind`; no boot host, no early writer, no second invocation path.
- **A stale page misreads the new health kind.** Mitigate by making an unknown kind fail closed; the
  page reconnects and reloads; the row feed is the same Directory stream.
- **The rail is sold as instant startup.** It is a preview; a click still waits 42–44 s at 791. Name
  it a rail, record the residual and leave the click to phase 2.
- **Scope creep.** The earlier rail proposal grew into five layers. This record has no snapshot, no
  second tier, no phase-2 plan and one new code.

## Decision

On 2026-11-22 the user closed the rail task and rejected this proposal: the needed outcome is a
sooner first transcript, not a sooner session list. Cycle 01 reviewed the earlier combined draft.
The later rail-only revision was rejected by the user without a second review. No follow-on design
or implementation is commissioned. The shipped one-pass replay change is unaffected.
