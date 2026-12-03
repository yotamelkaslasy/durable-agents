# Session history source: writer-published cuts and read-only leases

Status: draft
Date: 2026-11-23
Author: OpenAI coding agent, for Yotam Elkaslasy

Tracking: [#236](https://github.com/yotamelkaslasy/durable-agents/issues).
Related: [selected committed history](2026-11-22-session-owned-journals.md), #239 and #240.

## Overview

B needs a production source that can prove a complete selected committed history without replaying
the whole journal corpus into `MemoryStorage`. The approved design fixes the `HistorySource` port,
the immutable binding and the whole-snapshot rule, but deliberately selects no source. This design
proposes one: the existing single writer publishes a durable, metadata-only **cut manifest** after
each durability barrier; a read-only source validates that manifest against the journals and serves
immutable leases from it.

The manifest is not an operational sidecar. It never stores entries, serves reads, allocates IDs or
accepts writes. It is a writer-produced publication boundary over journals that remain the sole
authority. Deleting the manifest loses an optimization, never data. A's experiment manifest and its
index are not reused, promoted or read by this source.

## The Problem

At B2 the host must open selected history before the full runtime is ready. Existing
`StorageTrustSnapshot` is owner-produced but exists only after a full `SessionJournalStorage` open,
so using it would pay the eager replay B is meant to avoid. Journals are append-only and
checksummed, and the data-directory claim excludes a second backend, but v1 has no durable statement
of which complete batch boundary a reader may trust. A reader that simply stops at the current file
length can observe a torn frame, a later foreign append, a deleted journal, or a manifest-less
upgrade and cannot distinguish those cases from a complete cut.

The previous review already dropped the impossible gate over unchanged v1. This design does not
resurrect it. It adds writer-attested publication and a source that refuses whenever the attestation
does not exactly match the journals.

## Goals

- Prove the selected session's complete committed history and declared durable inputs at one cut.
- Reuse the existing single writer, directory claim, journal parser, tombstones and allocation floor.
- Bound source validation to the catalog, selected journal, its closure and the tombstone ledger.
- Pin leases to an immutable cut and revoke them on delete, repair or writer reconciliation.
- Fall back to `HISTORY_COMPLETENESS_UNPROVEN` and the existing full-runtime path on any uncertainty.
- Preserve journal authority, no sidecar reads, no new writer, no A-manifest promotion.

## Non-Goals

- No B1-B4 implementation, activation or production delivery is authorized by this draft.
- No forward storage format, lazy runtime, cold tier or C design.
- No second process, daemon, server or writer.
- No per-record production index or prefix summaries.
- No change to Pi 1.6.0, localhost Chord, provider configuration or theme.
- No claim that this source removes the eager-runtime root cost.

## Open Questions

1. **Manifest versus in-band cut.** A separate cut file is simple and atomic, but is it accepted as a
   publication boundary rather than the rejected operational sidecar? Recommendation: approve it
   with the non-authority invariants above.
2. **Inventory check.** Should source acquisition enumerate journal paths and compare them with the
   manifest, or trust the claim plus selected-file validation? Recommendation: enumerate paths only
   (no bodies), because a newly added foreign journal is otherwise invisible.
3. **Claim token.** Expose the data-directory owner token through `DataDirLock`, or parse the marker
   in the source? Recommendation: expose a typed `ownerToken`; do not duplicate marker parsing.
4. **Catalog size ceiling.** Choose the manifest limit (proposed 8 MiB and 16,384 journals); exceeding
   it is fallback, never a truncated catalog.
5. **Closure reuse.** The selected closure algorithm must be a production-reviewed pure function.
   May it share tested graph code with the census, provided no A artifact or index is read? This
   design proposes yes, with the production input being journals only.
6. **Staleness policy.** If a later flush cannot republish the manifest, should source serve the last
   complete cut or refuse? Recommendation: refuse when the selected journal has bytes beyond the
   catalog; otherwise the older cut remains a valid immutable snapshot.

## Critical User Journeys

- **Cold start with a valid manifest.** Host claims the directory, reads the catalog before runtime
  open, validates the selected cut, folds the whole snapshot once, serves a read-only transcript,
  then the full runtime becomes ready without taking over the history lease.
- **First run or upgrade without a manifest.** Source reports unavailable; normal full runtime opens
  and publishes the first manifest after its barrier. The next cold start can source. No background
  scan is added to boot.
- **Writer appends while a lease is open.** Existing lease keeps its immutable snapshot; a new
  acquisition sees the next published cut. No page mixes cuts.
- **Delete or repair.** Writer revokes leases, advances the source epoch and publishes a new catalog.
  Old callers receive a terminal revocation; new callers either see the new cut or fall back.
- **Crash between journal flush and catalog publication.** The previous catalog remains authoritative
  for its cut. Any selected journal longer than the catalog forces fallback; no partial cut is served.
- **Foreign or unknown journal.** Extra path, digest/length mismatch, malformed catalog, missing
  claim or unreadable tombstone ledger all produce fallback with a typed reason.

## Technical Plan (Architecture)

### Authority and invariants

1. Journals plus the tombstone ledger are authoritative. The catalog is derived and non-authoritative.
2. Only `SessionJournalStorage` publishes the catalog, under the data-directory claim, after journal
   frames are durable. A reader never writes the catalog.
3. A catalog entry names an exact byte length, commit-prefix digest, accepted count, last sequence and
   header. A lease never crosses a catalog generation.
4. Publication order is journal frames, journal fsync, catalog atomic install. A crash may leave the
   catalog behind the journals, never ahead of durable frames.
5. Any mismatch, missing file, extra journal path, malformed record, refused journal or limit breach
   is `fallback`/`unavailable`; the source never repairs, guesses or serves a partial snapshot.
6. The source never opens `MemoryStorage`, Harness, providers, scheduling or Git. It may use the
   existing pure journal parsers and the existing claim.

### Cut manifest

Proposed location: `<session-store-root>/history-cut.v1.json`, mode `0600`, beside
`deleted-sessions.json`. Format:

```ts
type HistoryCutV1 = {
  readonly format: "history-cut-v1";
  readonly sourceEpoch: string;      // changes on open reconciliation, delete or repair
  readonly cutId: string;            // unique per published catalog
  readonly publishedAt: number;
  readonly writer: { readonly pid: number; readonly startedAt: number };
  readonly journals: readonly {
    readonly file: string;           // root-relative; no absolute path on disk
    readonly bytes: number;
    readonly acceptedCount: number;
    readonly lastSeq: number;
    readonly digest: string;         // sha256 of accepted commit lines in file order
    readonly header: SessionHeaderRecord;
  }[];
  readonly refused: readonly {
    readonly file: string;
    readonly kind: "unsupported" | "corrupt";
    readonly sessionId: string;
  }[];
  readonly tombstones: {
    readonly bytes: number;
    readonly digest: string;
    readonly highWater: number;
    readonly sessionIds: readonly string[];
  };
};
```

`file` is relative to the canonical session-store root. `digest` is the existing commit-prefix hash,
not a hash of the compressed bytes. The catalog deliberately carries no writes, payloads, messages,
prompt bodies or document contents. Its size is metadata-proportional; the proposed ceiling is
8 MiB. A larger inventory is fallback, not truncation.

### Publication

`SessionJournalStorage` gains one internal `publishHistoryCut()` step:

- It runs after the existing `#syncDirty()` barrier, after a clean open/recovery/reload, and after a
  hard delete or repair. It is serialized with commits and deletes through the existing queue.
- It builds the record from the in-memory sessions, prefixes, byte lengths and tombstones; no journal
  is re-read merely to publish.
- It writes a temp file, fsyncs it, renames it and syncs the directory (the existing `#writeAtomic`
  pattern).
- `sourceEpoch` advances on every clean open reconciliation, hard delete and repair; `cutId` advances
  on every successful publication.
- A publication failure marks the source unavailable and leaves the previous catalog intact. It does
  not fail core commits, `flush`, or runtime open; B is optional and must not become a new boot
  failure mode.
- A commit accepted after the last barrier is not in the catalog. The source checks selected journal
  length and refuses if bytes exist beyond the catalog; it never serves an unflushed tail.

The writer does not hash every journal on every publication. Byte lengths are maintained on append
and open; commit-prefix digests already exist. A full revalidation occurs only at open reconciliation
and after a repair/delete, where the corpus is already being replayed.

### Acquisition and validation

`open(sessionId, signal)` under the backend-owned claim:

1. Read the catalog under the 8 MiB limit; parse strictly; verify format and claim is still held.
2. Enumerate journal paths under the session root and compare the set with `journals` plus `refused`.
   Any extra or missing path is `fallback`/`unavailable`. This is a path-only check, not a body read.
3. Read `deleted-sessions.json`; verify bytes/digest and reject a tombstoned session.
4. Locate the selected header; verify its journal is not refused, its byte length matches, parse every
   record, require exact commit count and last sequence, and reproduce the catalog digest.
5. Resolve the selected closure from record references (documents, tasks, submissions, foreign
   writers and their required conversations). Validate each required journal the same way, under the
   declared count/byte limits. Missing or ambiguous closure is fallback.
6. Build `CommittedHistorySnapshot` directly from the validated records with the approved pure fold.
   Do not construct `MemoryStorage`, do not replay unrelated sessions, and do not use A's manifest.
7. Pin the lease to `{sessionId, sourceEpoch, cutId}` and retain the validated file identities and
   the folded snapshot. `page` shares the snapshot; `fromEntryId` only windows it.

Exact port types remain the approved design's `HistorySource`/`HistoryBinding` types. This design adds
only the catalog schema and source internals; #239 still owns the adapter contracts.

### Leases, revocation and mutation fencing

- A lease owns an immutable snapshot, its catalog binding and a disposer. `page` never re-reads a
  different cut. `close()` is idempotent and joins pending validation/read work.
- Writer delete, repair, open reconciliation or shutdown advances the epoch and calls one process
  `revoke(reason)`; `watchRevoked` listeners fire synchronously and new pages fail typed. A new
  acquisition starts a new binding.
- A normal append does not revoke: immutable frames keep the old cut valid. The next acquisition sees
  the newer catalog.
- Writer shutdown drains leases after sealing new acquisition. A lease never keeps the process alive.
- No lock file, heartbeat or retry loop is added. The existing claim remains the only ownership lock.

### Failure and fallback table

| Condition | Result |
| --- | --- |
| Catalog missing, torn, over limit, wrong format | `HISTORY_COMPLETENESS_UNPROVEN` |
| Claim absent or directory unreadable | `unavailable` |
| Extra/removed journal path, refused selected journal | fallback |
| Byte length, digest, seq, header or tombstones mismatch | fallback |
| Selected journal longer than catalog (unflushed tail) | fallback |
| Closure limit exceeded or ambiguous dependency | fallback |
| Delete/repair/shutdown during lease | `HistoryRevoked`; new acquisition required |
| Catalog publication fails | source unavailable; previous cut remains valid |

## Alternatives Considered

- **Use the existing in-memory `StorageTrustSnapshot`.** Rejected: it exists only after full open and
  therefore pays the eager replay B is meant to avoid.
- **Serve directly from journal length under the claim, with no publication record.** Rejected: it
  cannot distinguish a complete boundary from a torn or foreign append, and repeats the gate the
  maintainer already dropped.
- **Append a cut record into the root journal.** Rejected: it changes the journal record format, needs
  a global header search to find the root, and mixes publication metadata with conversation records.
- **Writer-maintained immutable copy/index.** Rejected: it duplicates data and approaches the
  operational sidecar the maintainer declined; A's artifacts remain experiment-only.
- **Source/runtime-first (defer B).** Still valid. This design does not assert B must ship; it only
  makes the source gate concrete if B proceeds.

## Detailed Implementation Plan

This is a source-design proposal, not implementation authorization. After approval, changes would be
limited to the source gate and then B2, under a separately authorized checkpoint:

1. **S0 - catalog contract and publication (host-storage).** Add `history-cut.ts` with the strict schema,
   limits and digest/byte helpers; add `publishHistoryCut()` to `session-journal.ts` after
   `#syncDirty`, open reconciliation, delete and repair; expose the claim token. Tests own atomic
   install, ordering, failure retention and catalog size.
2. **S1 - source core (host-storage).** Add `history-source.ts` implementing acquisition, path
   inventory, selected/closure validation, snapshot construction and revocation. The production
   closure function is reviewed and tested against the existing full-replay oracle on fixtures.
3. **S2 - B2 integration (backend).** Wire the source into `apps/backend/src/open/history.ts` before
   runtime ready, with default fallback. #239 owns the adapter signatures and exact allowlist.
4. **S3 - B1-B3.** Only after #236 approval, #239/#240 contracts and a separate implementation
   authorization. B4 remains #240 and the post-B4 delivery decision remains the user's.

No A manifest, index, capture snapshot or candidate projection is read by any step.

## Verification Plan

- Catalog publication: journal fsync precedes catalog install; crash simulations at temp/write/rename;
  previous catalog survives failure; delete/repair reconciliation advances the epoch.
- Validation: exact length/digest/seq/header checks; unknown/removed journal; refused journal; torn
  zstd frame; tombstoned selected session; unflushed tail; malformed/oversized catalog.
- Source equivalence: selected snapshot and closure equal a full `SessionJournalStorage` replay for
  the same fixture, including foreign writers, documents, tasks, retries and deletions.
- Leases: one acquisition/page/release chain; page never crosses cuts; delete/repair/shutdown
  revokes; close joins; no unhandled rejection or retained handle.
- Bounds: only catalog, selected journal, closure and tombstones are read; no full replay; explicit
  count/byte refusals; catalog at ceiling falls back.
- Integration: B2 test proves history acquisition begins before runtime release and the same host
  later reaches runnable readiness; default v1 without a catalog still opens normally.

## Risks and Mitigations

- **Manifest is mistaken for a sidecar/source of truth.** State and test that it is metadata-only,
  writer-only, non-authoritative and deletable; no source read path may consult it for entries.
- **Publication becomes a boot failure.** Publication errors degrade only the optional source; core
  open/flush behavior remains unchanged.
- **Stale cut hides new turns.** Selected byte length beyond catalog forces fallback; the last complete
  cut is never presented as the latest.
- **Catalog grows with sessions.** Metadata ceiling with explicit fallback; no payloads; path inventory
  only.
- **Foreign writer changes files.** Claim, exact lengths, digests, record parsing and path inventory
  all must agree; otherwise fallback.
- **Closure mismatch with the full replay.** Oracle-equivalence fixtures at S1, before any B2 wiring.
- **Repair/delete races.** Epoch advance and synchronous revocation; old leases never see new bytes.

## Non-Functional Requirements

- Source acquisition must not replay unrelated journals or allocate full `MemoryStorage`.
- Catalog publication must be atomic and must not add a fsync to every commit; it rides the existing
  flush barrier.
- Bounds are typed and explicit: catalog 8 MiB / 16,384 journals; selected and closure byte/count
  limits stay in the approved B design.
- Failure must never silently serve a partial snapshot or resurrect a tombstoned session.
- No new runtime dependency, theme token, Pi fork, wire transport or second writer.
