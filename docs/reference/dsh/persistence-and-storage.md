# DSH persistence, storage and workspace state

How deepseek-harness (DSH) makes a session durable, what it promises about that durability, how its format
evolves, and what sits above the log (projections, titles, references, spill). Citations are repo-relative to
the DSH checkout unless they name `da:`. Read [README](./README.md) first.

This is the area where the two products diverge most in shape and converge most in requirement: DSH runs a
persistence *seam* with pluggable backends and per-session handles; this repository runs one journal, one
data-directory lock and one process. The lessons worth taking are therefore the rules DSH applies **per
owner** — refusal, durability, version negotiation, identity — not the split.

## 1. The seam, the handles and the three promises

DSH's persistence is a capability seam over the existing `SessionEvent` type — no parallel persisted event
type — with one abstract `SessionPersistence` service (`create`/`open`/`stat`/`list`, plus a service-wide
`flush`) and a per-session `SessionHandle` (`read`/`append`/`flush`/`close`) carrying single-writer ownership
(`docs/subsystems/persistence.md:5-9`). A read handle never takes ownership and keeps working while another
handle writes; a second write open rejects with `SessionAlreadyOwnedError` (`persistence.md:9,114`).

The durability contract is explicitly split in three, and the split is the transferable idea:

- `append` is **best-effort**: it promises in-process ordering and visibility, nothing more.
- `flush` is the **only** operation that promises survival.
- `close` drains the same buffer and is not cancellable.

(`docs/subsystems/persistence.md:55-95,331-335`; `packages/session/session-persistence/src/index.ts:131-132,178-187`.)
The JSONL backend fsyncs each batch and rolls the file back to its prior length on a failed write
(`packages/session/session-persistence-jsonl/src/index.ts:1409-1435`). A created session may be visible
in-process before it is materialized, and a session that never materialized before a crash never existed
(`persistence.md:99-102`).

Writes are driven from the synchronous `session/event` notification into a bounded write-behind window per
session: the first pending event starts a fixed deadline, the deadline starts one durable append, and
`session/flush` cancels the wait and drains to quiescence. A rejected background write keeps its events, pauses
the automatic path, and the next explicit flush retries and rejects to its caller
(`persistence.md:104-106`).

**Crash recovery is not a repair pass.** A log that crashed mid-turn keeps its open `turn/start`; persistence
returns the physically valid contiguous prefix, discards only the incomplete fragment of a torn tail, and the
write path durably rewrites complete records recovered from a torn Zstandard frame before its first new append.
The reader (resume) computes and appends the missing tool errors, open `step/end`s and a synthetic
`turn/end { kind: 'interrupted' }` through its write handle before publishing the Session; read-only observers
balance the same facts in memory and write nothing (`persistence.md:108-114`). `interrupted` is the one turn-end
reason no live loop emits.

**Our state:** `da:packages/host-storage` journals every commit to
`sessions/<project-key>/<session-id>/session.v1.jsonl[.zstd]`, replays at open, and holds a data-directory lock
(pid marker, one stale reclaim, a live owner refuses — `da:packages/host-storage/src/data-dir-lock.ts:40-76`).
That lock is the stronger fact for one local user, and a per-session lease would be machinery for a writer we do
not have. Recovery here is visible, not rewritten: an interrupted run is projected as `interrupted` and the
reader acknowledges or continues (`da:packages/host-session-view/src/present.ts:2162`).

## 2. Format evolution: generations, refusal, and a machine-checkable catalog

Physically, each format generation is its own file named from the version (`format.ts:58-70`); a resolver
selects the numerically highest canonical generation (`index.ts:1535`) and refuses a higher one with
`SessionFormatUnsupportedError` **before decoding a single row** (`index.ts:611-616`). `SessionHeader.version` is
stamped from one writer constant (`packages/core/session/src/types.ts:90`). `refuseForeignFormatVersion` runs
before the header shape is validated, because a future format need not satisfy this build's structural checks at
all, and its user must see "upgrade", never "corrupt" (`format.ts:334-345`). The refusal message names the raw
log path (`index.ts:852-855`), the session stays **listable** by its header, and unreadable headers are omitted
from discovery and `list()` while direct access still rejects
(`packages/session/session-persistence-jsonl/README.md:91`).

