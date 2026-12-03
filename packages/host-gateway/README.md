# @durable-agents/host-gateway

## Overview
The Chord server gateway — the only server Chord importer. It adapts the host's public capability
methods onto the Chord contracts over one localhost WebSocket and serves copied views to the page.
It is an adapter, not a second runtime.

## Interface
- Package export map: `types` and `default` point at `./src/index.ts`; there is no build emit
  (`package.json`).
- Exported surface (`./src/index.ts`): `serveGateway`, the `Gateway` handle
  (`{ port, drainGeneration(generation), close() }`), the `GatewayHost` port, and the copy helpers
  `copyView`/`copyWorkspaceRow`/`emptyView`.
- `GatewayRuntimeController` is the process-owned port consumed by `serveGateway`: stable
  `HostHealth` remains available without a runtime, while `invoke` admits each Directory,
  Workspaces, Schedule, Settings, Lsp and Session operation against one registered generation.
  Its captured `GatewayHost` is the host-only service port; wire names remain in contracts
  (`src/port.ts`, `src/gateway.ts`).
- Extension points: the global `Schedule` remote publishes detached task state from post-commit
  hints and exposes idempotent `create`, `lookupCreation`, `runNow` and `remove`; edits remain
  service/model-tool operations. Schedule input/state refusals retain a stable reason; persistence, corruption, search
  and delivery faults stay host failures (`src/gateway.ts`, `src/errors.ts`).
- Code home: [src/README.md](./src/README.md).

## Invariants
- No configuration and no settings read; the gateway serves a copied view and never the data
  directory, which is deliberately absent from `GatewayHost` (`package.json`, `src/port.ts`).
- Only this package opens the server Chord socket (`createHost`, `webSocketLink`); it never opens
  a second runtime, and the wire method schemas live in `contracts` (`src/gateway.ts`).
- Only a loopback peer is accepted, with no browser `Origin` or an `Origin` on `localhost`,
  `127.0.0.1` or `[::1]`; every served member requires the local principal (`src/network.ts`,
  `src/gateway.ts`).
- Every host answer crosses the seam as a copy: no wire object aliases host state, and every
  page-input refusal keeps a stable code while host faults stay transport failures. A store
  hard-delete refusal is a host refusal: it crosses as a `PluginError` with
  `SESSION_DELETE_BLOCKED` and the store's own message, while any other delete failure stays a host
  fault (`src/copy.ts`, `src/errors.ts`).
- `copySourcedContext` is a field-by-field allowlist: nested `copySourceFacts` covers each source variant, references are rebuilt with their stats, and skills are copied into a new list. Every new view field must be added to the copy; unknown keys never cross the wire (`src/copy.ts:copySourcedContext`, `src/copy.test.ts`).
- Followed sources are hint-driven re-reads, never a polling loop; reads are serialized and
  coalesced, and a failed re-read keeps the last value. Sealing ends old follow attempts as
  failed, removes watcher registrations and wakes transient activations through the process-
  lifetime health registry. The process joins the gateway's per-generation feed drain before
  closing a Host; a failed disposer blocks replacement. No method, mutation or Recover request
  is replayed automatically (`src/feeds.ts`, `src/gateway.ts`).
- Health/failure and stopped-input previews are copied by allowlist. Recovery draft reads are
  bounded previews; only explicit resubmission invokes the captured host (`src/copy.ts`).
- The server binds `127.0.0.1` only, caps frames at 4 MiB, and a failed bind closes the Chord host
  before rethrowing (`src/gateway.ts`, `src/network.ts`).

## Side Effects
- Opens an HTTP server, a `ws` server and a Chord host/facet; subscribes host watchers and Chord
  state documents (`src/gateway.ts`).
- Reads host state after mutating members and re-publishes derived state; it writes no files
  (`src/gateway.ts`).
- Logs unexpected Chord host errors; `close()` tears down sockets, then the Chord host
  (`src/gateway.ts`, `src/network.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/host-gateway test`
