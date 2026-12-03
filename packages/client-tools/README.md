# @durable-agents/client-tools

## Overview
The host-independent tool surface: the row models and the React cards that render committed contract tool facts, plus the code highlighter the expanded body injects. `src/index.ts` is the package's only export (`package.json:exports["."]`), so the page resolves these TypeScript sources inside its own Vite graph — there is no build emit and no `lib/`. The tool-call row that composes this surface lives in `client-chat` (`packages/client-chat/src/ui/chat-tool-call-row.tsx`), which draws the running-row shimmer through the `ui-primitives` `TextShimmer` (`packages/client-chat/src/ui/chat-tool-call-row.tsx:954`); this package supplies the vocabulary and the cards, not the row chrome.

## Interface
- Package export `@durable-agents/client-tools`: `src/index.ts` re-exports the directory's modules. Its owned surface is the row variant/status vocabulary, the file and structured result readers, the shell payload reader and its failed-exit label, the six-terminal decoder, the LSP result model, `ToolCallBody`, the detail card, the run-state vocabulary with its announcement, `ChatExitCapsule`, and the code highlighter (`src/index.ts:1-42`). See [the source contract](./src/README.md).
- `vite.config.ts`: source exports plus a jsdom Vitest project over `src/**/*.{test,spec}.{ts,tsx}`, with `./vitest.setup.ts` as setup (`vite.config.ts:1-11`).
- `vitest.setup.ts`: `afterEach(cleanup)` from `@testing-library/react`, so no test starts with a mounted tree (`vitest.setup.ts:1-4`).
- Runtime dependencies are `@durable-agents/contracts` and `@durable-agents/ui-primitives`; React is a peer (`package.json`).

## Invariants
- Reads contract facts only — `ToolCallView`, `ToolRowState`, `ToolOutcome`, `TodoItemView`, `PlanReviewStatus` — and may not import Chord (`src/tool-call-part.ts:3-8`, `src/index.ts:1-12`).
- No tool row draws a visible status mark: run state is stated as text through `ToolCallStatusAnnouncement` (`src/chat-tool-call-status-dot.tsx:ToolCallStatusAnnouncement`).
- A failed settled command states its exit once, after the summary: `Exit N` for a recorded non-zero code, `Signal SIGTERM` for a null code with a recorded signal. Clean, timed-out, denied, cancelled, stopped and code-less rows state none (`src/tool-call-part.ts:failedExitLabel`).
- Decoded read/search results are self-contained path/query cards in an eight-line scrollport, not a second In/Out fold (`src/chat-tool-call-body.module.css:206-212`); `toolActivityView` keeps message, wait, job-output and memory details readable, context first and technical ids last (`src/tool-activity-view.ts:toolActivityView`).
- A payload a record decoder cannot read becomes a named absent state or the generic structured card, never an invented field (`src/tool-record-view.ts:toolRecordDetails`).
- A row that needs the router or an app-owned seat stays in `apps/web`; the row renderers compose the exported cards (`src/index.ts:1-12`).

## Side Effects
- None on disk, network or transport: the package is a model/card library consumed by the page's Vite graph (`vite.config.ts:1-3`).
- Card rendering writes DOM only; the async highlighter subscription is cancelled on unmount (`src/chat-tool-call-body.tsx:102-123`).

## Verification
- Run: `pnpm --filter @durable-agents/client-tools test`