The catalog makes "did the format change" machine-checkable: every declared durable type is generated into a
catalog with SHA-256 fingerprints, and every structural change needs a dated record with before/after schemas
plus an explicit `same-version` or `version-bump` decision (`docs/persistence-changes/README.md`). Additive
optional fields and new ordinary event types are explicitly same-version. Unknown events are tolerated only
when the writer stamped `ignorable: true` (`packages/core/session/src/types.ts:519`), and a historical migration
refuses even those. DSH also keeps an archived old fixture proving the disposition of any stored-record schema
change (`packages/session/session-projection-cache/README.md:130`).

**Our state refuses one session, not the store.** Each session journal is classified independently at open: a
non-current `session.v<N>.jsonl[.zstd]` generation, a record `format` bump, or a header `version` bump is a typed
`SessionJournalUnsupportedError` naming the file; invalid JSON, a bad Zstandard frame or checksum, an empty
journal, or a non-header first record is `SessionJournalCorruptionError`; a refused session keeps a visible,
non-openable list row (`SessionSummary.refusal`) and every other session replays. Store-level ambiguity — a
duplicate session id, a flat `.jsonl`, mixed encodings — is still fatal. A commit writes its
coalesced frame and marks the journal dirty; `flush()` syncs every dirty journal, and the host
awaits it at each run's settlement and at close (`da:packages/host-storage/src/session-journal.ts`,
`#appendFrame`, `#syncDirty`). The session header's exclusive publish is not fsynced: the catalog
record recreates it. A failed append truncates its partial frame, replays the journals, and
rejects with `SessionJournalAppendError` instead of poisoning the store (`#probeJournal`,
`#reload`). Per-frame fsync measured p95 4.7–6.9 ms for a ~2 KB commit but kept the suite flaky
through a pi-durable `readOnLine` submission-wait race, so the barrier is settlement-time
(`DSR-2-R2`). Pi-durable still fails the session whose commit failed and closes the host; the
journal and store recover on reopen (`DSR-2-R1`).

There is still no written same-version rule and no fixture pinning the declared record shape — only a comment in
`da:packages/host-workspace/src/registry-doc.ts:23-24` that a new field means a new version and a migrate hook.

## 3. What sits above the log

- **Cheap read faces.** `stat`/`list` return a header, a `formatStatus`, an opaque per-backend `revision` change
  token, and optional `eventCount`/`sizeBytes`; listing never opens cold logs
  (`docs/subsystems/persistence.md:298-335`).
- **Projections.** A registry folds committed events through pure units (`init`/`apply`/`view`,
  `stateSchema`, `stateVersion`) with one `session/event` subscription and per-session per-unit watermarks;
  `snapshot` is synchronous with a shared `asOfSeq`, and the change feed fires only when a raw view changes by
  `Object.is` (`docs/subsystems/session-projection.md:42-155,233-241`). A persisted cache stores
  `(sessionId, key, ver, seq, val)` rows, checkpoints at creation, `turn/end` and disposal plus throttles,
  matches lifecycle identity before serving, discards rows whose `ver` mismatches, and never leads the log
  (`packages/session/session-projection-cache/README.md:57-67`). `restoreFloor` returns one event below the
  lowest usable watermark so a cold read can detect a log that shrank under crash repair
  (`packages/session/session-projection/src/index.ts:623-637`).
- **Titles.** Every accepted revision is a `session/title` event carrying normalized text, the exact human
  message seqs it used, and a source (`fallback`, `provider` + optional route, or `user`); latest wins and forks
  inherit them. A user rename pins the title, supersedes in-flight generation and stops scheduling; `refresh()`
  is the deliberate unpin (`docs/subsystems/session-title.md:9-57`). The auxiliary title request is recorded
  before dispatch with route, system prompt, messages, max tokens and reasoning effort
  (`session-title.md:65-90`). Title text is normalized by stripping OSC/CSI/ESC, C0/C1 and directional controls
  and truncating to a UTF-8 byte budget **without splitting a code point**
  (`packages/session/session-title/src/normalize.ts:21-59`).
