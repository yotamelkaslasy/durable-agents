# host-schedule Source Root

## Overview
The host-owned scheduler: seven timing kinds, one session-scoped `da.schedule` durable document, one whole-document writer, a cancellation-aware operation queue, and one recomputed timer that delivers committed prompts into a session. The host must be running; there is no UI, transport or per-task timer here.

## Interface
- `types.ts`: `SCHEDULE_KINDS` (`at`, `after`, `every`, `daily`, `weekly`, `cron`, `rrule`), `SCHEDULE_STATUSES` (`active`, `paused`, `ended`), `SCHEDULE_TRANSITIONS` (`pause`, `resume`, `end`), limits `SCHEDULE_TITLE_MAX` 120, `SCHEDULE_PROMPT_MAX` 4,000, `SCHEDULE_DELIVERIES_MAX` 20, `SCHEDULE_MIN_EVERY_SECONDS` 60, `SCHEDULE_DELIVERY_FLOOR_MS`, `MAX_TIMER_DELAY_MS`; the seven `*Record` types, `ScheduleRecord`, `ScheduleTiming`/`ScheduleTimingRecord`, `ScheduleTarget`, `ScheduleAdmission`, `ScheduleDelivery`, `ScheduleTask`, `ScheduleCreateRequest`/`ScheduleEditRequest`, `SCHEDULE_ERROR_CODES`/`ScheduleError`.
- `creation-identity.ts`: the versioned fixed-tuple UTF-8 JSON SHA-256 fingerprint of original browser creation fields; no current task content or occurrence participates.
- `timing.ts`: `validateTiming(input, now)`, `validateStoredTiming(record)`, `recordOf`, `timingOf`, `resolveOccurrence(record, now)`, `nextOccurrence(record, after)`; no clock or I/O.
- `cron.ts`: `parseCronExpression`, `canonicalCronExpression`, `cronRRule`, `CronFields`. `zone.ts`: `canonicalTimeZone`, `wallClockOf`, `instantOfWallClock`, `formatWall`, `parseWall`, `parseInstantInput`, `isoInstant`, `parseInstant`, `isRepresentableInstant`, `MAX_ZONE_OFFSET_MS`.
- `rrule.ts`: the single rrule-2.8.1 boundary — `RRule`, `Options`, `MAX_RECURRENCE_PERIODS` 200,000, `WallSearchBudget`, `visitWallPeriod`.
- `store.ts`: `SCHEDULE_DOC_KIND` = `"da.schedule"`, `SCHEDULE_DOC_VERSION` 2, `ScheduleDoc`, `ScheduleDocument`, `DecodedScheduleDocument`, `decodeScheduleDocument`/`decodeScheduleRecord`/`decodeScheduleTarget`/`decodeScheduleTask`, `assertScheduleDocument`, `ScheduleCorruptionError`, `PruneMode`, `targetSessionOf` and the pure reducers `addTask`, `editTask`, `removeTask`, `recordDelivery`, `advanceTask`, `endTask`, `pruneSession`.
- `operations.ts`: `ScheduleOperationQueue` (`run(work, signal?)`, `drain()`). `provider.ts`: `ScheduleProvider`, `ScheduleService`, `ScheduleInOperation`, `ScheduleProviderOptions`, `ScheduleRuntimePort`, `ScheduleContext`, `ScheduleSource`. `runtime.ts`: `ScheduleRuntime`, `ScheduleRuntimeStore`, `ScheduleDeliveryPort`/`ScheduleDeliveryResult`, `ScheduleTimer`/`ScheduleSetTimer`/`ScheduleClearTimer`, `ScheduleRuntimeOptions`.
- `index.ts` re-exports the whole surface. No subdirectories.

