# Chord wire contracts

## Overview
The browser↔host contract: the live Chord remotes the page binds and the host-address/port constants the backend gateway shares with it. All traffic crosses the localhost Chord WebSocket — the repository has no HTTP RPC and no SSE. `json.ts` re-exports Chord's `JsonValue` so the rest of the package imports Chord types only through `wire/`.

## Interface
- Host identity: `CHORD_HOST_NAME` (`"server"`), `CHORD_HOST`, `CHORD_HOST_ADDRESS`, `CHORD_PORT` (4873) and the server-stamped `LOCAL_PRINCIPAL` (`src/wire/index.ts:CHORD_PORT`, `:LOCAL_PRINCIPAL`).
- `Directory`: the one session list — `create`, `models`, `browse`, `rename`, `page`, `search`, `delete`, `fork` (`src/wire/index.ts:Directory`).
- `Workspaces`: the durable registry rows and the archive/pin sets — `create`, `initializeDefault`, `rename`, `delete`, `insertBefore`, `insertSessionBefore`, `sessionActivity`, `archiveSession`, `unarchiveSession`, `pinSession`, `unpinSession` (`src/wire/index.ts:Workspaces`).
- `Schedule`: idempotent `create`, `lookupCreation`, `remove` and `runNow`; existing-task editing remains model-only. Its single change hint also publishes tasks changed by tools, delivery or archive (`src/wire/index.ts:Schedule`).
- `Settings`: `read` plus a sparse `write` that returns the full view; methods only, no state cell (`src/wire/index.ts:Settings`). `Lsp`: the one server's `readStatus`, `warm({ workspaceRoot })`, `restart()` and `log({ limit? })`; status is `{ server: <status> | null }` and no argument or view carries a provider id (`src/wire/index.ts:Lsp`).
- `Session`: parameterized by the public session `id`; methods run from `submit`/`continueRun`/`updateQueue` through the model, thinking, permission and plan switches and `approve`/`deny`/`reviewPlan`/`answerQuestion` to `workspaceTree`/`fileReferences`/`sessionReferences`/`gitChanges`/`jobOutput`/`skills`/`skillContent` (`src/wire/index.ts:Session`).
- `json.ts`: the Chord `JsonValue` re-export only (`src/wire/json.ts:JsonValue`).

## Invariants
- Every method goes through the local `method()` helper, which snapshots arguments with `jsonSchema()` and closes every object with `closedArgumentsSchema()`: Chord v2 refuses open argument objects, and TypeBox's non-enumerable markers must not reach its snapshot walk (`src/wire/index.ts:method`, `src/json-schema.ts:closedArgumentsSchema`).
- One host kind, one parameterless server address and a single `local` variant per remote: there is one local user (`src/wire/index.ts:CHORD_HOST`, `:LOCAL_PRINCIPAL`).
- `HostHealth` takes empty params and remains available while the runtime is stopped: its `status` state carries process-owned UUID health, and `recover({ expectedGeneration, recoveryToken })` is an explicit, single-call user admission returning a typed accepted/settled/refused result. It never implies a retry of a failed RPC (`src/wire/index.ts:HostHealth`).
- `Session` adds bounded `recoveredInputsPage({ cursor? })` and exact-archive `resubmitRecoveredInput({ id })` methods; archive ids are decimal safe integers, never session UUIDs (`src/wire/index.ts:Session`).
- `Directory` takes empty params because there is one directory; `Session` takes `id` (a `session-<uuid>` or a raw subagent uuid) (`src/wire/index.ts:Directory`, `:Session`).
- In `Session`, `submit` answers `done`/`unanswered`/`queued`: `queued` admits input while a run is live and returns at once (`src/wire/index.ts:Session`).
- `jobOutput` is the page's non-consuming coordinate read; the model's consuming `job_output` is a different contract (`src/wire/index.ts:Session`).
- The Schedule receipt vocabulary distinguishes `placed`/`queued`/`already-admitted` input, and strict browser creation requests exclude host reservation fields. Existing-task editing is not a browser method (`src/schedule.ts:ScheduleDeliveryView`, `src/wire/index.ts:Schedule`).

## Side Effects
- None.

## Verification
- Run: `pnpm --filter @durable-agents/contracts test`
