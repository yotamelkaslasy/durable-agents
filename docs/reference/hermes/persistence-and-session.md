# Hermes Agent: session persistence, search, lineage and usage

What Hermes Agent (HA) stores durably about a conversation, what it derives, and how it reads the
result back — measured against durable-agents (DA). Citations are repo-relative to the HA checkout
(`109fd8161a`) unless prefixed `da:`. Read [README](./README.md) first.

## Headline

1. **PS-4 — a store-wide spend and token total is the strongest remaining gap.** DA folds usage
   per session from the committed transcript on every read and cannot ask "what have I spent"; HA
   keeps the totals on the session row plus one attribution row per `(session, model, provider,
   base_url, mode, task)` call, so its store total is one aggregate
   (`hermes_state_usage.py:456-468`). The per-session row is D3's; the aggregate is not.
2. **Search relaxation landed; the empty answer did not.** DA retries the same terms `OR`ed and
   ranks by how many the row carries
   (`da:packages/host-storage/src/session-search.ts:252-262,288-320`, landed `ab448ca`), and still
   says nothing when a query finds nothing, where HA names the operators and the reason
   (`tools/session_search_tool.py:381-386`).
3. **A refused journal has its second half at session level, not at store level.** `inspect`,
   `salvage` and `repair` shipped (`d645b78`); a store-level fault — mixed encoding, duplicate id,
   a flat `.jsonl` — still fails the whole open with no verb that rebuilds a clean root, where
   HA's `recover --output` copies canonical rows and verifies counts
   (`hermes_cli/session_recovery.py:852-890`).

## 1. The store, and what each table owns

HA keeps one SQLite file per profile at `get_hermes_home()/state.db`; the profile's gateway is the
only writer of canonical sessions, and every other surface (CLI, TUI, desktop, ACP, cron, kanban)
admits input over `/api/ws` or writes through the owner's RPC
(`website/docs/developer-guide/session-storage.md:7-12`).

| Table | Owns | Bound |
| --- | --- | --- |
| `sessions` | one row per incarnation: source, workspace, model config, 5 token buckets, `api_call_count`, estimated/actual cost, billing route, `parent_session_id`, `end_reason`, `rewind_count`, archive/pin/hidden flags (`hermes_state_common.py:467-536`) | `FK(parent_session_id)`; unique non-NULL `title` (`hermes_state_schema.py:137`) |
| `messages` | the transcript: role, content, tool calls, reasoning sidecars, `api_content`, `active`/`compacted`, `message_uid`, `absorbed_message_uids`, `tool_call_uids` (`:537-568`) | `(session_id, id)`, `(session_id, timestamp)` indexes (`:760-761`) |
| `session_model_usage` | per `(session, model, provider, base_url, mode, task)` usage row (`:570-590`) | composite PK |
| `messages_fts`, `messages_fts_trigram` | derived indexes over the external-content **views** `messages_fts_src`, `messages_fts_trigram_src` (`:960-976`, `:1082-1094`) | rebuildable, never canonical |
| `state_meta` | markers: `fts_stale`, `fts_rebuild_high_water/progress`, `fts_storage_version`, deletion fences, receipts (`:646-649`) | key/value |
| `compression_locks`, `session_turn_leases` | expiring cross-process leases (`:710-722`) | `expires_at` index |
| `runtime_epoch`, `session_admissions`, `worker_executions`, `worker_receipts` | input/worker ledger, `ON DELETE RESTRICT` against `sessions` (`:592-644`) | refuses a delete while work is live or `unknown` |
| `gateway_routing`, `gateway_heartbeats`, `conversation_generations` | routing, liveness, monotonic generation per peer (`:651-708`) | ABA guard |

Two version numbers, two rules. `SCHEMA_VERSION` (33) is bumped only when a release changes the
declared shape; drift is detected by the schema read probe and healed by the idempotent
`executescript(SCHEMA_SQL)` plus `_reconcile_columns()`, never by the number
(`hermes_state_common.py:286-295`, `hermes_state_schema.py:973-1125`). The FTS **layout** number
(`fts_storage_version = 3`) reaches current only on a fresh store or through the
`optimize-storage` verb (`:303-318`).

**Our state:** one directory per session —
`sessions/<project-key>/<session-id>/session.v1.jsonl[.zstd]` — with a header frame and then one
Zstandard frame per storage call, replayed into a `MemoryStorage` at open
(`da:packages/host-storage/src/session-layout.ts:23-40`,
`da:packages/host-storage/src/session-journal.ts:944-1015,1296-1345`). A durable fact is an entry
or a document, identity is the harness's entry id, and the only version is the file generation in
the name plus `JOURNAL_FORMAT_VERSION` (`:31-40`). Deletion is a fence ledger,
`sessions/deleted-sessions.json`, written before any directory is removed and completed at the
next open (`:18-21`, `:656-700,1127-1139`). It never expires; HA's user delete is equally
permanent but its *sweep* markers age out at seven days
(`hermes_state_mutation_retirement.py:236-258,402`). DA's is the stricter rule and is right.