## Invariants
- A record always carries the occurrence it is owed at (`scheduledAt`); the store advances it after delivery and the runtime never derives a due time from a clock reading, so a restart resumes from the committed occurrence (`types.ts` module doc, `store.ts:recordDelivery`).
- `validateTiming` requires a strictly future `at` and selects the first strictly future occurrence; `validateStoredTiming` is structural only — it never future-validates away an overdue cursor (`timing.ts:validateTiming`, `timing.ts:validateStoredTiming`).
- Timing arithmetic preserves the committed grid for `every`; calendar rules enumerate floating wall fields with one explicit-zone Intl conversion. A spring-forward gap is skipped and a fall-back overlap resolves to the earlier instant; the process zone is never read (`zone.ts` module doc, `zone.ts:instantOfWallClock`).
- Cron is five numeric fields only: names, `L`, `W`, `#`, macros and a day-of-month OR day-of-week shape are refused rather than approximated, and a restricted minute/hour expands to the full wildcard list with `BYSECOND=0` (`cron.ts:cronRRule`).
- RRULE takes exactly one DTSTART (explicit zone or UTC) plus one RRULE line, supports YEARLY through MINUTELY, at most one BYSECOND, COUNT ≤ 1,000, and refuses COUNT+UNTIL, SECONDLY and multiple rules. UNTIL is inclusive in real time; COUNT counts valid emitted instants (`timing.ts:readRRule`).
- Search is bounded: 200,000 original frequency periods and 200,000 expanded candidates are charged before library work and exhaustion is `SCHEDULE_SEARCH_LIMIT`, never recurrence exhaustion. The rrule 2.8.1 iteration guard is instance-local; the dependency is pinned exactly because of that read sequence (`rrule.ts:WallSearchBudget`, `rrule.ts:visitWallPeriod`, `package.json`).
- An absent document is an empty schedule; a present malformed one refuses open instead of losing rows, duplicate ids are corruption, and every write is one whole-document commit, so a partially written task is never visible (`store.ts:decodeScheduleDocument`, `store.ts:assertScheduleDocument`, `provider.ts:open`).
- Reducers are pure; a no-op returns the same state object, and `recordDelivery` keeps the newest 20 receipts, collapses a `new_once` target to its reserved session and, for an automatic delivery, advances the record or ends it while a paused/ended status is preserved (`store.ts:recordDelivery`, `store.ts:editTask`).
- Provider reads never create the document; mutations are serialized through the operation queue, and `inOperation` is the explicit inner port for a caller that already owns that lane (`provider.ts`).
- `resolveOccurrence` returns the latest occurrence at or before now, and keeps the committed occurrence due even when the rule no longer places it there; `nextOccurrence` returning undefined ends the task (`timing.ts:resolveOccurrence`, `store.ts:advancedRecord`).
- Runtime: one drive at a time, coalesced requests, latest-only catch-up, a coalescing inbox check that advances without a receipt, and a per-task delivery floor measured from `lastDelivery.deliveredAt` rather than the scheduled occurrence (`runtime.ts`, `runtime.ts:ScheduleRuntime.#floorEnd`).
- A task that stays due is never abandoned: a failed drive is reported and retried after the floor; target-gone refusals (`SCHEDULE_TARGET_ARCHIVED`, `SCHEDULE_NOT_FOUND`, `SCHEDULE_INVALID_TARGET`) end the task (`runtime.ts:isTerminalRefusal`).
- Transitions: a paused task keeps its row and fires nothing; an ended task cannot pause or resume and needs a new timing; a resumed one-shot whose occurrence passed ends instead of firing late (`provider.ts:ScheduleProvider.#transition`, `#edited`).

## Side Effects
- Reads and commits the `da.schedule` document through the bound harness; a commit failure becomes `SCHEDULE_PERSIST_FAILED` (`provider.ts:ScheduleProvider.#mutate`).
- Delivers prompts through `ScheduleDeliveryPort` and reads the target's inbox through `hasUnconsumed`; admits are owned by the app, not this package (`runtime.ts:ScheduleDeliveryPort`).
- Arms one unref'd Node timer at a time and clears/revives it on every drive; delay is clamped to `MAX_TIMER_DELAY_MS` (`runtime.ts:ScheduleRuntime.#arm`).
- Mints task ids with `randomUUID`, notifies `subscribe` listeners only after a committed write, and routes failures through the `report` channel without undoing a commit (`provider.ts`, `runtime.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/host-schedule test`

## Browser creation identities
`ScheduleProvider.createIdempotent` accepts the strict contracts `ScheduleCreateInput` and atomically commits a task plus its request UUID and original payload digest. `lookupCreation` returns `found`, `deleted`, or `not_found`; accepted retries return current task state or deletion before checking current time or referents. Different fields with the same UUID raise `SCHEDULE_CREATION_CONFLICT`. Model `create` remains unchanged.

Version 2 requires `creations`; the version-1 migration strictly validates the entire task collection and preserves its original values with empty identities. Every task reducer and provider copy preserves identities. The SHA-256 input is UTF-8 JSON of `[1,title,prompt,timingTuple,targetTuple]`; each tuple starts with its discriminator followed by supplied fields in declaration order (weekly: time, zone, weekdays; cron: expression, zone). Text, weekday order and Unicode are never normalized. The request UUID and computed occurrence are excluded.

Deleted tasks leave compact identity/digest tombstones indefinitely. `inOperation.hasPersistentState()` includes those identities, so task removal cannot release the journal carrier guard after browser acceptance. Persistence errors may have unknown acceptance: retain the same UUID and reconcile after reopening rather than minting another. Feed hints and timers follow accepted commits, not retries. This does not alter the existing at-least-once delivery guarantee or relocate the document.
