# Selected committed history: evidence census and startup architecture

Status: approved
Date: 2026-11-22
Author: OpenAI coding agent, for Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-22-session-owned-journals/04

## Approval and implementation state

The user approved this design on 2026-11-23 after Cycle 04. That cycle's original consolidated verdict
and frozen target remain historical evidence; approval is not a claim that the frozen revision passed.
The main findings are resolved in this approved revision, and only the separable B adapter and B4
benchmark contracts are deferred to [#239](https://github.com/yotamelkaslasy/durable-agents/issues)
and [#240](https://github.com/yotamelkaslasy/durable-agents/issues).
A0 is implemented at `bdcfb6dd`, with capture-qualification and test follow-ups `51f1ce8f` and
`c3184a0c`. The A1 positioned range seam is implemented at `fffffdbe`; the A2 manifest and
batch/journal raw-H parity layer is implemented at `e0a6658c`. The complete six-fact
`phase-a-read-snapshot-v1` followed at `5996de22`, prepared journal locators/physical accounting at
`cf54e376`, fresh-child paired measurement at `a7abaf12`, the p95/limit/ownership gate at `9f2c2df9`,
the nine deterministic scenario topologies at `6fbd4c86`, and the `--synthetic all` scenario fan-out at
`4400eb87`. The closure graph was corrected at `7bd5fb37` to include all entity writers and required-entity
referrers; a 54-cell fan-out (nine scenarios, both encodings, three lanes, one pair each) then completed with
zero failed samples and zero snapshot mismatches. The three-member fan-out at `8925ce7d` then covered
small/large/selected-prefix with 162 cells, zero missing required cells, zero failed samples and zero
mismatches. Their focused suites, the host-storage suite, typecheck, lint, format, Knip, documentation
checks and the full `pnpm verify` gate pass.

After the initial representative run exposed unstable projection RSS, the prepared catalog was corrected to
carry only locators (no commit payloads) at `150a7ffe`; large-member task IDs were reserved above the generated
entry range at `8cf98ffd`. The measurement is now repeated with one fresh parent per scenario. Projection
completed the required 54-cell matrix (nine scenarios × none/zstd × small/large/selected-prefix), twice,
with 30/30 valid pairs in every cell, zero failures, max body p95 0.0344 and max RSS p95 0.0756. Journal and
batch closures remain no-go on RSS. Transcript projection is therefore a stable synthetic-matrix candidate;
the journal/batch candidates are not. This is still not production evidence and does not select a source.

A representative design-default check (160 sessions, eight unrelated turns, 16,384-byte payloads, 30 pairs)
was run after the core A3 work. On `host-doc-chain`/zstd, journal and batch closures passed body bytes
(~0.0124) but failed RSS (~1.0); projection passed both (~0.0164 body, ~0.0133 RSS). Across nine small/zstd
scenarios, projection body stayed ~0.016 but RSS was ~0.125–0.153 in eight scenarios; across the same nine
small/none scenarios projection was eligible with body ~0.012–0.014 and RSS ~0.013–0.038. Focused zstd
projection reruns for `host-doc-chain` and `notices-codemode` passed at ~0.013 RSS, while the
projection-only matrix did not. The identical projection payload therefore has run-path/cache-dependent
RSS measurements: projection is the only candidate with a strong representative body win, but no
candidate has stable representative eligibility and B is not justified on this evidence alone.

This is not the full A3 matrix. The small/large/selected-prefix corpus members and required-cell coverage
are now generated at `9d29db84`, and avoidable reads/decodes are counted against the independently required
unit set (`9d29db84`). A complete 30-pair single-lane cell is validated at `9b5e551a` (30/30 valid
pairs, complete population, no `PARTIAL_REQUIRED_PAIRS`). The 212 MiB profile is declared
`expected-fallback` from the limits in every summary. The resumable 30-pair cohort completed at
`.scratch/census-chunked` with 162 cells, 4,860 pairs, 30/30 valid pairs per cell, zero missing cells,
zero invalid samples and zero snapshot mismatches; all measured candidates are a scientific no-go
(RSS floor/byte p95/RSS p95). The actual 212 MiB profile was generated at 296,400,305 bytes and recorded
as an expected-fallback stress cell at `4a06facc` (`.scratch/census-stress-212`). The cohort used tiny
`--base-sessions 1 --unrelated-turns 1 --payload-bytes 32` overrides, so it is a diagnostic matrix, not a
representative corpus result. Direct scoped runs still carry `MISSING_REQUIRED_CELL`; there is no measured
10x or RSS eligibility claim. B1–B4 still require the
separately approved production completeness source from #236, a separate implementation authorization,
and the post-B4 delivery decision; this approval does not grant those.

## Overview

Tracking: [#231](https://github.com/yotamelkaslasy/durable-agents/issues).
The root objective is to remove corpus-scale eager replay and its memory residency from interactive
startup, not merely show a sidebar or an earlier read-only transcript while paying the same cost.
Journals remain authoritative; there is one canonical data-directory claim and one writer.

This record specifies **A: an executable offline ownership/closure census**, and **B: the complete
boot, gateway, read-only transcript and live-handoff architecture**. A stops with evidence. B is an
intermediate product path, not a solution to eager runtime residency. Its implementation is blocked
until a separately approved production source can prove a complete committed cut. An index built by
A on immutable v1 copies cannot supply that proof. No operational v1 sidecar is selected here.
**C: any forward storage format, lazy runtime or cold-tier behavior requires a separate design.**
This pass revises the design and evidence metadata only; no experiment or implementation is approved.

Terms: a UI **session** names a Pi **conversation**; a **family** is a root and its delegated
conversations, not necessarily a replay boundary. **Pi 1.6.0** is the pinned durable SDK; its shared
**Harness** owns runnable behavior. A **committed cut** is a source-proven set of accepted whole
batches through an identified sequence boundary, with identities, tombstones and all read dependencies
resolved. Sequence gaps alone do not imply missing batches. A **source epoch** identifies immutable
read authority; a **runtime generation** identifies one admitted Host instance; a **format generation**
identifies a journal encoding/layout. They are not interchangeable. **Chord** is the existing localhost
WebSocket transport. `ReadPort` is the storage read interface without commit, ID allocation or close.
`SessionView` is the existing live view, not the new history-only contract.

### Maintainer decisions after Cycle 02

| Decision | Agreed scope |
| --- | --- |
| R01/R08 | Retain A and fully design B here; reject the report's A-only recommendation. Separate C. |
| R02 | Remove the impossible bounded-production-read gate over unchanged v1. Do not adopt a live v1 sidecar. |
| R03/R06/R09 | Target eager replay/RSS; compare all five candidates below, without a family-owner default. Require approximately 10× lower replay bytes and incremental replay RSS to advance to a prototype. |
| R04/R05 | Put A in `scripts/` with a minimal storage range-read/export seam. Use an exact raw `ReadPort` history DTO, not Harness parity. |

### Blocker decisions after Cycle 03 (2026-11-23)

| Blocker | Maintainer decision |
| --- | --- |
| C01 | Measure the latest complete state of an explicitly supplied stopped copy. Generate/freeze its complete inventory during preparation; historical cuts are fixture-only, not an operator feature. |
| C02 | Separate history, runnable-admission and cold-eligibility obligations. Publish only qualified cold results; unknown required semantics make the affected claim inconclusive, not an optimistic bound. |
| C03 | Reconstruct the whole selected committed history and declared durable presentation inputs within limits; fold the whole semantics once, materialize prompt inspection only for each retained window, then window. Exceeding limits produces explicit fallback; no page-local degradation or prefix-summary system. |
| C04 | Acquire a live candidate independently of adoption. Automatically adopt only with proven continuity; acknowledgement/actions require adoption. Missing proof requires explicit Go live/reset. |

### Remaining Cycle 03 decisions (2026-11-23)

| Findings | Maintainer decision |
| --- | --- |
| C05 | All measured read lanes return the complete declared history snapshot; replay lanes additionally prove full raw-state parity. Projection never borrows missing state from the reference. |
| C06 | At least 30 complete matched pairs per required cohort/encoding; p95 of paired body-byte AND incremental-RSS ratios must each be ≤0.10; reference RSS increment below 64 MiB is inconclusive. |
| C07/C14 | Enforce the independently derived minimum physical-frame set. Charge all co-framed payload and repeated work; zero avoidable extra-frame/body reads. |
| C13/C17 | Specify exact safety/report accounting. CLI execution success is separate from scientific eligibility; a trustworthy negative experiment may exit 0. |
| C08–C11 | Optional-history mismatch cannot deliberately tear down a compatible core connection; finish the selected receipt/render contracts and buildable checkpoint propagation. |
| C12 | Expiry releases host state. The next user read makes one fresh verified acquisition; preserve the window only with proof, otherwise require explicit reset. No heartbeat or retry loop. |
| C15/C16 | Cheap census/subset rejection precedes range infrastructure. After evidence, B-first competes with source/runtime-first; B need not be implemented. |
| C18 | Use a neutral title, retain the filename, replace shorthand with explicit scope and identify initial defensive tuning separately from architectural obligations. |

The user authorized this approval revision on 2026-11-23: resolve the main Cycle 04 findings, defer
only the separable B adapter/benchmark contracts to #239/#240, and direct implementation to start at
A0. Production-source proof, production budgets and B delivery remain explicit later gates. The
Cycle 04 frozen target and reports are preserved in git; this revision is the approved disposition,
not an independent passing review of the frozen revision.

Earlier Cycle 02 and Cycle 03 evidence retains its original frozen-target verdicts in git history; the
approval commit keeps only the latest cycle's retained set. Export/import #105 and complete delete #106
retain their own scope and approvals; sharing census evidence does not establish either contract.

## The Problem

Current storage reconstructs one global `MemoryStorage` before interactive work can start. A file
named after a session is not an ownership guarantee: `#route` can put another conversation's writes
in that journal, and host-scoped document writes may be persisted in a session journal. The current live feed also opens
runtime conversation state, observations and Git; it is not a pure committed-history read.

Existing observations are not a fresh end-to-end baseline for this design:

| Corpus / provenance | Observation and limits |
| --- | --- |
| 160 journals, 184,526,647 encoded bytes, 139,223 commits | [Shipped P0](2026-11-20-instant-startup.md#p0-implementation-and-measurements-2026-11-22): five paired storage-only opens, median 8.573 → 4.341 s; source bytes 369,053,294 → 184,526,647. Warm/uncontrolled filesystem cache; no measured transcript or host-ready gain. |
| 791 journals, 541,875,348 bytes, 997,702 commits | [Earlier startup evidence](2026-11-20-instant-startup.md#the-problem): 41.8–44.3 s two-pass probes, 4.2–4.3 GB RSS. The rejected rail's 42–44 s clicked-transcript observation used a pre-P0 paused fixture, not normal post-P0 startup. |
| 939 journals, reported 643 MB | [Storage-shape provenance](2026-11-22-storage-shape.md#the-problem): three opens 26,537 / 25,853 / 28,478 ms and 4.30 GB peak RSS; historical two-pass admission 52,053 ms vs 27,730 ms one pass; full-main observations 55.24 / 58.82 s. These are different endpoints, not one 26–58 s metric. |

The real copies are operator-local, uncommitted and not assumed available. A records their supplied
paths, content digests and acquisition provenance, or reports them unavailable and labels substitutes.
A fresh paired full-replay reference is required for every candidate; historical numbers are context.
The approved one-pass improvement stays.

## Goals

1. A produces reproducible, completeness-qualified evidence for removing unrelated history from
   startup work, comparing real v1 dependencies and candidate ownership layouts before choosing one.
2. At fixed selected conversation and logical dependency cut, read only the independently required
   physical units: zero avoidable extra-frame/body reads or decodes. Fully charge co-framed unrelated
   payload, catalog work and indivisible-batch amplification; do not hide work in preparation/runtime.
3. Measured read lanes return the same complete declared history snapshot at the same cut, including
   fork prefixes, compaction-shadowed entries and six auxiliary inputs. Replay lanes also prove full
   raw DTO parity. Unknown completeness is not successful parity.
4. B can expose that committed history over the existing gateway without starting Pi for the read.
   It preserves the selected route and supports older pages with all runtime mutations unavailable.
5. B's live handoff is fenced and coverage-checked. A sooner read is an intermediate result; only a
   later measured runtime/storage change can claim the root startup/RSS objective is achieved.

## Non-Goals

- Implementing A or B in this documentation pass; approving a production completeness mechanism.
- A header-only early sidebar, browser record cache, new transport, authentication or public exposure.
- A new authoritative database, two writable histories, new runtime dependencies or changed Pi pins.
- Choosing family ownership, changing v1 routing/recovery/search, or narrowing recovery to a family.
- Implementing lazy Storage/Harness admission, cold archival, migration, export or delete behavior.
- Certifying Harness-derived context, document migrations, live process state or full SessionView
  equivalence with the raw-history oracle. Family grouping does not create an independent recovery
  or failure boundary; existing store-wide admission/recovery rules still apply.

## Open Questions

| Remaining decision / evidence | Blocking gate / phase | Current rule |
| --- | --- | --- |
| Which candidate earns a downstream prototype? | A exit, user decision | Apply the correctness, independence and 10× gates; no default winner. |
| Which production source supplies complete identities, tombstones and bounded cut leases? | Before B implementation | Unchanged v1 and A's index are not eligible. Require a separate approved source design, including all supported mutations and invalidation. |
| Does a candidate remove eager runtime work, rather than add a second reader? | Root-objective acceptance, separate design | A measures feasibility; B alone does not pass. |
| What are the production transcript/runnable p95, whole-host RSS and writer-cost ceilings? | Before production delivery | A's 10× prototype gate and harness safety limits are not product SLAs. Set ceilings from paired and unpaused evidence with the user. |
| Does Pi accept the dependency-closed original sequence subset? | A0/A2 | Smoke-test cheaply, then qualify the measured implementation; refusal is recorded, never renumbering. |
| Should B be delivered before source/runtime work, and retained afterward? | Provisional after A/source selection; final stop/deliver after B4 evidence | Make a provisional order decision from qualified offline/source evidence, then compare actual unpaused benefit, whole-host RSS, duplicated work and maintenance at the post-B4 gate. The user may stop or decline B before production without invalidating the census. |

## Critical User Journeys (CUJs)

1. **Run A on a stopped copy.** Supply provenance and selected IDs; preparation generates the capture
   inventory/query. Receive qualified
   comparisons, all failed/inconclusive runs, candidate costs and a stop-for-decision verdict. No
   live host, tools, provider request or source mutation occurs.
2. **Open a known session URL during clean startup (B).** The shell connects while runtime is
   opening. A proven source supplies the committed tail and earlier pages, labeled read-only. No
   capable source means an explicit wait for the existing runtime path, not an empty transcript.
3. **Open a fork after parent compaction (A/B).** Include inherited entries only through its fork
   boundary, including history hidden from the parent's current context; exclude later parent turns.
4. **Encounter failure or quarantine (B).** Retain the URL and name the failure. Unclean shutdown,
   active recovery or lost authority does not grant read or write permission. Existing recovery is
   explicit, global and preserves queued inputs as drafts requiring explicit resubmission.
5. **Attach the live view (B).** Match the history cut and loaded anchor to authoritative live
   coverage, fence late history frames, and adopt once without duplicate turns or a silent route reset.

## Technical Plan (Architecture)

### A — capture, census and candidates

A uses only explicitly supplied immutable stopped copies, never the default/live data directory.
It measures **the latest complete captured state**, not an operator-selected sequence cut. The
operator supplies a provenance assertion; preparation generates the inventory and query artifacts.
This is a capture precondition, not a production freshness protocol or proof that a file omitted
before acquisition never existed. No lock is acquired, source repaired or file copied from a live store.

#### Capture and query contracts (C01)

`--copy <data-directory-copy> --provenance <request.json> --session <public-id>` requires at least one
session; repeated flags select distinct sessions, sorted by public ID. The alternative is
`--synthetic <scenario|all> --seed <uint32>` (default seed 1; zero is invalid), whose fixture declares the
selected sessions. `--capture` is removed: callers do not hand-author a purportedly complete inventory.
All following objects are strict versioned JSON: unknown structural fields/versions are rejected,
required fields cannot be omitted, arrays retain the ordering stated here, and no field silently
supplies a different cut or changes encoding.

```ts
type CaptureRequestV1 = {
  schema: 'phase-a-capture-request-v1';
  label: string;                   // 1..160 printable characters; no credentials
  copiedAt: string;                // RFC 3339 instant, normalized to UTC
  assertion: 'writer-stopped-before-copy-and-copy-immutable-through-run';
  wholeSessionsTree: true;
};
type CaptureFileV1 = {
  path: string;                   // POSIX relative to --copy, beginning sessions/
  bytes: number;                  // non-negative safe integer, physical bytes
  sha256: string;                 // 64 lowercase hex characters
  role: 'journal' | 'ledger' | 'repair-backup' | 'unsupported';
};
type CaptureV1 = {
  schema: 'phase-a-capture-v1';
  piVersion: '1.6.0';
  provenance: CaptureRequestV1 | {
    schema: 'phase-a-synthetic-provenance-v1'; scenario: CensusScenario;
    seed: number; generatorSha256: string;
    parameters: { baseSessions: number; unrelatedTurns: number;
      selectedTurns: 16; payloadBytes: number };
  };
  sessionsTree: 'present' | 'absent';
  directories: readonly string[];
  files: readonly CaptureFileV1[];
  tombstones: { kind: 'absent' } | {
    kind: 'present'; path: 'sessions/deleted-sessions.json';
  };
  qualification: 'complete' | 'inconclusive';
  cutSeq: number | null;
};
type CensusQueryV1 = {
  schema: 'phase-a-query-v1'; captureSha256: string; cutSeq: number;
  sessions: readonly { sessionId: string; conversationId: number }[];
  oracle: 'raw-replay-and-declared-history-v1';
  documentReads: 'current-selected-conversation-and-its-tasks';
  fixtureRewinds: readonly { conversationId: number; atSeq: number }[];
  measurementPages: { tailEntries: 256; earlierPages: 1 };
  fixtureParameters: null | { baseSessions: number; unrelatedTurns: number;
    selectedTurns: 16; payloadBytes: number };
};
```

`--copy` names the data-directory copy; authoritative scope is its entire `sessions/` tree, including
all project/session directories, recognized journal generations/encodings and the root ledger.
Do not inspect unrelated settings, provider data, artifacts or memory. Enumerate incrementally with
opendir/lstat, charging entry metadata to maxCatalogBytes before accumulation (not an unbounded
readdir array); reject symlinks/non-regular files before reading. Paths cannot be absolute, contain `..`/`.`/empty segments,
or escape the canonical copy. Record every directory and regular file, sorted by relative path;
empty directories remain visible. `sessionsTree=absent` requires empty directory/file arrays and an
absent ledger. It is an empty capture, not evidence that a selected session exists.

Recognize journal names with the existing layout parser and validate directory/header/catalog/committed
conversation identities with the storage parser. A non-current generation, mixed encoding, unknown
layout/file, interrupted creation or damaged potential writer makes qualification inconclusive. The
only non-source regular files admitted under the tree are repair backups named by
`session-repair.ts:backupTimestamp` (`<journal>.bak-<YYYYMMDDTHHmmssSSSZ>[-1..99]`); hash and inventory
them, but never treat their older bytes as accepted writes. Proven tombstoned remnants are inventoried
and excluded from the accepted source only by the valid ledger plus unambiguous canonical identity;
if that exclusion cannot be proven, qualification is inconclusive. A missing ledger is explicitly
recorded absent, whereas malformed/unreadable ledger or ambiguous identities cannot qualify.

For a complete capture, `cutSeq` is the maximum accepted complete commit sequence across the entire
non-tombstoned store (0 for an empty store); duplicates or invalid sequence/write structure prevent
qualification. No torn prefix is promoted into a complete captured state. Inconclusive capture has
`cutSeq=null` and cannot produce a benchmark query. Query session IDs resolve through committed
identity/catalog records; unknown/deleted/duplicate selections refuse. Each `sessions[]` entry is an
independent measurement target: ordering is canonical only, never a combined snapshot or cell, and
each child resets its own limits while charging shared prerequisite work. Copy-mode fixtureParameters=null
and `fixtureRewinds=[]`; synthetic parameters must equal their provenance and all matched lanes.
Synthetic fixtures may name only extant rewindable conversation scopes at complete sequences not
later than `cutSeq`. These are document-query tests, never historical identity/tombstone reconstruction.

Generate `capture.json` and, only after qualification, `query.json` under the exclusive output root.
For `--synthetic all`, each scenario/encoding/corpus-member cell has its own confined subroot
`cells/<scenario>/<encoding>/<member>/`; the same relative capture/query/projection layout is reused
inside it and artifact paths in the overall report are relative to the overall root.
`captureSha256` hashes UTF-8 JSON with recursively sorted object keys, no insignificant whitespace,
and the ordered arrays unchanged. Query pages mean the last 256 visible entries and the immediately
preceding up-to-256 entries from the same qualified reference; absence of older entries is recorded.
They are diagnostic page queries only: the common measured opening still materializes the WHOLE
HistoryReadSnapshotV1 defined below, not just these pages or B's rendered turn window. Replay's raw
DTO parity is a separate qualification. Reference and candidate consume the identical capture/query
digests; neither may independently choose an easier subset or later cut.

In copy mode infer encoding from source names. Optional `--encoding none|zstd` is only an assertion
and must match every candidate journal; it never overrides or transcodes. An empty capture has no
measurable session. Synthetic default encoding is zstd; the chosen encoding generates both members
of a pair. Before each measured child and after the run, reconcile the complete path/type inventory,
ledger presence, lengths and hashes—not just selected files. Added/removed/replaced/changed sources
invalidate the run; starting from a new capture requires a new preparation, never automatic repair.

| Condition | C01 outcome |
| --- | --- |
| Invalid request/schema/selection/path or conflicting encoding flag | `CENSUS_INPUT_INVALID`; no measurement. |
| Input tree differs after the generated inventory was frozen, including ledger appearing/disappearing | `CENSUS_SOURCE_CHANGED`; invalidate every dependent sample. |
| Initially unreadable/missing/unsupported potential source, torn body, invalid ledger, duplicate identity/sequence or incomplete capture | `CENSUS_SOURCE_INCOMPLETE` (or detailed schema code), source inconclusive; no parity/performance pass. |
| A selected replay drops an expected ordinal despite a qualified reference | `CENSUS_MANIFEST_MISMATCH`; failed candidate, not a new capture. |

The closed synthetic vocabulary is `independent`, `fork-compaction`, `delegation-deep`,
`delegation-wide`, `foreign-writer`, `host-doc-chain`, `mixed-batch`, `document-lifecycle`,
`notices-codemode`, `large-journal`, `missing-middle`, `unreadable-foreign`, `torn`, `corrupt`,
`unsupported`, `tombstoned`, `missing-ancestor`, and `unknown-semantic`. The last eight are negative
qualification/refusal cases, never eligible performance cohorts. Each generated fixture emits its
expected identities, write ordinals, selected queries and any rewind points before deliberate damage;
the exact expected manifest is retained rather than inferred from damaged output. `independent` is
the documented smoke-test example; `--synthetic` still requires a scenario. Copy mode has no scenario
or implicit session default.

Example (paths are placeholders, no source is opened by this design):

```json
{"schema":"phase-a-capture-request-v1","label":"stopped-160-copy","copiedAt":"2026-11-23T07:00:00Z","assertion":"writer-stopped-before-copy-and-copy-immutable-through-run","wholeSessionsTree":true}
```

```text
vp run census:journals -- --copy /operator/stopped-copy --provenance ./capture-request.json --session session-<id> --out .scratch/census-new-run
vp run census:journals -- --synthetic independent --seed 1 --encoding zstd --out .scratch/census-synthetic
```

Reuse [`inspect.ts`](../../packages/host-storage/src/inspect.ts) for read-only verdict/reference
semantics, [`session-journal.ts`](../../packages/host-storage/src/session-journal.ts) for parsing and
reference behavior, and the existing `MemoryReplayEngine` adapter without extending its obsolete
SQLite cache diagnostics. Whole-file inspection is preparation/reference work, never the measured
bounded lane. The current delete-reference implementation is a starting inventory, not a complete
oracle: it omits fork-parent edges. Never use normal storage open on source files; it can repair them.

Scan every potential writer before qualifying a v1 copy. An unreadable or unsupported foreign journal
makes completeness **inconclusive**, even if ordinary full open would skip it. Validate persisted
`StorageWrite` JSON explicitly: `parseJournalLine` checks the writes array but casts its elements.
Build a compact manifest of batch sequence, write ordinals, physical byte/frame spans, payload hashes,
creators, all writer lists and dependency edges. Release decoded payloads after indexing. Hashes
identify this immutable experiment, not an operational sidecar. Preserve whole atomic batches.

Inventory installed durable document kinds and their versions/scopes. The current host-wide
`scope: session` documents are `da.workspaceRegistry` v1, `da.schedule` v2 and `da.storage-recovery` v1;
Pi 1.6.0 has no built-in session-scoped documents. Recovery checkpoints, scheduler targets and registry
membership have application-level references distinct from structural Pi references. Report semantic
extractors explicitly; unknown document kinds block a claimed owner rewrite. Do not mine arbitrary
JSON for numbers and call that a complete reference graph. Include task-scoped code-mode documents
(`pi.codemode.run`, `pi.codemode.journal`, `da.codemode-results`, `da.codemode-result`), rewindable
`pi.codemode.store`, job-settlement notices, fork, subagent, cross-session delivery and scheduled creation.
A fork's parent edge differs from its owner edge: v1 routing prefers an existing owner for subagents;
an ownerless fork can route to the new child's journal.

#### Versioned semantic obligations and cold closure (C02)

An edge records `(source kind/version/field, target namespace/id, purpose, applicability)`; it is
not an undifferentiated link. **H** means the declared history query dereferences that fact;
**R** means an admitted/current runnable record needs it; **C** means it constrains exclusion from
the retained active set. **P** is historical attribution/provenance only. P does not seed activity.
Opaque JSON is preserved byte-for-JSON-value by raw parity, never mined for IDs. H raw DTO parity can
qualify even when unknown execution semantics make the R/C candidate inconclusive.

Namespaces are disjoint: **N** is a positive safe numeric Pi ID with a checked record type; **D** is
its canonical decimal string (`^[1-9][0-9]*$`, safe integer and round-trip identical); **U** is a public
session ID resolved through the qualified committed catalog, never parsed as a numeric conversation.
Workspace/recovery/runtime/schedule/job/call identifiers are separate namespaces. Missing/invalid
required referents fail the applicable qualification. Optional/initial-empty fields are absent only
in the exact cases below; they are not permission to skip a nonempty missing referent.

`Pi/` below means the installed `@earendil-works/pi-durable@1.6.0/dist/`, resolved via host-storage's
existing dependency. A stored document's version is `StoredDocument.version`/content version, not a
nonexistent `DocumentRecord.version`. Task versions are `TaskRecord.version`; entry kinds have no
SDK version field. Validate each listed payload's actual tagged shape; unknown versions/phases are
unsupported for the affected R/C purpose, without invoking Harness migrations. H preserves them
only when it does not interpret their semantics; unknown structural storage writes remain unsupported.

| Source / supported version and owner | Exact references and applicability |
| --- | --- |
| Structural records, `Pi/types.d.ts` | Use the eight-write table below, including parent/owner distinction, entry head/edit/task refs, waiting/wake refs, submission tagged refs and document lifecycles. These are prerequisites of replay, independent of semantic activity. Persisted entry head is N, never the draft-only string `self`. |
| `pi.generation` task v3, `Pi/harness/generation.{d.ts,js}` and `harness/types.d.ts:RunSummary` | `checkpoint.compacted?` → N task in prepare/request/retry/poll; request/poll `cutoff` and retry `poll?.cutoff` → N entry; tools `assistant` → entry, `tools[]` → tasks; finish `run.{first,answer,last}` → entries; drain/yield `answer` → entry, `tasks[]` → tasks; afterTools `assistant`, `tools[]`, `tasks[]`. Present `outcome.result.entryId` → entry. Live checkpoints constrain R/C; terminal result refs are P until an admitted reader requires them. `pending[]` in tools are call strings, not task IDs. Other task versions do not silently use the v3 extractor. |
| `pi.compaction` task v1, `Pi/harness/compaction.{d.ts,js}` and `harness/types.d.ts:CompactionResult` | select has no payload FK; summarize/retry `tail` and `firstKept` → N entries; present result `entryId?` → entry or `submissionId?` → submission (both absent for no-op). Apply live checkpoint R/C, retained receipt P/H as queried. A summary submission is not an entry ID. |
| `pi.tool` task v4, `Pi/harness/tool.{d.ts,js}` | model input `assistant` → N entry; nested input `parent` → N task. execute `wake` uses the structural WakeReason table; outcome model result `entryId` → entry, nested result has none. A documented pre-upgrade completing result lacking `kind` is a model receipt. `callId`, `parentCallId`, `key` are strings, not Pi IDs. Arguments and execute/parked `checkpoint` need a tool/phase-specific declaration if a retained live tool interprets them; absent that declaration, R/C is inconclusive, not inferred safe from kind v4. |
| Task wake/memos, `Pi/types.d.ts`, `Pi/signals.js` | For wake `reason=tasks`, `ended[]` → N tasks, including execute checkpoint wake. Memo `pi.signal.pi.submission-settled/<key>` holds `{version:1,value:<settled SubmissionRecord>}` using tagged submission refs, or `{expired:true}` with no value edge. Signal/memo keys and custom values are not numeric FKs. Unknown memo/signal/tool-checkpoint semantics required by retained work make R/C inconclusive. Completing is not terminal. |
| `pi.agent` / `pi.usage` docs v1, `Pi/harness/agent.js`, `usage.js` | Agent model provider/modelId are route-name strings, not Pi IDs; retain the actual root route when a schedule's new-session target needs it. Usage model/tool bucket keys and counters are not conversation/task refs. Unknown extension configuration required for admitted work needs a purpose-specific declaration; neither config nor usage alone seeds all sessions. |
| `pi.live` doc v3, `Pi/harness/live.{d.ts,js}` | Present run `taskId` → N task, `inputs[]` → submissions, `first?` → entry, `afterRun?.tasks?` → tasks, `yield?.answer` → entry and `yield?.tasks[]` → tasks. `tools[].taskId?`/`entry?`, nestedTools `parentTaskId`/`taskId`, compactions `taskId` are typed refs; absent not-yet-created members are allowed. Current run/control refs constrain R/C. `runFailure.{taskId,inputs[],first?}` and `compactionFailure.taskId` are retained P, not fresh activity seeds. No current-liveness inference from a copied run flag. |
| `pi.inbox` doc v1, `Pi/harness/inbox.{d.ts,js}` | `items[].id` → N submission, agreeing with the owning conversation and queued record. A write item's EntryDraft uses head/edit refs and named entry data rules; a steer/followUp item's optional entry has only kind/data. Nonempty queued items seed R/C; payload content is not a generic numeric graph. |
| `pi.tool.nested-call` doc family v1, `Pi/harness/tool.{d.ts,js}` | Scope names caller task. `taskId?` and `result?.taskId` → N child task; absent while not committed/settled is allowed as documented. Absent `kind` means legacy nested. Retained live caller R/C needs its family members/results; historical members do not seed activity. Details/structured output remain opaque unless the calling producer interprets a declared shape. |
| `pi.codemode.run`, `pi.codemode.journal`, `pi.codemode.store` docs v1, `Pi/codemode/codemode.{d.ts,js}` | Run/journal task scopes and same-parent nested-call family key `c<VM-call-id>` connect a live replay to child calls. Journal `entries[].id`, `issuedAfter`, `firstIssued` are VM ordinals/counts, not Pi IDs. `run.start.version=2` is module version, not doc version. Store `values`, global-call args/outcomes and snapshots are opaque JSON; no generic FKs. Unknown required live module/checkpoint semantics make R/C inconclusive; H preserves exact raw values. |
| `da.codemode-results`, `da.codemode-result` docs v1, `packages/host-tools/src/code-mode-results.ts` | Parent task scope is structural. Marker `active` and observation `args/output/details` have no declared Pi FK. `${api.callId}/c<id>` keys are call identities, not task IDs. Nested TaskRecord.owner supplies the parent; opaque result details cannot be mined into new edges. |
| `da.storage-recovery` doc v1, `packages/host-session/src/storage-recovery.ts` validator and `apps/backend/src/open/recovery.ts` | `active=null` is clean. Otherwise all preserving/stopping/notifying phases retain `affectedConversationIds[]` → D conversations, `taskIds[]` → D tasks, `queuedSubmissions[].id` → D submission and `.conversationId` → D conversation with matching type/kind. These are R/C obligations until barriers finish, including already-terminal referenced tasks. `active.id` and `fromGeneration` are recovery/runtime UUIDs, not session IDs. |
| `da.schedule` doc v2, `packages/host-schedule/src/store.ts`, `types.ts`, `apps/backend/src/open/schedule.ts` | `tasks[].target.sessionId` → U for session or reserved new_once; active AND paused targets are C seeds. Unreserved new_once/new require the referenced workspace row and the existing host-root route (`rootRoute`), not a fabricated future session or every workspace member. `deliveries[]`/`lastDelivery?` `.sessionId` → U, `.messageId` → D submission; ended receipts are P unless independently required. `tasks[].id`, `creations[].taskId` and delivery-entry taskId are schedule IDs, not Pi tasks. v1 is not silently migrated by A. |
| `da.workspaceRegistry` doc v1, `packages/host-workspace/src/registry-doc.ts` | `workspaces[id].sessionIds[]`, `archivedSessionIds[]`, `pinnedSessionIds[]` → U accounting/display refs. Validate against catalog/tombstone policy; membership/pin/archive alone never seeds C. `order`/`defaultWorkspaceId` are workspace IDs; the default may intentionally outlive its row. |
| `da.subagent` doc v1 / session header+catalog format 1, `packages/host-subagent/src/state.ts`, `packages/host-storage/src/session-journal.ts` | Nonempty descriptor/header `parentSession` → U; initial descriptor may be empty. Header `conversation` → D conversation and `id` → U. Provider spawn/fork metadata is P; actual Pi conversation owner/parent edges determine required H/R/C relationships. Parent activity never automatically seeds every descendant. |
| `da.fork` doc v1, `packages/host-session/src/fork.ts` | `sourceSessionId` → U, `sourceConversationId` → D conversation, `atEntryId` → D entry. Recorded provenance corroborates but does not replace the structural inherited parent cutoff. `inheritedEntries` is a count. |
| Agent/subagent notices, `packages/contracts/src/notices.ts`, `apps/backend/src/subagents.ts` | `da.agent-message`/`da.subagent-settled` `senderSessionId` → U P, including matching busy-delivery da.context source forms. Copied message content is by value, not automatic sender-history H or C. Unsupported notice shapes cannot supply a semantic claim. |
| Job records/notices, `packages/contracts/src/jobs.ts`, `apps/backend/src/job-lifecycle.ts`, `job-notices.ts` | Registered/settled owner is U attribution; jobId is a job-registry key, never a Pi task. Durable receipts/notices are P/H as displayed, not evidence that a process survives restart. No cold seed is invented from a historical job row. |
| Recovery draft entry, `packages/host-session/src/storage-recovery.ts` | `originalSubmissionId` → D submission, embedded `item.id` → N same submission; recoveryId is a recovery UUID. This is archived input/P, not an inbox item or automatic-resubmission seed. Preserve custom entry kind/data exactly. |
| Six B presentation docs v1, exact map under C03 | Message/turn keys → D opening entries; request keys `request:<entry>:<messageIndex>` use D entry plus zero-based message index; command/retry task/anchor refs are D. These are H inputs when declared; a stored running command/scheduled retry is not independent process activity. |
| `da.time-context` doc v1 / `da.goal` and verdicts, `packages/host-session/src/time-context.ts`, `packages/host-goal/src/provider.ts`, `state.ts` | time-context userEntryId is D entry or null, but `pending[].seq` is an admission requestId string, not Seq/submission ID. Goal verdict entryId is P; barrier jobIds are process-job IDs. Persisted active goal reopens disarmed and alone never seeds C. |

Required execution extractors apply to the **latest retained live record**; prior checkpoint values
and terminal receipts remain in replay/history, but do not resurrect activity. Optional task results
are interpreted when present even for failed/aborted outcomes. The supported set is closed by
kind/version/phase and, for opaque parked tools, producer shape. A new installed/captured kind or
version cannot be guessed compatible because the current SDK has a migration. A raw H result is
qualified only for its exact DTO; it is not a claim that all application semantics are understood.

For the conservative cold census, compute these sets at the latest capture cut:

1. Retain the three host-control document values, their required identity records and write/batch
   prerequisites. Seed every conversation/task with a task whose status is not `terminal`, including
   completing, sleeping, waiting and background work; seed every queued/placed submission and nonempty
   inbox. Done/unanswered submissions are settled. Also retain all active recovery referents until
   their barriers finish, regardless of whether individual rows are terminal.
2. Seed targets of every non-ended (active or paused) schedule. New/unreserved targets retain only the
   actual workspace/root-route dependencies described above. Apply catalog/tombstone validation;
   unresolved targets make the candidate inconclusive, not removable. Do not seed on registry
   membership/archive/pin, historical receipts, inactive descendants, process job notices or a disarmed goal.
3. Traverse only applicable R/C edges from retained records, plus structural parent/owner/wait/history
   prerequisites and all physical replay writer/co-batch dependencies. Repeat with visited sets to a
   fixed point. A terminal referenced task may need retention as a receipt without becoming runnable;
   follow its required receipt refs but do not execute or re-seed its former live checkpoint.
4. A non-tombstoned conversation is a qualified cold candidate only if every own task is terminal,
   every own submission is done/unanswered, no seed or incoming retained obligation reaches it, and
   all semantics needed for that exclusion and re-admission bound are supported. Unsupported required
   tool/memo/version semantics, active recovery ambiguity or closure exhaustion => the affected R/C
   result is inconclusive. Report named blockers, **no optimistic eligible-byte upper bound**.

This qualifies a persisted-dependency census, not safe production eviction or Pi lazy admission.
A separate runtime/cold-tier design must still prove actual loading/search/scheduling behavior.
A failed or inconclusive cold result cannot downgrade an independently qualified H result or be
replaced by the UI archived flag. Report H, R and C qualification separately for each candidate.

| Candidate measured in A | Experiment / limit |
| --- | --- |
| Host-document separation only | Counterfactual separation of writes for the three host-scoped document kinds; count residual cross-owner edges and indivisible mixed batches. Apply purpose-tagged recovery/schedule constraints, not a universal host-reference graph. No rewritten authoritative files. |
| Per-conversation ownership | Regroup manifest locations by semantic conversation; report dependency bytes, batch sharing and file counts without splitting atomic batches. |
| Family ownership | Apply delegated-owner grouping to the same manifest; compare parent-read amplification and forks crossing families. Do not seed every descendant just to read a parent. |
| Disposable transcript projection | Build scratch per-conversation, entry-range partitions from the qualified reference DTO. Read fixed tail/earlier pages without replay; include preparation, disk, catalog and invalidation proof obligations. Not a live projection. |
| Cold-archive tiering | Apply the qualified-only retained-set algorithm above, including nonterminal work and active/paused schedule targets. Unknown required semantics make this candidate inconclusive; no optimistic eligible-byte estimate. No file moves or actual runtime exclusions. |

The layout and archive census produces modeled bounds, not runtime RSS measurements. Measure actual
selective replay/projection processes separately. A modeled 10× saving may justify further measurement,
but cannot pass the measured prototype gate or establish lazy runtime compatibility.

A modeled candidate never receives measured eligibility. Every candidate result carries an
`advancement` field: `measured-prototype` only when the measured gate passes; `bounded-experiment`
only when a modeled candidate has qualified H, a produced `modeledBounds` record, and a passing
original-sequence subset smoke test; otherwise `none`. `bounded-experiment` is a recommendation for
a separately authorized source/runtime experiment, not permission to implement, a measured pass, a
claim about runtime RSS, or an exemption from the 10× measured gate.

### A — closure and completeness rules

The manifest covers all admitted complete batches through cut `seq`; original sequences stay ordered
and may be non-contiguous. Include every writer through that cut for each required entity, not just
its creator. Include prior incarnations at a required document address so retirement/recreation and
version history remain explainable. All references must exist by the end of the atomic batch.

| Persisted write | Required edges and guards |
| --- | --- |
| `conversation` | Unique immutable creation; `parent.conversationId` and visible `parent.at`, recursively respecting ancestor cutoffs; `owner.conversationId` and `owner.taskId`, with matching task ownership. Detect ancestry/ownership cycles. |
| `entry` | Unique ID; conversation; optional `byTaskId`, `head`, and each `edits[].target`. Validate head/edit visibility within inherited cutoffs; self-head is allowed. Preserve model/data JSON without inventing references. |
| `task` | Conversation, optional owner task, waiting `on[]`, and task-wake `ended[]`; complete predecessor/upsert chain through cut. Signal strings are not task IDs. Application input/checkpoint/result references require named semantic extractors. |
| `submission` | Conversation, optional notification task and status-dependent entry/answer references; complete replacement chain. `requestId` is a local deduplication key, not an FK. |
| `document.create` | Unique incarnation/address; conversation scope or task scope's owning task; session scope has no conversation. Base content version/value must be valid. Absent singleton key and empty family key differ. |
| `document.copy` | A transient pre-prepare input: Pi resolves it to create/base before persistence. Its presence in supported v1 is `CENSUS_PREPARED_COPY_UNSUPPORTED`, not a silently omitted dependency. |
| `document.change` | Creator/address plus all preceding mutations of that incarnation through cut, including base/version/delta chains. A later full base does not prove missing earlier history harmless. |
| `document.retire` | Creator, preceding lifecycle and address occupancy ordering; later recreation is a distinct incarnation. |

Validate positive safe IDs/sequences, write/scope/content discriminants, immutable IDs, legal
replacement order and known structural schemas. Preserve opaque permitted payload JSON. Unknown
persisted structural semantics produce unsupported/inconclusive results, not field omission.

**Selective batch closure:** seed selected conversation history, fork-prefix conversations/entries,
selected tasks/submissions and document addresses queried by the DTO. Resolve all writers and prior
lifecycles through the cut; enqueue their whole batches. Visit every co-write in each included batch,
enqueue its prerequisites and required writer chains, and repeat to a fixed point. Use visited sets
and limits; replay the resulting batches in original global order.

**Conservative journal closure:** seed journals containing direct target batches; include every batch
through cut in each chosen journal, then close prerequisites and all foreign writers of introduced
entities. Repeat journal expansion until stable. This deliberately over-approximates selective replay;
report the difference rather than substituting one algorithm for the other.

Before replay, compare included writer ordinals and prerequisite chains with the complete manifest.
After replay, compare all required entity inventories and the DTO. `MemoryStorage.prepareCommit`
accepts missing middle entry/task/submission/base-change writes; sequence gaps cannot detect that.
`visibleEntries` can throw a TypeError for a missing ancestor: validate ancestors before calling it.
`StageResult.refused` is `CENSUS_REPLAY_REFUSED` with file/sequence/cause and ends that candidate run;
never skip a batch or retry a larger closure silently. Unexpected apply failures invalidate the run.

### A — exact oracle and scratch projection

Use a script-local `HistoryDtoV1`, with Pi record types inferred from the existing exported `ReadPort`:

```ts
type HistoryDtoV1 = {
  schema: 'phase-a-history-v1';
  cut: number;
  conversation: ConversationRecord;
  ancestors: readonly { conversation: ConversationRecord; maxEntryId: number }[];
  entries: readonly { entry: EntryRecord; commitSeq: number }[];
  latestHeadMarker: (EntryRecord & { head: number }) | null;
  tasks: readonly TaskRecord[];
  submissions: readonly SubmissionRecord[];
  documents: readonly { scope: DocumentScope; point: 'current' | number;
    items: readonly StoredDocument[] }[];
};
```

For replay qualification, query the full-reference and candidate `ReadPort` identically: root-to-selected ancestry with cumulative
fork caps; all visible selected entries ascending, including compaction-shadowed entries; their commit
sequences; latest head; selected-conversation tasks/submissions ascending; and current documents for
selected conversation and its tasks. Explicit rewindable historical document queries come from the
fixture manifest. Sort document scopes/points/addresses deterministically; retain complete raw records,
array order and absent-vs-null distinctions. Session-scoped docs get a separate census/reference check,
not invented conversation ownership. Compare deep JSON, not just presented text or a hash of IDs.

`ReadPort.document()` does not run `defineDoc` migration hooks. Raw `da.title` v1 stays v1. Pi's
`deriveContext` is unexported; no copying internal context logic, Harness construction, or
`Harness.snapshot()` equivalence is part of A. A full raw-history match does not certify live status,
context pressure, migrated title or full SessionView. B has separate presentation and wire tests.

#### Equivalent read output and projection (C05)

The common measured read query is **the whole declared snapshot**, not a cheap tail page:

```ts
type HistoryReadSnapshotV1 = {
  readonly schema: 'phase-a-read-snapshot-v1';
  readonly captureSha256: string; readonly querySha256: string; readonly cutSeq: number;
  readonly sessionId: string;
  readonly conversation: HistoryDtoV1['conversation'];
  readonly ancestors: HistoryDtoV1['ancestors'];
  readonly entries: HistoryDtoV1['entries'];
  readonly facts: CommittedHistoryFacts;
};
```

`facts` uses the six exact durable inputs and strict normalization defined under C03 below; there is
no runtime view, title migration, fake epoch or Harness. Preparation may reuse the existing pure
`commandRowsOf`/presenter types by source-barrel import, but A does not implement or modify the B fold.
The offline capture/cut tags qualify THIS experiment, not a production HistoryBinding. Arrays, raw
entry content/IDs/commit sequences, fork caps, absent-vs-null facts and all six normalized auxiliary
inputs must equal the qualified full reference. Missing/unsupported required facts refuse/inconclude,
not silently shrink this query. Arbitrary extra Pi task/document state is not projection output.

Two separate obligations prevent an unfair comparison:

1. Replay lanes prove full HistoryDtoV1 parity AND shared snapshot equality in isolated correctness
   runs, keyed by code/capture/query/lane digests. Projection proves the shared snapshot, not a fake
   ReadPort implementation or unrelated task-state parity. Both require the complete source census.
2. Fresh measured children materialize this SAME complete snapshot and hash its canonical JSON;
   every attempt's hash must equal the reference. Baseline/full replay, journal closure, batch closure
   and projection all finish the same requested output. Correctness runs do not donate replay state,
   payloads or reference memory to measured children. No missing projection fact is read from the
   reference, original journals or another warmed process during its measured lane.

Use the disposable `phase-a-projection-v1` layout under the exclusive output root:
`projection/<encodeSegment(sessionId)>/manifest.json`, `identity.json`, `facts.json`, and
`entries/00000000.json`, `00000001.json`, etc. Names use eight decimal digits; more than 100 million
partitions refuses the count limit. Each entry file is a canonical JSON array of up to 256 consecutive
`{entry,commitSeq}` records; all entries are retained, not only visible UI rows. Projection artifacts
use canonical JSON followed by one LF; semantic snapshot fingerprints omit that file terminator. `identity.json` holds
conversation/ancestor facts; `facts.json` holds the full normalized six-kind facts object. The strict
manifest has schema, capture/query digests, cutSeq, sessionId, total entry count and ordered
`{path,bytes,sha256,firstIndex,count}` partition descriptors plus `{path,bytes,sha256}` descriptors for
identity/facts. Paths are confined relative segments; ranges are contiguous and counts exact. Hash
and validate every artifact before claiming a successful read; missing/extra/changed required parts
fail the candidate. This is scratch evidence, never a live materialization or new source authority.

The measured snapshot opening reads ALL its entry partitions plus identity/facts and manifest; it
cannot win by returning a page while the replay lane builds the whole history. Manifest-only locators
are catalog I/O; identity/facts/entry payloads are body I/O even if placed in a file called an index.
A file mixing locators and returned facts is wholly charged as body. The manifest grows with partition
count and is bounded only by the explicit catalog limit below; do not claim constant catalog cost.
Diagnostic 256-entry page reads occur after/separately from the common opening and do not determine
the 10× gate. Charge full projection preparation, disk size, indexing and any repeat reads separately.

Layout/cold-set models retain purpose-specific qualification and cost bounds, but have no measured
RSS ratios and cannot pass a measured prototype gate. A snapshot win is not proof of runnable Pi
admission, B's rendered presentation time or production cut completeness.

### B — source port and independent readiness

Storage owns parsing, source proof, identity/tombstones and read leases. The backend owns process
lifetime and live admission. `host-session-view` owns pure committed presentation. Gateway adapts a
host-only history port; the browser receives no Pi types or paths. B introduces a separate read-only
`SessionHistory` Chord capability on the same connection, not a half-ready Session remote.

A future source must prove global committed creation/lineage/deletions, all contributing writes and
publication boundaries, bounded source validation and safe leases under every supported append,
delete, repair, migration and offline operation. The source design must specify mutation fencing and
crash behavior. Headers, mtimes, clean markers and selected-file hashes cannot prove no foreign writer
exists in v1. No source is implemented or implicitly selected by this record: the default v1 result is
`HISTORY_COMPLETENESS_UNPROVEN`, then the existing full-runtime path. No corpus hash is added at boot.

The backend's `HistorySource` port is `open(sessionId, signal) -> opened(lease) | fallback | unavailable`.
A lease has immutable `HistoryBinding`, `page(cursor, signal)`, `watchRevoked(listener)` returning a
disposer, and idempotent async `close()`. Source/controller shutdown seals acquisition and joins every
lease/read. The source epoch is independent of runtime generation and format generation. No readable
page is published until the source has reconstructed and validated the **whole selected snapshot**
and all declared durable inputs under the lease bounds; a valid tail alone cannot bypass that check.

```ts
type HistoryBinding = {
  readonly sessionId: string; readonly sourceEpoch: string; readonly cutId: string;
};
type CommittedHistoryFacts = {
  readonly messageTimes?: Readonly<Record<string, number>>;
  readonly turnTimes?: Readonly<Record<string, { openedAt: number; closedAt: number }>>;
  readonly requestTimings?: Readonly<Record<string, RequestTimingFacts>>;
  readonly requestOptions?: Readonly<Record<string, RequestOptionsFacts>>;
  readonly commands?: readonly CommandRowView[];
  readonly requestRetries?: readonly Omit<RequestRetryFacts, 'taskId'>[];
};
type CommittedHistorySnapshot = {
  readonly schemaVersion: 1; readonly binding: HistoryBinding;
  readonly entries: readonly PresenterEntry[]; // whole visible lineage through the cut
  readonly facts: CommittedHistoryFacts;
};
type HistorySourcePage = {
  readonly kind: 'page'; readonly binding: HistoryBinding;
  readonly snapshot: CommittedHistorySnapshot;
  readonly fromEntryId?: string; readonly nextCursor?: string;
};
```

These are host-only structural types in `host-session-view`/the backend adapter; `PresenterEntry`
is the existing Pi-free entry/message shape, not a Pi type on the wire. Task/storage records are
adapted only at the host boundary. `lease.page(cursor, signal)` returns
`Promise<HistorySourcePage | HistoryFallback | HistoryUnavailable | HistoryRevoked>` using the
outcome table below; errors do not return a partial snapshot. `undefined` cursor requests the initial
tail. Each successful page shares the same immutable lease-owned snapshot/binding by reference;
`fromEntryId` selects the cumulative displayed window, not a different source cut or entry slice.
This sharing is in-process only; the wire receives the window DTO, never the whole snapshot.

`foldCommittedHistory(snapshot)` returns an opaque immutable `FoldedCommittedHistory` containing the
whole-sequence semantic fold (turns, requests, timings, commands and retries) and no eager historical
prompt-inspection copies. The backend coordinator constructs it **once per lease/binding**, single-
flight even if page requests overlap. `windowCommittedHistory(folded, fromEntryId)` selects the
presentation window and materializes prompt snapshots only for requests that window keeps, matching
the existing presenter's window-aware behavior. An explicit earlier-page request may perform a bounded
re-fold of the prompt projection for that window; it is charged and counted, and it does not change
the frozen semantic snapshot or introduce a prefix-summary subsystem. A changed cut requires a
different lease/fold. Retention accounting includes raw entries, all auxiliary maps, the semantic
fold, prompt snapshots retained for the current window and the serialized current page; unrequested
historical prompt epochs are not retained. Limits remain typed refusal/fallback, never a smaller fact
set.

Add `opening {generation}` to `HostHealthView`; retain all existing ready/unavailable/recovering/closing
members and exhaustive handling. Read readiness does not change health to ready or authorize runtime
calls. `RuntimeController` owns the tracked first-open candidate as well as recovery candidates:

1. Validate normal configuration, prepare and claim canonical directory once. A reclaimed dead owner
   immediately yields the existing unclean-shutdown quarantine, without normal open or read admission.
2. Construct process controller (`opening` on clean claim) and history coordinator; bind the existing
   localhost gateway before awaiting full host generation open. No replacement server or second claim.
3. Begin tracked async full-open and source-open work. Only the matching, still-opening generation
   can publish ready. Source work never calls storage normal open, Harness, initializers, Git refresh,
   scheduling or providers. Absent source does not fail otherwise-valid full runtime open.
4. Bind/open failure or shutdown seals both lanes, fences publications and joins late candidates,
   leases and gateway attachments before closing resources/releasing claim. A late successful candidate
   is closed, never adopted. Existing teardown failure/unclean-marker policy remains authoritative.
5. CLI `--prompt` awaits the initial runtime disposition, not history readiness; preserve one-shot
   admission/failure semantics. Never queue or retry a prompt because a read became possible.

### B — wire, presentation and outcomes

#### Closed optional-history wire (C08)

Declare this remote in `packages/contracts/src/wire/index.ts` using the existing closed `method`
wrapper and CHORD_HOST_ADDRESS; structural types/schemas and decoding guards live in
`session-history.ts`. Acquisition identity is required because Chord remote identities are shared
by type+params+principal, not physical socket; id-only objects would share cuts/windows across tabs.

```ts
const SessionHistory = remote('durable-agents.session-history', {
  version: 1,
  params: { id: str(), acquisitionId: str() },
  hostAddress: () => CHORD_HOST_ADDRESS,
  variants: { local: {
    state: { status: jsonSchema(SessionHistoryStateSchema) },
    methods: {
      acquire: method(Type.Object({}), SessionHistoryAcquireResultSchema),
      page: method(SessionHistoryPageRequestSchema, SessionHistoryPageResultSchema),
    },
  } },
});
type HistoryPageValue = { readonly history: CommittedHistoryView; readonly nextCursor?: string };
type HistoryPage = { readonly kind: 'page'; readonly binding: HistoryBinding } & HistoryPageValue;
type HistoryFallback = { readonly kind: 'fallback'; readonly code:
  'HISTORY_SOURCE_UNAVAILABLE' | 'HISTORY_SOURCE_UNSUPPORTED' |
  'HISTORY_COMPLETENESS_UNPROVEN' | 'HISTORY_LIMIT_EXCEEDED' };
type HistoryFailure = { readonly sessionId: string; readonly diagnostic: string;
  readonly code: 'HISTORY_SOURCE_MISSING' | 'HISTORY_SOURCE_CORRUPT' |
    'HISTORY_SOURCE_UNSUPPORTED' | 'HISTORY_DELETED' |
    'HISTORY_AUTHORITY_UNAVAILABLE' | 'HISTORY_QUARANTINED' } &
  ({ readonly file: string; readonly field?: never } |
   { readonly field: string; readonly file?: never });
type HistoryUnavailable = { readonly kind: 'unavailable'; readonly failure: HistoryFailure };
type HistoryRevoked = { readonly kind: 'revoked'; readonly binding: HistoryBinding;
  readonly code: 'HISTORY_CUT_REVOKED'; readonly reason:
    'idle-expired' | 'source-changed' | 'authority-lost' | 'quarantined' |
    'limit-exceeded' | 'shutdown' };
type HistoryInvalid = { readonly kind: 'invalid'; readonly code: 'HISTORY_CURSOR_INVALID';
  readonly field: 'binding' | 'cursor'; readonly diagnostic: string };
type SessionHistoryState = { readonly kind: 'idle' } | { readonly kind: 'loading' } |
  { readonly kind: 'readable'; readonly binding: HistoryBinding; readonly page: HistoryPageValue } |
  HistoryFallback | HistoryUnavailable | HistoryRevoked | { readonly kind: 'closed' };
type SessionHistoryPageRequest = { readonly binding: HistoryBinding; readonly cursor?: string };
type SessionHistoryAcquireResult = HistoryPage | HistoryFallback | HistoryUnavailable | HistoryRevoked;
type SessionHistoryPageResult = SessionHistoryAcquireResult | HistoryInvalid;
```

All wrappers are TypeBox Type.Object with additionalProperties=false; unions use exact literal kind/
code tags. Params remain flat strings per Chord but gateway validates id by the public-ID rule and
acquisitionId by the existing UUID schema before source work. HistoryBinding/receipt share their
schemas and C03 leaf schemas remain the one owner for transcript facts. Diagnostics/file/field/cursor
bounds are the security rules below; empty cursor is invalid, not an omitted initial request.
Export isSessionHistoryState, isSessionHistoryAcquireResult and isSessionHistoryPageResult guards
from contracts, using its existing `typebox/value` Value.Check plus cross-field predicates (session,
binding, receipt and in-range promptVersion). Client state payloads are a real wire boundary: Chord
does NOT validate them against state schemas. No new validator/runtime dependency is introduced.

A fresh LocalLink acquisition creates a NEW UUID acquisitionId and an idle remote object with no
source lease. Explicit acquire({}) runs in a Chord root call, captures method ctx.incarnation and
admits the slot before source work; native self.open has plain Context and must not be treated as
having a caller incarnation. The stamped incarnation plus session ID owns resource accounting, not
a new user/tenant identity. Same-object owner acquire is single-flight, never a second source open;
its first request/context owns cancellation. A different caller incarnation cannot acquire/page that
object's lease (scoped Chord forbidden, handled only in the history lane). Normal clients never
reuse another acquisition UUID. Global limits remain effective regardless of UUID churn.

State transitions are idle→loading→readable|fallback|unavailable; readable pages stay at the same
binding or transition to revoked/closed. Fallback/unavailable/revoked are terminal for THAT object:
no source polling or internal retry. acquire cancellation closes/drains its object; shutdown closes.
History uses linger:0 and explicit timer/authority teardown, not the runtime Session grace period.
acquire returns the initial tail page only after the full bounded snapshot/fold is ready. page without
a cursor returns the CURRENT cumulative window at that lease cut (initially the tail), never a new
cut or silent reset. Earlier cursors name bounded cumulative turn windows in the server lookup; a
repeated already-satisfied cursor causes no additional window growth/read. Malformed/wrong-binding
cursors return HistoryInvalid without poisoning another acquisition. Terminal calls return their
terminal result, not a successful empty page. Closing/cancellation may abort a root call; it is not a
fabricated domain success. History grants no submit/ack/recover/task/runtime-continue method.

#### Optional capability failure boundary (C08)

Acquire the History hold separately from mandatory runtime handles on the SAME browser host/link:
`host.get(SessionHistory, params, withAbortSignal(signal,BACKGROUND_CONTEXT), {readyTimeout:15000})`.
Use a new root call/context for acquire/page, forwarding the same route lifetime signal. This finite
optional grant deadline never blocks health readiness; source work has its separate 120 s deadline.
On route/socket retirement abort the wait, stop watch and release the reference, including a late
grant that lost its ticket. There is no alternate version, socket, ref.retry or automatic RPC replay.

Pinned Chord ordinary missing-type `unavailable` and remote version/fingerprint `contract_mismatch`
are per-hold refusals. Catch them outside connect.ts core fail/notifyLost/terminalConnectionFailure:
missing type→history fallback SOURCE_UNAVAILABLE; mismatch/invalid History state-schema→history
fallback SOURCE_UNSUPPORTED with manual-refresh guidance. Release only History resources. Validate
both state and method payloads with the contracts guards before publishing. A scoped forbidden is a
named HISTORY_AUTHORITY_UNAVAILABLE read failure, not an invented successful fallback; own cancellation
is silently fenced, unexpected loss remains named unavailable/revoked. No permission failure may
conceal a corrupt authoritative source.

This isolation applies only while the core link/protocol is usable. Actual malformed Chord wire/hello
or protocol errors can close the entire link; do not claim a local catch reverses that. Core health/
runtime contract mismatch retains the existing terminal/manual-refresh behavior. In particular adding
opening changes the closed health contract; arbitrary old browser builds remain unsupported. Optional
history compatibility is not multi-version core negotiation.

#### Complete committed presentation contract (C03)

The wire `CommittedHistoryView` is exactly the following closed object; the binding and nextCursor
remain siblings in the page result, not independent identity copies inside rows:

```ts
type CommittedCompactionRequestView = Omit<CompactionRequestView, 'blocking' | 'retry'>;
type CommittedRetryView = Omit<RequestRetryView, 'state'> & {
  readonly state: 'scheduled' | 'started';
};
type CommittedHistoryView = {
  readonly schemaVersion: 1; readonly presentation: 'committed';
  readonly sessionId: string;
  readonly committedThroughEntryId: string | null;
  readonly entries: readonly TranscriptEntry[];
  readonly turns?: readonly TurnView[];
  readonly requests?: readonly RequestView[];
  readonly promptSnapshots?: readonly PromptInspectionView[];
  readonly commands?: readonly CommandRowView[];
  readonly compactionRequests?: readonly CommittedCompactionRequestView[];
  readonly requestRetries?: readonly CommittedRetryView[];
  readonly omittedTurns?: number; readonly hasMoreEarlier?: true;
};
```

`committedThroughEntryId` is the normalized last **raw** snapshot entry ID (null only for an empty
raw transcript), not the last displayed row: a tool-result entry may merge into its call, while
document-only commits still matter to cutId. `history.sessionId` must equal its page binding's public
session ID. IDs/order are preserved, never regenerated from page position. Reuse existing transcript,
turn, request, prompt, command and compaction leaf types/schemas, with the two explicit committed
narrowings above; do not add a nonexistent `compactions` field or require an invented `blocking=false`.
Extract shared leaf schemas/types into `packages/contracts/src/session/history-facts.ts`, re-export
existing public names from `session/index.ts`, and import that leaf from `session-history.ts`.
`session/index.ts` can then import coverage schema from `session-history.ts` without a cycle.

The source must provide the following complete auxiliary inventory at the same cut. Every listed
kind is conversation-scoped, latest history, fork-current, version 1; family membership/retirement and
any inherited fork initialization must be resolved from the committed source, not the runtime cache.
An authoritative absent singleton/empty family maps to absent facts. Missing proof/decoder is NOT
proof of absence. Validate the stored version/shape/referents before invoking tolerant pure mappers;
unsupported or malformed required input refuses, rather than dropping members or running migration.

| Exact durable kind / owner | Source value → pure presentation input |
| --- | --- |
| `da.message-times`, `packages/host-session/src/message-times.ts` | `received[entryId]` → messageTimes; keys are committed opening entry IDs, values epoch ms. |
| `da.turn-times`, `packages/host-session/src/turn-times.ts` | `brackets[openingEntryId].{openedAt,closedAt}` → turnTimes. Missing bracket means no clock/duration, not a current run clock. |
| `da.request-timings`, `packages/host-session/src/request-timings.ts` | `requests[sessionRequestKey(entryId,messageIndex)]` → `{startedAt,firstChunkAt?,settledAt}`. Preserve valid zero/absent values. |
| `da.request-options`, `packages/host-session/src/request-timings.ts` | Matching requests key → `{maxTokens}`. Missing record means absent option, not a default invented by this reader. |
| `da.command` family, `packages/host-session/src/commands.ts` | Validate every alive stored member; use pure `commandRowsOf` in host-session-view for commands, ordered as that mapper specifies. Validate taskId/anchor refs before removing host plumbing. Never call `readCommandRows`, which can reconcile/write. Writer retention cap 50 does not license skipping extant members. |
| `da.request-retry` family, `packages/host-session/src/request-retries.ts` | Validate every alive `retry:<taskId>:<attempt>` member and copy recorded fields ordered by scheduledAt then id. Validate then omit taskId; preserve scheduled/started. Writer cap 20 does not license dropping extant members. Never infer cancellation from missing pi.live. |

The fold shares the existing committed shadow/entry/skill/tool/turn/request logic, **not**
`Pick<presentSessionView(fakeIdleView)>`. Extract committed stages so the live presenter composes
runtime overlays after them; history never supplies a fake live document or calls context/Harness.
Normative projection rules:

- Fold all visible inherited entries and compaction-shadowed history before selecting a window.
  Tool call/result pairs, skill look-ahead, sourced notices and goal-round turn boundaries use the
  whole committed sequence, including a pair straddling a future window boundary.
- Keep stable full-log request/turn IDs and indices. Turn clocks come only from recorded brackets;
  no runOpenedAt, current wall clock or inferred end time. Delivered-file facts come from successful
  committed present-result entries, not the latest da.presented document.
- Process every committed prompt epoch to advance prompt state, but materialize/copy inspection
  snapshots only for requests the retained window keeps, mirroring the existing presenter. Window
  requests by visible entry ID, collect only their referenced prompt snapshots, and remap promptVersion
  into that SAME page's compact snapshot array. An earlier page may re-fold prompt state in a bounded
  pass; never retain unrequested historical epochs. Every present promptVersion is an in-range safe
  integer; omission never leaves a dangling index.
- `omittedTurns` is the count preceding the displayed window; retain original TurnView.index and map
  the UI's local turnOffset from it. Initial and earlier windows use existing tailPageStartId /
  earlierPageStartId turn alignment (HISTORY_PAGE_TURNS=2, HISTORY_TURN_LIMIT=100), not A's 256-entry
  scratch partitions. Never split a turn merely to satisfy the page byte/entry ceiling: fall back.
- Derive compactionRequests only from committed compaction entries and durable command attempts.
  Preserve recorded summary/reason/status/anchors; no live compactions/failure overlay, blocking,
  backoff, observed compaction start or fabricated completion timestamp. Window checkpoint attempts
  by visible checkpointEntryId; retain applicable unanchored durable attempts as the current fold does.
- Window retries by absent anchor or visible anchor, preserving their recorded state; no invocation
  of the current live-state cancellation overlay. Commands retain all extant declared members.
- At the 100-turn policy cap preserve current browsing behavior. `hasMoreEarlier` is absent there,
  but `omittedTurns>0` must render an explicit window-limit indication, not 'beginning of history'.
  Absence with no omitted turns means actual start. Expired-lease continuation follows C12 below.

Absent live status, queue, approval/question, model catalog, context pressure, jobs or Git is not
fabricated idle state. Some excluded fields are durable but intentionally outside THIS transcript
contract: title, todos, latest presented state, session status, permission, plan-mode/goal/review,
working directory, agent settings and usage ledger. Adding any requires expanding the source map,
DTO and oracle together; do not borrow it from a live cache or silently invoke its migration.

A committed tool/command with no recorded result and a scheduled retry are **static facts at the cut**,
not proof of running, stopped, success or cancellation. Thread an explicit committed/live presentation
discriminator through the pane and status renderers; committed mode uses recorded/unresolved labels,
no spinner/elapsed clock and no runtime action. The pane prop type is a discriminated union: committed
mode carries only this history DTO, live mode carries the live facts. Do not coerce history into
SessionView or fill required live running/model/usage defaults to satisfy current ChatPanel types.
B's correctness oracle is the full declared committed fold followed by the same window selection,
not full live SessionView or the larger Phase A raw DTO.

| Condition | Required result |
| --- | --- |
| No supported production source / absent rebuildable projection / unproven legacy completeness | `fallback`: `HISTORY_SOURCE_UNAVAILABLE`, `HISTORY_SOURCE_UNSUPPORTED` or `HISTORY_COMPLETENESS_UNPROVEN`; wait for existing runtime, no source-corruption claim. |
| Selected required source missing/corrupt/unsupported | `unavailable`: `HISTORY_SOURCE_MISSING`, `HISTORY_SOURCE_CORRUPT` or `HISTORY_SOURCE_UNSUPPORTED`, naming session and bounded source diagnostic. Never show partial/empty success. |
| Proven tombstone | `unavailable: HISTORY_DELETED`; do not serve surviving old files. |
| Global identity/tombstone/publication authority invalid or claim lost | `unavailable: HISTORY_AUTHORITY_UNAVAILABLE` for the entire history lane; runtime retains its own admission rules. |
| Limits exceeded | `fallback: HISTORY_LIMIT_EXCEEDED` before success; if a lease already exists, revoke it and retain only visibly stale rendered content. Never truncate history as success. |
| Binding/cursor mismatch, expired or revoked cut | `HISTORY_CURSOR_INVALID` or `HISTORY_CUT_REVOKED`; discard late response and require a new verified acquisition. |
| Unclean shutdown, active checkpoint, recovery start or fatal trust loss | `unavailable: HISTORY_QUARANTINED`; revoke/drain reads. This record grants no quarantine-read exception. |

Session IDs are resolved by storage, never interpreted as paths. Validate wire IDs/cursors and enforce
existing diagnostic redaction: at most 400 diagnostic characters, 4,096 path characters and 128 field
characters, with controls removed; wire diagnostics contain no record content or credentials. Cursor
is an opaque process-issued lookup token, at most 256 characters, bound to session/source epoch/cut,
entry boundary and schema. Tampering, reuse for another session or old process refuses. Expiry revokes
server state, not just the client token. Match host/web builds; mixed-version capability/schema failure
uses explicit fallback/manual refresh, not optimistic parsing or automatic RPC replay.

### B — paging, revocation, quarantine and live handoff

The C13 coordinator limits apply: two global pending/active slots, one per admitted client-incarnation /
session, bounded retained bytes and independent page byte/entry caps. A successful page refreshes the
30 s idle clock; merely rendering a browser view does not. Exceeding bounds refuses/falls back, not
partial success. Source decode is bounded before allocation. The existing 100-turn policy remains,
with its explicit window-limit indication; no sliding-window feature is added. Large selected
histories may fall back even though wire output is paged.

#### Expiry and one user-triggered reacquisition (C12)

On idle expiry synchronously fence publication, publish revoked(idle-expired), cancel/join owned work,
close the source lease and release raw snapshot/facts/fold/current page/cursor map/timer and quota.
Only small revocation metadata remains on the old object. The browser stops its watch/releases the
handle, keeps the last bounded rendered DTO explicitly stale/read-only, and never sends its expired
cursor again. Authority/quarantine revocation follows its stricter unavailable policy, not automatic
resume merely because time elapsed.

The NEXT explicit user request for earlier/history reading performs ONE fresh acquisition: a new
acquisition UUID, bounded get on the current LocalLink, then acquire({}) in one root call. No timer
reacquires, no heartbeat prolongs residency and no failed/ambiguous page RPC is automatically replayed.
A page that discovers expiry becomes stale; a later user action may start the fresh acquisition.
Reserve/wait for a previously sealed same-owner slot to finish its tracked drain within the request
deadline; never overlap or evict a still-active different window to satisfy the quota.

Conservative continuation needs no resume selector or repeated page reconstruction: the fresh
initial page may replace/re-enable the stale screen only if its verified binding has the SAME
session/sourceEpoch/cutId, committedThroughEntryId matches, and it ALREADY covers the entire previous
loaded cumulative window with identical ordered rows, declared page facts, turn indices/offset and
scroll anchor. Then atomically replace the historical source, preserve anchor and use ONLY the new
lease's cursor for the user's requested next page. No old cursor is reused even when the cut matches.
If the fresh page is only a tail while the old screen included earlier pages, the cut differs or any
proof is absent, retain stale content and offer explicit **Reload history** (accept new tail/reset)
or current **Go live**. Do not fetch successive pages automatically to fake continuity. A fresh
source refusal remains named fallback/unavailable. If the fresh lease cannot be adopted, release it
rather than retain an invisible second snapshot. Another failed attempt requires another user action.

Connection/route/generation changes fence late grant/acquire/page results. Successful history
reacquisition does not acknowledge or enable runtime actions. Live adoption still needs C04 proof
or the explicit Go live transition; lease expiry alone never grants that permission.

Before deletion, authority-changing repair, recovery mutation, source replacement or claim release:
seal acquisition, synchronously fence further frames, signal revocation, cancel and join outstanding
reads, release leases, then allow mutation. Recheck binding after every awaited page operation.
Route replacement, socket close and cancellation dispose acquisition/feed/timer/lease; tests observe
removal. No runtime Session grace period retains a history replay accidentally. All invalidation
hooks must be supplied by the separate source design before B can ship.

#### Live receipt and adoption predicate (C04)

The current live transport carries **SessionView directly**, not an envelope. Add optional
`SessionView.historyCoverage` with the following closed shared schema in `session-history.ts`,
include it in both SessionViewSchema alternatives via the base, and explicitly copy it in gateway
`copyView`. Backend feed/presentation and client callbacks retain SessionView as their frame type.
No capability, dependency or alternative transport is introduced by this optional fact.

```ts
type HistoryCoverageReceipt = {
  readonly schemaVersion: 1; readonly sessionId: string;
  readonly runtimeGeneration: string; readonly sourceEpoch: string; readonly cutId: string;
  readonly coveredThroughEntryId: string | null;
  readonly firstLoadedEntryId: string | null;
};
// SessionView: readonly historyCoverage?: HistoryCoverageReceipt
```

`sessionId` is a nonempty printable public identifier (max 4,096 characters), runtimeGeneration and
sourceEpoch use the existing UUID schema, cutId is an opaque printable 1..256-character identifier,
and non-null entry IDs are opaque printable 1..256-character strings. Do not order IDs or cuts
numerically/lexically. `HistoryBinding` uses the same session/epoch/cut schemas. Receipt semantics
are stronger than these structural schemas: an admitted source must attest that the coherent live
committed input includes **all selected history and all six declared auxiliary inputs at that exact
history cut**, even if the runtime is now beyond it. It is not a hash/max-ID claim about the displayed
page. `coveredThroughEntryId` must equal the raw boundary of the historical snapshot; firstLoadedEntryId
must equal the candidate's actual first nonpartial projected entry, or null if none.

Production attestation remains part of the separately approved source design. Existing independent
live transcript/document reads do not establish this cut. Without a source attester, live frames carry
no receipt; production v1 therefore cannot claim automatic continuity. Inject attestation only through
the backend source coordinator into presentation/feed, with explicit test fixtures; never construct
one in the browser, copy it from a stale frame, or synthesize it from a ready health event.

Automatic adoption is permitted only when ALL of these conditions hold:

1. Route-visit/session, connection identity, subscription ticket and runtime generation are current;
   runtime is ready; the candidate belongs to that exact current subscription.
2. The displayed history lease is unrevoked, no earlier-page operation is pending, and receipt,
   candidate, page and binding agree on session. Receipt runtimeGeneration equals the candidate and
   current health generation; sourceEpoch/cutId equal the history binding exactly.
3. Receipt coveredThroughEntryId equals history.committedThroughEntryId and its firstLoadedEntryId
   equals the actual first nonpartial candidate row. All currently loaded historical projected row
   IDs occur as an ordered contiguous subsequence of committed candidate rows (ignore partial rows),
   loaded turn indices/offsets agree, and the current entry scroll anchor exists in the candidate.
   Empty history uses null raw boundary and no entry anchor, but still requires exact cut proof.

On success, fence history/page callbacks, capture the entry/pixel anchor, atomically replace the
visible source **once**, dispose the history lease and restore anchor/scroll without remounting the
pane or appending two tails. New live facts may supersede older facts; row identity/order continuity
is proven, not frozen rendering of the old cut. Missing/mismatched proof or anchor keeps read-only
history visible with handoff pending. **Go live** explicitly waives continuity only for the current
candidate, fences old callbacks, resets the window/scroll and adopts; it does not recover, retry or
submit. If no history was ever successfully displayed (fallback path), the current first live frame
may be adopted normally without claiming historical handoff.

Keep global recovery admission and `requiredSessions`/`flushRequiredSessions` unchanged, including
preservation/checkpoint barriers before stopping tasks. Reading does not acknowledge a run, repair
status, refresh observations, submit work or trigger a recovery notice. Saved Running state cannot
assert a live process. Unclean or active-recovery reads are blocked even if files remain readable.
Queued inputs preserved as drafts require explicit resubmission after recovery.

### B — client navigation and measurement

`client-connection` acquires history independently of ready runtime handles. App hook state is
`loading | history | live | stale | unavailable | fallback`, never EMPTY_SESSION_VIEW as success.
Fence callbacks by connection, route/request identity, source epoch and cut. Split acquisition from
adoption and effects as follows; the route calls all three hooks unconditionally in this order:

```ts
const candidate = useSessionView({ sessionId, link, generation,
  subscribeEnabled: runtimeReady });
const source = useSessionHistory({ sessionId, link, generation, runtimeReady, candidate });
const effects = useSessionLiveEffects({ adoption: source.liveAdoption,
  callSession, setSendError });
```

`useSessionView` becomes candidate acquisition only: return `null` or
`{sessionId,generation,connection,subscriptionTicket,view}`. It owns the sole live subscription and
its disposer, with no acknowledgement, pending-send reconciliation, draft retirement or UI action.
A candidate is allowed as soon as runtime is ready, even while history owns the screen. Its arrival
never by itself grants user-mutation permission. This is the existing **already-admitted live feed**,
whose normal observation/repair work is charged to the live lane; C04 does not turn that feed into a
side-effect-free read. The separate history capability still never opens that path or activates Pi,
and no live candidate is acquired before runtime readiness.

`useSessionHistory` owns the route-visit identity, history acquisition/binding/pages/revocation,
current candidate, adoption predicate above, anchor transfer and explicit Go live. It returns the
visible discriminated source plus `liveAdoption: null | {token,ackKey,view,isCurrent}`. `token` binds
route-visit object identity, session ID, connection/link object identity, subscription-ticket object
identity and runtime-generation string. `ackKey` is the tuple of route-visit identity, session ID and
runtime generation, compared by member equality (never stringifying object identities). `isCurrent`
accepts that token and checks it against the coordinator's currently adopted source. Only its current
live variant enables runtime UI behavior. A new socket (even at the same generation), generation
replacement, route change, quarantine or revoked authority retires old permission immediately;
retain last content labeled stale while acquiring a new current candidate. Late page/candidate
success cannot overwrite an adopted frame or another route visit.

`useSessionLiveEffects` owns acknowledgement, live loadEarlier, pending-send/transcript-submit state
and reconciliation, but opens no subscription. Run effects only when adoption.isCurrent(token).
Acknowledge after the first accepted current live adoption, once per
`(routeVisit, sessionId, runtimeGeneration)` invocation attempt; mark that key before dispatch.
Candidate frame bursts, callback identity changes, StrictMode effect replay and same-generation
reconnect cannot duplicate the attempt. A refused/ambiguous ack is not auto-retried; the host reminder
remains and a later route opening may retry under existing semantics. This is client invocation
idempotence, not a network exactly-once guarantee. Recheck current adoption immediately before dispatch.

The route's runtime-actions permission is `runtimeReady && currentLiveAdoption`, NOT runtimeReady
alone. Gate both handler entry **before local/store mutation** and post-await continuations. This
includes submit/command/branch actions, outbox receipt retirement, recovered-input reads, chrome/jobs
publication, runtime skill/reference/model reads, approvals/questions and goal/plan actions. A generic
callSession wrapper is insufficient if a hook already clears a draft before calling it. Candidate
frames never reach these effect consumers. In particular, suspend useQuestionDraft's resolution
logic while history/stale owns the screen: an absent historical question is not a live resolution.
Local draft hydration/editing may continue; no automatic send/recover/continue is added.

History paging remains enabled with the composer/actions disabled. The pane has an explicit committed
mode independent of model presence, so history does not become the current model-less hero/settling
screen. Preserve the pane/scrollport identity across automatic adoption; explicit Go live alone may
reset its window/scroll. Source-independent user preferences remain local and do not authorize RPCs.

The `$sessionId` route requests history directly without waiting for Directory/Workspaces. Missing
rows in an unloaded/stale directory cannot prove deletion. Preserve URL and named refusal. Existing
local session links/back/forward may select a known ID without enabling mutations. No new early rail
is added; an empty chat index waits for the current ready directory before auto-selecting, retaining
`?new=1` and explicit selection. Never auto-select from a retained previous-generation list.

Keep current ready-state perf fixtures unchanged. They await full `openTestHost` and use a permanently
ready stub; their `idle` witness requires an enabled composer and cannot certify cold-start history.
Add a separate real-main startup lane and history DOM witness: selected committed IDs/text visible,
earlier page works, runtime still opening, composer/actions disabled, no read-induced writes/effects.
Report spawn-to-history, navigation-to-history and spawn-to-runnable separately, never call DOM
observation paint. Navigation timing uses an explicit known URL, not a nonexistent early sidebar.
Run both a paused-runtime isolation fixture and **unpaused full-open contention before production go**.
If the read is starved or whole-host RSS remains corpus-sized, report that failure; B is not completion
of the root objective. Do not add worker/process/scheduling architecture without another decision.

### Implementation-order gate (C16)

A/source evidence does not commit the next delivery to B. After A/source selection, the user makes a
**provisional** order decision (B-first versus source/runtime-first) from the qualified offline and
source evidence. That provisional decision may authorize a separately gated B1–B3 implementation, but
it cannot authorize production delivery. After B4's actual unpaused measurements, the user makes the
final stop/deliver decision using the same selected sessions/corpora: standalone improvement in actual
unpaused history reading, duplicated body work and whole-host peak RSS, time to runnable interaction,
source/maintenance cost and whether the history/live split remains useful after the root runtime
solution. A correct source or an isolated read ratio alone is not this value decision. Production
latency/RSS/writer ceilings still need measured-baseline review, not values borrowed from the old rail.
The user may stop or decline B at that gate, or later commission its removal when no longer useful; any
shipped reversal follows a separate design. A no-B outcome does not invalidate the census.

### Risks, limits, and recovery invariants

A cannot infer historical completeness from Pi accepting records; a capture census and adversarial
known-manifest fixtures qualify its oracle. Mixed atomic batches, host metadata and long single
conversations can dominate closure. Catalog load/preparation and source epoch validation can recreate
corpus work and must be charged. Pi has no exported raw-port context derivation or document migration.
B adds a second read/presentation lifecycle and must prove cancellation, authority loss and handoff
rather than weaken recovery. One local user and localhost Chord remain the security boundary;
manual edits to supported live files are unsupported and invalidate trusted source cuts, requiring
refusal or a complete rebuild under the owning source protocol, not physical edit prevention.

## Alternatives Considered

| Alternative | Evaluation |
| --- | --- |
| Keep the shipped one-pass full replay | Adds no history-reader lifecycle and remains the v1 fallback; still corpus-linear startup/memory. Required reference, not root-problem solution. |
| Earlier header-only rail | [Rejected policy](2026-11-22-storage-shape.md); moves waiting to the click without committed history. Not reopened. |
| Single authoritative SQLite `SqliteStorage` | Could avoid journal replay and dual-authority invalidation, but changes authority, inspection, migration and recovery. Rejected in the linked storage-shape decision, not because the distinct derived-cache experiment disproved single-authority storage. |
| Live v1 sidecar | Operational single-writer trust requires complete append/CLI/lock-recovery invalidation and crash handling. Not chosen; physical entanglement remains. A's graph is not this mechanism. |
| Host-document separation alone | Changes ownership only for the three host-scoped kinds. Measure residual mixed batches/application dependencies before proposing a broader rewrite. |
| Conversation vs family vs workspace journals | Measure the first two without a default. Workspace grouping is a coarser bound obtained by aggregating the same owners; may reduce file count but over-reads unrelated conversations in one workspace and still needs cross-workspace dependencies. No production layout is selected. |
| Disposable transcript projection | Measures committed snapshot reads with journal authority preserved. Publication completeness, invalidation, extra disk/writer maintenance remain prerequisites; eager runtime RSS is unchanged by itself. |
| One shared Harness over lazy Storage | Directly targets interactive startup/RSS without one Harness per family, but admission/task/document/search contracts remain unproven. Census records blockers; any runtime change has a separate design. |
| Cold-archive tiering | Potentially reduce the active corpus without rewriting every commit; measure qualified persisted-dependency retention constraints, not just UI archive flags. Reattachment, scheduling/search and recovery require a separate behavior decision. |
| Selected physical journal alone | Unsound under foreign writers/forks. Rejected for correctness, independent of layout preference. |
| One Harness per family | Adds separate runtime ownership and cross-family scheduling/effects semantics unsupported by current integration. Not needed for A or B. |

## Detailed Implementation Plan

### Authorization and checkpoints

This is an approved plan, not blanket implementation authorization. A0–A3 are the first potentially
executable scope after the approval commit, and each checkpoint must build/test independently. B1–B4
remain source-gated integration work: #236 must supply separately approved production proof, B1–B4
need a separate implementation authorization after the provisional order decision, and B4's actual
evidence gates production delivery. C01–C18 are dispositioned in this approved revision; approval is
not a claim that the frozen Cycle 04 target passed. Do not substitute a test fake or A's manifest as a
shipped source.

### A file boundary / write allowlist

| Action | Exact repository-relative path | Change |
| --- | --- | --- |
| Create | `scripts/session-journal-census.ts` | Import-safe CLI/process runner, input/output validation and benchmark orchestration. |
| Create | `scripts/session-journal-census-model.ts` | Boundary schemas, manifest, edge extraction, two closure algorithms, DTO and report/projection schemas. |
| Create | `scripts/session-journal-census-fixtures.ts` | Deterministic real-format multi-journal builder and expected manifests. |
| Create | `scripts/session-journal-census.test.ts` | Fixture, negative closure, oracle, metrics/CLI and cleanup tests. |
| Modify | `packages/host-storage/src/zstd-frames.ts` | Read-only physical-range scanning/reading seam described below. No commit/recovery caller changes. |
| Modify | `packages/host-storage/src/zstd-frames.test.ts` | Short reads, frame/record spans, output limits, abort/close and counters. |
| Modify | `packages/host-storage/src/index.ts` | A0: export existing `parseJournalLine`, `parseJournalFileName`, `JournalFileName`, `probeJournalDirectory`, `readSessionTombstones`, `inspectZstdFrames`, `JournalRecord`, `SessionTombstones`; use existing engine/ReadPort export. A1: add the range APIs/types. |
| Modify | `packages/host-storage/README.md` | State the minimal read seam and scripts exception to storage consumers. |
| Modify | `packages/host-storage/src/README.md` | Range reader contract and read-only ownership. |
| Modify | `scripts/README.md` | Opt-in census invocation, output and limits. |
| Modify | `docs/architecture.md` | Record the narrow read-only scripts/storage inspection consumer exception when A0 ships; no production ownership change. |
| Modify | `package.json` | Add only `census:journals: vpx scripts/session-journal-census.ts`. |

No deletes. No edits in `apps/backend`, `packages/host-gateway`, `packages/contracts`, `apps/web`,
`packages/host-session-view`, storage commit/recovery/search, dependency manifests other than the one
root script, lockfile or theme. Scripts import the storage source barrel and existing pure
host-session-view source exports by relative path, infer Pi types from those contracts, and add no
undeclared direct Pi import. For ReplayContext use the existing `scripts/perf-seed.ts` owner-resolution
pattern: createRequire from `apps/backend/package.json`, resolve the installed Chord manifest and
import its pinned context entry. Reuse BACKGROUND_CONTEXT/withAbortSignal; do not import perf-seed,
openTestHost or construct a fake SDK context. No new runtime dependency is added. `knip.json` already
includes the script globs and existing root Node-test discovery includes `scripts/*.test.ts`.

**A0 — independently executable rejection checkpoint (C15).** A0 is limited to exactly: (a) C01
capture/query/inventory qualification; (b) a direct-batch locator manifest for the selected target and
its known prerequisite closure; (c) H-purpose qualification on one bounded representative fixture,
using existing parsers/probes and `MemoryReplayEngine` original-sequence staging; (d) a whole-file
reference declared snapshot on that fixture, with same-output comparison; and (e) direct-batch encoded
lower bounds plus an unsupported R/C inventory.

A0 does not implement the positioned reader (A1), full R/C extractors or modeled cold/layout bounds
(A2), projection build or the full scenario matrix (A3). Unsupported R/C semantics are recorded
`inconclusive`/`not-claimed`; no extractor, heuristic or optimistic bound is invented. Add only the
existing buffer-scanner/parser/probe/tombstone/barrel exports named in the table; no positioned reader
or writer/recovery changes yet. For stopped copies, use sequential whole-file preparation bounded by
stat/Node Buffer maximum and the reference-byte budget, existing `inspectZstdFrames`, Node
`zstdDecompressSync` with per-unit `maxOutputLength`/remaining budget, fatal UTF-8 and
`parseJournalLine`. Do not call the existing unbounded inspector decoder on an unqualified compressed
file first. Reuse `readJournalContents`/`inspectStore` only as verdict/reference checks on known-
bounded fixtures. This needs no range infrastructure.

A0 exits with one of: source unqualified/inconclusive; target closure refused or structurally rejected;
proven direct lower bound above the byte gate; or `A0-pass` for structural progression to A1 and/or a
`bounded-experiment` recommendation for a modeled candidate whose H qualification, produced
`modeledBounds` and subset smoke test all pass. `A0-pass` is not snapshot parity or measured
eligibility: the complete six-input declared snapshot and full raw parity remain A2. Any required fact
that A0 cannot yet materialize is recorded `inconclusive`, never omitted from a claimed pass. A0 never
claims measured RSS eligibility. A2 must not be required to complete A0, and A0 must not be presented
as complete if its exact listed operations depend on code assigned to A2/A3.

#### A1 — byte boundary and physical independence (C07/C14)

Add these read-only exports to `zstd-frames.ts` and its existing barrel; this storage seam has no
CENSUS vocabulary, replay graph or projection policy:

```ts
type JournalRange = { readonly offset: number; readonly length: number };
type JournalUnitRef = { readonly range: JournalRange; readonly encodedSha256: string };
type JournalRangeOptions = {
  readonly signal?: AbortSignal;
  readonly expectedFileBytes: number;
  readonly readChunkBytes: number;
  readonly maxEncodedUnitBytes: number;
  readonly maxDecodedUnitBytes: number;
  readonly onRead?: (event: { offset: number; requested: number; returned: number }) => void;
  readonly onDecode?: (event: { range: JournalRange; decodedBytes: number }) => void;
};
type JournalRangeScanItem =
  | { readonly kind: 'unit'; readonly unit: JournalUnitRef }
  | { readonly kind: 'torn-tail'; readonly range: JournalRange }
  | { readonly kind: 'corrupt'; readonly offset: number; readonly reason: string };
declare function scanJournalRanges(file: string, encoding: 'none' | 'zstd',
  options: JournalRangeOptions): AsyncGenerator<JournalRangeScanItem>;
declare function readJournalRanges(file: string, encoding: 'none' | 'zstd',
  units: readonly JournalUnitRef[], options: JournalRangeOptions):
  AsyncGenerator<{ readonly unit: JournalUnitRef; readonly decoded: Buffer }>;
```

Offsets/lengths are physical BYTES; offsets are nonnegative safe integers, lengths positive, and the
sum must not exceed expectedFileBytes. Scan walks complete zstd frames (or complete newline-terminated
plain records) in ascending order using the existing grammar with bounded positioned header/block
reads, not whole-file readFile. Each `unit` item carries the encoded SHA-256 computed while scanning
that complete unit; scan is preparation, not a hidden measured body scan. A structural failure yields
one corrupt item then ends; an incomplete final unit yields one torn-tail item then ends. Empty EOF at
a known boundary is normal. I/O failures are exceptions, not fabricated corrupt bytes.

readJournalRanges accepts only `JournalUnitRef` values issued by preparation's complete scan,
validates/sorts and deduplicates exact equal refs, and refuses malformed, overlapping, duplicate or
hash-mismatched refs. Preparation owns canonical membership and source completeness; the reader owns
exact span/hash/decode validation and NEVER probes a preceding byte or scans from the file start to
rediscover a boundary. It opens a regular file read-only under the caller's checked containment,
checks expected length, loops bounded short reads without crossing a unit end, verifies each encoded
unit hash, and yields ONE decoded Buffer per unit. It never concatenates skipped units. Close in
finally on abort, consumer return and failure. Zstd decode verifies the complete single-frame
span/checksum and uses maxOutputLength before allocation; plain output retains exact bytes. Charge
every call via onRead and every decode via onDecode. The consumer consumes a Buffer before requesting
the next; there is no unbounded retained-unit cache. Script cancellation supplies the whole-attempt
deadline.

Storage exceptions are `JournalRangeError {code,file,offset?,field?,reason,cause?}` with closed codes
`JOURNAL_RANGE_INVALID`, `JOURNAL_RANGE_IO`, `JOURNAL_RANGE_CHANGED`, `JOURNAL_RANGE_CORRUPT`,
`JOURNAL_RANGE_LIMIT`, `JOURNAL_RANGE_CANCELLED`. Missing expected file, length drift or unexpected EOF
maps to CHANGED; bad caller span to INVALID; checksum/structure damage to CORRUPT; bound to LIMIT;
other I/O to IO. Abort is CANCELLED, never normal exhaustion. Exposed reason is at most 400 printable
characters. The script maps these to its failure union below; storage never imports script errors.

The prepared script locator is `{file,seq,writeOrdinals,recordSha256,pieces}`. Each piece is
`{unit:JournalUnitRef,decodedOffset,decodedLength}` in BYTE coordinates inside the decoded unit.
Preparation scans the COMPLETE qualified stream; pieces reconstruct exactly one complete nonempty
JSONL record including its terminator. Bound the total reconstructed-record/carry bytes by the same
max-frame-decoded-bytes materialization cap and Node Buffer/string maxima BEFORE concatenation or
UTF-8 conversion; a spanning record cannot bypass allocation limits. One record may span frames and one frame may contain many
records. Rebuild a selected record only from its indexed slices, in piece order, then decode UTF-8
fatally and parse. Charge but ignore leading/trailing foreign fragments in needed frames. Never join
them across skipped gaps; reset parser carry at gaps. Preserve multibyte characters across slices
without replacement-character normalization. Check reconstructed hash, sequence and whole batch /
write ordinals against the manifest. Existing atomic batches are never split into independent writes.

Compute logical required set L independently from location via the fixed semantic target's minimal
validated batch closure (raw replay obligations plus shared snapshot for replay lanes, shared snapshot
for projection). The conservative journal control cannot enlarge L merely by scanning a journal.
Minimum physical set F is the union of units touched by L's indexed records. Measured body requests
may touch F only, not every unit in a journal containing one required record. Count any request
intersecting a body unit outside F as avoidable—even a header-only probe or a request returning zero
bytes; any decode outside F is avoidable. A request crossing into an unnecessary unit violates the
gate, not just its returned tail. Body-frame headers are body bytes; only the independently identified
journal identity-header record and pure catalog I/O are separately labeled metadata. A frame mixing
header and commit payload is body, not a header exemption. Index values cannot substitute for returned
snapshot facts without being charged as body payload.

Non-L bytes co-framed inside F are unavoidable physical amplification, reported separately and FULLY
charged to body/decoded/RSS cost. Necessary atomic co-writes remain logical dependency cost. All
repeated reads/decodes count even inside F. Projection requires its complete declared snapshot, so
all selected entry/identity/fact artifacts are required; calling them indexes cannot exempt them.
Counters describe application-requested I/O, not kernel read-ahead, cache misses or device activity.

A's closed CensusCode values are `CENSUS_INPUT_INVALID`, `CENSUS_SOURCE_CHANGED`,
`CENSUS_SOURCE_INCOMPLETE`, `CENSUS_SCHEMA_UNSUPPORTED`, `CENSUS_PREPARED_COPY_UNSUPPORTED`,
`CENSUS_DEPENDENCY_MISSING`, `CENSUS_MANIFEST_MISMATCH`, `CENSUS_REPLAY_REFUSED`,
`CENSUS_LIMIT_EXCEEDED`, `CENSUS_PARITY_MISMATCH`, `CENSUS_CANCELLED`, `CENSUS_INTERNAL_ERROR`,
`CENSUS_IO_FAILED`, `CENSUS_CLEANUP_FAILED`.
Every failure names its location (capture, repository, output or invocation field), optional seq and
bounded reason. Invalid/cancelled/internal runs
are not samples; incomplete/unsupported inputs are inconclusive; missing dependencies/parity/refused
subsets are failed candidates. No failure becomes empty success or silent full-replay fallback.
#### Exact initial safety limits (C13)

These are initial defensive defaults, not product SLAs. An override is a positive safe integer in
the named unit (seed remains nonzero uint32); reject invalid/overflowing arithmetic before I/O.
Per-allocation flags cannot exceed Node buffer.constants.MAX_LENGTH; timeout cannot exceed 2^31-1 ms,
repeat cannot exceed 1,000 pairs, and readChunkBytes cannot exceed maxEncodedUnitBytes. Before each
decode/materialization apply the smaller of its unit bound and remaining attempt budget.
Exactly-at-limit succeeds, limit+1 refuses; never truncate to fit. One measured child at a time is
fixed, not a parallelism flag. Reports retain every effective limit and diagnostic-run parameter.

| A flag | Default | Owner / accounting scope and reset |
| --- | --- | --- |
| `--read-chunk-bytes` | 65,536 bytes | Range reader, each positioned call; cannot exceed max-frame-encoded-bytes. |
| `--max-frame-encoded-bytes` | 64 MiB | Each zstd/plain source unit in preparation/reads, checked before allocation. |
| `--max-frame-decoded-bytes` | 128 MiB | Each emitted unit and reconstructed record in both phases, bounded before decode/concatenation allocation. |
| `--max-read-decoded-bytes` | 512 MiB | Candidate attempt; decodedBodyBytes + snapshotBytes, including dependencies, co-framed bytes, repeats and plain/projection payloads. Reset only for a fresh child. |
| `--max-reference-decoded-bytes` | 8 GiB | Identical decoded-work accounting for full reference, never a candidate exemption; also an A0 whole-file encoded-buffer ceiling (subject to Node Buffer maximum). |
| `--max-catalog-bytes` | 128 MiB | Each child's catalogReadBytes + catalogDecodedBytes; produced catalog/manifest size is also checked before publication. Plain metadata counts as decoded too; repeats count and residency is in RSS. |
| `--max-closure-batches` | 10,000,000 | Distinct included whole batches per preparation/closure. |
| `--max-edges` | 20,000,000 | Distinct typed edges per graph/closure; visited sets prevent unbounded cycles. |
| `--read-timeout-ms` | 120,000 ms | Entire fresh reference/candidate attempt, not each syscall/page; no reset on progress. |
| `--repeat` | 30 pairs | Per required measured candidate/cohort/encoding; n<30 is diagnostic and never eligible. |

MiB/GiB use powers of 1,024. Decoded accounting counts every materialization, not unique file size;
plain/projection body bytes count without zstd. Preparation/graph/projection-build work has separate
counters and cannot donate decoded state to a measured child. Parent full-source integrity checks
run outside the timed read, are charged as verification/preparation, and make no cold-cache claim.
Timeout cancels/joins the owned child and handles; incomplete cleanup is execution failure. Lineage
cycles refuse independently of count limits. Record RSS even on exhaustion when observable; it is
a process high-water, not an enforceable V8 allocation limit.

B constants in `open/history.ts` are initially TWO pending/active lease slots per backend process,
one per stamped `(client incarnation,sessionId)` after acquire admission. LocalLink also owns at
most one current acquisition per session. A UUID is correlation, not authenticated socket identity.
Refuse new excess work with HISTORY_LIMIT_EXCEEDED, without evicting another tab or sharing its
window. Retained-byte accounting is capped at 64 MiB/lease and 128 MiB/process and includes catalog,
raw snapshot, facts, the whole-sequence semantic fold, prompt snapshots retained for the current
window and the current serialized page. Charge UTF-8 JSON/buffers
conservatively even for shared aliases; this is an accounting budget, not V8 heap/RSS equivalence.
Actual RSS is reported separately. Each wire page has independent 8 MiB UTF-8 JSON and 256-entry
limits, plus the existing 100-turn policy. Refuse rather than split a turn or omit facts.

B source/page work deadline is initially 120 s; idle expiry is 30 s since the last successful page.
The idle clock starts when a readable page is first published. A bounded active read pins its lease
against idle expiry only until its work deadline; successful completion resets idle time, failure
releases the pin and immediately applies any elapsed deadline. Source mutation/recovery revokes
regardless of pins. Expiry/limit closes buffers, cursors, timers and leases after cancellation joins.
These constants are not new public settings; source approval must verify them.

**A2: complete catalog, closure and parity.** Extend A0's direct manifest to the complete qualified
manifest and generate CaptureV1/CensusQueryV1 from the C01 rules. Implement the C02
version/phase/namespace extractors, recording H/R/C qualification separately; a missing required
semantic shape is an explicit unsupported candidate, never an implementer-selected heuristic. A2 adds
the two fixed-point algorithms across all candidates, exact DTO queries, full raw replay parity and the
modeled layout/cold bounds deliberately deferred by A0. Qualify full raw replay before comparing
subsets. Replay with the existing engine, dispose it on all exits, preserve original sequences and
independently check included ordinals. Inject missing middle writes, missing ancestors, foreign writers
and late base changes that Pi itself would accept; known-manifest omission must fail before a
transcript is called authoritative. A2 does not add the A1 positioned reader or the A3 projection and
full scenario matrix.

**A3: candidates and report.** CLI flags are `--copy <stopped-copy> --provenance <request.json>` with
at least one `--session <id>`, or `--synthetic <scenario|all> --seed <uint32>` (default seed 1),
plus optional `--encoding none|zstd` with the C01 inference/assertion rules,
`--repeat <n>` (default 30), `--out <new-owned-directory>` and the explicit safety limits named above
as kebab-case flags. Copy mode never infers the live/default root. Require an exclusive marker-owned
output under workspace scratch, 0700 directory/0600 artifacts, no symlink traversal into inputs, no
input/output overlap. Refuse existing output. Never delete/move input; retain evidence and remove only
verified owned disposable measurement children. All source files must be regular files under capture. Generated disposable outputs alone may use
`.scratch/<owned-run>/**`; no generated corpus/report is a new committed source fixture by default.

Generate paired synthetic inputs with stable seeded IDs, sequences, timestamps and payload bytes,
using the actual journal encoding. Default base corpus is 160 total sessions, eight prompt/response
turns per unrelated session, 16 selected turns and 16,384-byte seeded message payloads; --base-sessions,
--unrelated-turns and --payload-bytes are positive safe-integer diagnostic overrides, recorded in every
query/provenance and shared by matched lanes. Use xorshift32 from the nonzero seed for payload bytes,
base64 text, ascending minted IDs/ordered sequences with reserved gaps, and timestamps derived from
sequence (not wall clock). Large corpus adds independent sessions until actual encoded bytes are at
least 10× small, within configured graph/output limits; retain actual counts/digests. Fixture topology
cases then introduce the named fork/delegation/foreign-writer/document variation using the exact C02
shapes; they do not change selected facts between small/large members. Cover independent roots;
parent forks before/after compaction;
deep/wide delegation; late foreign writers; host-doc hot chains; mixed-owner batches; document
base/delta/version/retire/recreate; notices/code-mode; and a large single journal of at least 212 MiB
on disk. Small/large pairs keep selected identity/cut/dependency bytes identical and add approximately
9× unrelated encoded history (record the actual ratio, target at least 10× total). Generate paired
captures with reserved unused ID/sequence intervals below a common final committed sequence, so both
latest-cut queries remain identical for selected facts; do not add later selected/host-control writes
and pretend the dependency cut stayed fixed. The capture digests necessarily differ across small/large
corpora, but each reference/candidate pair uses its exact same capture and query. A second pair keeps
the requested tail fixed and grows only earlier selected history. In negative fixtures mutate only
owned generated copies and preserve a known expected manifest. Never prune a real copy and assume
remaining closure is complete.

#### Matched measurements and 10× decision (C06)

Run full-reference, journal-closure, batch-closure and projection reads in separate fresh children.
Baseline is the current pinned complete full replay of the exact SAME capture/cut/query, not the
historical two-pass figure. Each child starts accounting after module imports but BEFORE loading any
catalog, source/projection payload or normalized snapshot, and ends after the complete shared snapshot
and fingerprint exist. Reference and candidate both do the declared snapshot query. Qualification
runs have separate processes; no expected payload/replay state is inherited. Alternate reference-first
and candidate-first across n pairs; n is --repeat, default 30. No discarded warmup population or hidden
rerun. Cache state is uncontrolled and disclosed. Parent hashes/graph construction never run in an
uncharged competing child during the measured read.

A measurement cell is
`(candidate,lane,sessionId,provenance,scenario,encoding,corpusMember,queryProfile)` with fixed code,
limits and capture/query digests; pair index identifies one reference plus one candidate attempt for
that exact cell. `full-reference` is the paired baseline child inside each pair, not a cell lane.
Every selected session is an independent measured child and cell: a multi-session invocation fans out,
never aggregates sessions, and gives each child its own capture/query digest, snapshot fingerprint,
pair set, limit reset and RSS. Shared prerequisite work is charged to every child
that reads it. Synthetic cells have `provenance=synthetic` and one closed scenario; operator copies
have `provenance=operator-copy`, `corpusMember=operator` and `scenario=null`. A cell ID is the
`encodeURIComponent`-encoded parts joined by `/` in the tuple order above; it is not a free label.
Required positive synthetic scenarios are independent, fork-compaction, delegation-deep,
delegation-wide, foreign-writer, host-doc-chain, mixed-batch, document-lifecycle and notices-codemode,
for none/zstd, both fixed-cut small/large corpus members and every selected session in that scenario. Large-journal/selected-prefix growth are
explicit stress cells: declare supported vs expected-limit/refusal from generated sizes and limits
BEFORE reading results; a supported claimed stress cell is required too. In particular a whole selected
snapshot already larger than B's 64 MiB initial retained budget is an expected-fallback stress case,
not a promise of unbounded history opening. Keep its costs/refusal visible; do not relabel an otherwise
supported hard cohort after it fails. Negative fixtures are
correctness/refusal tests, never favorable timing samples. Operator copies add named cells or labeled
unavailable/substitute evidence; they cannot erase hard synthetic cohorts. Capture/query parameters
and the full required cell list are fixed before measuring. A one-scenario run reports only scoped
cell results and missing coverage, never global candidate eligibility. `--synthetic all` runs this
fixed positive/stress matrix; provenance records each member's real scenario, not the word all.

Counters (nonnegative safe byte/count values; unavailable readings are null with a reason):

| Field / formula | Exact meaning |
| --- | --- |
| `bodyReadBytes` | SUM of actual returned encoded/stored body bytes across all calls, including projection identity/facts/entries, replay dependencies, co-framed payload and repeats. Not unique ranges, decompressed size or zero for a non-replay lane. |
| `catalogReadBytes` / `catalogDecodedBytes` / `catalogArtifactBytes` | Actual stored metadata bytes read, emitted decoded metadata bytes (plain counts too), and on-disk catalog size. Repeat work counts; payload facts cannot be hidden here and a mixed payload/catalog artifact is wholly body. |
| `closureEncodedBytes` | Unique encoded body spans consumed. `directEncodedBytes` is the same unique accounting for direct target batches, excluding transitive prerequisites; amplification is closure/direct, null when direct=0. |
| `coframedUnrelatedDecodedBytes` | Emitted record/fragment bytes outside L but inside F; fully included in all relevant body/decoded costs, not treated as free or silently relabeled logical dependencies. |
| `decodedBodyBytes` / `snapshotBytes` | Actual emitted body bytes (plain counts too, repeats count), and canonical UTF-8 declared-snapshot bytes materialized for fingerprinting. The attempt decoded-work limit applies to their SUM; extra serializations/materializations add their bytes again. |
| `avoidableBodyReads` / `avoidableDecodes` | Counts against independently computed F; a journal-closure control cannot redefine L as every record it chose to scan. Both must be zero for independence. |
| `batchAmplification` | Included whole batches / direct target batches; null for a zero denominator. |
| `baselineRssBytes` / `peakRssBytes` | Process RSS high-water after imports/before catalog, and high-water through snapshot/fingerprint completion. `incrementalRssBytes=max(0,peak-baseline)`. Include catalog/snapshot residency; disclose high-water subtraction's imperfect attribution. |
| `elapsedMs` | Monotonic measured read interval. Also report preparation, graph, projection-build, diagnostic page and cleanup times separately; no browser/paint claim. |

For each valid matched pair i compute `bodyRatio[i]=candidate.bodyReadBytes/reference.bodyReadBytes`
and `rssRatio[i]=candidate.incrementalRssBytes/reference.incrementalRssBytes`. Reference body must be
positive and EVERY reference RSS increment at least **64 MiB**; otherwise that cell is inconclusive,
not infinite improvement or an observation to replace. Peak RSS absent/unavailable is also inconclusive.
Use nearest-rank p95: sorted ratio at `ceil(0.95*n)` (29th of 30); compute p50/max too. Do not substitute
a ratio of percentiles/medians or average ratios across cohorts. Required byte and RSS p95 must EACH
be ≤0.10 in EVERY required cell. A median pass/p95 fail is a failure. Zero candidate increment can be
reported as measured but never rescues an insignificant reference denominator.

Every requested pair must be complete/valid and n≥30. A parity/dependency/manifest correctness failure
is no-go; missing, interrupted, unsupported-required or invalid observations make the cell inconclusive
and prevent eligibility. Keep all attempts; never fill a failed slot with a silent rerun. A later
explicit rerun has a new run ID and retains the earlier report. Missing required cells prevent a global
eligible verdict; partial statistics are labeled partial. Independently qualified purposes may still
be reported without turning an inconclusive cold result into a history failure.

For a claimed independence result, zero avoidable reads/decodes must hold in both members of a corpus
pair at the same logical target. Co-framed necessary-unit overhead is charged in the byte/RSS ratios;
adding an unrelated body frame to a file never makes it required. Modeled layout/cold results have
no measured RSS verdict and cannot pass this gate. Eligibility only supports a separately authorized
prototype decision; it does not establish runnable admission, B delivery, production cut trust or the
root eager-runtime/RSS objective. Stop for user selection, including a legitimate no-candidate result.

#### Serialized report, failures and CLI outcomes (C17)

Write strict `phase-a-census-v1` JSON; reject unknown structural versions/fields. Path bases are
explicit per field: `artifacts[].path` and output-installation paths are relative to the owned output
root; a `CensusFailure` with `location=capture` names a capture-relative source path; a failure with
`location=repository` names a repository-relative code path; `codeDigests` keys are repository-relative;
`location=output` names an owned output path; `location=invocation` carries a field and no file. Paths
are normalized, contained, never absolute and never escape their base. Digests are lowercase SHA-256.
No source record content or credentials appear in diagnostics. These aliases refer to the exact C01
query/limits and closed identifiers above:

```ts
type CensusReason = 'SOURCE_UNQUALIFIED' | 'RAW_PARITY_FAILED' | 'SNAPSHOT_PARITY_FAILED' |
  'AVOIDABLE_READ' | 'BYTE_P95_OVER_BUDGET' | 'RSS_P95_OVER_BUDGET' |
  'RSS_REFERENCE_BELOW_FLOOR' | 'UNAVAILABLE_METRIC' | 'MISSING_REQUIRED_CELL' |
  'PARTIAL_REQUIRED_PAIRS' | 'SAFETY_BOUND' | 'MODELED_ONLY' | 'EXECUTION_INCOMPLETE';
type CensusScenario = 'independent' | 'fork-compaction' | 'delegation-deep' |
  'delegation-wide' | 'foreign-writer' | 'host-doc-chain' | 'mixed-batch' |
  'document-lifecycle' | 'notices-codemode';
type CensusFailure = {
  readonly code: CensusCode;
  readonly phase: 'input' | 'prepare' | 'qualify' | 'read' | 'compare' | 'cleanup';
  readonly diagnostic: string; readonly seq?: number;
} & ({ readonly location: 'capture'; readonly file: string; readonly field?: never } |
     { readonly location: 'repository'; readonly file: string; readonly field?: never } |
     { readonly location: 'output'; readonly file: string; readonly field?: never } |
     { readonly location: 'invocation'; readonly field: string; readonly file?: never });
type CensusMetrics = {
  readonly bodyReadBytes: number | null; readonly catalogReadBytes: number | null;
  readonly catalogDecodedBytes: number | null; readonly catalogArtifactBytes: number | null; readonly closureEncodedBytes: number | null;
  readonly directEncodedBytes: number | null;
  readonly directBatchCount: number | null; readonly includedBatchCount: number | null;
  readonly byteAmplification: number | null; readonly batchAmplification: number | null;
  readonly decodedBodyBytes: number | null;
  readonly snapshotBytes: number | null; readonly coframedUnrelatedDecodedBytes: number | null;
  readonly avoidableBodyReads: number | null; readonly avoidableDecodes: number | null;
  readonly baselineRssBytes: number | null; readonly peakRssBytes: number | null;
  readonly incrementalRssBytes: number | null; readonly elapsedMs: number | null;
};
type CensusSample = {
  readonly kind: 'valid' | 'candidate-failed' | 'inconclusive' | 'execution-failed' | 'cancelled';
  readonly snapshotSha256: string | null; readonly metrics: CensusMetrics;
  readonly unavailable: readonly { metric: keyof CensusMetrics; reason: string }[];
  readonly failures: readonly CensusFailure[];
};
type CensusPair = {
  readonly index: number; readonly order: 'reference-first' | 'candidate-first';
  readonly reference: CensusSample; readonly candidate: CensusSample;
  readonly bodyRatio: number | null; readonly rssRatio: number | null;
};
type CensusStatistics = {
  readonly population: 'complete' | 'partial' | 'none';
  readonly requestedPairs: number; readonly validPairs: number;
  readonly body: { p50: number | null; p95: number | null; max: number | null };
  readonly rss: { p50: number | null; p95: number | null; max: number | null };
};
type CensusCell = {
  readonly id: string; readonly lane: 'journal-closure' | 'batch-closure' | 'projection';
  readonly sessionId: string; readonly provenance: 'synthetic' | 'operator-copy';
  readonly scenario: CensusScenario | null; readonly encoding: 'none' | 'zstd';
  readonly corpusMember: 'small' | 'large' | 'selected-prefix' | 'operator';
  readonly queryProfile: 'declared-history-snapshot-v1';
  readonly captureSha256: string; readonly querySha256: string;
  readonly rawReplayProof: null | { referenceSha256: string; candidateSha256: string | null;
    equal: boolean; failures: readonly CensusFailure[] };
  readonly pairs: readonly CensusPair[]; readonly statistics: CensusStatistics;
  readonly verdict: 'eligible' | 'no-go' | 'inconclusive'; readonly reasons: readonly CensusReason[];
};
type CensusCandidateResult = {
  readonly candidate: 'v1-journal' | 'v1-batch' | 'host-doc-separation' |
    'conversation-layout' | 'family-layout' | 'transcript-projection' | 'cold-archive';
  readonly mode: 'measured' | 'modeled';
  readonly qualification: { history: PurposeQualification;
    runnable: PurposeQualification; cold: PurposeQualification };
  readonly requiredCellIds: readonly string[]; readonly missingCellIds: readonly string[];
  readonly cells: readonly CensusCell[];
  readonly modeledBounds: null | { sourceClosureBatches: number;
    sourceClosureEncodedBytes: number; fileCount: number };
  readonly advancement: 'measured-prototype' | 'bounded-experiment' | 'none';
  readonly verdict: 'eligible' | 'no-go' | 'inconclusive'; readonly reasons: readonly CensusReason[];
};
type CensusReportV1 = {
  readonly schema: 'phase-a-census-v1'; readonly runId: string;
  readonly environment: { node: string; platform: string; arch: string; pi: '1.6.0'; cache: 'uncontrolled' };
  readonly codeDigests: Readonly<Record<string, string>>;
  readonly artifacts: readonly { path: string; bytes: number; sha256: string }[];
  readonly limits: CensusLimits; readonly repeat: number;
  readonly preparationMs: { capture: number; graph: number; projectionBuild: number };
  readonly results: readonly CensusCandidateResult[];
  readonly execution: { kind: 'complete' | 'invalid-input' | 'failed' | 'cancelled';
    failures: readonly CensusFailure[]; cleanupFailures: readonly CensusFailure[];
    exitCode: 0 | 1 | 2 | 130 };
};
```

PurposeQualification is `qualified | failed | inconclusive | not-claimed`; not-claimed is never a
passing claim or permission to omit a required oracle. An eligible candidate also requires
execution.kind=complete, every required cell, and all applicable correctness/independence checks.
CensusLimits has the camel-case counterparts
of C13's NINE safety flags (repeat is at report top level) plus measuredChildren=1. Scenario strings
are exactly `CensusScenario` for synthetic provenance and null for operator copies; `all` is CLI
selection only. Cell IDs are the deterministic encoded tuple defined above (candidate, lane, session,
provenance, scenario/copy, encoding, corpus member, profile), not user-controlled free labels. runId
is a UUID. Ratios/times are finite nonnegative JSON numbers, never NaN/Infinity; counts/bytes are safe
integers. A valid sample
requires a matching snapshot hash, no failures and all gate counters/RSS values; a null non-gate
metric must have an unavailable reason. Replay cell eligibility additionally requires equal=true and
matching rawReplayProof hashes from the separate qualified run; projection uses null for that proof. Nonvalid samples retain every observable counter and explicit failure, with unobserved fields
null rather than omitted or zero. Statistics use only matched valid ratios and label incomplete
populations; they never imply eligibility from that subset. Modeled results have no measured cells/
ratios, modeledBounds only when the relevant graph claim is qualified, and verdict inconclusive for
the measured gate; their `advancement` is `bounded-experiment` only under the exact modeled rule above,
otherwise `none`. A measured candidate's `advancement` is `measured-prototype` only with verdict
`eligible`, otherwise `none`. Those bounds use current source-frame bytes, not invented future-format compression
or runtime RSS; no optimistic cold-bound fallback fills missing semantics.

Diagnostics are at most 400 printable characters, file paths 4,096 and fields 128. They are constructed
only by the script-local `censusDiagnostic(code, safeContext)` from the closed code, an optional
sanitized field or seq and a fixed reason template. Never serialize `Error.message`, a nested cause,
parser input, source record content, credentials, environment or arbitrary exception text.
`censusDiagnostic` strips control characters, bounds identifiers at their owning field and is not
imported by storage or any other consumer. Tests inject sentinel payload/credential text into parser
and nested I/O causes and assert that none appears in the report. seq, when present, is positive/safe.
Preserve primary plus cleanup failures in order; never replace a read failure with its later cleanup
error. Required code mapping:

| Failure | Scientific / execution treatment |
| --- | --- |
| INPUT_INVALID | Invalid invocation/request, no sample; exit 2 if a report/output can be safely produced. |
| SOURCE_INCOMPLETE, SCHEMA_UNSUPPORTED, PREPARED_COPY_UNSUPPORTED | Qualified inability to prove the relevant source/purpose: scientific inconclusive, not a success/parity sample. Completed trustworthy report may exit 0. |
| DEPENDENCY_MISSING, MANIFEST_MISMATCH, PARITY_MISMATCH, REPLAY_REFUSED | With a qualified reference, candidate no-go; if reference itself cannot qualify, source inconclusive. Never skip the bad batch. |
| LIMIT_EXCEEDED | Scientific inconclusive at the recorded safety bounds; no automatic larger-limit rerun. |
| SOURCE_CHANGED | Execution failed; invalidate every affected earlier sample, exit 1. |
| IO_FAILED, INTERNAL_ERROR, CLEANUP_FAILED | Execution failed/unusable result or incomplete cleanup, exit 1. |
| CANCELLED | Cancelled with retained evidence and joined resources, exit 130; cleanup/internal failure still forces exit 1. |

Table failure names use the `CENSUS_` prefix from the closed list above. Map
JOURNAL_RANGE_INVALID→INPUT_INVALID, CHANGED→SOURCE_CHANGED, LIMIT→LIMIT_EXCEEDED,
CANCELLED→CANCELLED. Initial qualification's unreadable source/IO is SOURCE_INCOMPLETE; IO after a
source qualified is IO_FAILED. CORRUPT during initial qualification is SOURCE_INCOMPLETE;
with a previously qualified unchanged source it is INTERNAL_ERROR (or SOURCE_CHANGED if integrity
checks prove drift), never a passing partial read.

Exit 0 means a trustworthy experiment/report completed—even all no-go/inconclusive—not permission to
advance. Print the scientific summary explicitly ('no candidate qualified' when applicable). Invalid
arguments exit 2; cancellation 130; unusable report, I/O/internal/cleanup failure exit 1. Execution
failure overrides cancellation/scientific verdict. If no safe output can be written, emit a bounded
stderr diagnostic and nonzero exit; do not invent an empty successful report. Atomic report install
under the owned scratch root preserves the previous complete artifact; record all run IDs/attempts
and never overwrite evidence with a cherry-picked rerun. Spool complete per-attempt evidence as it
arrives. Report/catalog metadata serialization is bounded by maxCatalogBytes too; if a complete
report cannot fit/be installed, retain the spools and return execution failure, not a truncated
successful report or unbounded allocation.

### B file boundary and integration checkpoints (source-gated)

All following paths are relative to the repository root. No source-format implementation is authorized
by this allowlist; its independent design must name additional files, proof and mutation hooks.

| Checkpoint | Create | Modify |
| --- | --- | --- |
| B1 contracts and pure history | `packages/contracts/src/session-history.ts`, `packages/contracts/src/session-history.test.ts`, `packages/contracts/src/session/history-facts.ts`, `packages/host-session-view/src/committed-history.ts`, `packages/host-session-view/src/committed-history.test.ts` | `packages/contracts/src/host-health.ts`, `packages/contracts/src/host-health.test.ts`, `packages/contracts/src/wire/index.ts`, `packages/contracts/src/wire/index.test.ts`, `packages/contracts/src/session/index.ts`, `packages/contracts/src/session/index.test.ts`, `packages/contracts/src/index.ts`, `packages/host-session-view/src/present.ts`, `packages/host-session-view/src/present.test.ts`, `packages/host-session-view/src/present-cache.test.ts`, `packages/host-session-view/src/index.ts` |
| B2 process/source ownership | `apps/backend/src/open/history.ts`, `apps/backend/src/open/history.test.ts`, `apps/backend/src/main.test.ts` | `apps/backend/src/main.ts`, `apps/backend/src/runtime-controller.ts`, `apps/backend/src/runtime-controller.test.ts`, `apps/backend/src/host-contract.ts`, `apps/backend/src/view/feed.ts`, `apps/backend/src/view/feed.test.ts`, `apps/backend/src/view/presentation.ts`, `apps/backend/src/view/presentation.test.ts`, `apps/backend/src/host-recovery.test.ts` |
| B2 gateway | `packages/host-gateway/src/session-history.test.ts` | `packages/host-gateway/src/port.ts`, `packages/host-gateway/src/gateway.ts`, `packages/host-gateway/src/copy.ts`, `packages/host-gateway/src/copy.test.ts`, `packages/host-gateway/src/errors.ts`, `packages/host-gateway/src/errors.test.ts`, `packages/host-gateway/src/feeds.ts`, `packages/host-gateway/src/feeds.test.ts`, `packages/host-gateway/src/index.ts` |
| B3 connection | None | `packages/client-connection/src/client.ts`, `packages/client-connection/src/client.test.ts`, `packages/client-connection/src/connect.ts`, `packages/client-connection/src/connect.test.ts`, `packages/client-connection/src/index.ts` |
| B3 app | `apps/web/app/features/ai/hooks/use-session-history.ts`, `apps/web/app/features/ai/hooks/use-session-history.test.ts`, `apps/web/app/features/ai/hooks/use-session-live-effects.ts`, `apps/web/app/features/ai/hooks/use-session-live-effects.test.ts` | `apps/web/app/client.tsx`, `apps/web/app/client-health.test.tsx`, `apps/web/app/features/ai/hooks/use-session-view.ts`, `apps/web/app/features/ai/hooks/use-session-view.test.ts`, `apps/web/app/routes/dashboard/chat/$sessionId.tsx`, `apps/web/app/routes/dashboard/chat/$sessionId.test.tsx`, `apps/web/app/routes/dashboard/chat/index.tsx`, `apps/web/app/routes/dashboard/chat/index.test.tsx`, `apps/web/app/components/layout/host-health-banner.tsx`, `apps/web/app/components/layout/host-health-banner.test.tsx` |
| B3 history render input | None | `packages/client-chat/src/ui/chat-panel.tsx`, `packages/client-chat/src/ui/chat-panel.types.ts`, `packages/client-chat/src/ui/chat-panel.test.tsx` |
| B1 minimal opening propagation | None | `packages/host-gateway/src/copy.ts`, `packages/host-gateway/src/copy.test.ts`, `packages/host-gateway/src/recovery.test.ts`, `apps/web/app/components/layout/host-health-banner.tsx`, `apps/web/app/components/layout/host-health-banner.test.tsx`, `apps/backend/src/contracts-public-entry.test.ts`, `packages/client-connection/src/connect.test.ts`, `packages/client-connection/src/client.test.ts`, `apps/web/app/client-health.test.tsx` |
| B4 real-main measurements | None | `scripts/perf-browser.ts`, `scripts/perf-browser.test.ts`, `scripts/perf-report.ts`, `scripts/perf-report.test.ts`, `apps/backend/src/gateway.test.ts` |

The exact B2/B3 adapter signatures and the B4 lane/report contract are deferred to
[#239](https://github.com/yotamelkaslasy/durable-agents/issues) and
[#240](https://github.com/yotamelkaslasy/durable-agents/issues). Those
issues must amend this allowlist before the relevant checkpoint starts; they do not authorize B
production or relax #236.

The following exact-path additions are necessary consequences of C03/C04, not permission to refactor
adjacent features. Paths already present are Modify; the explicitly named new tests are Create:

| Checkpoint / action | Exact paths | Required contract work |
| --- | --- | --- |
| B3 Modify | `apps/web/app/features/ai/hooks/use-session-submit.ts`, `apps/web/app/features/ai/hooks/use-session-submit.test.ts`, `apps/web/app/features/ai/hooks/use-session-commands.ts`, `apps/web/app/features/ai/hooks/use-session-commands.test.ts`, `apps/web/app/features/ai/hooks/use-composer-outbox.ts`, `apps/web/app/features/ai/hooks/use-composer-outbox.test.ts`, `apps/web/app/features/ai/hooks/use-session-recovered-inputs.ts`, `apps/web/app/features/ai/hooks/use-session-recovered-inputs.test.ts`, `apps/web/app/features/ai/hooks/use-session-chrome-publish.ts`, `apps/web/app/features/ai/hooks/use-session-references.ts`, `apps/web/app/features/ai/use-skill-catalog.ts` | Pass/recheck adopted-current permission at handler entry and after awaits; candidate frames cannot retire receipts, publish chrome/jobs or clear drafts. |
| B3 Create | `apps/web/app/features/ai/hooks/use-session-chrome-publish.test.ts`, `apps/web/app/features/ai/hooks/use-session-references.test.ts` | Assert zero runtime calls/local mutation before adoption and rejection of stale continuations. |
| B3 Modify | `packages/client-conversation/src/types.ts`, `packages/client-chat/src/target.tsx`, `packages/client-chat/src/ui/use-chat-targets.ts`, `packages/client-chat/src/ui/chat-composer-stack.tsx`, `packages/client-chat/src/ui/use-question-draft.ts`, `packages/client-chat/src/ui/use-question-draft.test.tsx`, `packages/client-chat/src/ui/use-chat-scrollport.ts`, `packages/client-chat/src/ui/chat-scroll-anchor.ts`, `packages/client-chat/src/ui/chat-scroll-anchor.test.ts` | Discriminate committed/live pane inputs; model-free history is a transcript, not hero; suspend question-resolution effects; transfer entry/pixel anchor without remount on automatic adoption. |
| B3 Create | `packages/client-chat/src/ui/use-chat-targets.test.ts` | Explicit history phase independent of model/runtime defaults. |
| B3 Modify | `packages/client-chat/src/ui/chat-message-list.tsx`, `packages/client-chat/src/ui/chat-message-list.test.tsx`, `packages/client-chat/src/ui/chat-command-row.tsx`, `packages/client-chat/src/ui/chat-command-row.test.tsx`, `packages/client-chat/src/ui/chat-model-retry-card.tsx`, `packages/client-chat/src/ui/chat-model-retry-card.test.tsx`, `packages/client-chat/src/ui/chat-tool-call-row.tsx`, `packages/client-chat/src/ui/chat-tool-call-row.test.tsx`, `packages/client-chat/src/ui/chat-tool-call-shell.tsx`, `packages/client-chat/src/ui/chat-tool-call-shell.test.tsx`, `packages/client-tools/src/chat-tool-call-status-dot.tsx`, `packages/client-tools/src/chat-tool-call-status-dot.test.tsx` | Thread explicit presentation mode through existing pane/row props. Committed unresolved/recorded state has no live spinner, retry countdown or invented stopped/cancelled outcome. |
| B3 Modify | `packages/client-transcript/src/trajectory-record.ts`, `packages/client-transcript/src/trajectory-record.test.ts`, `packages/client-trajectory/src/target.tsx`, `packages/client-trajectory/src/chat-trajectory-view.tsx`, `packages/client-trajectory/src/chat-trajectory-view.test.tsx`, `packages/client-trajectory/src/chat-trajectory-ledger.tsx`, `packages/client-trajectory/src/chat-trajectory-ledger.test.tsx`, `packages/client-trajectory/src/chat-trajectory-inspector.tsx`, `packages/client-trajectory/src/chat-trajectory-inspector.test.tsx` | Accept committed compaction/retry facts without fabricating live-only blocking/running state; preserve recorded chronology and static labeling. |

#### Independently buildable B checkpoints (C10)

B1 declares opening but does not produce it in normal boot until B2. In B1, copyHostHealth must copy
opening as exactly kind+generation, and HostHealthBanner must branch to a nonfailure opening status
with NO Recover/safety-failure copy before dereferencing failure. Add opening→ready health-only/
no-runtime-grant/no-recover cases to the listed connection/gateway/app tests. Existing generic !=ready
checks need no speculative B1 production rewrite. The backend public-entry test hard-locks runtime
export names: update it with SessionHistory, HistoryBindingSchema, HistoryCoverageReceiptSchema,
CommittedHistoryViewSchema, SessionHistoryStateSchema, SessionHistoryAcquireResultSchema,
SessionHistoryPageRequestSchema, SessionHistoryPageResultSchema and the three decoding guards.
Shared leaf types keep their existing public re-exports; do not accidentally export every new internal
leaf schema. Compile/run those owning suites at B1, not after B2/B3 consumer fixes.

B1 also extracts committed stages, the whole-sequence semantic fold and window-aware prompt
materialization, keeping live results equivalent with overlays composed afterward. B2 implements opening lifetime, idle-grant/explicit-acquire source
coordination, once-per-lease semantic fold with window-aware prompt materialization, genuine optional
attestation and revocation/drain; test-only sources exercise the port, normal v1 falls back. B3
implements independent optional acquisition, the three-hook pipeline/static pane and adopted-only
effects. B4 adds real-main cold-start/unpaused measurement without changing the ready perf lane. B1–B4
start only after #236 source approval and the separate implementation authorization; B4's actual
evidence is the final production-delivery gate. No checkpoint assumes a test fake is a production
source. After separate source approval, exercise actual mutations/authority loss at the same gates
before shipping B.

#### Selected renderer boundary and remaining exact paths (C11)

Use mandatory `presentation: 'committed' | 'live'` source discrimination in ChatPanel/pane props,
distinct from the existing work-details `mode`. Committed receives CommittedHistoryView only; live
receives ChatPanelView and current actions. useChatTargets explicitly renders a history pane even
without model/blank/runtime facts; a proven empty transcript says no committed entries at this cut,
not a fabricated live hero. History/stale publish chrome=null via the existing provider until live
adoption; do not invent chrome.blank/jobs callbacks. Local disclosures/drafts/preferences may work,
while controls requiring runtime capabilities are absent/disabled.

Centralize unresolved-at-cut rendering in ChatToolRow BEFORE shell/skill/generic dispatch and in the
public ChatToolCallRow direct-entry wrapper, using one helper. For committed preparing/running calls
without a recorded result, render a static named-call/input shell with 'Result not recorded at this
cut'; do not mount specialized pending cards, shimmer, countdown or action. Forward presentation into
nested code-mode calls too. Preserve raw recorded state; never rewrite it to stopped/cancelled/ok.
Settled bodies retain their specialized presentation, but any recorded process state is labeled
'Recorded: running', not a claim about now or even the later cut. This boundary avoids refactoring
all specialized decoders just to neutralize unresolved cards.

The following additional exact Modify paths complete that selected boundary:
`packages/client-chat/src/ui/chat-process-group.tsx`, `packages/client-chat/src/ui/chat-process-group.test.tsx`,
`packages/client-chat/src/ui/chat-tool-call-row-terminal.test.tsx`, `packages/client-chat/src/ui/chat-tool-activity.test.tsx`,
`packages/client-tools/src/chat-tool-call-body.tsx`, `packages/client-tools/src/chat-tool-call-body.test.tsx`,
`packages/client-tools/src/chat-terminal-card.tsx`, `packages/client-tools/src/chat-terminal-card.test.tsx`,
`apps/web/app/features/ai/hooks/use-session-worktree.ts`, `apps/web/app/features/ai/hooks/use-session-worktree.test.ts`.
Static mode reaches process-group titles/animations and settled terminal snapshot StateDots, not just
call status dots; terminal body forwarding is needed even when the tool call itself is settled. The
central unresolved shell covers skill/question/plan pending dispatch in integration tests, so their
model decoders and useToolCallPresentation need no new source policy. Existing trajectory paths cover
narrowed compaction facts/static chronology. Worktree derivation accepts only adopted-live facts or
an explicit absent state, not a coerced historical SessionView.

The exact existing README/architecture Modify allowlist is:

| Checkpoint | Paths / ownership update |
| --- | --- |
| B1 | `packages/contracts/README.md`, `packages/contracts/src/README.md`, `packages/contracts/src/session/README.md`, `packages/contracts/src/wire/README.md`, `packages/host-session-view/README.md`, `packages/host-session-view/src/README.md`, `packages/host-gateway/README.md`, `packages/host-gateway/src/README.md`, `apps/web/README.md`, `apps/web/app/README.md`, `apps/web/app/components/layout/README.md`: closed history/coverage/opening contracts, static fold and nonfailure opening consumer. |
| B2 | `README.md`, `docs/architecture.md`, `apps/backend/README.md`, `apps/backend/src/README.md`, `apps/backend/src/open/README.md`, `apps/backend/src/view/README.md`, plus the B1 gateway pair: actual process/source/acquire/drain/attester ownership when integrated. |
| B3 | `packages/client-connection/README.md`, `packages/client-connection/src/README.md`, `apps/web/app/features/ai/README.md`, `apps/web/app/features/ai/hooks/README.md`, `apps/web/app/routes/dashboard/chat/README.md`, `packages/client-conversation/README.md`, `packages/client-conversation/src/README.md`, `packages/client-chat/README.md`, `packages/client-chat/src/README.md`, `packages/client-chat/src/ui/README.md`, `packages/client-transcript/README.md`, `packages/client-transcript/src/README.md`, `packages/client-tools/README.md`, `packages/client-tools/src/README.md`, `packages/client-trajectory/README.md`, `packages/client-trajectory/src/README.md`, plus B1 web root/app/layout READMEs: optional acquisition, static/adopted rendering and continuation. |
| B4 | `scripts/README.md`: real-main history witness/cost definitions, distinct from ready-lane metrics. |

No new README/package/dependency/theme/recovery algorithm or early rail is implied. Additional
consumer paths discovered before implementation require a specific allowlist amendment, not an
adjacent refactor; grep the changed seams and run each checkpoint's owning suites.

### Contingent separate designs

C must decide authority/layout, byte and publication formats, ID/tombstone floors, checkpoint growth,
current-layout compatibility and stopped-copy migration. It must preserve retry/prefix/trustedSnapshot
semantics, align durability measurements with today's settlement `flush()` (not invent free per-commit
fsync), carry host recovery data through `flushRequiredSessions`, and prove full task/submission/document
state plus history equivalence. Catalog authority/SPOF, double-sync cost and million-commit growth are
open constraints, not a selected four-store protocol. Lazy runtime and cold-tier behavior must separately
resolve admission, search/schedules, reattachment and external effects. Restoring files never undoes
workspace or remote effects. Nothing in A or B authorizes these designs' implementation.

## Verification Plan

- **A0:** exact capture/query/inventory, direct-batch manifest, H qualification on one bounded
  representative fixture, whole-file reference declared snapshot, pinned original-sequence subset
  smoke test and direct-batch lower bound. Unsupported R/C semantics are recorded inconclusive; no
  A2/A3 extractor, projection or full-matrix code is required. A definite rejection/inconclusive result
  needs no range infrastructure. Proven lower bound can stop a lane but never pass final byte/RSS
  eligibility.
- **A1:** both encodings; short/zero reads, frame coalescing and cross-frame records, Unicode/newline
  spans, torn/corrupt/unsupported input, checksum/output-size bombs, symlink/containment refusal,
  cancellation and observed handle/disposer removal. Source hashes unchanged on every exit. Include
  a selected record sharing BOTH boundary frames with unrelated spanning records, UTF-8 split across
  frames, and skipped gaps that must not be joined. Verify exact slices, all overhead counts and a
  header/body mixed frame charged as body; a journal-control lane cannot redefine F to hide over-read.
  A prepared `JournalUnitRef` must carry a matching encoded hash; an interior plain-record suffix and
  an embedded frame-like span refuse without a preceding-byte probe or a scan from file start, and
  cause no read/decode outside the supplied units.
- **A2:** all eight write shapes; sequence subsets/gaps; fork cutoffs/head/edit targets; cyclic/missing
  ancestors; mutable task/submission/document predecessor omissions; retired/recreated addresses;
  unreadable foreign writer; tombstone/global identity failure. Include omissions Pi accepts and verify
  the independent manifest guard fails them. Full reference incomplete means no parity verdict.
- **C01 capture contracts:** strict request/capture/query round-trip, missing/extra files, renamed empty
  directories, symlink/escape refusal, absent vs malformed/appearing ledger, unsupported generations,
  encoding assertion conflict, tombstoned selection, latest-cut derivation and every negative scenario.
  Assert capture/query digests match within each reference/candidate pair and that copy mode cannot
  smuggle a historical cut or fixture rewind. Source drift invalidates earlier dependent samples.
- **C02 semantic qualification:** task completing vs terminal; queued/placed vs settled submissions;
  active+paused vs ended schedules; schedule delivery messageId resolved as SubmissionId; recovery
  UUIDs vs decimal referents; task-version/phase and optional no-op compaction results; call ordinals
  not Pi IDs; unknown parked tool/memo semantics make R/C inconclusive while opaque H parity survives.
  Registry/archive/provenance/disarmed-goal records alone do not seed cold activity. Unknown semantics
  produce no optimistic cold-byte claim; fixed-point owner/fork/writer prerequisites remain charged.
- **A3:** all five candidates in plan, alternatives and report; seeded repeatability; fixed-cut unrelated
  growth; fixed-tail earlier-history growth; large single journal; all attempts and null metrics;
  preparation/catalog/projection costs and measured/modelled distinction; no model/tool/live host.
- **C05/C06/C13/C17:** all lanes return the identical WHOLE declared snapshot and six inputs; a
  page-only projection or one borrowing a missing fact cannot pass. Raw replay parity runs separately.
  Test 28 low ratios+two high ratios (median passes, p95 fails), one high outlier with p95 pass/max
  reported, reference RSS floor-1, zero body denominator, n<30, invalid pair/no silent replacement,
  missing required cohort and modeled-only result. Projection byte numerator is nonzero when it reads
  payload. Test exact-limit/+1, repeat work, catalog growth, all strict JSON unions/null reasons,
  scientific no-go exit 0 vs input 2/cancel 130/execution-cleanup 1; changed source invalidates claims.
  Two selected sessions with shared ancestors produce distinct per-session cells/fingerprints/pairs,
  charge shared work to both, reset limits per child and omit neither; an operator-copy cell has
  `provenance=operator-copy`, `scenario=null`, `corpusMember=operator` and a stable encoded ID. Test
  each `CensusFailure.location` path base and containment, plus sentinel payload/credential text in
  parser and nested I/O causes proving `censusDiagnostic` emits none. Modeled-only candidates cannot
  receive measured eligibility; a qualified modeled result may receive `bounded-experiment` only with
  its bounds and passing subset smoke test.
- **B contracts/host:** real Chord feed before runtime gate release; schema/copy/diagnostic limits;
  no mutation/ack/provider/Git/repair from the history capability; candidate live work attributed
  separately and acquired only after readiness; clean opening vs quarantine; bind/shutdown/recovery
  races and late candidates; limits, bad cursors, slow-read revocation join and observed disposal.
  Real Chord tests distinguish idle grant from explicit source acquire, fresh acquisition IDs across
  tabs and stamped client-incarnation slot ownership; no physical-socket authentication claim.
  Missing optional facet/version mismatch and invalid state-schema isolate History resources while
  compatible core handles remain usable; core mismatch/malformed protocol retains existing failure.
  Validate public-entry export inventory, minimal opening consumers and opening→ready behavior in B1
  before B2 begins publishing opening.
- **C03 committed presentation:** whole selected/inherited history with later parent writes excluded;
  all six auxiliary families including authoritative absence, unknown version, malformed member and
  strict referent failure; zero/missing timings; prompt change before window and multiple snapshots
  with per-window promptVersion remapping; cross-window tool results, skill/notice/goal turn boundaries,
  compaction shadows, preserved retry/command states and static unresolved-tool labels. Spy that no
  Harness/migration/command-reconciliation/Git/status repair occurs. Count one whole-sequence semantic
  fold per lease; prompt snapshots are materialized for the retained window, and an earlier page may
  re-fold only the prompt projection within the recorded bound. Oversized snapshot or whole turn yields
  typed fallback, not fact loss.
- **B UI/handoff:** known deep link without Directory, fallback not empty success, stale list cannot
  redirect, route A→B late frames, reconnect/source/runtime replacement, deleted session, earlier
  paging while composer disabled, coverage-matched adoption once and explicit jump on missing anchor.
- **C04 adoption/effects:** candidate subscription works before adoption with zero ack/echo/draft or
  outbox retirement/chrome publication/RPC; exact receipt/null-boundary and inherited-entry predicates;
  current candidate valid vs missing/wrong coverage; automatic source replacement keeps row/pixel
  anchor and explicit Go live resets it. StrictMode/callback/frame bursts yield one ack attempt per
  ackKey. Same-generation socket replacement, new generation and A→B→A visits fence old callbacks
  and post-await handler continuations. Historical absence of a question never clears a saved answer.
  Candidate view never reaches live-only consumers; no automatic prompt/recover/continue is issued.
  Test model-free history/empty committed transcript without fake live defaults; static unresolved
  shell precedes shell/skill/question/plan dispatch and nested calls; process groups and a settled
  terminal's recorded-running snapshot have no live animation/countdown/action.
- **C12 continuation:** expiry frees all host state/cursors/quota but keeps a labeled stale client
  view. One NEXT read action gets a fresh UUID+acquire only; exact-cut+initial-full-window match may
  continue with the new cursor, while older loaded pages not covered by that initial page require
  explicit reset. Cut drift/anchor mismatch/refusal stays visible. No heartbeat, automatic rebuilding,
  expired-cursor reuse or ambiguous-call replay.
- **C10 checkpoint gate:** B1 compiles with opening/copy/banner/public-export changes and its owning
  contracts/gateway/connection/web tests before B2 emits opening. Check every named Create/Modify path
  and explicit README owner; no later checkpoint is allowed to rescue a broken B1 union consumer.
- **C16 decision gate:** record the provisional order decision separately from the post-B4 stop/deliver
  decision; actual unpaused evidence belongs to the latter. Eligible snapshot ratios alone cannot
  authorize B production or claim eager runtime residency solved.
- **B recovery:** all existing global recovery/barrier tests remain passing; unclean checkpoint never
  grants history read; queued drafts require explicit resubmission. Deletion/replacement revokes before
  source mutation, and cached pages cannot resurrect tombstones.
- **B measurements:** real-main paused and unpaused runs before production go, same paired corpus and
  selected IDs, spawn/navigation-to-history and spawn-to-runnable, whole-host peak RSS, source/catalog
  counters, all failed attempts. No claim of eliminating eager replay from B's isolated history result.
- **Commands:** A: `vpx --test scripts/session-journal-census.test.ts`,
  `pnpm --filter @durable-agents/host-storage test`, `vp run typecheck`, `vp run knip`,
  `vp run check-workspace-constraints`. B: owning contracts/gateway/client-connection/host-session-view
  package tests via `vp run test` and focused web Vitest tests, plus the named backend Node tests and
  opt-in real-main perf lane. Full completion: `vp check`, `vp run test`, then `pnpm verify` once.
  Documentation: `vp run verify-md-links`, `vp run verify-docs-index`, `vp run verify-designs`;
  regenerate sitemap only if a design header changes. Report actual failure/skip counts and evidence.

## Risks and Mitigations

- **Unqualified reference agreement.** Ordinary v1 open may skip a foreign writer. Census every
  candidate source; inconclusive capture or unrecognized structural semantics cannot pass parity.
- **Root problem remains.** B is a read-only side channel while eager admission stays. Keep the root
  gate separate and report total runtime work/RSS, not just a fast selected reader.
- **Closure/catalog dominates.** Report mixed-batch and family amplification, all loaded catalog
  bytes, long-conversation costs and cold-tier blockers; stop rather than hide corpus work.
- **Dual lifecycle/presentation drift.** Share pure folds, use explicit history-only DTO/input and
  coverage receipts, fence revoked frames and test all disposal paths. Raw DTO parity is not Harness parity.
- **Source gate is unresolved.** No approved production completeness source exists. Fully specified
  boot/UI contracts are not evidence B can ship over unchanged v1; keep implementation blocked.

## Non-Functional Requirements

A's safety limits bound experimental work and produce typed outcomes, not partial history. B's initial
lease/residency/page limits are defensive refusal limits subject to production source verification,
not accepted performance SLAs. Every data/file/wire boundary is validated, every owned subscription
returns a disposer and closed unions end in `assertNever`. Keep journal authority, one writer,
canonical-path containment and existing recovery barriers. No normal boot corpus hash, silent missing
referent, unsupported-history omission, automatic prompt retry or model-visible uncommitted fact.