## 2. Message storage and the write path

One message is one `INSERT` plus the session counters; a batch is all-or-none in one
transcript-budget transaction with the guards run once
(`hermes_state_messages.py:397-430,431-468`). A rolled-back insert restores the caller's
`_row_id`/digest/timestamp before retrying, because **SQLite reuses a rolled-back rowid** and a
stale stamp would let a later flush adopt another writer's row (`:474-498`) — the defect class a
rowid-keyed store keeps paying for. `message_uid` is minted once at first insert and copied by
every clone, so one logical message keeps one id while its physical `id` moves (`:660-698`;
`session-storage.md:269`).

Rewind and compaction archive rather than delete: the rows become `active=0`, and compaction also
sets `compacted=1`, so summarized-away turns stay searchable through the display clause `active =
1 OR compacted = 1` (`hermes_state_messages.py:58`). The **generic** `replace_messages` is
destructive by default; only the transcript-preserving callers pass `archive_dropped=True`
(`:721-780`), and the undo paths are the ones that must.

**Our state:** `commit(batches)` appends one coalesced frame per journal, adopting each batch into
memory before the append so a later batch's checks see it; a failed append truncates its own
partial frame, rolls the call's frames back and replays the journals, and only a failed rollback
poisons the store (`da:packages/host-storage/src/session-journal.ts:770-900,1410-1445`).
Durability is a barrier, not a per-frame cost: `flush()` syncs every dirty journal and the host
awaits it at run settlement and close (`:724-750`), so a settled run survives an OS crash and a
run in flight does not (roadmap DSR-2-R2). Entries are never rewritten, so no row identity needs
repair; a fork copies entries and records the boundary in `da.fork`
(`da:packages/host-session/src/fork.ts:23-52,93-179`).

## 3. Write contention

HA's numbers, all in one place (`hermes_state.py:480-505`): SQLite busy timeout 1 s; application
retry with jitter, 20–150 ms for the first 2 s then 250 ms–1 s; patience 20 s for routine writes,
**60 s for transcript writes** (their failure aborts the turn), 0.5 s for observation-only
activity writes; `BEGIN IMMEDIATE`; a PASSIVE checkpoint every 50 successful writes; a compression
lease waits 5 s then refuses (`:486-497,1010-1075`). On exhaustion the turn ends as
`session_persistence_failed:<cause>`, and `hermes_state_lockowners` names the holder from
`/proc/locks` on Linux (`session-storage.md:367-385`).

**Our state:** the opposite premise. One backend owns the data directory, enforced by an `O_EXCL`
marker holding its pid; a live owner refuses with `DataDirBusyError`, a dead one is reclaimed
once, and content this host cannot interpret refuses instead of guessing
(`da:packages/host-storage/src/data-dir-lock.ts:39-70`). There is no second writer to retry
against, no patience ladder and no lock-holder forensics — and nothing to port (PS-9).

## 4. Search

Contract, in evaluation order (`hermes_state_search.py:1177-1271`):

1. Sanitize, bounded at 2,048 characters: keep balanced quoted phrases, strip FTS5 specials, quote
   dotted/hyphenated/underscored terms in one pass, drop dangling `AND`/`OR`/`NOT` (`:925-961`;
   `hermes_state_common.py:341`).
2. Route: `messages_fts` (unicode61, over the tool-truncating view) for Latin; the trigram index
   for ≥3-character CJK tokens; `LIKE` for lone CJK characters, `role_filter=['tool']`, a
   `cron`/`subagent` source filter, and whenever `fts_stale` is set (`:1273-1292`, `:1200-1207`).
3. Rank and shape: FTS5 `rank` (bm25) by default, timestamp first when `sort=newest|oldest`
   (`:153`); a 40-token `snippet(...)` with `>>>`/`<<<` markers plus one neighbour each side,
   truncated to 200 characters (`:1029`, `:1123-1148`). Tool output is indexed to an
   8,192-character prefix (`hermes_state_common.py:328-336`), and the trigram index excludes
   `cron`/`subagent` sessions, `_delegate_from` children and tool rows (`:1048-1078`).
4. Fall back *forward*: during a pending rebuild a bounded `LIKE` scan tops up the `(progress,
   high_water]` gap (`:1235-1243`); on a zero-result Latin miss the trigram index is tried
   (`:1246-1253`); finally the same tokens are retried **OR**-joined, because FTS5 ANDs implicitly
   and a paraphrased query otherwise misses (`:1259-1271`; skipped for a single token, a quoted
   phrase, more than 24 terms, an explicit `OR`/`NOT`, and every CJK route — `:970-983`).

**Since 2bd378ed1b:** the third index is gone. The optional `messages_fts_cjk` (a loadable cjk
tokenizer) was removed from core (`0a0dab0686`), and the base index now reads through
`messages_fts_src` so the external-content checker can never disagree with the stored tokens
(`hermes_state_common.py:948-976`).

