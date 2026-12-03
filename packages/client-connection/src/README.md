# Client connection sources

## Overview

The browser's Chord binding. `connect.ts` opens the one localhost `ws://127.0.0.1:<port>` socket and its Chord client host, takes process-owned HostHealth first, and bounds that handshake with a soft warning and a hard readiness deadline. Ready UUID generations acquire and release directory/workspaces/settings/schedule/lsp handles without replacing the health socket. `web-socket.ts` adapts the DOM `WebSocket` to Chord's structural `WebSocketLike`. `client.ts` turns that internal `LocalLink` into the page-facing `LocalClient`: every method is a typed call that answers or carries the host's cause. `recovery.ts` owns the drop/reopen policy and the terminal-refusal latch, and `index.ts` is the package's only barrel.

## Interface

- `connect.ts`: `openLocalLink(port = CHORD_PORT, options: OpenLocalLinkOptions)` and its `LocalLink` (health, optional generation-bound runtime handles, `session(id)`, `onLost`, `close`); `OpenLocalLinkOptions` (`readyWarnMs`, `readyTimeoutMs`, `warn`); `READY_WARN_MS` (3000), `READY_TIMEOUT_MS` (15000); `ReadinessTimeoutError`; `terminalConnectionFailure(error)` (`connect.ts:27-121`).
- `web-socket.ts`: `webSocketLike(socket: WebSocket)` returns Chord's `WebSocketLike` over the browser socket (`web-socket.ts:webSocketLike`).
- `client.ts`: `connectLocal(port = CHORD_PORT)`, `connectRecovering(port = CHORD_PORT)`, `isSessionActiveRefusal(cause)`, `classifyScheduleCreationFailure(cause)` (`refused`/`conflict`/`unknown`), `RuntimeUnavailableError`; `LocalClient.health`/`subscribeHealth`/`generation`/`recoverHost(request)` and positional `recoveredInputsPage(sessionId,cursor?)`/`resubmitRecoveredInput(sessionId,id)` wrappers; types `LocalClient`, `SessionHandle`, `DirectoryHandle`, `CallContext`, `SessionCall<T>`, `SessionRun<T>`, `DirectoryRun<T>` (`client.ts:30-555`).
- `recovery.ts`: `createRecoveringLink<T>(options)` and `RecoveringLink<T>` (`phase`, `failure`, `current`, `subscribe`, `setOnline`, `start`, `reconnect`, `close`), `RecoverableLink`, `ConnectionPhase`, `ConnectionFailure`, `TERMINAL_CONNECTION_CODES`, `RecoveryTiming`, `backoffCap`, `backoffDelay` (`recovery.ts:14-112`).
- `index.ts`: the public barrel. It re-exports the connection functions, the failure types, the readiness error and `PluginError`; `openLocalLink`, `LocalLink`, `RecoveringLink` and the backoff helpers stay package-internal (`index.ts:1-16`).

## Invariants

- One session call opens the handle, runs in the host's root scope, and releases the handle in `finally`; an open or call failure becomes `{ status: "failed", cause }`, never a thrown caller (`client.ts:throughSession`).
- `SessionCall` has three cases, but this module constructs `ok` and `failed` only; `skipped` is for callers that have no link or no granted handle (`client.ts:SessionCall`).
- A subscription delivers `watchable.value` first, then later values; a revision that landed between the read and the watch is delivered once, and the disposer stops the watch (or stops it on arrival) (`client.ts:subscribe`).
- `subscribeWorkspaces` withholds the `WorkspaceState` until all four members — rows, archived ids, pinned ids and `home` — have a value (`client.ts:subscribeWorkspaces`).
- `close()` releases process-owned health plus any five ready-generation handles before closing host/socket; `onLost` fires once after physical open, never on deliberate close. Health unavailable is a connected state, not a transport retry (`connect.ts:notifyLost`, `connect.ts:close`).
- The Chord link is created before the socket opens so the host's hello frame cannot be lost, and the client serves an empty publication — the parent link is its only path to the host's objects (`connect.ts:128-203`).
- The DOM socket crosses the Chord boundary through `webSocketLike`, which validates the browser's `binaryType` values and passes listeners through unchanged; no `as unknown` cast of the socket exists (`web-socket.ts`).
- `isSessionActiveRefusal` matches only `PluginError` with `code === "session-active"`; any other failure is rendered as the host's own words (`client.ts:isSessionActiveRefusal`).
- Terminal refusals are exactly `contract_mismatch` and `forbidden`; everything else (a dropped socket, a timeout, a host not up yet) is retryable (`connect.ts:terminalConnectionFailure`, `recovery.ts:TERMINAL_CONNECTION_CODES`).
- Recovery: attempt 1 caps at 500ms and doubles to a 10s cap, each wait is 50–100% of its cap, and a successful grant resets the attempt (`recovery.ts:backoffCap`, `recovery.ts:backoffDelay`, `recovery.ts:openNow`).
- Offline suspends new retries without dropping a granted link; a terminal failure latches `failed` (no retry, no `reconnect`, reload only); `start()` runs once and `close()` stops retries (`recovery.ts:setOnline`, `recovery.ts:failTerminal`, `recovery.ts:start`).
- `subscribeSessionView` opens asynchronously and releases the handle when unsubscribed before or after opening; a failed open is swallowed and leaves the frame empty (`client.ts:subscribeSessionView`).
- A caller's `AbortSignal` is carried into the root scope, so an aborted superseded query releases the host wait instead of leaving it running (`client.ts:run`).

## Side Effects

- Opens one browser `WebSocket` to `ws://127.0.0.1:<port>` and constructs one Chord client host; no HTTP call, SSE, fetch or storage access exists in this directory (`connect.ts:129`, `connect.ts:194`).
- Acquires health once per link, runtime globals once per ready generation, plus a `Session` reference per call or subscription; all old watches and globals retire on UUID changes. Recover is sent only by the explicit wrapper, never by physical reconnection (`connect.ts:openLocalLink`, `client.ts:throughSession`).
- Schedules and clears the readiness warning/deadline timers and, by default, the recovery `setTimeout`/`clearTimeout`; adds a socket `close` listener (`connect.ts:145-177`, `recovery.ts:115-120`).
- Logs the slow-readiness warning with `console.warn` and Chord client errors with `console.error`; nothing else is written (`connect.ts:123-127`, `connect.ts:195-197`).
- Closes the current link on loss, terminal refusal, reconnect or close (`recovery.ts:146-269`).

## Verification

- Run: `pnpm --filter @durable-agents/client-connection test`
