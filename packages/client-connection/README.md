# @durable-agents/client-connection

## Overview

The browser Chord owner and the typed session/directory and host-capability call wrappers: this is the only package that opens the browser's Chord WebSocket and constructs Chord's client host. It exposes typed calls (`client.ts`), the one localhost binding with its readiness funnel (`connect.ts`), the DOM-socket adapter that keeps that boundary typed (`web-socket.ts`), and the drop/reopen policy with its terminal-refusal latch (`recovery.ts`). The page never sees a Chord host, reference or raw socket; it sees `LocalClient`.

## Interface

- Package exports (`package.json:exports["."]` → `src/index.ts`): `connectLocal`, `connectRecovering`, `isSessionActiveRefusal`, `ReadinessTimeoutError`, `terminalConnectionFailure`, `TERMINAL_CONNECTION_CODES`, the Chord error re-export `PluginError`, and the types `OpenLocalLinkOptions`, `ConnectionFailure`, `ConnectionPhase`, `TerminalConnectionCode`, `LocalClient`, `SessionHandle`, `DirectoryHandle`, `CallContext`, `SessionCall`, `SessionRun`, `DirectoryRun` (`src/index.ts:1-16`). See [the source contract](./src/README.md).
- `connectLocal(port)` answers a `LocalClient` once process-owned HostHealth is granted, even while the runtime is unavailable; `connectRecovering(port)` answers a `RecoveringLink<LocalClient>` whose `current()` is null until a physical health grant succeeds, and again while a socket replacement is in flight (`src/client.ts:connectRecovering`).
- `vite.config.ts`: source exports, not `vp pack`; the package test is a Node-environment Vitest project over `src/**/*.test.ts` with the DOM socket faked (`vite.config.ts:1-10`).
- Runtime dependencies: `@durable-agents/contracts` (types, `CHORD_PORT`, `LOCAL_PRINCIPAL`) and `@earendil-works/chord` (`package.json`).

## Invariants

- There is one browser socket and one Chord host per connection: HostHealth is held for the socket lifetime, whereas every runtime global grant and session watch belongs to its UUID generation and is released/rebound on health transitions. Per-call session references release in `finally` (`src/client.ts:throughSession`, `src/connect.ts:close`).
- Connection options are the host port — `connectLocal(port = CHORD_PORT)` and `connectRecovering(port = CHORD_PORT)`; the recovery policy (backoff timing, jitter source, scheduler) is an injectable parameter of the internal `createRecoveringLink` factory, and readiness overrides (`readyWarnMs`, `readyTimeoutMs`, `warn`) are internal `openLocalLink` options (`src/connect.ts:95-102`, `src/recovery.ts:101-112`).
- No `settings.json`: the package wraps the host's Chord `Settings` remote methods as typed calls `readSettings()`/`writeSettings(patch)`, answering the complete `SettingsView` (`src/client.ts:readSettings`, `src/client.ts:writeSettings`).
- The global Schedule handle supplies a subscribed tasks view, idempotent `createSchedule` and `lookupScheduleCreation`, plus `runNowSchedule`/`removeSchedule`; edits remain model-only. Creation and lookup return `SessionCall` and reject retired-generation results without replay. `classifyScheduleCreationFailure` separates definitive refusal, identity conflict and unknown acceptance; persistence and transport failure never authorize reminting (`src/client.ts`).
- Subscription disposers remove their listeners; `close()` releases every acquired remote handle, and `onLost` fires once for an unexpected drop but never for `close()` (`src/client.ts:subscribeSchedules`, `src/connect.ts:219-235`).
- A retryable carrier loss keeps the backoff (caps 500ms, 1s, 2s, 4s, 8s, then 10s; each wait 50–100% of its cap); `contract_mismatch` and `forbidden` latch `failed` instead, and only a page reload clears it (`src/recovery.ts:1-24`, `src/recovery.ts:backoffCap`).
- It is the only package that imports the browser Chord transport; every other client package calls through these wrappers. The server socket is the host gateway's (`packages/host-gateway`), never this package's (`src/connect.ts:1-18`, `src/client.ts:36-55`).
- No extension points: the package exports functions and types only, and no registration seam exists (`src/index.ts:1-16`).

## Side Effects

- Opens the localhost WebSocket and first acquires HostHealth; only a ready health generation acquires directory, workspaces, settings, schedule and lsp handles, releasing them on loss/change/close (`src/connect.ts:openLocalLink`, `src/connect.ts:close`).
- Schedules readiness timers (soft warning at 3s, hard deadline at 15s) and retry delays, and listens for socket close; all are cleared when the attempt settles or closes (`src/connect.ts:145-177`, `src/recovery.ts:115-120`).
- Writes the slow-readiness warning and Chord client errors to the console; opens no storage, no HTTP request and no SSE stream (`src/connect.ts:123-127`, `src/connect.ts:194-198`).
- Session subscriptions and per-call handles are released asynchronously on unsubscribe or close (`src/client.ts:subscribeSessionView`, `src/client.ts:throughSession`).

## Verification

- Run: `pnpm --filter @durable-agents/client-connection test`