The model-facing `session_search` tool adds the product rules: four shapes (discover, scroll,
read, browse) inferred from the arguments; `kanban`/`subagent`/`tool` hidden and `cron` demoted
below interactive sessions *before* dedupe; results deduped by lineage root to one row per
session; only the top hit hydrated; 2,000 characters per message on a read; and an empty result
that states the query syntax (`tools/session_search_tool.py:1-11,22-42,354-386`).

**Our state:** a process-local `node:sqlite` `:memory:` FTS5 table over committed entry text, one
row per entry, `unicode61 remove_diacritics 2`, rebuilt from the replayed journals whenever a
write missed it (`da:packages/host-storage/src/session-search.ts:178-202`,
`da:packages/host-storage/src/session-journal.ts:648-653,1216-1241`). **Since 2bd378ed1b** (DA):
`search()` runs the exact expression — every letter/number run quoted, `*`-suffixed, joined by
`AND` — then, on a zero-result miss, retries the same tokens `OR`ed, ranking one bounded candidate
window by how many terms the row carries and then by BM25
(`da:packages/host-storage/src/session-search.ts:252-262,288-320`). A single token, a quoted
phrase and a list over 24 terms keep their exact form (`:32-39`); the `relaxed` flag never reaches
the wire (`da:packages/contracts/src/session/index.ts:1388-1407`). Residual gaps: an empty result
carries no syntax hint; `"a phrase"` and explicit `OR` are not syntax DA accepts; there is no CJK
route; the title match still requires every token
(`da:packages/host-session/src/search.ts:28-33,44-105`). Results fold to at most 3 matches per
session and 50 sessions (`:12-16,97-105`).

## 5. Lineage across compaction

HA splits the conversation on compression and then has to prove which child is a continuation.
`publish_compression_child` closes the parent (`end_reason='compression'`), inserts the child row
and the handoff in **one** transaction, so a reader sees a live parent or a complete child and
never an ended parent with a missing one (`hermes_state_compression.py:373-470`); rows appended
during the slow summary are column-cloned into the child afterwards, bounded by an optional
ceiling so the rotation's own just-flushed transcript is not cloned twice (`:452-470`). A
continuation edge is `parent.end_reason='compression'` AND the child carries no
`_branched_from`/`_delegate_from`/`_reset_from` marker naming another row AND `source != 'tool'`
(`hermes_state_common.py:173-236`) — the marker separates a compaction child from a fork, delegate
or reset sibling, and continuations inherit `model_config` verbatim, so a marker naming a
different row is inherited, not a fork.

- `resolve_resume_session_id` walks the compression chain to the tip, then forward to the deepest
  node holding messages, depth-capped at 32 (`hermes_state_messages.py:1468-1503`).
- The **model** projection is the tip's `active=1` rows; the **display** projection spans the
  verified lineage and includes `active=0, compacted=1` rows, deduped by identity so a carried
  turn does not paint twice, and `_resume_lineage_ids` is a per-hop verified walk rather than the
  raw parent walker, which crosses fork and reset boundaries (`:1510-1525,1143-1180,1698-1727`);
  `assert_resume_safe` bounds a resume by row count (`:1739-1760`).

**Our state:** there is no split and therefore none of this. Compaction is a `pi.compaction` entry
in the same log (`da:packages/host-session/src/command-rows.ts:250-279`); the transcript
projection keeps the summary row and everything behind it, and the presented list hides only the
shadowed prefix while every derived fact still folds the whole log
(`da:packages/host-session-view/src/present.ts:283-302,1884`). The only lineage is an explicit
fork with its exact cut entry recorded (`da:packages/host-session/src/fork.ts:23-52`). The absence
of a chain walk, of clone dedupe and of a tip resolver is a property, not a gap — every comment in
that machinery records a failure it was written to fix. **Do not port it.**

## 6. Titles

HA stores `title` plus `title_source` and creates a unique index over non-NULL titles at open —
and, because older stores hold duplicates, repairs them first: a user-owned row beats `llm` beats
`derived`, the oldest user row keeps the base and newer ones become `" #k"`, while among automatic
titles only the newest highest-ranked keeps it (`hermes_state_schema.py:137,1191-1232`). Writes
carry provenance and the read and write are one compare-and-swap, so a manual rename racing an
in-flight generation wins (`hermes_state_titles.py:96-142`). Continuations get `"<title> #N"`
(`:23-49`); sanitizing strips control, zero-width and bidi characters and **refuses** past 100
characters (`:62-74`, `hermes_state.py:1615`).

**Our state:** a per-session `da.title` document, version 2, carrying `source`
(`fallback`|`provider`|`user`), the cited entry ids and the provider route
(`da:packages/host-session/src/title.ts:28-52`). Text is clipped to 120 UTF-8 bytes on a code
point after stripping OSC/CSI/ESC sequences, C0/C1 controls and directional controls (`:58-115`).
A user rename writes `source: "user"`, cites nothing and names no route (`:246-262`); a provider
title replaces only the exact fallback it was asked about, and only while the citations still
match (`:284-305`). Same provenance idea, better encoding hygiene, and **no uniqueness** — correct
for one user (PS-8).