- **References.** Metadata-only discovery (cwd affinity, self excluded) plus one aggregated, bounded, untrusted
  snapshot per message. The durable source record keeps `capturedThroughSeq` in the source session's own
  generation and `capturedFormatVersion` as the generation it was read under; failure codes are stable; a
  truncated preview **saves the full projected transcript to spill and names its locator**, or states
  `save-failed` / `storage-not-configured` (`docs/subsystems/session-reference.md:73,109-121,210`;
  `packages/context/session-reference/src/spill.ts:20-95`).
- **Spill.** One `saveText` operation: persist verbatim, return an opaque locator, exact byte count and a
  retrieval hint. The backend owns a private (0700), unpredictable, `open(…, 'wx', 0o600)` write so a planted
  symlink cannot redirect it; the policy consumer owns preview and degrades to the inline result on save failure
  (`docs/subsystems/spill.md:87-89`, `packages/spill/spill-local/README.md:79,91`).
- **Handles, not boundaries.** Spill's `owner.sessionId` is a storage **namespace**: a fork inherits the
  locators already in its seeded log and artifacts are neither copied nor re-owned
  (`packages/spill/spill/src/types.ts:30-38`). Attachments publish an immutable content-addressed reference only
  after the object is durable, verify the digest on read, and stay retention-neutral because forks share objects
  (`attachment-local/src/store.ts:196-201,206`).

**Our state:** projections are `da:presentSessionView` over committed entries; titles are the v1 `da.title`
document (`da:packages/host-session/src/title.ts`); references keep an entry id as the cut and a truncated
preview saves its full projected transcript through the injected spill port, naming the opaque artifact and
the exact `read_tool_output` call; `save-failed` and `storage-not-configured` stay distinct
(`da:packages/host-session/src/session-references/spill.ts`, `resolver.ts`); the artifact store is
`da:packages/host-tools/src/artifact-store.ts` with a 30-day sweep. Two facts are deliberately ours:
binary stays in the log (our "model-visible ⟺ logged" rule makes in-log images coherent and removes the GC
problem — D8 is the row that would change it), and composition is host-global, so there is no
`SessionHeader.agentPreset`: `promptSnapshots` reconstruct the active sections and tool declarations from
committed system messages (`da:packages/host-session-view/src/present.ts:613-661`).

## 4. Filesystem, settings, credentials and workspace

- **Branded identities, containment by identity.** `FsTarget.targetKey` and `FsVersion` are opaque strings
  consumers must not parse; guards are optional so an unguarded provider keeps working; `lstat` exists so a
  caller can reject a symlink before `resolve` follows it. `isPathUnder` falls back from a lexical comparison to
  a device/inode ancestor walk so alias spellings still contain (`fs-sandbox/src/containment.ts:58-82`). Our jail
  already re-checks after `realpath` (`da:packages/host-workspace/src/jail.ts:675`), which is the same rule.
- **A domain store with declared tolerances.** `defineDomain` pins name, version, layout and record schemas at
  module load; `compatibleVersions` lets a reader accept older stamps without rewriting them, and
  `invalidRecords: 'backup-and-skip'` moves a *disposable* record aside instead of failing the open; authoritative
  data keeps the rejecting default (`packages/storage/storage-domain/src/spec.ts:47,56,67`).
- **Settings and credentials** are layered profile patches plus a redacting config editor whose document holds
  secrets (`docs/subsystems/settings.md`, `packages/settings/settings/src/redact.ts`). We have one
  `settings.json`, mode `0600`, no secret fields, whole-document validation and a field-granular patch
  (`da:packages/contracts/src/settings.ts:226-241`); a credentials seam would be a new capability, not a port.
- **Workspace** identity is a generated `WorkspaceId`, canonical `realpath` is the only uniqueness canon,
  membership is validated against `SessionHeader.cwd`, a two-write recovery marker sits between record and
  order (`workspace/src/spec.ts:36`), and `status()` is live and uncached: `'ok' | 'missing-dir'`, where a
  missing directory never mutates the record because it may only be temporarily moved
  (`packages/workspace/workspace/src/types.ts:152`). Our registry is one document and one commit
  (`da:packages/host-workspace/src/registry-doc.ts:5-9`), which removes the two-write marker; it has no live
  `missing-dir` fact.

## 5. Candidates

