# Startup with a journal-verified SQLite checkpoint

Status: superseded
Date: 2026-11-19
Author: Yotam Elkaslasy
Superseded by: (2026-11-20-instant-startup.md)
Reviewed: docs/designs/reviews/2026-11-19-startup-replay/01

## Overview

Keep journals authoritative and use pinned Pi SQLite as a disposable materialized replay checkpoint.
A clean start hashes every journal and the sealed database, checks admission, and serves materialized
reads without historical decompression/application. Missing, changed or unusable cache means full
journal replay, never reduced state. No journal migration, new dependency or second transport.

The user approved this revised design on 2026-11-19; implementation has not started.
[Cycle 01](reviews/2026-11-19-startup-replay/01/consolidated_review_report.md) reviewed the earlier
450-line revision; [its dispositions](reviews/2026-11-19-startup-replay/01/resolution.md) record author
corrections accepted by the user without a second review. STORE-1 is ready for P1 per [its issue](https://github.com/yotamelkaslasy/durable-agents/issues), with feasibility and later measured/lifecycle acceptance gates intact.

## The Problem

The maintenance handoff reports spawn-to-`chord listening` of 52.1 s at 939 journals / 643 MB,
38.6 s at 790 / 519 MB, and 5.9 s at the imported 98 / approximately 108 MB. One replay profile
attributes 24% to GC, 29% to zstd, 12% to JSON parsing, 7% to sha256 and 9% to clone/freeze,
with 4.3 GB RSS. The reported pi-pocket SQLite comparison is approximately 0.7 s / 939 conversations.
These are supplied observations, not measurements repeated here or equivalent-host proof.

Source inspection establishes that [the backend](../../apps/backend/src/host.ts) supplies
`beforeMutations`; [storage](../../packages/host-storage/src/session-journal.ts) runs read-only
`#recover(false)`, invokes admission, then resets/replays with `#reload(true)`. No-options callers
already replay once. Admission-before-mutation cannot simply be removed.

Pi 1.5.2 MemoryStorage has no supported snapshot restore. SQLite exposes materialized reads, but
neither an explicit-sequence replay API nor journal-first preparation. Those limitations require a
small pinned adapter and an early feasibility gate, not an assumption that SQLite availability proves
this architecture safe or fast.

## Goals

- Large-store clean startup ≤10 s and small-store clean startup ≤7 s, each on every measured run.
- Detect historical byte changes, including same-length edits preserving timestamps.
- Preserve journal reconstruction, historical reads/sequences, identities, allocation floors,
  admission, reference guards, receipts, strict rollback and explicit recovery.
- Keep cache-only failure from becoming an unnecessary shared-runtime outage.
- Use one opt-in reusable measurement command and existing reporting helpers, not a benchmark framework.

## Non-Goals

- WEB-1, export/import, complete delete, pruning, renewed maintenance, or opening either real store.
- Authoritative SQLite migration, new journal encoding, Pi forks/private-field restoration, dependency
  changes, cache UI/settings, browser automation or background verification after publishing state.
- Sub-linear byte reads: integrity requires reading history. First build, fallback and recovery may
  exceed the clean-start ceiling. Protection against coherent malicious rewriting of all local files
  or another application exhausting the filesystem is not promised.

## Open Questions

No policy choice from the review remains unanswered. Feasibility, fault tests and numerical outcomes
are unproven acceptance gates. Lifecycle measurements still require the user's explicit acceptance
before shipping. A failed gate returns to the user; it does not authorize weaker integrity, new
thresholds, private APIs or a different storage architecture. No further review runs automatically.

## Decisions (2026-11-19, the user)

1. **Authority and substrate:** derived Pi SQLite checkpoint; journals remain independently replayable.
   Single-pass-only and authoritative SQLite migration are not selected.
2. **Integrity:** hash all historical bytes, not metadata-only trust. Replace the original sub-linear
   historical-byte-reading requirement with a measured startup ceiling.
3. **Fallback:** missing/stale/invalid cache uses authoritative replay. Recovery retains full checks.
4. **Large fixture:** each of five ordinary clean starts ≤10 s, including completed readiness probes.
5. **Small fixture, after review:** each of five ordinary clean starts ≤7 s, including the same probes.
6. **Lifecycle, after review:** report baseline/candidate commit, settlement and shutdown results;
   shipping waits for the user's explicit acceptance, with no implementer-invented percentage limit.
7. **Space, after review:** retain 1 GiB free plus calculated transaction/WAL headroom. Stop optional
   cache growth/reclaim incomplete owned cache files when threatened; unrelated disk users remain a risk.
8. **Cache failures, after review:** at most one verified downgrade to memory-backed operation per
   generation. Reattempt detached storage inputs only after proving no journal append or receipt;
   never repeat tools/callbacks. Unproved restoration remains fatal.

9. **Design approval:** the user explicitly approved the revised design after cycle-01 resolution.
   The approved pre-header-change revision is SHA-256
   `378b8589988deef656a3a500edd1b367fbb6af0c0e33ec680754133ab50e5b2f`, preserved in review-evidence
   commit `3deab9e44f511c4e1100a65ffe670c6287797752`. No second review or implementation was requested.

These direct answers are recorded here as the owning decision record. Technical reasons for
alternatives stand independently of attributing them to the user. Design approval does not establish
runtime correctness, performance or the separate lifecycle-result acceptance.

## Critical User Journeys (CUJs)

1. Clean restart validates bytes, admission and readiness probes within the agreed fixture ceiling.
2. Cache absence, damage, disk pressure or failed writable reopen yields a reported full-replay path,
   not a journal refusal. An eligible cache staging failure downgrades once without repeating tools.
3. An external historical edit before startup invalidates the cache; one during runtime prevents
   sealing unless it is exactly an accepted host append. Recovery cannot be bypassed by a seal.
4. Crash, interrupted purge or append rollback uses existing quarantine/trust checks. Cache deletion
   cannot resurrect sessions, lower the authoritative allocation floor or change a durable answer.

## Non-Functional Requirements

- Five baseline and five candidate runs per fixture/cache condition; every valid candidate run meets
  its 10 s or 7 s ceiling. Endpoint is completion of all named probes, not their initiation or a socket.
- Record RSS, bytes read/replayed, cache size, sealing time and commit/flush latency. Resource figures
  other than the selected disk reserve are report-only; lifecycle acceptance is explicitly user-gated.
- Stream source/database hashing; do not materialize all historical JSON to validate a warm cache.
  Normal work may pay SQL staging, byte hashing and bounded metadata costs; measure them honestly.
- No read or receipt may expose ahead-of-journal state. Single-writer, settlement sync, poison and
  explicit recovery behavior remain authoritative. Optional projection failure is not journal failure.

## Technical Plan (Architecture)

### A. Owners and pinned compatibility

[host-storage](../../packages/host-storage/README.md) owns journals, the engine port, cache, schema,
search and diagnostics. Backend owns the directory claim/admission and test-only measurement wiring.
The implemented [storage recovery](2026-11-17-storage-recovery.md) and
[delete-reference](2026-11-15-session-delete-references.md) contracts remain in force; neither is
superseded. Their residuals, IM-1 and IM-2 do not move into this work.

Use public Pi `SqliteStorage.open`, `openNodeSqliteDatabase`, `Storage` and `SqliteDatabase` exports.
The sole pinned-schema adapter owns prefix `pi_`, Pi version `1.5.2`, schema version `2`, and the
`pi_durable_metadata(singleton INTEGER, next_id TEXT, next_seq INTEGER)` / `pi_durable_schema`
marker. Validate their exact installed schema/STRICT constraints before use. Never import Pi internals
or write its record/revision tables. A mismatch discards the derivative and fails the adapter gate.

Pi allocates sequences itself. The adapter wraps its public database transaction callback: for one
replay batch, install the original `next_seq` inside that transaction before forwarding Pi's callback;
require one captured receipt at that sequence. Reject non-increasing source sequences beforehand.
Normal staging uses max accepted sequence + 1; preserve gaps and entry `commitSeq`, not dense renumbering.
The host alone mints IDs. Persist only the floor reconstructed from accepted journal writes/ledger;
never make otherwise-uncommitted minted IDs durable solely through the cache. Preserve the higher
process-local floor during same-process downgrade/recovery.

Read-only Pi open still attempts two schema-bootstrap statements. A dedicated facade prevalidates
the current schema, no-ops only the exact pinned `CREATE TABLE IF NOT EXISTS pi_durable_schema …`
and `INSERT OR IGNORE … VALUES (1,0)` statements, forwards reads/transactions, and rejects all other
writes. The underlying connection is physically read-only. Pin normalized full statement text in
adapter tests, not a general SQL-prefix filter. Unknown migrations/bootstrap behavior mean a miss.

### B. One engine port, one lifetime gate

`replay-engine.ts` defines these internal contracts; it is not a new exported user capability:

```ts
type ReadPort = Omit<Storage, "commit" | "mintId" | "close">;
type StageResult =
  | { kind: "accepted"; seq: Seq; writes: readonly StorageWrite[] }
  | { kind: "refused"; error: unknown };
interface ReplayEngine {
  readonly kind: "memory" | "sqlite";
  readonly read: ReadPort;
  stage(seq: Seq, detachedWrites: readonly StorageWrite[]): Promise<StageResult>;
  close(): Promise<void>;
}
```

`stage` resolves copies with public historical document reads, rejects a source changed in that same
batch, detaches/freezes canonical writes, and validates/applies them to the hidden engine. Memory
uses `prepareCommit(canonical, seq).apply()`; SQL uses one public commit and captures its receipt.
A returned refusal is deterministic and leaves that batch unapplied. A database rejection throws
`CacheOperationalError` only for recognized SQLite primary codes BUSY, LOCKED, NOMEM, READONLY,
IOERR, CORRUPT, FULL, CANTOPEN and NOTADB (5,6,7,8,10,11,13,14,26). Preserve original cause/code;
extract the integer driver errcode's low eight bits, never parse message text. Unknown exceptions
are defects, not auto-retryable refusals. Replaying a required historical batch
that refuses or returns a different receipt invalidates the build.

`SessionJournalStorage` owns a slot `{engine, search, activeReads, acceptingReads, drained}`.
An external read awaits the writing gate, checks usability, captures the slot and increments its
lease synchronously with no intervening await. Invoke the full asynchronous read inside try/finally;
release on success/error. A queued writer closes read admission, raises the writing gate and drains
existing leases before staging, replacement or close. New reads wait. Internal copy-resolution and
oracle reads use the captured engine directly, never wait behind their own external gate.
Replacement drains/detaches search, closes the old engine once, then installs the restored slot.
`mintId` stays a host counter; it does not borrow a SQL handle. `searchEntries` runs in the same
exclusive queue because it may rebuild a stale projection; no read-to-write lease upgrade exists.

### C. Journal-owned commits and one downgrade

Detach each whole call's inputs once. Inside the existing enqueue/writing barrier retain the pre-call
trusted snapshot, process allocation floor and resolved creation metadata. Stage batches in order;
later batches see earlier accepted ones. Collect canonical writes/receipts privately, then materialize
headers/route and append the accepted prefix with the existing coalescing. A deterministic refusal
ends the prefix; refused/later batches get no receipt and consume no next sequence. Preserve each
created session's identity/cwd/time/parent across retries.

| Failure boundary | Required action |
| --- | --- |
| Cache validation/build/writable-open fails | Close cache safely, authoritative admission/replay/cleanup, continue in memory if proved healthy. |
| Recognized cache staging failure; zero journal appends and zero public receipts for this call | Consume the generation's one downgrade, discard SQL, strictly replay journals against the pre-call trust baseline, retain allocation/creation metadata, reattempt the same detached call once in memory. |
| Another cache failure after downgrade, unknown adapter defect, failed close/drain or unproved restore | No second automatic downgrade/retry; preserve the original failure and existing fail-closed recovery behavior. |
| Header publish or journal append fails | Not a cache-only retry. Preserve current rollback, strict authoritative restoration and bounded append-errno retry rules. |
| All journal appends succeeded | Publish each original receipt once. Never re-append stored writes because reporting, projection or seal metadata failed. |
| Isolated FTS/derived-metadata maintenance fails after append | Mark only that projection/cache dirty and prevent sealing; serving records/receipts remain valid. |
| Serving connection becomes unusable after append | Use the one downgrade for restoration only, with the post-append trusted state; no batch reattempt. Poison if restoration cannot be proved. |

Track the call phase and actual appended-frame/public-receipt counts; do not infer eligibility from
an error message. SQL commits never constitute host receipts. Later reads remain gated through full
restoration. A downgraded generation stays in memory and does not rebuild/seal SQL again at close.
An opening failure consumes the same single transition. Authoritative journal/ledger failures are
never disguised as accelerator failures. Model calls and transaction callbacks are never re-executed.

### D. Byte continuity: close cannot bless a runtime edit

Every successful authoritative read or warm validation computes a raw-file SHA-256 `Hash` and retains
that live hash state at EOF plus byte length and file identity. This already reads all bytes; retaining
one small `Hash` per journal avoids another history buffer. Header publication starts a new expected
hash from the exact exclusively published bytes. Keep an equivalent binding for ledger absence/bytes.

For an accepted append, update **copies** of the expected raw hashes with the exact compressed/plain
frame bytes supplied to the append syscall, in append order. Install those new states only after all
frames of the call succeed. Rollback discards staged hash copies and uses strict full replay; deletion
first verifies the pre-purge continuity then rebuilds hashes from surviving source. Expected inventory
is changed only by known header/catalog repairs, accepted appends, durable ledger writes and purge.
Do not reseed it from arbitrary bytes after an unexplained change.

At close, after draining and syncing, enumerate and stream hash actual journals/ledger again. Require
exact inventory, lengths, identities and digest equality with the retained expected states. A same-size
edit, unexpected replacement, new/missing file or changed ledger prevents sealing. For authoritative
continuity failure, fail storage close with `SessionJournalRecoveryError(file, "replay")` and preserve
unclean ownership; it is not a harmless cache-only failure. Admission/recovery/full replay on next open
retains the existing source refusal rules. Detected read/hash races invalidate proof; no writable runtime
is published while opening proof is uncertain. Arbitrary concurrent malicious edits during validation
are outside the single-writer threat model, not claimed to be atomically snapshot-protected.

Only after continuity succeeds may close hash the closed SQL database and publish a seal. This proof
uses streaming raw bytes and retained hash state, not historical decompression at shutdown. A failure
rebuilding optional SQL/search alone leaves no seal but may still release ownership cleanly when
journal continuity, sync and all cleanup are proved. An unproved engine-handle close/drain still
preserves unclean ownership; a cache-only classification does not prove that a live resource stopped.

### E. Version-1 disposable format

Use `<sessions-root>/.replay-cache/`, directory 0700/files 0600; only `state.sqlite`, `seal.json`,
SQLite `-wal`/`-shm` and UUID-named seal temporaries are owned cleanup targets. Add a shared reserved
name constant to journal and inspector discovery. No sealed candidate may have WAL/SHM, even empty.
Version 1 requires an **exact complete inventory**: append, truncate, add/remove, ledger or encoding
change means full replay. No tail import, migration chain or incremental invalidation service.

Let `J` be compact JSON with recursively UTF-8-byte-sorted object keys, array order preserved, standard
JSON escaping and no undefined/nonfinite values. Integers must be safe; numeric record IDs are canonical
positive decimal strings. SHA-256 uses raw bytes and lowercase 64-hex output. UUIDs are lowercase v4.
Relative paths use `/`, no absolute/dot/dotdot/empty segments or symlinks; resolve under the canonical
claimed root. A cache path never selects an arbitrary file for opening or cleanup.

Seal type (no additional fields; at most 64 KiB before JSON parse):

```ts
interface ReplaySealV1 {
  format: "da.replay-cache"; version: 1; generation: string;
  compatibility: {
    pi: "1.5.2"; piSchema: 2; adapter: 1; journal: 1; encoding: "none" | "zstd";
  };
  database: { name: "state.sqlite"; bytes: number; sha256: string };
  inventoryDigest: string;
}
```

Host-owned DDL is deliberately small; Pi owns all its record/revision tables:

```sql
CREATE TABLE da_state (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  generation TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload) AND length(CAST(payload AS BLOB))<=67108864)
) STRICT;
CREATE TABLE da_journals (
  path TEXT PRIMARY KEY, session_id TEXT NOT NULL UNIQUE,
  conversation_id TEXT NOT NULL UNIQUE, header TEXT NOT NULL CHECK(json_valid(header)),
  bytes INTEGER NOT NULL CHECK(bytes>=0), sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  accepted_count INTEGER NOT NULL CHECK(accepted_count>=0),
  last_seq INTEGER NOT NULL CHECK(last_seq>=0),
  logical_sha256 TEXT NOT NULL CHECK(length(logical_sha256)=64)
) STRICT;
CREATE VIRTUAL TABLE da_entries USING fts5(
  conversation UNINDEXED, entry UNINDEXED, kind UNINDEXED, text,
  tokenize='unicode61 remove_diacritics 2'
);
```

`header` is `J(SessionHeaderRecord)` with the current exact journal header parser, never best-effort
header facts. `payload` is `J` of this exact shape; tuples below are ordered, not JS Map serialization:

```ts
type ReplayStateV1 = {
  version: 1; projection: 1; rootSessionId: string | null;
  maxSeq: number; durableFloor: number;
  ledger: [present: 0 | 1, bytes: number, sha256: string];
  documentConversation: [documentId: string, conversationId: string][];
  taskConversation: [taskId: string, conversationId: string][];
  documentCreator: [documentId: string, sessionId: string][];
  documentWriters: [documentId: string, writerSessions: string[]][];
  taskRows: [taskId: string, rows: [sessionId: string,
    row: {conversationId: string; taskKind: string; status: string; seq: number}][]][];
  tombstones: [sessionId: string, conversationId: string | null][];
};
```

Reconstruct sessions/byConversation from `da_journals`; root must be null or an existing session.
Numeric-ID keys sort numerically; session IDs/path strings sort by UTF-8 bytes; nested writer/session
lists use the latter order. No duplicates, malformed IDs, unknown fields, dangling session provenance,
invalid task status/sequence, tombstoned served identity or inconsistent header/path/conversation.
Use the existing TaskStatus union and safe integer/ledger validators. Bounds: at most 100,000 journal
rows, 64 MiB aggregate host metadata including headers, 1,000,000 members per metadata array, 4 KiB
UTF-8 per identifier/kind and 16 KiB per path. Check lengths/counts before accumulating/parsing;
a larger valid store falls back to memory rather than weakening these acceleration bounds.
`maxSeq`/floor must equal authoritative replay at build; warm open verifies bounded metadata and
conversation inventory against public SQL scans. Database hash, not metadata heuristics, detects
accidental cached-row changes. The ledger's exact bytes are independently read at open.

Inventory input is `J([1, encoding, ledger, journalTuples])`, sorted by path; each journal tuple is
`[path,session_id,conversation_id,header,bytes,sha256,accepted_count,last_seq,logical_sha256]` in that
order, with `header` the canonical JSON string. Digest is SHA256 of UTF-8
`"da.replay.inventory.v1\0"` followed by that input. Absent ledger is `[0,0,SHA256(empty)]`.
The generation in `da_state` must match the seal; changing host schema/algorithms increments adapter
revision and discards the derivative rather than migrating it.

The opaque in-process trusted logical prefix uses a resumable chain rather than serializing Node Hash:
`D0=SHA256(UTF8("da.replay.logical.v1\0"))`;
`Dn=SHA256(UTF8("da.replay.logical.step.v1\0") || Dn-1_raw32 || SHA256(exactCommitLineWithNewline)_raw32)`.
Use original journal commit lines on replay and the exact emitted lines on append; accepted count and
last sequence remain separate checked fields. Tag the trust snapshot algorithm `sha256-chain-v1`.
No journal bytes or recovery document format change; old process snapshots are not persisted/converted.

Test vectors (hex, calculated while drafting; they are not storage-performance evidence):

| Input | Expected digest |
| --- | --- |
| D0 | `63f46b3fa7c0737b9fbd4e2c066f652a12a291a265e17683a1ab200398240366` |
| D1 for `{"format":1,"type":"commit","seq":1,"writes":[]}\n` | `3115c5c69c514081db5d2205f83f8807ca88f9e0a9ec4f6b1265d448f51964d4` |
| Empty inventory: encoding `none`, absent ledger, no journal tuples | `c42661b34e15e95d2c73d4c42c262c855829aeb2a8f66d25ba9cf7502951ca59` |

### F. Open, build and seal

1. Keep the canonical claim. Reclaimed-owner/explicit recovery bypasses the cache. Read/cache-validate
   through physically read-only connections before any authoritative chmod/repair/purge or seal change.
2. Verify seal/schema/generation, database size/hash and `PRAGMA integrity_check`=`ok`; enumerate the
   actual journal layout independently, hash all journal/ledger bytes and retain expected hash states.
   Compare the entire inventory/digest. Missing/refused/mixed/unsupported source still uses its
   existing authoritative policy; cache state cannot suppress a journal.
3. Attach bounded host metadata and read-only FTS, invoke the existing admission callback. If refused,
   close without writing any authoritative or cache file. Unknown readonly-bootstrap SQL means miss.
4. After admission, remove/sync the old seal before writable open or any mutation. Drain/close the
   read-only slot, reopen the same validated database writable and finish cleanup obligations. Cache
   reopen/configuration failure takes C's opening downgrade, including authoritative admission and
   cleanup; callback admission must be side-effect-free/idempotent. Source cleanup changing inventory
   also takes full replay. Only a proved slot is published to Pi.
5. On a miss, preserve authoritative read-only admission/normal cleanup replay. Optionally build SQL
   from canonical commits at original sequences. No public reads/scheduling run while building.
   Cache construction/comparison failure leaves the proved memory slot, reports and skips acceleration.
6. Before switching a new build, `replay-equivalence.ts` compares **all records, not samples**: every
   conversation; fork-visible entries ascending/descending with `commitSeq`; head marker at each entry
   boundary; all tasks/submissions and request-ID lookups; all document records and contents at current,
   every create/change/retire sequence and its preceding valid sequence. Include copied-document source
   points and retired-address lookup. Collect finite document points from the authoritative commit
   stream, not guessed SQL internals. Scan pages of 500, compare canonical record streams/digests and
   all host maps/chain prefixes/floor/maxSeq. Query-filter/cursor variants have additional synthetic
   conformance tests; exhaustive means every record/revision boundary, not infinite query permutations.
   Any mismatch prevents switching/sealing; treat it as an adapter defect, never repair from SQL.
7. At orderly close drain leases/writes, sync journals and prove D's continuity. Finish a complete FTS
   projection, persist generation/payload/inventory, checkpoint/truncate WAL, close Pi/database handles
   once, require no sidecars, hash SQL, then write/sync a UUID temporary seal, rename and directory-sync.
   A crash before publication yields a miss; a crash after seal but before clean claim release still
   triggers recovery. Refusals, poison, unresolved header repair, pending call or stale FTS forbid sealing.

Cache cleanup only removes validated fixed owned filenames under the checked absolute cache root;
never recursive-delete a cache-provided path or follow symlinks. An uncertain handle close forbids
reuse/deletion while live. Delete verifies source continuity, invalidates the seal, preserves existing
ledger-first/reference guards and fully rebuilds surviving state. Repair/salvage/older writers need
not understand the cache: changed source bytes invalidate it. Append rollback/recovery never use a
cache shortcut for trusted-state proof. A downgraded generation never tries to re-enable acceleration.

### G. Search ownership and disk pressure

Refactor [search](../../packages/host-storage/src/session-search.ts) behind one async SearchPort:
`search(query,limit)`, `index(entries,conversation?)`, `reset()`, `dispose()`. Create an owned-memory
implementation or `attachCacheSearch(db, {writable, projection:1})` borrowing the engine's public
SqliteDatabase facade. Read-only attachment performs no DDL. Persistent dispose never closes that
database; engine close owns it through Pi.close after read drain. Memory dispose closes its own FTS.

All search queries/rebuilds use the journal owner's exclusive queue. Each write chunk owns one
non-nested database transaction, only after Pi staging's transactions have ended. Rebuild clears FTS
and streams 500-entry chunks from every conversation's fork-aware history; stale remains true until
all chunks finish. No query returns a partial index. Preserve existing tokenization, text budgets,
AND/relaxed-OR logic, rank/snippet/limit behavior and per-conversation inherited-entry attribution.
An isolated FTS error rolls its chunk back, stays stale and forbids sealing; lazy retry may fail that
search operation but not the serving engine or stored receipt. A broken main connection is C's
serving failure, not an isolated projection error. No automatic global engine replay for an ordinary
indexing failure. Valid warm FTS performs no historical rebuild on first query.

Disk policy uses `statfs` available bytes for this user. Before every cache creation/staging/projection
transaction let D be allocated main+WAL+SHM bytes and B the UTF-8 canonical write/projection bytes for
that bounded chunk. Require `available >= 1 GiB + H`, where `H = 2*D + 4*B + 64 MiB` covers a full
working-database WAL/checkpoint and growth allowance. Recheck between chunks; configure SQLite
`max_page_count` so permitted main-file growth cannot consume the measured reserve/headroom. Keep WAL
autocheckpoint at the pinned 1,000-page default and checkpoint between build chunks. With page size P
and current main-file page count N, set `max_page_count = N + floor(max(0, available-1 GiB-H)/P)`
before the bounded operation; a zero growth allowance may still permit an in-place update. Allocation can
still fail; the explicit operational-error path remains required. No filesystem quota guarantee is
claimed against other processes or unknown SQLite amplification.

If the check fails before append, stop SQL work and take the single proved downgrade before journal
work; during optional build/projection stop that work. After close/drain, reclaim only the unsealed
owned SQL/sidecar files and retry the free-space observation, not an uncertain commit. During post-append
projection pressure, leave serving state intact if still usable, mark FTS stale and perform the safe
transition before the next commit if necessary. Never delete journals/artifacts to recover cache space.
Space-check/cleanup failure is reported; authoritative append/sync errors retain their original codes.

### H. Diagnostics and test-only measurement wiring

Export CacheEvent/CacheDiagnostic types from host-storage's barrel. Add optional
`SessionStorageOpenOptions.onCacheEvent?: (event: CacheEvent) => void`, defaulting to one bounded console
warning on failure, and `checkpoint?: "auto" | "disabled"` defaulting to auto. The latter is a programmatic test/benchmark
control, not an environment variable, settings field or wire option. Backend passes a retained sink
before open in both convenience/generation paths: `options.onReport ?? reportHarnessFailure`.
Contained cache reports are not promoted to runtime health; reporter exceptions are swallowed after
one safe console fallback, never rejection of a stored commit.

An event is `{phase:"open"|"runtime"|"close", outcome:"hit"|"miss"|"built"|"skipped"|"downgraded"|
"sealed"|"unsealed", diagnostic?:CacheDiagnostic, phaseMs?:Partial<Record<ReplayPhase,number>>}`. ReplayPhase is
`validation|admission|reload|build|compare|seal`; absent measurements are absent, not zero. Diagnostic
is `{code,file,field?,reason,causes:CacheCause[],omittedCauses:number}`; reasons cap at 1,024 characters,
causes at three, paths at the existing 4,096-character sanitation limit. Codes are SESSION_CACHE_MISS,
SESSION_CACHE_INVALID, SESSION_CACHE_INCOMPATIBLE, SESSION_CACHE_BUILD_FAILED, SESSION_CACHE_SEAL_FAILED,
SESSION_CACHE_DOWNGRADED. `CacheCode` is exactly that string union; `CacheCause` is
`{code:CacheCode,file:string,field?:string,reason:string}` with the same bounds and no recursive causes.
Preserve original Error causes in-process, serialize only these bounded facts.
Emit one open and one close summary plus at most one runtime downgrade event; aggregate misses/build
failures into the final open outcome, latest failure primary and earlier causes ordered. Disabled
cache emits skipped, makes no SQL build, and invalidates any old seal after admission before mutation.

For safe benchmarks only, `OpenHostOptions.startupBenchmark` / `MainTestOptions.startupBenchmark` is
`{runRoot:string, checkpoint:"auto"|"disabled", onCacheEvent?:(event:CacheEvent)=>void}`. Validate a
canonical marker-owned runRoot and fixture manifest containing the child data directory; reject live
or unmarked roots. This test-only option keeps lifecycle `resumeScheduling:false` and schedule
`start:false` while otherwise opening the real runtime/controller/gateway. No recovery-abort/fixture
normalization is hidden in a timing run. Production main never supplies this option or reads an env
switch for it. Mock model callbacks throw if unexpectedly invoked, telemetry is off, no user provider
keys are read. Tests prove no resumed tool/provider/schedule execution on a fixture with pending work.
Paused execution is disclosed in reports and identical for baseline/candidate; the lane measures
storage/runtime usability, not completion of resumed user jobs.

## Alternatives Considered

- **Single replay:** removes real duplication but still decompresses/applies history. Measure phase
  costs in the feasibility gate; do not assume a speedup or silently switch the selected architecture.
- **Memory snapshot/private fields:** no supported restore API/compatibility guarantee; parsed-write
  caches still replay history. Excluded for that concrete reason, not a subjective quality claim.
- **Authoritative SQLite:** removes dual-store work but changes authority/repair/rollback scope;
  not selected under [the recorded decisions](#decisions-2026-11-19-the-user).
- **Metadata trust or delayed verification:** cannot detect same-size timestamp-preserving edits
  before serving; conflicts with the chosen integrity requirement.
- **Incremental tails, independent snapshot service or background scrubber:** unnecessary extra state
  machines for v1. Exact-inventory seals and streaming continuity proof suffice.
- **New benchmarking framework/browser lane:** unnecessary. Two import-safe startup scripts can reuse
  existing identity/statistics/error helpers without changing the frame-path metrics or adding a dependency.

## Detailed Implementation Plan

The plan is approved; execution has not started. Every phase stays buildable/testable; absent files
below are intentional planned creates. No source deletions. New owners discovered later require a manifest amendment, not an open sweep.
A path is classified once in the allowlist below; its assigned phase is its first change, and later
phases may complete only the changes described for that same owner.

### P1 — Reusable measurement and bounded feasibility gate

Create `scripts/startup-bench.ts`, `scripts/startup-bench.test.ts`, `scripts/startup-fixture.ts`,
`scripts/startup-fixture.test.ts`. Add only root script `perf:startup` in `package.json`. Reuse
`createPerfIdentity`, `summarizeSamples`, `normalizePerfError` and `aggregatePerfErrors` from existing
`perf-report.ts`; do not change its frame-v1 schema or reuse browser fixture seeding on user-derived data.
Modify the allowlisted backend contracts/main/host for H's opt-in benchmark/report plumbing; create
`apps/backend/src/open/startup-benchmark.ts` and its co-located test for marker validation and paused-copy
safety. Host-open tests prove unchanged defaults. Add the optional event/checkpoint fields and opaque
types in the allowlisted storage journal/open/barrel in this phase; default still uses existing memory
replay, with phase durations measured but no fast path. Keep CacheEvent/Diagnostic type ownership in
`replay-engine.ts`, re-exported by the barrel, so P1 does not depend on P2's checkpoint implementation.

Create `packages/host-storage/src/replay-engine.ts` and `replay-engine.test.ts` for B/pinned-adapter
conformance before production use. Capture baseline before enabling any production engine/cache change.
Run `vpx --test scripts/startup-bench.test.ts scripts/startup-fixture.test.ts` and the exact new adapter
and backend benchmark tests. The P1–P2 exit gate measures the **complete candidate validation,
readiness and sound sealing path**, not just openNodeSqliteStorage, before permanent production use.
Compare measured admission/reload costs; prove R-01 fault cases. Stop for the user if the chosen
approach cannot meet its ceiling or required API/sequence/readonly semantics; do not expand architecture.

### P2 — Exact format, continuity and exhaustive comparator

Create the four P2 checkpoint/equivalence files in the allowlist. Implement D–F schemas/hashes/safe paths,
space budgets/sealing and exhaustive comparison, using synthetic engines and disposable fixture builds.
Complete a bounded candidate path using the same final engine/checkpoint modules and already allowlisted
journal/backend owners, selectable only by a validated `startupBenchmark` marker-root option. Keep
ordinary production callers on the old MemoryStorage path until P4; no second prototype backend or
arbitrary opener injection. This temporary restricted wiring exists to measure full host readiness,
not to claim it before code exists. P3/P4 permanent use is blocked until the complete-path gate passes.
If it fails, stop before displacing the ordinary path and return measured evidence to the user.
Modify the allowlisted layout module/tests for the reserved cache name, inspector/tests to skip
exactly that root, and repair tests to prove repair/salvage ignore cache state. Run owning storage tests.

### P3 — Engine integration and proven downgrade

Complete the allowlisted journal/open/barrel and storage tests for B–D staging/leases/hash continuity,
refusals/receipts/rollback/delete and tagged logical-chain trust. Memory remains default until P4,
with all existing suites passing. Snapshot consumers in the allowlisted host/main remain opaque;
backend recovery/restart tests pin cross-generation comparison and cleanup. No controller type redesign.
Run the owning storage suite, backend host-open/host-recovery/reload-restart and benchmark tests.

### P4 — Search, fast admission, close and evidence

Modify the allowlisted search module/test for G's borrowed/owned
async SearchPort, transaction ownership and projection faults; complete fast-path use in the already
listed journal/checkpoint/engine files. Wire backend reporting/benchmark controls only through the
already listed host/main/contracts. Run the fixture comparison and timing matrix, then obtain the
user's lifecycle acceptance. Keep all source APIs covered by conformance/fault tests.

Modify only these contracts/documentation at delivery: `packages/host-storage/README.md`,
`packages/host-storage/src/README.md`, `scripts/README.md`, `apps/backend/README.md`,
`apps/backend/src/README.md`, `apps/backend/src/open/README.md`, root `README.md`, this design and
`docs/roadmap.md`.
Regenerate `docs/designs/SITEMAP.md` only for a header/status change. Review evidence changes only in
cycle-01 `resolution.md` as author dispositions; its original reports/intake remain historical evidence.
The following is the complete exact-path allowlist. C=create, M=modify; there are no deletes/globs.

| First phase | Kind | Repository-relative paths |
| --- | --- | --- |
| P1 | C | `scripts/startup-bench.ts`, `scripts/startup-bench.test.ts`, `scripts/startup-fixture.ts`, `scripts/startup-fixture.test.ts` |
| P1 | C | `apps/backend/src/open/startup-benchmark.ts`, `apps/backend/src/open/startup-benchmark.test.ts` |
| P1 | C | `packages/host-storage/src/replay-engine.ts`, `packages/host-storage/src/replay-engine.test.ts` |
| P1 | M | `package.json`, `apps/backend/src/host-contract.ts`, `apps/backend/src/main.ts`, `apps/backend/src/host.ts`, `apps/backend/src/host-open.test.ts` |
| P1 | M | `packages/host-storage/src/session-journal.ts`, `packages/host-storage/src/open.ts`, `packages/host-storage/src/index.ts` |
| P2 | C | `packages/host-storage/src/replay-checkpoint.ts`, `packages/host-storage/src/replay-checkpoint.test.ts`, `packages/host-storage/src/replay-equivalence.ts`, `packages/host-storage/src/replay-equivalence.test.ts` |
| P2 | M | `packages/host-storage/src/session-layout.ts`, `packages/host-storage/src/session-layout.test.ts`, `packages/host-storage/src/inspect.ts`, `packages/host-storage/src/inspect.test.ts`, `packages/host-storage/src/session-repair.test.ts` |
| P3 | M | `packages/host-storage/src/session-journal.test.ts`, `packages/host-storage/src/session-journal.durability.test.ts`, `packages/host-storage/src/session-journal.recovery.test.ts`, `packages/host-storage/src/session-lifecycle.test.ts` |
| P3 | M | `apps/backend/src/host-recovery.test.ts`, `apps/backend/src/reload-restart.test.ts` |
| P4 | M | `packages/host-storage/src/session-search.ts`, `packages/host-storage/src/session-search.test.ts` |
| P4 | M | `packages/host-storage/README.md`, `packages/host-storage/src/README.md`, `scripts/README.md`, `apps/backend/README.md`, `apps/backend/src/README.md`, `apps/backend/src/open/README.md`, `README.md` |
| P4 | M | `docs/designs/2026-11-19-startup-replay.md`, `docs/roadmap.md`, `docs/designs/reviews/2026-11-19-startup-replay/01/resolution.md` |
| P4 | M, generated only | `docs/designs/SITEMAP.md` on header/status change only |

Every phase runs `vpx --test scripts/startup-bench.test.ts scripts/startup-fixture.test.ts`,
`vpx --test "packages/host-storage/src/**/*.test.ts"`, and the focused backend tests
`vpx --test apps/backend/src/open/startup-benchmark.test.ts apps/backend/src/host-open.test.ts
apps/backend/src/host-recovery.test.ts apps/backend/src/reload-restart.test.ts` as its files become
available, plus `vp check`. P4 then runs `pnpm verify` and the opt-in acceptance command.

## Verification Plan

### Reusable command and fixture contract

`vp run perf:startup -- prepare --large-copy <offline-copy> --small-copy <offline-copy> --out <new-root>`
accepts explicit **already offline copied** input directories, never opens them with storage/host APIs,
and creates immutable master fixtures under an exclusive marker-owned output root. It copies only
sessions plus settings needed for composition; no .env, provider key discovery, telemetry or artifacts.
Block the canonical live data directory (configured or default) and
`~/durable-agents-backup/20261119-1306/data-dir` as input/run/cleanup roots; reject symlinks, overlapping
source/destination/checkout roots and an existing nonempty destination. Inspect journals read-only,
record count/bytes/hash manifest, and require 790 large journals. The small fixture is the reset's
98 imported journals, with its host root retained if separately bootstrapped (98 or 99 total, recorded
explicitly). The handoff names both 98 imported journals and 99 total after first use; do not delete
the root or fabricate a count to reconcile those observations. Baseline/candidate must use the same
actual count and manifest. The small source is an operator-supplied offline snapshot of that reset
import, **not** a copy made by opening the running imported store. If unavailable/mismatched, fail by field name and ask
for the correct snapshot; do not silently substitute current live data or depend on IM-1 implementation.

Manifest `da.startup-fixture` version 1 records fixtureId, source canonical copy path, journal inventory
and ledger hashes, encoding, snapshot revision and deterministic probe IDs. An untimed disabled-cache,
paused reference open on a disposable child copy performs one-time existing host migrations and seals
no checkpoint. Verify source journal inventory is unchanged and capture that normalized master state
explicitly; baseline/candidate both clone the same master thereafter. Never alter committed prompt,
cwd/provider IDs or task history to make a fixture open; failed composition is a reported refusal.

Commands reuse the prepared root:

```text
vp run perf:startup -- run --fixture <root> --role baseline --checkpoint disabled --repeat 5 --out <new.json>
vp run perf:startup -- run --fixture <root> --role candidate --checkpoint auto --repeat 5 --out <new.json>
vp run perf:startup -- compare --baseline <baseline.json> --candidate <candidate.json> --out <new.json>
```

Each invocation is import-safe; `run` self-spawns its private child mode through vpx, never the ordinary
backend process or GUI server. A measured startup has a 120 s observation deadline; setup/build has
600 s, and shutdown uses the existing 30 s cleanup observation bound. Expiry is invalid/failed with
owned-child cleanup, never a passing skip. Each measured run receives a fresh marker-owned clone of its master;
prepare a valid cache in an untimed child and close cleanly for candidate-hit runs. Exclude cache
preparation from clean-start timing but report its time/size. `run` accepts optional
`--case hit|missing|stale|corrupt` (default hit; baseline requires hit/disabled). Candidate missing
omits the seal; stale changes one cached journal byte-count by +1 and recomputes the derivative's
inventory/database seal hashes, simulating an internally consistent old inventory; corrupt flips one
SQL payload byte without resealing. Faults affect only owned cache copies, never source journals.
These fallback populations remain separately labeled, are never filtered into the hit series, and
carry the same source/probe manifest. Record fault type/location in the report. `--out` is exclusive/non-overwriting. Drain/stop
only owned children, release claims/ports, then remove only verified disposable run clones after
checking their resolved root/marker. Keep master snapshots/manifests/reports. No arbitrary-path clean verb.

The parent starts a monotonic timer immediately before spawn; listens for the child's existing real
`runMain(test)` onStarted gateway event and final probes-complete event. Parent receipt times measure
both endpoints without subtracting independent clocks. Use an exclusive ephemeral localhost port,
no replacement web server. All commands reject provider execution and use H's disclosed paused mode.

### Fixed readiness probes and equivalence

Before timing, select deterministically from the reference host: the UTF-8-first nonarchived session
with nonempty visible entries (prefer a pinned one); record that exact sessionId, canonical digest and
IDs/count of its first `watchSession` entries snapshot. Record `listWorkspaces()` canonical digest,
covering registry documents/pins. Select the first alphanumeric token of at least four characters in
the reference's ascending visible entry search text that yields a nonempty `searchSessions(token,20)`;
record token and the complete canonical result. If no such transcript/token exists, fixture preparation
fails rather than dropping a probe. Release the reference watcher before master close.

After gateway ready, the child uses the existing controller invocation lease and host-only read ports
to complete, in order: `listWorkspaces`, first `watchSession` snapshot (then dispose), and
`searchSessions(token,20)`. Every canonical digest/identity/count must match the manifest. Exclude only
non-entry volatile view fields by hashing `SessionView.entries`, not the whole view. The endpoint is
successful completion of **all three** checks. A mismatch, missing field, deadline, attempted execution
or missing watcher disposal invalidates the run; it is not a slower passing sample. Prove hit runs
perform no historical apply/decompression/FTS rebuild using test counters, not just wall time.

Build comparison is F6's exhaustive record/revision oracle; these three probes establish readiness,
not a substitute integrity proof. Synthetic tests additionally cover query filters/cursors, all document
copy/retire/history modes, forks, task statuses and gapped sequences. Test source mutation during
runtime (same size/mtime), ledger replacement, append rollback/hash state, interrupted seal, stale/absent
cache, unknown schemas, mixed encoding/refusals, symlink/size/row-bound failures, paused reads across
replacement/close, reporter throws, and every failure phase in C. Search faults must not close Pi's
borrowed connection, trigger nested transactions, poison serving state or repeat a stored commit.
Disk faults exercise reserve refusal, chunk cancellation, SQL_FULL, safe reclamation and other-process
space loss without claiming a filesystem quota guarantee.

### Performance, lifecycle and first gates

The first measurement gate is P1's isolated baseline; the first correctness gate is the adapter and
seal-continuity conformance suite. No prototype/experiment is authorized before approval by this design.
Record revision, Node/Pi/adapter versions, machine identity, manifest hash/counts/bytes, OS-cache condition,
paused-mode flag, cache outcome, every sample/failure and ordered cleanup results. A cold-filesystem
series unavailable without disrupting the workstation remains explicitly unmeasured; ask the user
before claiming narrower acceptance. Report median/maximum; no percentile substitution for a ceiling.

The same report `da.startup-bench` version 1 contains identity, fixtureManifestSha256, role/config,
`runs[{listeningMs,probesCompleteMs,phaseMs,peakRssBytes,sourceBytesRead,replayedCommits,cacheBytes,
shutdownMs,validity,failure,cleanup}]` and computed summaries. Nullable/unavailable readings carry a
reason; counts are never fabricated. `compare` rejects mismatched fixture/probe hashes, machine,
Node/Pi versions or run populations; labels differing code revisions and compares all five samples.
Candidate hit runs must each complete listening **and probes** within 10 s large / 7 s small.

On additional disposable copies, measure 30 sequential storage calls per 1/10/100-entry batch, using
minted IDs and fixed `da.startup.bench` text in the selected conversation; time commit to all receipts,
then `flush()` separately, and full orderly shutdown to process exit/claim release. Do not feed these
mutated copies back into startup samples. Report distributions alongside cache footprint and seal
cost, and obtain the user's explicit lifecycle-result acceptance before shipping; a numerical startup
pass alone cannot waive that gate. Reserve/availability policy is fixed above, not report-only.

Deterministic script tests cover parsing, fixture safety, copy isolation, probe selection/serialization,
invalid/mismatched populations, all failure/skip counts, timing endpoint, child/port/watcher cleanup and
no actual-store/provider execution. They run in existing script discovery; real fixture timing stays
opt-in outside `pnpm verify`. No new CI/browser lane or generic report-schema framework.

### Repository and approval gates

For these author revisions: `vp run verify-designs`, `vp run verify-md-links`,
`vp run verify-docs-index`, `git diff --check`, then `pnpm verify` once. Regenerate the sitemap only
if header metadata changes. For implementation: exact P1 tests, owning suites and seam sweep, full
`pnpm verify`, fixture timing plus explicit lifecycle acceptance. A failed gate is reported, not hidden.
The user approved the revised design following cycle-01 resolution. Implementation still needs an
execution request; this approval action changes documentation only. A second
`/egm-review docs/designs/2026-11-19-startup-replay.md` runs only if the user explicitly requests it.

## Risks and Mitigations

- **Added storage complexity:** one engine port, one ownership gate, two cache tables plus FTS, exact
  seals and no tail/migration framework. Stop before production integration if complete-path evidence
  does not justify the approach; changing architecture remains a user decision.
- **Unsound seal:** keep incremental expected raw hashes from validated bytes and accepted frames,
  then compare actual bytes at close. Never create evidence by merely hashing current unknown history.
- **Dual-store/schema coupling:** isolated pinned adapter, exact receipt/sequence checks and exhaustive
  cold-build oracle. Cache deletion must change no durable answer; no Pi record-table surgery.
- **Availability/space:** one classified proved downgrade, bounded chunks and reserve/headroom checks;
  source uncertainty still fails closed. Report cache-only failure without treating it as lost journals.
- **Hidden costs:** readiness includes completed transcript/document/search probes, and lifecycle
  regression waits for the user's acceptance. Paused benchmark scope and unmeasured cold-OS conditions
  stay visible; no claim that hashing a larger database is inherently faster.
- **Review scope:** raw cycle-01 evidence is frozen. “Resolved” dispositions mean addressed in this
  design, not implemented, benchmarked or independently re-reviewed. User approval is recorded
  separately above.