## 7. Usage and cost accounting

HA keeps the running totals on the session row (`hermes_state_common.py:493-518`) and writes them
as an incremental delta per API call or an absolute set from the gateway's cumulative counters
(`hermes_state_usage.py:285-360`). Every delta also upserts the `session_model_usage` row for the
model and billing route **active at that call**, which is what makes per-model attribution survive
a mid-session switch (`:362-390`). Writes are queued to a background writer; a read-side
`flush_for_read` **never waits on a thread running an asyncio loop** and accepts totals stale by
the queued deltas rather than freezing the socket (`:107-157`). The store-wide total is one
aggregate over root sessions, preferring the billed figure over the estimate (`:456-468`).

**Our state:** `UsageSummary` is folded per session from the committed assistant responses' own
recorded usage on each present read (`da:packages/host-session-view/src/present.ts:2288-2331`),
with `costFromProvider` true only when every summed response was billed
(`da:packages/contracts/src/session/index.ts:510-526`). The fold deliberately excludes the
`pi.usage` ledger's compaction calls (`da:packages/host-session-view/src/present.ts:2299-2303`).
Three things HA has and DA does not: per-model and per-task attribution, a store-wide spend total,
and a persisted counter. HA's per-day aggregate is *activity*, not spend
(`agent/insights.py:435-457`).

## 8. Corruption, refusal and repair

HA separates the two data classes and gives each a different failure mode
(`website/docs/developer-guide/state-db-recovery.md`):

- **Derived index corrupt.** Set `fts_stale`, drop the FTS sync triggers in the same transaction,
  retry the canonical write without the index sinks, serve search from canonical rows through
  `LIKE`. The failing operation never runs `FTS5('rebuild')`; a later open may rebuild under the
  cross-process admission lock, and if it cannot, FTS stays detached and canonical writes continue
  (`hermes_state_fts.py:332-377`; `state-db-recovery.md:20-33`).
- **Canonical file corrupt.** Quarantine the handle: the write propagates a typed error and
  nothing is retried, later writes fail without touching the file, the handle never reopens, and
  `close()` skips its checkpoint — a handle that kept writing after the first structural error
  checkpointed pages under wrong page numbers and made the file unopenable
  (`hermes_state.py:1310-1396`; `state-db-recovery.md:35-57`). The fact is latched once per
  process for readiness and the session list and never clears — **no marker is written to disk
  because the file it would describe is the damaged one** (`hermes_state_health.py:1-20,60-86`).
- **Repair is explicit, offline and bounded.** `repair --check-only`, then `repair`, which takes a
  raw backup first and runs its strategies least-destructive-first on a snapshot, copying a
  success back transactionally. A cross-restart ledger keyed on a sampled file fingerprint refuses
  further surgery after 3 failed attempts on the same image, and only the newest 3 forensic
  backups are kept (`hermes_state_repair.py:39-51,936-1000`; `state-db-recovery.md:76-111`).
