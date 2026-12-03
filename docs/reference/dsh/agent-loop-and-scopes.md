# DSH agent loop, scopes and the session model

How deepseek-harness (DSH) owns an agent, what a session log is, how a turn is bounded, and what its query layer
promises. Citations are repo-relative to the DSH checkout unless they name `da:`. Read [README](./README.md)
first; the persistence mechanics live in [persistence-and-storage.md](./persistence-and-storage.md).

## 1. One log, two projections

The session is an append-only `SessionEvent[]`; the LLM history is **derived** (`deriveMessages()`), never
stored. Each message-producing event declares a `surfaceOp` — `append`, or an inclusive `replace` range plus the
cited `sourceEventSeqs` — and the fold rejects a replacement whose endpoints are not current nodes
(`docs/subsystems/session.md:298-350,420`). The human transcript is the *other* projection: append-origin events,
so it keeps the rows a compaction shadowed.

We say the same thing in one sentence — `SessionView.entries` keeps the shadowed prefix and the trajectory draws
a compaction row (`da:packages/contracts/src/session/index.ts:667-671`) — and the reader contract is better for
it. Nothing to adopt; the difference is that DSH derives both projections from the log at read time while Pi
derives the active transcript and the host projects the human one from committed entries.

## 2. Identity, ownership and lineage are three facts

A session id is the live agent's id. Creation is a two-phase publish (`prepare` → `enter` → `announce`): a
throwing creation listener rolls back without leaking an entry, and `enter` re-checks the id because a stale
prepared session must never overwrite a live one (`docs/subsystems/session.md:985-1068`).

The `Agent` handle is a **capability**: `ctx.agents.get(id)` returns a bare agent, and only the creating
consumer holds `dispose()` (`docs/subsystems/core.md:26-45`). Runtime ownership (`isOwnedBy`, `roots()`) is
deliberately *not* durable lineage (`core.md:715-737`). That separation is the idea worth keeping in mind when
reading our own subagent code: the parent-child fact is durable (`da.subagent`, `SessionHeader.origin` and
`delegationDepth`), while "who may stop this run" is process-owned.

## 3. Turn boundaries are durable and typed

`turn/start` has no trigger field; the admitted `user/message` batch records what entered. `turn/end` carries a
`TurnEndReason` (`docs/subsystems/session.md:692-717`, `docs/subsystems/core.md:286-294`):

| Reason | Detail |
| --- | --- |
| `completed` | ordinary end |
| `aborted` | with a `TurnEndCancelCause`: `user`, `parent`, `hook(reason)`, `disposed` |
| `blocked` | the run could not proceed |
| `error` | the verbatim `LlmFailure` |
| `max-tokens` | wins over a later continuation |
| `interrupted` | synthesized by crash recovery; never by the live loop |
| `forked` | synthesized by fork-seed construction; never by the live loop |

