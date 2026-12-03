# @earendil-works/chord

> An object runtime across processes: contracts and facets, hosts that serve objects, references that reach
> them from other hosts, and JSON links that carry calls and state as a snapshot plus per-member deltas.

- Package: `@earendil-works/chord` `1.7.0` ([immutable upstream](https://github.com/earendil-works/pi/tree/fb0fe823539f6d04850f6e34748c01f01f212e1f), published 2026-11-27).
- Source of record: the installed tarball's `dist/` declarations and its `docs/design.md` and
  `docs/decisions.md`, not the release notes. 1.7.0 remains **Chord v2**; v1 was deleted in 1.5.1, so the root
  is the v2 API and there is no v1 entry point left.
- Status in durable-agents: **pinned at 1.7.0 on the v2 surface**. The backend gateway and the browser
  connection both run the v2 surface; the browser transport remains the localhost Chord WebSocket. The
  migration decision, its rejected alternatives and its deliberate behavior changes are recorded in the retired notes corpus (git history);
  this page states the resulting API.

## 1.7.0 update

The published 1.6.0→1.7.0 declarations remove per-caller variants and add grantable members and flags
(upstream `docs/slice-15.md`). This product had exactly one variant per remote (`local`), no admission and
no grantable members, so the migration keeps the same object shape for every caller:

- **One shape per remote contract.** `remote(name, { version, params, hostAddress, admission?, state,
  methods, events, flags })`; `variants`, `ref.variant`, `useVariant`, `Held` and `RefIn` are gone. Each of
  the seven wire contracts hoists its former `local` members to the top level, and each gateway factory
  returns its members directly. Admission stays out of scope: the gateway still refuses a non-local
  principal in the factory, and no contract declares `admit`/`granted`/flags.
- **Protocol version 2.** Fingerprints changed (the schedule pin moved from `ee1a2abab2c62c2d` to
  `8f446bcfa34e6dbe`) and the link's `bound` entry carries `granted` in place of `variant`. A 1.6.0 host
  and a 1.7.0 page refuse each other at hello with a protocol error instead of failing later; the
  supported deployment remains the matching page and host build replaced together.
- **Same contract versions.** Versions are not bumped for the variants removal upstream, and none of the
  seven contracts changes an argument or result schema here. There is no `accepts` table to drop.
- **Per-caller grants and flags are available but unused.** A right that is no call on the object (an
  export, a moderation verb) now has a home; adopting one is a separate product decision.

## 1.6.0 update

The published 1.5.2→1.6.0 artifacts add `denied`, events/queries, optional hello call windows and
configurable admission. Events, queries and admission features are not adopted by this product.

- The user selected the upstream default `callWindow` of **10,000 per origin on an untrusted link**,
  rather than a 256 override. This is not a host-wide resource or throughput guarantee; existing
  downstream job, output, queue and cancellation limits still apply.
- Remote references share holds; releasing one owner must not invalidate another owner. Duplicate
  derive frames within one commit are fixed upstream, preserving final committed derived state.
- Protocol version is still **1**, and existing contracts without events/queries retain fingerprints.
  Neither fact detects this package-version change: do not promise an automatic old/new refusal.
  Matching browser and host builds are required; close all tabs/clients before replacing the host and
  reopen only against its matching page build. Mixed-version probes and rolling compatibility remain
  deferred in [#217](https://github.com/yotamelkaslasy/durable-agents/issues).
- Telemetry store schema stays **version 2**; no telemetry-store migration is needed for this bump.

Source explanation: [host](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/chord/src/host/host.ts),
[protocol](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/chord/src/data/errors.ts)
and [fingerprints](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/chord/src/contracts/fingerprint.ts).

## What v2 is

A **contract** is a runtime value naming an object type: its version, the params that select an instance,
the address of the host that serves it, and per-variant state and method schemas. A **facet** is a plugin's
declarations for one host — the types it serves and its registry contributions. A **host** serves facets
over **links**; every caller gets a **reference**, never the object, whether the object is local or reached
over a link. Objects own **documents** (named JSON roots written in transactions), **derives** (pure values
computed from watchables), **natives** (in-process resources opened during activation), **follows** (another
runtime's synchronous observer adapted to a watchable) and **jobs** (owned work that outlives the call that
started it). The **store** persists documents and table rows for a host that supplies one; this repository
uses none (its truth is the durable harness behind the objects). State crosses a link as a snapshot followed
by deltas; every call carries a typed **principal**, and objects are keyed per principal key. Reload and
plugins exist — this one-process repository never uses them.

## Entry points

v2's root is the v2 API. There is no `/old`, `/next` or `/node` export; `/http`, `/workers`, `/plugins`
and `/app` are v2's own modules, as listed by the installed `package.json` `exports`.

| Subpath | Contents | Used here |
| --- | --- | --- |
| `@earendil-works/chord` | contracts (`local`, `remote`, `method`, the schema builders, `hostKind`), data (`ChordError`, `isChordError`, `PluginError`, `forbidden`, `invalid`, `broken`, `Principal`), documents (`defineState`, `Tx`), host (`createHost`, `defineFacet`, `FacetHost`, `FacetSelf`, `Ctx`, `Reference`, `Held`, `RefIn`, `RootOptions`, `ServeOptions`), jobs, link, registries, state (`constant`, `mapShared`, `Writable`), store, surfaces, the telemetry schema | Yes — contracts, gateway, client, telemetry |
| `/context` | `BACKGROUND_CONTEXT`, `withAbortSignal`, `withCancel`, `withTelemetry`, `traceIn`, `awaitWithContext` | Yes; every host and client call takes a context |
| `/delta` | `diffRevisions`, `applyImmutable`, `encoder`/`decoder`, `PendingOps` | Yes; followed feeds diff owned JSON copies |
| `/json` | `JsonValue`, `JsonRepresentation`, `copyJson`, `isJsonValue` | Yes; values are copied at every seam |
| `/watch` | `Watchable`, `WatchHandle`, `NativeWatchable`, `NativeWatchHandle`, `WatchCall`, `WatchEnd` | Types only; documents and references expose watches |
| `/sqlite` | portable `SqliteDatabase`, `SqliteExecutor`, `applySqliteMigrations` | Through `/sqlite/node` |
| `/sqlite/node` | `openNodeSqliteDatabase`, `NodeSqliteDatabase` | Yes; the backend opens `telemetry.sqlite` |
| `/telemetry-sqlite` | `createSqliteTelemetry` — the buffered recorder and read store, version 2 | Yes; the backend's recorder |
| `/telemetry-sqlite/node` | `openTelemetryStore(path)` — a read-only opener that never migrates | No; the repo's reader opens `node:sqlite` read-only itself |
| `/compression` | `nodeCompression` — the synchronous compressor a Node host takes | Yes; the gateway's host |
| `/output` | `OutputBuffer`, `Progress` | No; pi-durable uses it |
| `/http`, `/workers`, `/workers/child`, `/plugins`, `/plugins/runtime`, `/app`, `/app/files`, `/surfaces`, `/web`, `/react`, `/tui`, `/tui/launcher`, `/sync`, `/sqlite/cloudflare` | v2's HTTP, worker, plugin, app-kit, client-surface and experimental sync components | No; this repo has one socket, no HTTP surface and no plugins |

The package README is the complete entry table. `esbuild`, `ws` and `react` are optional peers of the
modules that use them; only `ws` (the gateway's server) is a repo dependency.

## Contract declarations

A remote contract is a declaration, not a class. The repo's shape
([`packages/contracts/src/wire/index.ts`](../../../packages/contracts/src/wire/index.ts)):

```ts
const Session = remote("durable-agents.session", {
  version: 1,
  params: { id: str() },                       // selects the instance
  hostAddress: () => CHORD_HOST_ADDRESS,       // the host kind's address; never part of the fingerprint
  variants: {
    local: {
      state: { view: jsonSchema(SessionViewSchema) },
      methods: { submit: method(SubmitArgs, SubmitResult), setModel: method(ModelArgs, ModelResult) },
    },
  },
});
```

Rules that decide call sites (`dist/contracts/declare.d.ts`, `dist/contracts/host-kind.d.ts`,
`docs/design.md` §5 "Object types"):

- **`params` is a flat record of required fields only**, built from `str()`, `int()`, `bool()` and
  `oneOf(...)`; nothing optional or nested. `Session` uses `{ id: str() }`; `Directory`, `Workspaces`,
  `Schedule`, `Settings` and `Lsp` use `{}` because one object serves the one local user.
- **`hostAddress(params)` returns an `Address`.** The repo declares one host kind,
  `CHORD_HOST = hostKind("server")`, whose address is `CHORD_HOST_ADDRESS = CHORD_HOST()`; every contract's
  `hostAddress` returns it.
- **`variants` is a map of variant name to `{ state?, methods? }`.** A remote reference's `variant` is
  narrowed to the variant its object chose. This repo declares exactly one variant, `local`, so
  `ref.variant` is the literal `"local"`.
- **A declared method's function always returns a Promise.** `method(args, result)` records the
  argument and result schemas; the factory's function is `(args, ctx) => Promise<Result>`. The repo's
  wrapper in `packages/contracts/src/wire/index.ts` adds the closed-arguments copy below.
- **Every object schema reachable from a method's arguments must be closed**
  (`additionalProperties: false`); Chord's declaration snapshot walk refuses an open argument object.
  TypeBox objects are open by default, so the repo's `method()` wrapper closes a recursive copy with
  `closedArgumentsSchema()` ([`packages/contracts/src/json-schema.ts`](../../../packages/contracts/src/json-schema.ts)).
  State and result schemas may stay open; the shared view schemas do.
- **The declaration snapshot walk refuses non-enumerable keys**, and TypeBox's `~kind` type markers are
  exactly that. `jsonSchema()` therefore hands Chord `JSON.parse(JSON.stringify(schema))` — the same JSON
  Chord always validated and fingerprinted, now with no hidden keys. It stays a type-only widening for
  callers; `Static` reads the TypeBox type as before.
- **A schema's fingerprint is computed from its JSON**, so that copy changes no fingerprint; an unchanged
  contract stays wire-compatible. A peer built against another version or fingerprint is refused at its
  hold with `contract_mismatch` (the client treats that as terminal and reloads).

| Contract | Params | Members here |
| --- | --- | --- |
| `durable-agents.directory` | `{}` | state `sessions`; eight methods (`create`, `page`, `search`, `delete`, `fork`, `rename`, `browse`, `models`) |
| `durable-agents.workspaces` | `{}` | four state members (`workspaces`, `archivedSessionIds`, `pinnedSessionIds`, `home`); the registry methods |
| `durable-agents.schedule` | `{}` | state `tasks`; `remove`, `runNow` |
| `durable-agents.settings` | `{}` | methods only: `read`, `write` |
| `durable-agents.lsp` | `{}` | methods only: `readStatus`, `warm`, `restart`, `log` |
| `durable-agents.session` | `{ id: str() }` | state `view`; the session's methods (`submit`, `abort`, `setModel`, …) |

## Hosts and facets

The server is one host at the declared address. The options the gateway uses
([`packages/host-gateway/src/gateway.ts`](../../../packages/host-gateway/src/gateway.ts) `serveGateway`):

```ts
const chord = createHost({
  address: CHORD_HOST_ADDRESS,
  principal: LOCAL_PRINCIPAL,
  principalKey: (principal) => (isLocalPrincipal(principal) ? "local" : "other"),
  compression: nodeCompression,
  onError: (error) => { /* a broken activation is the caller's own refusal: not logged */ },
});
```

- **A facet declares; it does not activate.** One `defineFacet` serves all six contracts:
  `host.serve(Type, factory)` where the factory declares with `self` and returns
  `{ variant: "local", members: { … } }`. The facet's setup body is valid only while it runs.
- **`await chord.load([{ name: "@durable-agents/host-gateway", facet }], BACKGROUND_CONTEXT)` runs once,
  before any socket binds.** `load` publishes every declaration in one batch, then waits for the first
  outcome of the host-lifetime objects — `local` types with empty params. This repo serves only `remote`
  types, so its objects activate on their first hold instead; a `failed` entry names a plugin left out, and
  the gateway closes the host and throws rather than serve a partial surface.
- **Each accepted socket becomes a child link**: after the loopback and `Origin` checks,
  `chord.accept(webSocketLink(socket), { principal: LOCAL_PRINCIPAL }, BACKGROUND_CONTEXT)`. v1's
  `acceptWebSockets(server, host, options)` is gone.
- **Shutdown closes the socket server first, then `await chord.close(BACKGROUND_CONTEXT)`.** `close` is
  async: it ends every object and drains its natives.
- **A client host has no address and no principal.** It is a host that serves nothing:
  `createHost({ onError })`, `await host.load([])` (nothing to load), then
  `host.connect(link, { principal: LOCAL_PRINCIPAL }, context)`. Afterwards `host.get(Type, params, context)`
  returns a hydrated `Reference` and `host.root(fn, context)` runs code in a sealed root scope.
- **One parent link per host.** `connect` throws while a link is open; the link bind is per host, so this
  repo's recovery opens a fresh host and link per attempt instead of reconnecting the old host (the
  references and the root scope died with it).

The host surface this repo touches: `load`, `accept`, `connect`, `get`, `hold`, `root`, `close`
(the rest — `reload`, `route`, `revoke`, `references`, `registry`, `activity`, the store import/export
methods — is unused). `readyTimeout` (60 s default) bounds an activation before `get` rejects; this app's
browser readiness funnel is shorter (see the gotchas).

## References and watch semantics

- **`host.get` resolves with a live, hydrated `Reference<C>`**: the contract's members plus
  `ref.variant`, `ref.state` (a `NativeWatchable` loading/live/failed/released), `ref.retry()` and
  `ref.release()`. `host.hold` returns a `Held<C>` at once whose `variant` may still be undefined.
- **A state member is a `Watchable`.** `ref.view.value` is the current immutable revision;
  `ref.view.watch(ctx)` returns a `WatchHandle` whose `.value` is the acquisition revision, and
  `watch.start(listener)` delivers **only later changes** — never the current value. The listener gets one
  `WatchCall` at a time: `{ kind: "value", value, ops, retired }` or `{ kind: "failed", error }`;
  changes made while it runs are folded into the next call.
- **So a subscriber reads `.value` first, delivers it, then opens the watch and delivers one more frame if
  the acquisition revision differs from what it already delivered.** The client does exactly that in
  [`packages/client-connection/src/client.ts`](../../../packages/client-connection/src/client.ts)
  (`subscribe`), and the gateway tests' `onceValue` helpers mirror it.
- **Releasing a reference can end its object.** Chord keeps a released object live for the serve option's
  `linger`; this repo's Session serve passes `{ linger: 30_000 }` so a revisited page re-holds a warm
  object. v1's client-side linger cap is gone (see the gotchas).
- **A method's answer follows its state.** Before a host sends a `result`, it sends the state still waiting
  for the window, so a caller that renders state sees the changes the answering host committed. The repo
  still writes its document before returning from a method (see below), which makes the ordering local.

## Documents, derives, natives and follows

The gateway is the canonical pattern for the v2 object model
([`packages/host-gateway/src/gateway.ts`](../../../packages/host-gateway/src/gateway.ts),
[`packages/host-gateway/src/feeds.ts`](../../../packages/host-gateway/src/feeds.ts)):

| v2 concept | What it is | Gateway usage |
| --- | --- | --- |
| Document | `defineState(name, { schema, version, initial, migrate? })` + `self.state(def)`; a JSON **object** root written in transactions (`handle.change(draft => …, ctx)`, or `self.tx` for a multi-document change) | `SessionListState = { list }`, `WorkspaceRegistryState = { workspaces, archivedSessionIds, pinnedSessionIds, home }`, `ScheduleState = { tasks }` |
| Derive | `self.derive([sources], compute)`: pure, synchronous, JSON; recomputes when a source changes and the wire receives only the diff | `sessions: self.derive([sessions], v => v.list)`; the Workspaces registry projects each of its four fields as its own derive so the wire delta stays per member |
| Native | `self.open(open, close)`: opened during activation after earlier natives, closed in reverse when the attempt ends; `broken()` from `open` refuses for good | `Session.view` opens `openViewFeed(runtime, id)`; an unknown session throws `broken(...)`, so `get` fails at once instead of waiting out `readyTimeout` |
| Follow | `self.follow(attach)`: adapts another runtime's observer to a watchable; `attach` returns the opening value and a detach | `self.follow(followFeed({ open, copy }))` over the harness session-list, workspace-registry and schedule feeds; also over the already-opened session view feed |
| Routine | `self.on(source, handler)` (or `self.onLive`): runs on each source value; each write it makes is one transaction | `self.on(self.follow(followFeed(...)), (call, ctx) => sessions.change(...))` keeps the document in step with the external feed |
| State member | the factory's returned `members` map; the reference exposes it | `view`, `sessions`, the four registry fields, `tasks` |

Two details that the repo's tests pin:

- **The document root must be a JSON object**, so a wire array lives under one field and is projected by a
  derive. Derives diff their values, so the page still receives a per-member delta rather than a rebuilt root.
- **`followFeed` diffs owned JSON copies.** The followed value is copied at the seam, `copyJson` is taken
  once per frame, and `diffRevisions(previous, next)` produces the delta ops; a root replacement is the
  tracker's fallback when nothing narrower survives. Pinned by
  [`packages/host-gateway/src/feeds.test.ts`](../../../packages/host-gateway/src/feeds.test.ts) and the
  end-to-end gateway suite ([apps/backend/src/gateway.test.ts](../../../apps/backend/src/gateway.test.ts)).
- **A method writes its document before answering.** Every mutating gateway method re-reads the feed and
  commits the state change before returning, so its answer is preceded by the state it caused.

Jobs (`self.job`) and registries are unused here; pi-durable's own jobs cover the harness work.

## Errors

Chord v2 keeps the wire error vocabulary closed and small. The app's own refusals travel as a plugin error.

| Throw site | What the caller receives |
| --- | --- |
| Chord's own failures | A `ChordError` whose `code`/`reason` pair is in the fixed table (`dist/data/errors.d.ts`, `CHORD_ERROR_REASONS`): `invalid` (`args`, `params`, `member`, `host_address`, `reentrant`, `read_after_bulk`, `cycle`), `contract_mismatch` (`updating`), `forbidden` (`revoked`), `gone`, `not_ready`, `released`, `too_large`, `unavailable` (`locked`, `park_timeout`, `busy`, `storage_failed`, `undeclared`, `version`, `reload_cycle`), `aborted` |
| App-defined refusal codes | `new PluginError(code, message, details?)`: its code, message and JSON details cross a link and the consumer rethrows a `PluginError`. The gateway's `"input"`, `"session-active"`, `"queue-item-not-found"`, `"steer-unavailable"` and the `SCHEDULE_*` user refusals are these |
| A host fault | A plain `ChordError({ code: "unavailable", message, details: { reason: code } })`; the domain code rides in `details.reason` because v2's `unavailable` reasons are Chord's own |
| The page's own argument mistake | `invalid("args", message)`: the value or format the method validated |
| An unknown session reference | The native's `open` throws `broken(...)`, so the activation is broken; the reference's `get` rejects at once. Chord re-opens a broken activation only into its own codes, so the gateway maps the plugin refusal back to `invalid("args", message)` |
| A refused principal | `forbidden(message, details?)` |

The page now sees the host's raw message. v1 prefixed it with `code/reason: `; v2 does not.
[`packages/host-gateway/src/errors.ts`](../../../packages/host-gateway/src/errors.ts) is the one mapping
from the host's typed errors to these vocabularies, and the gateway tests pin the resulting codes.
`@durable-agents/client-connection` re-exports `PluginError` and `isSessionActiveRefusal` checks its
`code` ([client.ts](../../../packages/client-connection/src/client.ts)).

## Links, codecs and compression

- **A `Link` moves bytes**: `send(message: Uint8Array)`, the one `onMessage(listener)`, the one
  `onClose(listener)`, and `close()`; messages that arrived before the listener was set are delivered to it
  first. Chord ships `memoryLinkPair()` (tests), `ipcLink(channel)` (Node child processes) and
  `webSocketLink(socket)` (the browser and the server), plus `binaryCodec`/`textCodec` for the frame
  encoding; the host link announces its `hello` and protocol version over them. This repo uses only
  `webSocketLink`.
- **`webSocketLink` must be constructed before the socket opens.** Chord's host sends its hello as soon as
  it accepts the link, and neither the DOM `WebSocket` nor `ws` buffers message events for a listener
  added later; a link built after `open` can lose the handshake and the reference waits forever ("did not
  become live"). The link itself queues sends until the socket is open. The client therefore creates the
  link immediately after the `WebSocket`
  ([`packages/client-connection/src/connect.ts`](../../../packages/client-connection/src/connect.ts)
  `openLocalLink`); the server creates one per accepted socket.
- **`createHost({ compression: nodeCompression })`** deflates JSON parts above 16 KiB that a Node host
  originates, once; a browser host without a compressor inflates deflated parts asynchronously and later
  messages on that link wait in order. The gateway uses it so the large session-view frames stay small.
- **The handshake carries the wire protocol version** (`dist/data/errors.d.ts` `PROTOCOL_VERSION`,
  currently `1`) and the host's call window (see gotchas); peers of different versions refuse the link.
  Nothing is replayed after a drop: a reconnect is a fresh snapshot.
- **Frames are JSON.** The gateway caps a frame at 4 MiB (`ws` `maxPayload`) and closes an oversized
  frame before Chord parses it.

## Telemetry store (v2)

`createSqliteTelemetry(db, { retentionMs?, maxQueuedSpans? })` is the buffered recorder and read store
(the installed tarball's `dist/telemetry-sqlite/index.js` and `dist/telemetry-sqlite/schema.js`).
The version is 2, recorded in a one-row metadata table:

```sql
CREATE TABLE telemetry_schema (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  version   INTEGER NOT NULL CHECK (version >= 0)
) STRICT;                                   -- one row: (1, 2)

CREATE TABLE telemetry_spans (
  id TEXT PRIMARY KEY, trace_id TEXT NOT NULL, parent_id TEXT, name TEXT,
  started_us INTEGER, ended_us INTEGER NOT NULL,
  attributes TEXT, events TEXT, links TEXT, status TEXT
);
-- indexes: telemetry_spans_ended_us, telemetry_spans_trace_started(trace_id, started_us),
--          telemetry_spans_started_us
```

- **Span times are integer microseconds** (`started_us`/`ended_us`); metrics are unchanged from v1
  (`interval_ms`, a series key, count/sum/min/max per ten-second interval), and a span event's
  `events[].time_ms` stays in milliseconds relative to the span start.
- **A recorder opening a version 1 file migrates it in place, atomically**: one writable transaction
  (SQLite's `BEGIN IMMEDIATE` on the Node driver) creates the `_us` table, copies rows with
  `round(ms * 1000)`, drops and renames the old table, recreates the indexes and records version 2.
  Retention then prunes migrated rows older than 7 days at the first flush.
- **The backend recorder needed no code change**: `openBackendTelemetry` passes the opened database to
  `createSqliteTelemetry`, which migrates on open
  ([`apps/backend/src/telemetry.ts`](../../../apps/backend/src/telemetry.ts)).
- **`openTelemetryStore(path)`** (`/telemetry-sqlite/node`) opens the file read-only: it never writes,
  migrates or creates it, and rejects a file holding no store or another version. This repo does not use it;
  its operator reader opens `node:sqlite` read-only and validates the store version itself.
- **Retention is seven days by default**, pruning spans by `ended_us` and metric intervals by
  `interval_ms` at every flush; `ingest(batch)` lets other processes' spans join a store without
  overwriting a stored span id.

The operator reader and CLI read the microsecond columns and present milliseconds: durations are computed
from the integer microseconds (`(ended_us - started_us) / 1000`) and `--since` multiplies the millisecond
window by 1000 for its queries. A version 1 file is refused until the backend opens it once with telemetry
enabled; the exact refusals are in
[pi-telemetry.md § Local inspection](./pi-telemetry.md#local-inspection-operator-cli).

## Using it in durable-agents

The repository uses Chord in exactly the intended shape; treat these as the canonical patterns.

| Where | Pattern | Repo file |
| --- | --- | --- |
| Backend host | `createHost({ address: CHORD_HOST_ADDRESS, principal: LOCAL_PRINCIPAL, principalKey, compression: nodeCompression, onError })` | [gateway.ts](../../../packages/host-gateway/src/gateway.ts) `serveGateway` |
| Backend facet | One `defineFacet` serving `Directory`, `Workspaces`, `Schedule`, `Settings`, `Lsp`, `Session`; each returns `{ variant: "local", members }`; one `chord.load(...)` before the sockets | [gateway.ts](../../../packages/host-gateway/src/gateway.ts) |
| State documents | `defineState` object roots + `self.state`; `self.derive` projects each wire member | [gateway.ts](../../../packages/host-gateway/src/gateway.ts) |
| Followed feeds | `self.follow(followFeed({ open, copy }))` + `self.on` writing the document; `diffRevisions` on owned JSON copies | [feeds.ts](../../../packages/host-gateway/src/feeds.ts) `followFeed` |
| Session view | `self.open` the opened view feed (unknown session → `broken`), `self.follow` its values as the state member; serve option `{ linger: 30_000 }` | [gateway.ts](../../../packages/host-gateway/src/gateway.ts) Session serve |
| Error vocabulary | `PluginError` for app codes, `ChordError unavailable` + `details.reason` for host faults, `invalid("args")` for argument errors, `broken()` for an unknown-session activation | [errors.ts](../../../packages/host-gateway/src/errors.ts) |
| Browser transport | Loopback + `Origin` check, then `chord.accept(webSocketLink(socket), { principal }, ctx)` per socket | [gateway.ts](../../../packages/host-gateway/src/gateway.ts), [network.ts](../../../packages/host-gateway/src/network.ts) |
| Web client | `createHost({ onError })`; `await host.load([])`; `host.connect(link, { principal }, ctx)`; `host.get`/`host.root`; release the granted references on close | [connect.ts](../../../packages/client-connection/src/connect.ts) `openLocalLink` |
| Link before open | `webSocketLink(socket)` immediately after the `WebSocket`, before `open` | [connect.ts](../../../packages/client-connection/src/connect.ts) `openLocalLink` |
| Readiness and recovery | 3 s soft warning, 15 s hard deadline, a fresh host + link per attempt, terminal codes `contract_mismatch`/`forbidden` | [connect.ts](../../../packages/client-connection/src/connect.ts), [recovery.ts](../../../packages/client-connection/src/recovery.ts) |
| Watch subscription | Read `.value`, deliver, open the watch, deliver once more if the acquisition revision differs | [client.ts](../../../packages/client-connection/src/client.ts) `subscribe` |
| Contracts | `remote(name, { version, params, hostAddress, variants })` + the `method()` wrapper applying `closedArgumentsSchema(jsonSchema(...))`; `CHORD_HOST_ADDRESS` and `LOCAL_PRINCIPAL` | [wire/index.ts](../../../packages/contracts/src/wire/index.ts), [json-schema.ts](../../../packages/contracts/src/json-schema.ts) |
| Telemetry recorder | `openNodeSqliteDatabase` → `createSqliteTelemetry` (migrates store v2 on open) → harness context | [telemetry.ts](../../../apps/backend/src/telemetry.ts) |
| Telemetry reader/CLI | Read `started_us`/`ended_us`, present milliseconds, refuse a v1 file with the migrate remedy | [reader/open.ts](../../../apps/backend/src/telemetry/reader/open.ts), [cli/execute.ts](../../../apps/backend/src/telemetry/cli/execute.ts) |

Under the repo's constraints:

- **Keys and storage stay in the backend.** The host serves copied values (`copySummary`, `copyView`,
  `copyWorkspaceRow`), never a raw harness document; Chord cannot leak a field its contract does not
  describe ([copy.ts](../../../packages/host-gateway/src/copy.ts)).
- **No second carrier.** The browser has one WebSocket; a reconnect is a fresh snapshot, not a replay, and
  the page reloads on a terminal contract mismatch.
- **A method result is not proof of state.** Read the state the reference publishes; the result may be the
  answer to the call, not the current view.
- **The v1 `dev` host option is gone**, and v2 has no per-write development validation to turn off.
- **No `pi-agent-core`.** Chord has no agent concepts; the durable harness runs behind the objects as
  application code, as `runtime` does in the gateway.

## Gotchas

- **One parent link per host.** `connect` is per host and throws while the previous link is open; a
  client reload or reconnect is a new host with a new link, not a second `connect` on the old one. This
  repo's recovery does exactly that per attempt.
- **No client-side linger.** v1 kept a released session binding warm on the browser side with a cap; v2
  has none. The cost moved to the server's Session serve option `{ linger: 30_000 }`: a released object
  stays live for a revisit with its documents and dependencies. One page per host means the old cap (four
  warmed bindings) has no equivalent.
- **The 32-call peer cap is gone.** The 1.5.2 fixed 256-call window is historical; 1.6.0 defaults to
  10,000 per origin on an untrusted link (`dist/host/host.js`). A call past the window waits for room
  instead of the old `unavailable/too_many_calls` refusal. The gateway suite pins that a burst past the
  old limit is admitted ([gateway.test.ts](../../../apps/backend/src/gateway.test.ts)).
- **An activation is `broken`, `transient` or `waiting`.** `get` waits through a transient or waiting
  dependency until `readyTimeout`; a broken one rejects at once. `broken()` from a native `open` is the
  app's "this will never work" signal — the gateway uses it for an unknown session so the page's `get`
  fails immediately instead of waiting 60 s.
- **The browser's own deadline is shorter than Chord's.** The client funnel's 15 s hard deadline
  ([connect.ts](../../../packages/client-connection/src/connect.ts)) covers the socket and every grant; a
  host that is merely slow is retried, and the retry is what eventually surfaces.
- **v1 is gone.** `acceptWebSockets`, `hostNamed`/`hostFamily`, contract `input`, `Ref`, `self.state`
  cells, `self.resource` and `self.on(name, source, select, handler)` have no v2 equivalent under those
  names; the replacements are above (`host.accept`, `hostKind`/`hostAddress`, `params`, `Reference`,
  `defineState`/`self.state(def)`, `self.open`, `self.on(source, handler)`). The 1.5.1 changelog's
  "v1 moved unchanged to `/old`" line did not ship; the next entry — v1 removed — is what happened.
- **The wire error table is closed.** An app code cannot ride as a `ChordError`; use `PluginError` for a
  refusal the app defines, `invalid` for an argument mistake, and `unavailable` with
  `details.reason` for a host fault the page must not read as its own.
- **A reload is not a reconnect.** Nothing is replayed after a reload, a link drop or a reconnect:
  subscribers get a reset snapshot. Reload does restart every affected object
  (`reloadDrainTimeout`, 5 s default); this app never reloads.
- **A slow consumer is bounded.** Changes made while a watch listener runs are folded into the next call;
  past 10,000 pending ops the call gets one root replacement, so treat a reset as "this is current".
- **Package versions are not a handshake guarantee.** Protocol mismatches can refuse, but 1.5.2 and
  1.6.0 both announce protocol 1 and the existing contracts retain fingerprints. Use the matching-build
  cutover above; do not rely on `contract_mismatch` to detect this upgrade.

## Source map (in the installed tarball)

- `docs/design.md` §2 "Concepts", §5 "Object types", §7 "References", §9 "Documents", §11 "Kinds of
  state", §12 "Derives", §13 "Natives", §16 "The facet", §22 "Wire", §29 "Telemetry" — the rules.
- `dist/contracts/declare.d.ts` — `remote`/`local` and the declaration checks; `dist/contracts/host-kind.d.ts`
  — `hostKind` and addresses.
- `dist/host/host.d.ts` — the whole host surface and `HostOptions`; `dist/host/facet.d.ts` — `defineFacet`,
  `ServeOptions` (`linger`, `untraced`); `dist/host/reference.d.ts` — `Reference`/`Held`.
- `dist/host/attempt.d.ts` — `Self`: every declaration (`state`, `derive`, `open`, `follow`, `on`, `job`).
- `dist/documents/definition.d.ts` — `defineState` and its version/migration rules.
- `dist/data/errors.d.ts` — the closed error table, `PluginError`, `invalid`, `forbidden`,
  `PROTOCOL_VERSION`; `dist/data/failure.d.ts` — `broken` and the failure causes.
- `dist/link/index.d.ts` — links, codecs; `dist/remote/host-link.js` — the announced call window.
- `dist/watch.d.ts` — `Watchable`/`WatchHandle`/`WatchCall`/`WatchEnd`, the acquisition-revision semantics.
- `dist/telemetry-sqlite/index.js`, `dist/telemetry-sqlite/schema.js`, `dist/telemetry-sqlite/node.d.ts` —
  the store, its migration and its read-only opener.