- **WAL** is never live-downgraded (that destroys other connections' uncheckpointed commits),
  refused before the pragma on cross-VM filesystems (`virtiofs`, `9p`) where shared memory
  silently zero-fills, and never enabled on a non-WAL file by a build with SQLite's WAL-reset bug
  (`hermes_state_wal.py:254-280`). Offline conversion is its own verb, `sessions set-journal-mode`
  (`hermes_cli/subcommands/sessions.py:208-221`).

**Our state:** refusal is already per session and typed — `unsupported` (another generation, a
`format` bump, a `header` version bump) versus `corrupt` (invalid JSON, bad frame, empty journal,
non-header first record) — the refusal names the file, every other session replays, and the list
renders the refusal as a row instead of dropping it
(`da:packages/host-storage/src/session-journal.ts:944-1015`,
`da:packages/host-session/src/lifecycle.ts:139-160`). Mixed encoding, a flat `.jsonl` and a
duplicate session id stay fatal store-level errors
(`da:packages/host-storage/src/inspect.ts:263-270,318-390`) — the open fails loudly rather than
serving a guess. A torn final frame is repaired on read by salvaging complete lines, then
truncating or re-encoding (`da:packages/host-storage/src/session-journal.ts:1296-1345`),
backup-less, which is why the CLI verb exists beside it:

| verb | contract | source |
| --- | --- | --- |
| `pnpm sessions inspect [--json]` | a verdict per journal from the bytes — `served`, `torn-tail`, `corrupt`, `unsupported`, `tombstoned` — plus record and entry counts, the last good frame's offset, the first failure, and the store-level errors open would reject; never opens the store, because opening repairs a torn tail | `da:apps/backend/src/sessions-cli.ts:28-85`, `da:packages/host-storage/src/inspect.ts:33-108` |
| `salvage <id> [--to <new-id>]` | replays the complete records before the first failure into a new session directory, keeps the source's conversation id, verifies the copy through the ordinary store in a scratch root, never writes the source; refuses a served, torn-tail, unsupported or tombstoned source | `da:packages/host-storage/src/session-repair.ts:126-254` |
| `repair <id> (--check-only \| --yes)` | truncates a torn final frame at the last complete frame after writing and fsyncing `<journal>.bak-<ts>`; the plan writes nothing, and an interior malformed record is refused with a pointer to salvage | `da:packages/host-storage/src/session-repair.ts:255-340` |

Accepted losses, recorded rather than hidden: records after the first bad record are not copied,
and a torn-tail source is refused by `salvage` because the repair verb owns it. A failed append
can still fail the session and close the host (roadmap DSR-2-R1).

## 9. Rewind, branch and workspace checkpoints

HA has three unrelated mechanisms that are easy to conflate:

| Mechanism | Contract |
| --- | --- |
| rewind (`/undo`, `/retry`) | refuse while a turn lease or compression lock is live; pin the active id set the plan was computed from and fail if it moved; soft-delete `active=0` from the target user row forward, target included (a composite compaction carrier keeps its handoff scaffold as the new head); recompute counters; always bump `rewind_count` (`hermes_state_mutation_transcript.py:5-38`) |
| branch (`/branch`) | a new session row with a `_branched_from` marker naming the parent, so it is not a compression continuation (`hermes_state_common.py:225-236`) |
| workspace checkpoint | a shadow git store in `~/.hermes/checkpoints/store`, one snapshot per directory per turn, 20 snapshots / 500 MB / 10 MB per file, container-backed sessions refused, and a **safe restore** that skips files the user hand-edited after Hermes last wrote them, from an agent-write ledger of sha256 per path (`tools/checkpoint_manager.py:921-926,941-953,958-1040`) |

**Our state:** branch exists as `forkSession(id, entryId?)` over the harness's own fork, with the
cut entry recorded and the parent untouched; a live run refuses the fork
(`da:packages/host-session/src/fork.ts:93-179`, `da:apps/backend/src/wire/workspace.ts:438-455`).
Rewind **does not exist**: `grep -rnw "rewind\|undo" --include=*.ts packages apps` returns no
hits, and an append-only log cannot un-commit, so the honest equivalent is "fork at entry N and
send the corrected turn there", which needs a product answer (PS-6). Workspace checkpoints are
absent; `host-workspace` reads git but never writes it
(`da:packages/host-workspace/src/git.ts:224-251`).

## 10. Export, portability and the second artifact

HA exports a session, a compression lineage as one logical session with `segments`, or every
session, with `include_compacted` (display history) and `include_inactive` (every row with its
flags) as separate switches for a reason: the deduped display projection would make archived turns
live context if it were imported back (`hermes_state_portability.py:342-399`). Import is bounded
(500 sessions, 10,000 messages per session, 50,000 total, 5 MiB per session, 25 MiB total),
refuses to restore an id this store retired by name, resets live runtime fields, and detaches a
child whose parent is absent (`:789-840`, `hermes_state.py:510-511`). Formats are JSONL and
Markdown; **there is no HTML exporter** at this pin (`hermes_cli/session_export.py:16-18`).

**Our state:** no session export and no import. A session is a directory of frames; copying it out
is `cp -r`, which is either exact or useless, and nothing checks it. "Copy as Markdown" is queued
(D2). HA's other artifact, the ShareGPT-shaped **trajectory** JSONL (`agent/trajectory.py:24-56`),
is a training-data export with no counterpart and no intent here.

## 11. Process-death recovery

HA promotes a durable active-turn marker left by a dead process into `resume_pending`, then either
redelivers the reply that was persisted but never ledgered or re-runs the turn once; a session
active across three consecutive restarts is suspended, and a `.clean_shutdown` marker skips
recovery entirely (`website/docs/developer-guide/gateway-session-lifecycle.md:357-424`).

**Our state:** the run is durable, so recovery is one admission: `continue` submits
`{type:"continue"}` with no input and no entry, and the harness's own busy rule refuses a second
click; a conversation ending in an answer simply ends `unanswered` with `nothing_to_answer`
(`da:packages/host-session/src/continue.ts:5-35`). No marker, no outbox, no counter — there is one
client and no reply that can be sent without being in the log.

## 12. Candidates

Ranked by (severity × frequency) ÷ effort. Ids are stable; PS-1..PS-3 are in the landed table.

1. **PS-4 · A store-wide spend and token total.** *Adopt, S–M, low risk.* *Difference:* "what have
   I spent" becomes one read instead of a fold over every transcript, splittable by model and
   task. *Evidence:* HA keeps the totals on the row and one `(session, model, provider, base_url,
   mode, task)` row per call, and answers the store total from one aggregate preferring billed
   over estimated (`hermes_state_usage.py:285-390,456-468`); DA folds per session, per read
   (`da:packages/host-session-view/src/present.ts:2288-2331`) and has no attribution row (`grep
   -rn "session_model_usage" packages` → no hits). *Lands:* a derived fold in
   `da:packages/host-session-view` plus one contracts field; the per-session row is D3's (`already
   queued: D3`), so ship the totals only. *Risk:* the fold is O(all sessions) — persist a
   per-session summary keyed by the conversation revision, not a ledger.
2. **PS-11 · Answer a search that finds nothing.** *Improve, S, low risk.* *Difference:* a
   zero-result search says which lever to pull. *Evidence:* HA names implicit AND, `OR`, quoted
   phrases, `NOT` and `prefix*` (`tools/session_search_tool.py:381-386`); DA returns an empty
   array (`da:packages/host-session/src/search.ts:54-56`). *Lands:* the search result schema plus
   the rail's empty state. *Risk:* none material; do not echo the query back unbounded. Since
   relaxation exists, the honest copy is "no session carries these terms", so the open question is
   whether DA wants operator syntax at all.
3. **PS-6 · Decide what "undo one turn" means in an append-only log.** *Decide, M, medium risk.*
   *Question:* is a correction a new branch (fork at entry N, resend) or an in-place rewind?
   *Evidence:* HA rewinds in place by flagging rows, pins the active id set it planned against,
   refuses a live lease and always increments `rewind_count`
   (`hermes_state_mutation_transcript.py:5-38`); DA cannot un-commit, and `forkSession(id,
   entryId)` is already on the wire (`da:apps/backend/src/wire/workspace.ts:438-455`). *Lands:* a
   composer action + admission, no store change. *Risk:* every correction leaves a visible branch;
   if that is unacceptable the answer is a projection that hides superseded branches.
4. **PS-7 · Export a session as a portable artifact.** *Decide, M, medium risk.* *Question:* which
   artifact is the contract — the journal bytes with their header, or a canonical JSON projection?
   *Difference:* back up, hand over or debug one session without the whole data directory.
   *Evidence:* HA exports single/lineage/all with the `include_compacted` versus
   `include_inactive` distinction and a bounded import that resets runtime state and refuses a
   retired id (`hermes_state_portability.py:342-399,789-840`); DA has none, and D2 covers only
   copy-as-Markdown. *Lands:* `da:packages/host-storage` (a read model) plus a wire action.
   *Risk:* a second serialization that drifts from the presenter's.
5. **PS-5 · Workspace checkpoints before a destructive tool, with a safe restore.** *Decide, L,
   high risk.* *Question:* does DA own a shadow git store, or declare that undo is the user's VCS
   and ship nothing? *Evidence:* HA snapshots once per directory per turn into one shared bare
   store, caps 20 snapshots / 500 MB / 10 MB per file, refuses container backends, and restores
   only files still matching its own write ledger
   (`tools/checkpoint_manager.py:921-926,941-953,986-1040`); DA has no equivalent and
   `host-workspace` only reads git (`da:packages/host-workspace/src/git.ts:224-251`). *Lands:* a
   new `da:packages/host-checkpoint` plus a pre-mutation hook, a settings section, a rail action.
   *Risk:* a second git store inside the data directory, and a "safe" restore that silently skips
   the files the user wanted back (the UI page rejects the snapshot *diff surface*,
   `ui-desktop-and-web.md` §10).
6. **PS-12 · Rebuild a store into a fresh root.** *Decide, M, medium risk.* *Question:* when the
   store as a whole is unreadable, does the operator get a verb that copies what is readable, or
   only a hand-fix? *Difference:* one mixed-encoding directory or duplicate id makes the whole
   store fail to open, with `pnpm reset` (which also drops artifacts and telemetry) as the only
   recovery. *Evidence:* HA's `recover --output` copies canonical rows into a new database,
   records skipped rowid ranges, verifies counts/FK/FTS, never replaces the source, and
   `--allow-partial` downgrades a count shortfall to a reported flag
   (`hermes_cli/session_recovery.py:852-890`, `hermes_cli/subcommands/sessions.py:273-295`); DA's
   `inspect` already names the fault and writes nothing
   (`da:packages/host-storage/src/inspect.ts:263-390`). *Lands:* a fourth verb over the same
   inspector. *Risk:* a copy that silently loses a session — the report must state every skip.
7. **PS-13 · A retention policy with a tombstone that survives it.** *Decide, M, medium risk.*
   *Question:* does a single-user desktop app delete history by age? *Evidence:* HA prunes ended
   sessions by default at 90 days and archives on a 3-day idle sweep, never touching pinned rows;
   sweep tombstones age out at seven days while a user delete is permanent
   (`hermes_state_maintenance.py:311-336,369-415,483-575`,
   `hermes_state_mutation_retirement.py:236-258,402`); DA archives into the workspace registry
   (`da:apps/backend/src/open/sessions.ts:90`) and never prunes. *Lands:* a maintenance pass,
   settings and a dry-run verb in `host-storage`. *Risk:* irreversible loss of the thing this
   product exists to keep.
8. **PS-8 · Do not add title uniqueness or `#N` lineage numbering.** *Diverge.* HA indexes titles
   unique and numbers continuations because a compressed lineage can hold the same name twice and
   a human threads them in a list (`hermes_state_schema.py:137,1191-1232`,
   `hermes_state_titles.py:23-49`). Here there is no split and one reader: a per-session
   `da.title` with `user`>`provider`>`fallback` precedence and a per-document guard is enough
   (`da:packages/host-session/src/title.ts:246-305`), and a unique index would make "rename this
   to the name that other session has" fail for no benefit.
9. **PS-9 · Do not import the multi-writer contention machinery.** *Diverge.* The 60 s transcript
   patience, jitter ladder, `BEGIN IMMEDIATE`, `compression_locks` and `/proc/locks` forensics all
   exist because HA has many processes on one file (`hermes_state.py:480-505`,
   `session-storage.md:343-385`). DA's data-directory lock makes the class impossible
   (`da:packages/host-storage/src/data-dir-lock.ts:39-70`); copying the ladder would only hide a
   second writer.
10. **PS-10 · Keep the search index process-local and derived.** *Diverge.* HA pays for on-disk
   FTS with `fts_stale`, rebuild markers, trigger surgery, a storage-layout version that needs an
   explicit opt-in, and a `LIKE` fallback (`hermes_state_common.py:948-1145`,
   `state-db-recovery.md:20-33`). DA rebuilds a `:memory:` index from the replayed log, so there
   is no corrupt-index class and no repair command to write
   (`da:packages/host-storage/src/session-journal.ts:1216-1245`). The price is a full rebuild
   after a missed write; measure before trading it away.

## Landed since pass 1

| Id | Landed in | Contract it now honours |
| --- | --- | --- |
| PS-1 | `ab448ca` | exact AND pass first, then the same tokens `OR`ed over one bounded BM25 candidate window, ranked by terms carried then rank; single token, quoted phrase and >24 terms keep the exact form; `relaxed` stays store-internal (`da:packages/host-storage/src/session-search.ts:252-320`, `da:packages/host-session/src/search.ts:35-43`) |
| PS-2 | `ab448ca` | the rail page's per-row title/status/cwd come from one `ViewCache`-owned memo written through by `rememberTitle`/`rememberStatus`, with a per-key write generation so a fill that raced a write is discarded; a warm page reads no documents; the conversation scan remains per page, and the first page after open still costs three reads per row because this host has no durable index (`da:packages/host-session/src/lifecycle.ts:85-160`, `da:apps/backend/src/view/cache.ts:136-160,590-600`) |
| PS-3 | `d645b78` | `pnpm sessions inspect \| salvage \| repair` beside the refusal: inspect from the bytes without opening the store, salvage the complete records into a verified new session, backed-up truncate for a torn tail (`da:apps/backend/src/sessions-cli.ts:28-85`, `da:packages/host-storage/src/inspect.ts:33-108`, `da:packages/host-storage/src/session-repair.ts:126-340`) |

## Rejected

- **A per-session outbox / delivery ledger** (`delivery_obligations`, the `pending_messages`
  spool, `resume_pending`): HA needs it because a reply can be persisted without reaching a chat.
  One local client that reads the log has no such gap; `continue` already covers the crash case.
- **A resume row-count ceiling** (`assert_resume_safe`, `hermes_state_messages.py:1739-1760`): HA
  needs it to refuse materializing a deep lineage. DA resumes one log and compaction keeps its
  tail bounded.
- **Trajectory JSONL as a training feed** (`agent/trajectory.py:24-56`): in-band reasoning
  normalization written to the process's cwd; its one transferable rule — an exclusive lock across
  write+flush — is moot with one writer.
- **The trigram index and its per-source exclusions**: an answer to CJK substring search and to
  corpus size at HA's scale. DA's corpus is one user's sessions and its index is rebuilt in
  memory; revisit only with a measured CJK complaint.
- **The compression-lineage read-back stack** (chain walk, clone dedupe, tip resolution, title
  transfer): §5.
- **`conversation_generations`, gateway routing tables, worker receipts, admission FIFO**: HA's
  multi-surface input authority. DA's admission is one owner and one client.
- **SQLite shape recovery** (`reconcile_state_schema`, `_heal_gateway_routing_pk`,
  `optimize-storage`, `--allow-partial` rowid bisection): a JSONL journal has no page numbers to
  heal; only the JSON-record validation has an analogue, and it already exists
  (`da:packages/host-storage/src/session-journal.ts:1296-1345`).

## Open questions

- **Search syntax.** Should DA accept `"a phrase"` and `OR` at all, or only relax implicitly
  (PS-11)? The relax-only answer is smaller; explicit operators are a query language the user must
  learn and a second thing to sanitize.
- **Usage surface.** D3 names a "performance/usage row". Does it read the per-session
  `UsageSummary` only, or the store-wide total PS-4 adds? That decides whether PS-4 is a fold or a
  persisted counter.
- **Branch visibility (PS-6).** If a correction is a branch, does the rail show both, and does the
  superseded branch stay searchable? That is the difference between a fork and a rewind.
- **Salvage past the first bad frame.** DA's compressed frames are independent and checksummed, so
  damage is usually the tail — but a corrupt interior frame costs every later record. Is a
  skip-the-bad-frame salvage worth the risk of a later commit referencing an id minted in the lost
  one?

## Where HA's docs and code disagree

Measured at `109fd8161a`:

1. **Schema version.** The developer guide says "Current schema version: **31**" and its migration
   table stops at v31 (`session-storage.md:310-341`); `SCHEMA_VERSION = 33`
   (`hermes_state_common.py:295`), and v33 is a data-only re-tag of delegate rows (`:293`).
2. **FTS DDL.** The doc's snippet declares `messages_fts` with `content='messages'`
   (`session-storage.md:272-289`); the shipping DDL is `content='messages_fts_src'`, a view
   (`hermes_state_common.py:960-976`). The doc tells the reader to trust `SCHEMA_SQL`, so the
   snippet is illustrative — it is still wrong as written.
3. **Journal mode.** The architecture diagram says `state.db (SQLite, WAL mode)`
   (`session-storage.md:122-125`, `:159`); `apply_wal_with_fallback` refuses to enable WAL on a
   non-WAL file when the linked SQLite carries the WAL-reset bug, which is the bundled 3.50.4
   (`hermes_state_wal.py:254-280,450-486`). A fresh store on this build is DELETE.

## Sources

| HA file | Lines that matter |
| --- | --- |
| `website/docs/developer-guide/session-storage.md` | 7-12, 122-165, 264-289, 310-341, 343-385, 596-603 |
| `website/docs/developer-guide/state-db-recovery.md` | 12-33, 35-65, 76-111 |
| `website/docs/developer-guide/gateway-session-lifecycle.md`, `website/docs/developer-guide/trajectory-format.md` | 96-146, 357-424; 112-176 |
| `website/docs/user-guide/checkpoints-and-rollback.md`, `website/docs/user-guide/session-storage-recovery.md` | 25-27, 86-94, 279-288; 6-22, 62-89 |
| `hermes_state_common.py` | 173-236, 290-341, 457-774, 948-1145 |
| `hermes_state_schema.py`, `hermes_state_fts.py` | 137, 973-1125, 1191-1232; 165-180, 332-377 |
| `hermes_state.py` | 185-198, 480-505, 510-511, 737-763, 1010-1075, 1310-1396, 1615 |
| `hermes_state_messages.py` | 58, 397-498, 660-698, 721-780, 1143-1180, 1468-1525, 1698-1760 |
| `hermes_state_search.py` | 153, 925-983, 1029, 1123-1148, 1177-1292 |
| `hermes_state_compression.py`, `hermes_state_mutation_transcript.py`, `hermes_state_rewind.py` | 373-470; 5-38; 1-10 |
| `hermes_state_titles.py`, `hermes_state_usage.py` | 23-49, 55-74, 96-180, 266-285; 107-157, 285-468 |
| `hermes_state_portability.py`, `hermes_state_maintenance.py` | 342-399, 789-840; 311-336, 369-415, 483-575 |
| `hermes_state_mutation_retirement.py`, `hermes_state_wal.py`, `hermes_state_health.py`, `hermes_state_repair.py` | 19-21, 236-258, 402-433; 131-134, 178-190, 254-280, 450-486; 1-20, 60-86; 39-51, 936-1000 |
| `hermes_cli/session_recovery.py`, `hermes_cli/session_export.py`, `hermes_cli/subcommands/sessions.py` | 852-890; 16-18; 198-221, 273-295 |
| `tools/session_search_tool.py`, `tools/checkpoint_manager.py`, `agent/trajectory.py`, `agent/insights.py` | 1-11, 22-42, 354-386; 921-926, 941-953, 958-1040; 24-56; 435-457 |
| DA: `packages/host-storage/src/session-journal.ts` | 656-750, 770-900, 944-1015, 1127-1139, 1216-1245, 1296-1445 |
| DA: `packages/host-storage/src/session-search.ts` | 24-39, 98-122, 178-202, 252-320 |
| DA: `packages/host-storage/src/session-layout.ts`, `data-dir-lock.ts`, `inspect.ts`, `session-repair.ts` | 18-40; 39-70; 33-108, 263-390; 126-340 |
| DA: `packages/host-session/src/search.ts`, `lifecycle.ts`, `title.ts`, `fork.ts`, `continue.ts` | 12-33, 44-105; 85-160, 244-292; 28-115, 246-305; 23-52, 93-179; 5-35 |
| DA: `packages/host-session/src/command-rows.ts`, `packages/host-session-view/src/present.ts` | 250-279; 283-302, 2288-2331 |
| DA: `packages/contracts/src/session/index.ts`, `apps/backend/src/sessions-cli.ts`, `wire/workspace.ts`, `view/cache.ts`, `open/sessions.ts` | 510-526, 1388-1407; 28-85, 118-200; 420-455; 136-160, 590-600; 90 |
| DA: `packages/host-workspace/src/git.ts` | 224-251 |