1. **Artifact identity must outlive the session that wrote it.** (Landed — the store records the writing session in a provenance sidecar and resolves caller → owner → one bounded sweep; `da:packages/host-tools/src/artifact-store.ts:39-50,308-317`.) `read_tool_output` resolves an id only inside
   the caller's directory (`sha256(sessionId)[0..12]`, `da:packages/host-tools/src/artifact-store.ts:241,411,424`,
   passing its own conversation id at `read-tool-output.ts:92`). A `subagent_fork` child is seeded with the
   parent's history, so its transcript can contain an omission marker whose artifact lives in the parent's
   directory — and the child answers "Artifact not found or unavailable" forever. *Evidence:* the owner is a
   namespace, not a boundary (`packages/spill/spill/src/types.ts:30-38`). *Lands:* the artifact store's lookup and
   provenance sidecar; cheapest shape is to record the owner in the sidecar, then resolve caller → sidecar owner
   → one bounded exact-name sweep. S / low — keep the symlink refusal and the one-level bound.
2. **A truncated reference snapshot spills its full text.** (Landed 2026-11-10 as DSR-4; the shipped form is
   documented in the retired notes corpus (git history).)
   When a cited session's preview is shortened, save the full projected transcript to the artifact store and put
   the opaque id plus the exact `read_tool_output` call in the omission notice; repeat the untrusted warning
   inside the artifact; distinguish `save-failed` from `storage-not-configured`. *Evidence:*
   `docs/subsystems/session-reference.md:210`, `packages/context/session-reference/src/spill.ts:20-95`.
   *Landed:* `da:packages/host-session/src/session-references/resolver.ts` plus the `ReferenceSpill` port the
   composition root adapts over `HostTools.artifactStore` (no `host-session` → `host-tools` import).
   *Difference:* a truncated recall becomes inspectable instead of lost. Artifacts are swept after the store's
   retention window, and the notice does not imply permanence. This is **not** DSHP-1 (counts) and **not**
   DSHP-3/4 (a path stays rejected); the opaque id is kept.
3. **Write down the same-version rule and add the envelope marker.** A generated catalog of the record shapes we
   own (journal header, commit containers, `da.*` documents) with a stable field fingerprint; any shape change
   lands with an archived old fixture and a written disposition; an additive frame type is safe only when the
   writer can stamp it ignorable. *Evidence:* `docs/persistence-catalog.md:1,14-18`,
   `docs/persistence-schema.json:2`, `packages/core/session/src/types.ts:519`,
   `packages/session/session-projection-cache/README.md:130`. *Lands:* `da:packages/host-storage` envelope plus a
   script/test; catalog only what we own, never Pi's `StorageWrite` payloads. S–M / low, but it is the
   precondition for skipping an unknown record shape safely and for adding a frame type without a bump.
4. **Title text is terminal-safe and truncates on code points.** (Landed — `da.title` strips OSC/CSI and clips on a code point; `da:packages/host-session/src/title.ts:56-102`.) Strip OSC/CSI/ESC, non-whitespace C0/C1 and
   directional controls, then truncate to a UTF-8 byte budget without splitting a code point.
   *Evidence:* `packages/session/session-title/src/normalize.ts:21-59`. *Lands:* `da:packages/host-session/src/title.ts:16-23`,
   which collapses whitespace and slices by UTF-16 unit, so a pasted escape sequence is stored and rendered and
   an emoji at the boundary becomes a lone surrogate. *Difference:* a stored title cannot carry terminal control
   bytes. S / low; existing `da.title` values keep their bytes until the next write, so a read-side clean is
   wanted too. This is the shipped v1 writer, separate from D5's v2 document and provider.
5. **A cited session that cannot be captured is stated, not silent.** (Landed — a capture that cannot spill reports `save-failed` / `storage-not-configured` and the omission notice names the artifact; `da:packages/host-session/src/session-references/resolver.ts:309-323`.) Stable reference outcomes plus a durable
   notice (or a page warning) when a mention matched a known session but the snapshot could not be built; today
   the failure is logged and the request proceeds as if there were no mention. *Evidence:*
   `docs/subsystems/session-reference.md:109-121` separates invalid input, self-reference, count, read failure,
   budget and cancellation. *Lands:* `da:packages/host-session/src/session-references/resolver.ts:183-190,281`,
   `contracts`, and the view. S–M / medium — needs a surface decision: a model-visible notice costs tokens, a
   page-only warning is not durable.