A cancelled mid-stream answer commits its delivered prefix with `interrupted: true`, so it is never re-derived
from a turn boundary (`session.md:74-92`). Our equivalent is Pi's `partial` plus a `stopReason`; the visible
cancellation *cause* is the DSHP-12 residual (a child's interrupt reason reaches the notice, not its own log).

## 4. The idle phase is claimable — and our goal driver races it

`runMaintenance(task)` starts only from `phase.kind === 'idle'`, throws synchronously when a turn is driving,
holds a `maintenance` phase while the task runs, and latches any wake that arrives meanwhile for replay after it
(`docs/subsystems/core.md:95-103`, `packages/core/agent-loop/src/agent.ts:199-220`).

Our goal-round driver has the same intent — await quiescence, re-read the goal, hold one drive per conversation
(`da:packages/host-goal/src/rounds.ts:55-86`) — but without the synchronous claim. The window matters: after
`waitForIdle` the driver does several awaits before `submit`; a user prompt, job notice or child settlement
admitted in that window makes the round *queue* instead of *place*, and the driver treats "not placed" as a
failure, blocks the goal with `queue-failed`, and the bar shows "Could not queue goal round N"
(`rounds.ts:91-126,167-180`, `da:packages/client-chat/src/ui/chat-goal-bar.tsx:135`). The trigger is exactly
"the reader types after a settle" — the moment a goal round is most likely to fire.

## 5. A reader refuses to reconstruct rather than guess

An event envelope may carry `ignorable: true`; **absence means required**, so a reader meeting an unknown type
must refuse the session rather than silently drop a record that could change how the rest is read. Over-refusing
is chosen over resuming a gutted log (`docs/subsystems/session.md:258-286`; read-path refusal at
`packages/core/session/src/known-event-types.ts:6-24`).

The query layer turns that into a closed error union over a live-preferred corpus: `SessionRecord` reports
`live` and `persisted` independently plus a `formatStatus` (`docs/subsystems/session-query.md:16-27`); a batch
title read isolates per-id failures while cancellation rejects the batch (`:56-86`); corruption is the
per-session `SESSION_QUERY_CORRUPT_SESSION` (`:324-348`). Lineage is complete-or-unresolved, never a silently
truncated chain (`:228-260`).

Our journal refuses every unknown record type and every unknown format version
(`da:packages/host-storage/src/session-journal.ts:147,164`), and because open is all-or-nothing that refusal
escalates to the whole store. The mechanics and the fix are in
[persistence-and-storage.md](./persistence-and-storage.md) §5.1 and §5.5; what belongs to *this* page is the
missing surface: `da:SessionSummary` has no availability field
(`da:packages/contracts/src/session/index.ts:1256-1292`), so the rail cannot even say "this row is unreadable".

## 6. Scopes

`packages/core/scope` is the identity/carrier vocabulary that makes one registration context mean both per-agent
visibility and shared lifetime ownership (`docs/subsystems/scope.md:1-57`): `ScopeKey` is an opaque,
identity-compared object; `Scope` pairs a tagged registration context with two teardown paths (`rawDispose` for
an ordered composite effect, `dispose()` for racing callers); `ScopedLayers` owns an eager global layer plus
lazily created exact-scope layers, never creates a layer on a read, merges global entries before scoped shadows,
reclaims a scope layer only when its whole `ScopeLayer` is empty, and returns idempotent exact-entry undos.

**Our state:** no analogue and none needed. Our analogue is Pi's disposer-returning registrations plus ordered
open/close steps, and `packages/client-ui-slots` for the one client-side registry. Rejected below.

## 7. Candidates

1. **Claim the idle phase before admitting a goal round.** (Landed — a queued round is now admitted, not refused, so a reader typing at the wrong moment no longer blocks the goal; `da:packages/host-goal/src/rounds.ts:338-341`.) Re-check quiescence immediately before `submit` and
   treat a queued admission as a **lost race** — release and let the next settle schedule — instead of blocking
   the goal with `queue-failed`. *Evidence:* `docs/subsystems/core.md:95-103`,
   `packages/core/agent-loop/src/agent.ts:199-220` (a synchronous idle claim that throws when a turn owns the
   phase). *Lands:* `da:packages/host-goal/src/rounds.ts:91-126`; `da:apps/backend/src/host.ts` already schedules
   from the settle hook and the run supervisor already owns the "is a run live" fact, so no Pi surface is needed.
   *Difference:* a reader typing at the wrong moment can no longer block a running goal. S / low — the failure
   path exists today and is visible; the change only narrows what counts as a hard block.
2. **Session availability is a query-layer fact, not a host-open failure.** (Landed — `da:SessionSummary.refusal` carries the per-row refusal reason and each journal is classified independently at open; `da:packages/contracts/src/session/index.ts:1374-1378`.) Give the session list a per-row
   availability state (readable, refused-with-reason, corrupt) so one damaged file cannot brick the application
   and the rail states what happened. *Evidence:* `docs/subsystems/session-query.md:16-28,56-86,324-348`.
   *Lands:* `da:packages/contracts/src/session/index.ts:1256-1292` (a `SessionSummary` availability field),
   `da:apps/backend/src/view` (the row state) and the rail. *Difference:* the reader sees "this row is unreadable,
   upgrade the host" instead of an application that will not start. M / medium — this **needs a user decision**
   against the standing "misconfiguration fails loudly at open" rule; a corrupt *session* is data, not
   configuration, but the decision is the user's. The journal mechanics are
   [persistence-and-storage.md](./persistence-and-storage.md) §5.1.
3. **A record may be marked safe to skip; unknown-required still refuses.** Add a per-record `ignorable` bit and
   a reader policy that skips only that record with `seq` still contiguous, defaulting to required. *Evidence:*
   `docs/subsystems/session.md:266-286,296`. *Lands:* `da:packages/host-storage` (`session-journal.ts:140-168`).
   *Difference:* an additive frame type can ship without a version bump or a downgrade outage. S–M / low — only
   the store may write the marker, and a skipped record must never be a `commit`, which carries model-visible
   writes. This is the same change as persistence candidate 5's mechanism; it pays only before the next additive
   record type.

Two items on our roadmap are *evidence* rather than candidates:

- **T1 (retry policy).** DSH retries at durable step boundaries with a provider-owned policy, logging
  `llm/retry` and `llm/retry-started` before the wait (`docs/subsystems/core.md:943-966`,
  `packages/llm/llm-retry/README.md`). Use it as input to T1, not as a new row.
- **B13 (session lifecycle).** The fork contract is exactly specified: adopted prefix count, a marked
  `session/end-seed` cut, a boundary inside an open turn rejected rather than clipped (except tool-time
  delegation, which may synthesize closers), and the cut excluded from activity ordering
  (`docs/subsystems/session.md:684-690,727-733,753`). The query vocabulary is the provider-independent filters,
  the `current`/`shadowed`/`log-only` classification per hit, grouped cross-session hits ranked by strongest
  event, and the closed `SESSION_QUERY_*` codes (`docs/subsystems/session-query.md:103-139,12-14,324-348`). A
  bounded in-process scan — the file-reference index precedent — would avoid a SQLite dependency.

## 8. Deliberate differences worth keeping

1. **Closed unions ending in `assertNever`, not merge-extensible maps.** DSH's `…Map` plus declaration merging
   forces its rule that switches must *not* use `assertNever` (`docs/subsystems/session.md:284`,
   `docs/subsystems/core.md:356-388`). We have no plugin authors, a versioned journal and a closed wire schema;
   a new event type stays a format decision here.
2. **Commit-before-publish, not flush checkpoints.** DSH appends without I/O, flushes at per-request
   checkpoints, and a consumer reading storage after `whenIdle()` must flush itself
   (`docs/subsystems/session.md:32-40,784-786,1070-1083`). Our journal commit is the durability point and
   publication follows it (Pi `Storage.commit` receipt), so "publish at the commit" is already stronger. Do not
   adopt a flush vocabulary; see [persistence-and-storage.md](./persistence-and-storage.md) §5.2 for the one
   part worth taking (fsync before resolving).
3. **The transcript keeps the shadowed prefix on purpose**, with a compaction row in the trajectory
   (`da:packages/contracts/src/session/index.ts:667-671`). Keep.
4. **No blank session is ever created.** DSH reuses a named blank session for a new conversation
   (`docs/subsystems/session.md:884`); our blank state is a hero over no session, so the rail cannot fill with
   empty rows (`da:apps/web/app/routes/dashboard/chat/index.tsx:92`). Do not copy the reuse rule.
5. **Rail order follows the run-status change, not user-message time.** DSH advances activity only on a
   user-authored durable message and excludes the end-seed boundary, so "picking a Session up is not work"
   (`docs/subsystems/session.md:753,1236-1247`). Our `updatedAt` is the last run-status change and
   `acknowledgeRun` preserves it (`da:packages/host-session/src/session-status.ts:121-146`), so opening a session
   does not float it and a session the agent worked on does — the right behaviour for an agent product.
6. **Crash repair rewrites a latest-only status document on read, not a durable closer.** DSH synthesizes
   `turn/end { interrupted }` on resume and on cold reads; we repair `da.session-status` from the live-run fact
   when the feed loads (`da:apps/backend/src/view/presentation.ts:228-266`,
   `da:packages/host-session-view/src/present.ts:2162-2177`). The partial row plus `stopReason` is the visible
   fact. Ratify; do not add a second closer.

## 9. Rejected

- **Cordis `scope`/`ScopedLayers`/disposer identity as a port** (`docs/subsystems/scope.md:29-55`): registration
  infrastructure with no local multi-owner registry; ordered open/close steps and one-owner packages already give
  us the same guarantee.
- **Agent presets and per-agent isolated composition** (`docs/subsystems/core.md:469-560`): a plugin market in
  preset form; we have no preset concept and need none.
- **Merge-extensible `SessionEventMap` / `PluginRecordMap`** (`docs/subsystems/session.md:24-171,763-782`):
  declaration merging in a closed wire contract would make `assertNever` unusable and let a plugin change the
  durable format.
- **The `@Remote` SessionController surface, stream resources and `sessionLogDeepSeek` upload exclusions**
  (`docs/subsystems/session.md:820-845,853-975`): Chord resources plus telemetry-upload exclusions; export is out
  of scope.
- **`prepare`/`enter`/`announce` and `session/flush` as such** (`session.md:985-1083`): Cordis effect ordering
  and buffered-write checkpoints; Pi's creating commit and commit-before-publish are the local equivalents.
- **A durable inbox with `agent/inbox/spliced` claims** (`docs/subsystems/core.md:207-270`): Pi owns
  `pi.inbox`/submissions and our queue view already exposes the two placements and three mutations
  (`da:packages/host-session/src/queue.ts:48-110`); DSHP-13 records the remaining wait/inbox nuance.
- **Session search, cursors, the fork API and its boundary rules**: B13 owns them; this page is its reference
  material.
- **Attachments proven reachable from the log** (`docs/subsystems/session.md:920-925`): D8 owns the attachment
  reference store; our images are inline message parts.
- **`developer/message` and mid-session tool additions** (`session.md:53-60`): one tool surface per session, so
  there is no mid-session addition to record.

## 10. Open questions

1. **Quarantine or hard stop?** Does a corrupt session quarantine (application starts, row reports unreadable) or
   does host open keep failing? Recommendation: quarantine with the error naming the file — `pnpm reset --yes` as
   the only recovery deletes every other session too.
2. **Type patterns.** DSH brands positions four ways (`SessionSeq`, `SessionLogOffset`, `SessionSeqCursor`,
   `OptionalSessionSeq`; `docs/subsystems/session.md:225-242`). Do we want role brands on numeric offsets, or is
   the entry-id surface enough?
3. **Titles and header generation.** DSH folds a title from the log and binds it to the same header observation
   (`docs/subsystems/session-query.md:56-66`); a latest-only `da.title` cannot say which header generation it
   belongs to. Does the D5 v2 document need that binding, or is the frame's single read enough?
4. **Doc drift.** The published site is behind the DSH working tree, and in two places it is stale rather than
   incomplete: dispatch is described as requiring `provider`/`model` "after `agent/request`" while master
   deprecates that event and prepares before prompt assembly (`docs/subsystems/core.md:215`), and
   `session/created` omits the rule that new events are rejected until every synchronous listener returns
   (`docs/subsystems/session.md:1339`). Cite the checkout, not the site, when porting a contract.
