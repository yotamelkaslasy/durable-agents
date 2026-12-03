# @durable-agents/client-transcript

## Overview
The transcript derivation and the row/trajectory render model. `src/index.ts` re-exports the pure modules that fold `@durable-agents/contracts` facts into the items, process groups, Turn folds and command rows the page draws, plus the trajectory render model built over that same layout (`src/index.ts:1-19`). The package derives models, not DOM: the components that render them live in `apps/web`, and it imports no host and no transport.

## Interface
- Package export `@durable-agents/client-transcript` (`package.json:exports["."]`): `src/index.ts` re-exports `activity.ts`, `derived.ts`, `run-failure.ts`, `layout.ts`, `message-clock.ts`, `rows.ts`, `work-details.ts`, `trajectory-record.ts`, `trajectory-ledger-model.ts` and `trajectory-timeline-model.ts`. See [the source contract](./src/README.md) for the symbols and their invariants.
- `src/activity.ts` owns the process vocabulary: the recorded-name classification, the closed and running one-line titles, and the `N calls · N failed` meta with the live-detail ladder (`src/activity.ts:classifyProcessCategory`, `src/activity.ts:activityMeta`, `src/activity.ts:liveDetailFromArguments`).
- A group summary carries the resolved `ProcessActivity` and a step count, not a per-call preview line — the open group is where individual calls are read (`src/layout.ts:buildGroupSummaries`).
- The render model's consumers are the page and the two UI packages: `client-chat` and `client-trajectory` both declare the dependency and import these modules (`packages/client-chat/package.json`, `packages/client-trajectory/package.json`).
- `vite.config.ts`: source exports plus a node Vitest project over `src/**/*.test.ts` (`vite.config.ts:1-10`). The only runtime dependency is `@durable-agents/contracts` (`package.json`).

## Invariants
- Pure derivation from contract facts: no host, transport or DOM imports, and no React dependency (`src/index.ts:1-8`, `package.json`).
- Reads no settings and holds no persisted preference: the work-details/collapse/replies choices are passed in as arguments and resolved to an immutable `ChatPresentationPolicy` (`src/work-details.ts:presentationPolicyFor`).
- Every key and derivation is a function of its arguments; the one cache is a replaced module-level slot in `src/derived.ts` (`src/derived.ts:deriveTranscript`).
- A trajectory entry with `context !== undefined` is CONTEXT, including old sourced notices and relays; goal rounds stay USER. The layout's notice/relay item kinds still own Turn/fold placement, and `trajectoryCellKind` remains the unsourced fallback (`src/trajectory-record.ts:trajectoryRecords`).
- `noticeSourceVocabulary` owns notice headings, source labels and accounts, with `NOTICE_DISPLAY_WORDS` pinning the fixed words. Recorded facts supply the account; mismatched facts are ignored, and `boundedSourceValue` collapses whitespace and bounds accounts/Source-pane values to 160 code points. Notice provenance returns a preview without detail, keeping model text exact in the body (`src/trajectory-record.ts:sourcedContextProvenance`).
- A record whose fact carries no clock is omitted from a timed projection rather than given an invented position (`src/trajectory-timeline-model.ts:deriveTrajectoryTimeline`).
- Ledger rows have fixed heights; a row outgrowing its declared height breaks the offsets (`src/trajectory-ledger-model.ts:LEDGER_RECORD_PX`).

## Side Effects
- None on disk, network or socket: the package only computes values from its arguments (`src/index.ts:1-8`).
- `deriveTranscript` mutates one module-level cache slot, and `clearDerivedTranscript` resets it — the sole state that outlives a call (`src/derived.ts:49,98-100`).

## Verification
- Run: `pnpm --filter @durable-agents/client-transcript test`
