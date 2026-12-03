# view — session presentation pipeline

## Overview
`view/` turns the durable conversation log into the `SessionView` frames the Chord gateway sends to
the browser. `cache.ts` owns every cached view fact and each conversation's committed transcript;
`presentation.ts` folds facts and documents into one frame and writes back facts a frame observes;
`feed.ts` exposes one-shot snapshots and long-lived watches; `presentation-cache.ts` bounds the
derived per-conversation memos and `refresh-coalescer.ts` coalesces job-roster re-presents.

## Interface
- `cache.ts:createViewCache` → `ViewCache`: `remember*` document re-reads, `rememberGitFacts(id, facts)` / `gitFactsWrites(id)`, `rememberSubmission(id, receipt, observed?)` / `submissionWrites(id)`, `facts`, `readCommittedTranscript`, `refreshGit`, `workspaceTree`, `listFileReferences`, `summarySource` and subscription hooks.
- `presentation.ts:createPresentation` → `Presentation` (extends `SessionPublisher`): `present`, `observe`, `repairStatus`, `persistRequestObservations`, `retainFeed`, `registerRefresh`, `noteRunStarted`/`noteRunSettled`, `rememberGitFacts(id, cwd, options?)` and `gitChanges(id)`. Its optional recovered-input projection supplies bounded preview/count/cursor facts, never archived attachment payloads.
- `feed.ts:createSessionFeed` → `SessionFeed`: `snapshot`, `watchSession`, `loadEarlier`.
- `feed-measurement.ts:createFeedMeasurements({ limit?, clock? })` → caller-owned `FeedMeasurements`: `start`, non-clearing `snapshot`, idempotent `seal`. The optional `SessionFeedDeps.feedMeasurements` seam records open/frame/refresh attempts; cold snapshots stay unmeasured.
- `presentation-cache.ts:createPresentationCache` keeps one `PresentationMemo` per conversation, capped at `MEMOIZED_CONVERSATIONS` (8).
- `refresh-coalescer.ts:createRefreshCoalescer` coalesces re-presents per session over `DEFAULT_ROSTER_REFRESH_WINDOW_MS` (100 ms).
- No subdirectories; this directory's contract is this file.

## Invariants
- `Presentation.rememberGitFacts` reads the effective-directory document on every call, verifies the candidate root against the bound repository’s worktree list, and reads its branch only on root changes or force. `ViewCache` atomically owns the three facts and `gitFactsWrites` generation; stale observations are dropped. The four feed read sites await it before refreshing the summary at the observed checkout root (or bound root when absent); explicit `gitChanges` forces the observation (`presentation.ts`, `cache.ts`, `feed.ts`).
- The recovered-input reader supplies only its first bounded page and exact pending count through the pure presenter. An unbound reader omits the fact; the presenter does not invent an empty projection or re-read archived input payloads (`presentation.ts`).
- The cache owns the latest keyed input admission receipt (`SessionView.submission`): `queued`/`placed` store its `requestId` and `submissionId`, `admitting` clears only a matching request, and `refused` stores nothing. A settled run or closed feed keeps the receipt. `feed.ts:reloadPresentation` seeds it once per open from one descending page of 20 submission records, skipping write/continue and unkeyed records; every input status (`queued`, `placed`, `done`, `unanswered`) proves admission. Pi has no refused submission record. A generation fence drops a seed overtaken by a live admission, and warm frames only read the memo through `presentation.ts:extrasFor`. The submit finalizer passes `seedSubmission: false` to its internal snapshot (`open/sessions.ts`), preserving that memo without scanning the bounded page again.
- A `da.*` document write publishes no frame of its own: the write path re-reads the changed document through its `remember*` method and then calls `refreshSession`; no other module keeps a second copy of a view fact (`cache.ts:ViewCache`, `presentation.ts:createPresentation`).
- `readCommittedTranscript` returns the whole committed log in commit order, including the shadowed prefix a compaction drops, appended incrementally from the newest known id in 500-entry pages (`cache.ts:readCommittedTranscript`).
- A recorded `running`/`interrupted` status with no live run is a crash leftover: it is rewritten from the committed transcript's end fact, and `completed`/`failed` are never invented (`presentation.ts:repairStatus`).
- The open feed owns the readable window's start: `loadEarlier` returns `false` at the first entry, at the 100-turn cap, and when no feed is open (`feed.ts:watchSession`).
- Only the newest prepared frame presents; an earlier refresh that lost the race is dropped by the generation token (`feed.ts:watchSession`).
- Opt-in measurements retain bounded metadata only (default 4096 admitted attempts), never entry/error text. Closed stage groups are bound-root, submission, remember, watch, active-context, observations, transcript, git-facts, git-refresh, status-repair and synchronous presenter; each wraps original calls in their existing order. The remember group counts successful constituent operations (15 on open, 10 on frames), not database queries, and records a failed constituent without timing it twice (`feed-measurement.ts`, `feed.ts`).
- Presenter return captures `readyMs`; elapsed/unattributed time excludes the listener. Publication requires the listener to return; failures abort and overtaken frames supersede. Overflow/sealed/late use marks results invalid without suppressing callbacks. The collector owns only memory: no file, timer, disposer or host-close step. The caller seals after its host closes (`feed-measurement.ts`).
- Presentation memos are bounded to a working set and hold derived arrays, never the committed log; a closed feed releases its lease (`presentation-cache.ts:createPresentationCache`).
- Every frame is the only witness of a boundary-started run, so `observe` reports it to the run supervisor before presenting (`presentation.ts:observe`).

## Side Effects
- Writes durable session facts through the runtime: message times, request observations, repaired run statuses, and the journal flush at settlement (`presentation.ts:createPresentation`).
- Reads the working tree on frames and storage for the committed transcript and open-time receipt seed; the workspace tree and file-reference walks are on-demand and deny the data directory (`cache.ts:refreshGit`, `cache.ts:workspaceTree`).
- Arms unref'd coalescing timers per session, and `cache.ts:dispose` aborts the file-reference walks so a walked-away workspace cannot outlive the host (`refresh-coalescer.ts:createRefreshCoalescer`, `cache.ts:dispose`).

## Verification
- Run: `pnpm --filter @durable-agents/backend test`
