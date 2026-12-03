# Gateway Source

## Overview
The Chord server adapter: one localhost WebSocket that serves stable `HostHealth` and
runtime-backed `Directory`, `Workspaces`, `Schedule`, `Settings`, `Lsp` and `Session` contracts.
It consumes the structural `GatewayRuntimeController` port; each admitted invocation captures
one `GatewayHost` generation (`gateway.ts:serveGateway`, `port.ts`). It is not a second runtime:
the wire method schemas live in `@durable-agents/contracts`.

## Interface
- `serveGateway(controller: GatewayRuntimeController, port = CHORD_PORT): Promise<Gateway>`; `Gateway` is
  `{port, drainGeneration(generation), close()}` (`gateway.ts`). The drain joins every tracked
  external follow before the controller permits a replacement. `index.ts` re-exports it with `copyView`,
  `copyWorkspaceRow` and `emptyView`.
- `GatewayHost` (`port.ts`) is the host-only structural port: session list/page/search/delete/fork/
  create/watch, workspace registry and ordering, activity, archive/pin, catalog models, browse, LSP
  status/warm/restart/log, schedules list/remove/runNow/watch, settings read/update, and the
  per-session view/watch/submit/queue/continue/model/thinking/abort/acknowledge/loadEarlier/compact/
  workspaceTree/fileReferences/sessionReferences/gitChanges/permission/planMode/goalCommand/approve/
  deny/reviewPlan/answerQuestion/cancelJob/jobOutput/skills/skillContent/recoveredInputsPage/
  resubmitRecoveredInput methods. The controller owns health, the active generation, explicit
  Recover admission and the registered invocation drain.
- The existing `Session.submit` carries optional `checkout` intent as the trailing `GatewayHost.submitSession` argument; the call context cancels admission/approval, not an already-admitted run (`gateway.ts`). No second checkout method exists.
- Chord state documents `host-health`, `session-list`, `workspace-registry` and `schedule` (`gateway.ts`), each
  projected by a `derive` member and kept current by a `self.follow` feed.
- Follow plumbing: `openFeed`, `openViewFeed`, `followFeed` and `Feed<T>` (`feeds.ts`).
- Copy helpers: `copyView`, `copyWorkspaceRow`, `emptyView` (`copy.ts`). `network.ts` exports
  `isLoopback`, `isAllowedOrigin`, `listen`, `boundPort`, `closeServer`, `webSocketLike`;
  `errors.ts` exports `withHostWords` and `invalidSessionError`.
- Subdirectories: none — every module in this directory is a direct file.

## Invariants
- Only a loopback peer with no browser `Origin`, or an `Origin` whose hostname is `localhost`,
  `127.0.0.1` or `[::1]`, is accepted; every served member also requires the local principal
  (`network.ts:isLoopback`, `network.ts:isAllowedOrigin`, `gateway.ts:assertLocalPrincipal`).
- Frames are capped at 4 MiB (`MAX_FRAME_BYTES`) and the server listens on `127.0.0.1` only
  (`gateway.ts`, `network.ts:listen`).
- A followed source is a hint-driven re-read, not a poll: reads are serialized, hints raised during
  a read coalesce into one follow-up, the watcher is live before the opening read, and a failed
  re-read keeps the last value and reports once (`feeds.ts:openFeed`).
- An opening feed failure rejects the feed and releases the watcher; `stop()` clears listeners and
  suppresses in-flight completions. Runtime sealing ends old Chord follow attempts with `failed`,
  releases generation-owned watchers and wakes transient activations through a retained health
  registry contribution. `drainGeneration` waits for opening attachments and reports disposal
  failures, never treating Chord's failed-follow notification alone as a stopped Host watch.
  It does not replay mutations or call Recover (`feeds.ts`, `gateway.ts`).
- Error mapping is deliberate: page-input refusals travel as `PluginError` codes (`input`,
  `invalid/args`, `session-active`, `queue-item-not-found`, `steer-unavailable`), host faults stay
  `unavailable` with `details.reason`, and the closed schedule union ends in `assertNever`
  (`errors.ts:withHostWords`, `errors.ts:invalidSessionError`).
- Every wire object is copied field by field at the seam, including health/failure, stopped-input
  previews, the optional `SessionView.submission` receipt and independently optional git summary
  facts. The page receives bounded previews, never an archived prompt payload (`copy.ts`).
- `invalidSessionError` maps `SessionCheckoutError` in one arm to the existing two-argument `PluginError` refusal: its stable code and host sentence cross unchanged; path, field, diagnostic and other payload facts stay host-side (`errors.ts`).
- The data directory is deliberately absent from `GatewayHost`; the gateway serves a copied view
  (`port.ts:GatewayHost`). A failed bind closes the Chord host before rethrowing
  (`gateway.ts:serveGateway`).
- The global `Schedule` remote publishes detached task state from post-commit hints and exposes
  idempotent `create`, `lookupCreation`, `runNow` and `remove`; edits remain service/model-tool operations. Schedule
  input/state refusals retain a stable reason, while persistence, corruption, search and delivery
  faults stay host failures (`gateway.ts`, `errors.ts:withHostWords`).
- `SESSION_LINGER_MS` keeps a released session object live for 30 s for a revisit (`gateway.ts`).

## Side Effects
- Opens an HTTP server on `127.0.0.1`, a `ws` server and a Chord host/facet; `close()` stops the
  sockets and then the Chord host (`gateway.ts:serveGateway`, `network.ts:closeServer`).
- Registers host watchers and Chord state documents, re-reads host state after mutating members, and
  writes no files itself (`gateway.ts`).
- Logs unexpected Chord host errors with `console.error`; a broken activation is not reported
  because it was answered to its caller (`gateway.ts:createHost`).

## Verification
- Run: `pnpm --filter @durable-agents/host-gateway test`