6. **Workspace rows need a live missing-directory fact.** `WorkspaceRowView` carries path, title, membership and
   timestamps and nothing about whether the directory still exists
   (`da:packages/contracts/src/workspace.ts:37-49`), so a deleted directory shows as a normal row and the first
   symptom is a later `WorkspaceSessionMismatchError` that reads as a mismatch rather than "this directory is
   gone". *Evidence:* `packages/workspace/workspace/src/types.ts:152`. *Lands:* the registry view (one stat per
   row at list time), a `directoryMissing?: true` field, the rail label and the create-session refusal reason.
   S / low — do not cache the fact into the document; it is live by definition.
7. **Measure the open-time body scan before any lazy listing.** Measure sessions × bytes → host-open time; if it
   grows, add a header/revision listing face and stop replaying every commit before the first frame; projection
   checkpoints are a second step, not the first. *Evidence:* `docs/subsystems/persistence.md:298-335`,
   `packages/session/session-projection-cache/README.md:57,61`. *Lands:* `da:packages/host-storage` listing face
   and `da:packages/host-session-view` checkpoints. L / high — Pi's `Storage` is one global `MemoryStorage`, lazy
   replay changes resume, and a checkpoint must never be authoritative. Not B13 (no lifecycle API) and not D4
   (per-frame presentation cache). Only a measurement justifies starting.

## 6. Rejected

- **The storage hub and domain facility as a port** (`ctx.storage`, JSON/SQLite backends, per-record layout,
  `domain/changed`): a Cordis registry for multiple media; our `da.*` documents live in the one journal and a
  second store would have no second medium. The *tolerances* are worth reading (§4); the hub is not.
- **Per-session `flock`, read/write handle tables, cross-process leases**: machinery for a second writer that
  one local user with one data-directory lock does not have.
- **Filesystem-path spill locators and the `read`/`grep` retrieval hint**: rejected as DSHP-3/4; the opaque
  artifact id plus `read_tool_output` is the boundary. Do not reopen.
- **Image-aware spill retention and whole-image omission**: no host tool produces bounded image results today.
- **Telemetry ledger, OTel export, sharing disclosure, identity**: export scope, no local consumer. The one
  invariant worth keeping is that redaction applies to the exported copy and never rewrites the canonical log
  (`docs/subsystems/session-telemetry.md:140`).
- **`SessionHeader.agentPreset` / a header copy of the composition**: would be a second source of truth for what
  `promptSnapshots` already reconstruct from committed entries.
- **`isSeeded` / `inheritedEventCount` / an `end-seed` marker before a fork API exists**: B13 owns the fork
  decision; no fields ahead of the producer.
- **Title v2, the auxiliary-request record and the automatic-generation toggle**: already D5. This page supplies
  the contract shape, not a duplicate row.
- **`SessionLocation` as a page-readable path**: a host path in a list row is exactly what the architecture
  forbids; refusal errors already name the file.
- **`office-to-pdf`, the `sharp` attachment cache, `watch()`/`fs-patch` waterfalls**: new native dependencies or
  no consumer.

## 7. Decisions this page cannot make

1. **Is a journal v2 ever expected?** "No, v1 is the last format" shrinks candidate 1 to its visibility half and
   makes candidate 5 documentation only. This one answer changes the size of two rows.
2. **Durability target.** Per-frame fsync, a flush at run settlement, or a documented "process-crash durability
   only"? Recommendation: measure both, then flush at settlement and fsync intent-bearing frames.
3. **Refused-session surface.** A rail row naming the file, a startup banner, or the host log only.
   Recommendation: a rail row — a log line alone repeats the silent-skip problem.
4. **D5 shape.** Adopt DSH's `source` + cited `messageSeqs` + pin as the v2 title contract, or keep the
   latest-value `da.title` and add only a source bit? Recommendation: source bit and cited seqs now; provider and
   toggle wait for D5.
5. **Should a provider key ever be settable from the page?** DSH's answer is a reference-plus-provider seam whose
   `describe()` has no slot a value could ride in. That is a new capability for us, not a port.
