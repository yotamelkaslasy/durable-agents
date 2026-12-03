# Session contract

## Overview
The wire view of one conversation and of the session list. Host code derives these values from the committed log and live state; the page renders them and never reads the session store. `index.ts` is the only module: each wire shape is declared as a TypeScript interface or type and mirrored by a TypeBox schema where it crosses the wire.

## Interface
- `SessionView`/`SessionViewSchema`: one conversation — public `sessionId`, loaded `entries`, `running`, `queue`, context measurements, `runStatus`/`runFailure`, `usage`, `model`, `thinkingLevel(s)`, `title`, `blank`, and the optional binding/interaction documents (`workspace`, `checkout`, `git`, `todos`, `presented`, `jobs`, `permission`, `planMode`, `goal`, `approval`, `planReview`, `question`) (`src/session/index.ts:SessionView`).
- Transcript projections: `TranscriptEntry`, `TurnView`, `CompactionView`, `CompactionRequestView`, `RequestRetryView`, `RequestView`, `PromptInspectionView`, `SourcedContextView`, `SourcedContextFacts`, `SkillInvocationView` (`src/session/index.ts:TranscriptEntry`).
- Measurement and model: `ContextPressureView`, `ContextBreakdownView`, `TokenMeasurementView`, `UsageSummary`, `SessionStatsView`, `CatalogEntry`, `SessionModel`, `ThinkingLevel` with `isThinkingLevel` (`src/session/index.ts:SessionModel`).
- State vocabulary: `SESSION_RUN_STATUSES`/`SessionRunStatus`, `SESSION_RUN_END_STATUSES`, `RUN_FAILURE_REASONS`/`RunFailureView`, `QUEUE_MODES`/`SessionQueueItemView`/`SessionQueueAction`, `TURN_KINDS` (`src/session/index.ts:SESSION_RUN_STATUSES`).
- Stopped drafts: optional paired `SessionView.recoveredInputs` (first bounded page) and `recoveredInputCount` (exact pending total), with `recoveredInputsNextCursor` only when older drafts exist. This is separate from the live queue; the full inbox payload remains on the host (`src/session/index.ts:SessionView`).
- List and search: `SessionSummary`/`SessionSummarySchema`, `SessionRefusal`, `SessionSearchResult`, `SessionSummaryPage`; `sessionRequestKey(entryId, messageIndex)` builds the one request identity; `SessionClient` is the in-page seam (`src/session/index.ts:SessionSummary`).

## Invariants
- `CheckoutView` is the optional `SessionView.checkout`: a checkout root’s path and observed branch, not a pool entry or directory-name inference. It is absent at the bound root, outside a checkout of the bound repository, or when branch observation is unavailable (`src/session/index.ts:CheckoutView`).
- An absent optional field is never rendered as zero or a default: each field's comment states what its absence means (no recorded fact, an empty set, or no document), and the page draws nothing. `TurnView` totals render `Not recorded`, and absent `runStatus` draws nothing rather than an idle state (`src/session/index.ts:TurnView`, `:SessionView.runStatus`).
- A host notice is sourced context: `TranscriptEntry.context` covers `da.context`, skill invocation, dedicated host notices and schedule deliveries. `SourcedContextView.sourceFacts` is optional and source-discriminated (job, subagent, agent or schedule); readable historical identities receive facts too. Missing/malformed identities omit the object, optional facts stay absent, and the original source/producer/timestamp remain readable without new metadata (`index.ts:SourcedContextView`, `:SourcedContextFacts`). Sourced records share one vocabulary regardless of age; no-source Chat rows retain their existing copy/body.
- `entries` is the loaded committed log in commit order, including the prefix a compaction shadowed; it never represents the model's active context. The window only moves backwards, starts on a turn boundary, and `omittedTurns` numbers the loaded turns durably (`src/session/index.ts:SessionView.entries`).
- `RequestView.index` is 1-based over the whole committed log and `RequestView.id` is `request:<entryId>:<messageIndex>`; `sessionRequestKey` is the single builder so writers and projections cannot drift (`src/session/index.ts:RequestView`, `:sessionRequestKey`).
- Compaction attempts consume no request number and live in `compactionRequests`; the host records no durable position for a live attempt (`src/session/index.ts:SessionView.requests`).
- `runStatus` is the host's durable status, and `interrupted` means the run waits for the reader's decision (approval, plan review or question); no client twin may reconcile it (`src/session/index.ts:SESSION_RUN_STATUSES`).
- Stopped drafts are bounded to 20 previews with text capped at 200 Unicode code points and no image bytes; list/count are both absent until projected or both present, and neither field becomes a live queue item (`src/session/index.ts:SessionView`).
- Only an `input` queues; `SessionQueueItemView.attachments` is a count because image bytes never cross this wire (`src/session/index.ts:SessionQueueItemView`).
- `SessionModel.contextWindow` is catalog metadata (zero means the catalog reported none); the composer's denominator is `contextPressure.contextWindow` (`src/session/index.ts:SessionModel`).
- A stored journal the store refuses keeps its list row visible and unopenable through `SessionSummary.refusal`; damaged or newer-format sessions are named rather than omitted (`src/session/index.ts:SessionSummary`).

## Side Effects
- None.

## Verification
- Run: `pnpm --filter @durable-agents/contracts test`
