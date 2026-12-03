# DSH web platform and wire

How deepseek-harness (DSH) assembles its browser client, what its Remote transport promises, how a generation
baseline prevents a half-applied reconnect, and where this repository stands. Citations are repo-relative to the
DSH checkout unless they name `da:`. Read [README](./README.md) first.

This is the least portable area of the survey. DSH's web platform exists to load a plugin graph into a browser
and address Host objects through generated descriptors; this repository renders one server-composed React Router
application over one Chord socket. The two transferable contracts are both about **when a frame is allowed to be
shown**: one cut per frame, and a checked sequence on a delta.

## 1. Layered ownership

`packages/client/web-client.md` states the layer table and the dependency direction — Host state → Remote
transport → Client model → UI adapter → Conversation or presentation → Slots → React — with one rule that is
worth quoting because it is a design constraint, not a style: **a presentation component never receives Cordis
`ctx`, a transport object, or another feature plugin's implementation**
(`docs/subsystems/web-client.md:12-16`).

| Layer | DSH owners | Responsibility |
| --- | --- | --- |
| Host application | business services and `packages/api/*-controller` Host entries | authoritative state, persistence, mutation ordering, access policy, stream production |
| Transport and API assembly | `client/connection`, `api/gateway`, `api/remotes` | establish a Client generation, expose generated `ctx.remote` methods and streams, forward selected events, carry cancellation and results |
| Client models | `api/session-controller/client`, `api/workspace-controller/client` | React-free mirrors of Host state, stream/unary race resolution, object identity, narrow command services |
| UI adapters | `client/ui-session`, `client/ui-workspace` | observables into root or Provider-bound Session slots; view-level navigation and status policy |
| Conversation data | `client/ui-conversation` plus target packages (`ui-chat`, `ui-trajectory`) | standard events and compacted historical runs into independent target snapshots |
| Composition | `client/ui-slots`, `ui-renderer`, `ui-layout`, feature UI | declare extension locations, derive props, bind observables, mount the tree |

**Our state is the same rule by a different mechanism.** A renderer reads contract facts only — the architecture
row *Client transcript row* states it (`da:docs/architecture.md`) — the page never receives the transport, and
`da:packages/client-connection` is the only package that imports the browser Chord transport. The layer *count*
differs because Chord supplies the client model: our "React-free mirror" is the Chord cell, not a hand-written
`SessionManager`.

## 2. Browser boot

The Host writes a composed `WebBootGraph` to `window.__DSH_BOOT__` and installs a module-loader façade before the
parser-preloaded scripts run. The module system is a lazy CommonJS table: loading a bundle registers its factory,
materializing an entry runs it with synchronous `require` over platform modules. The boot kernel creates the
module system, prefetches `immediately` entries, mounts the vendored Cordis Loader and creates every graph entry;
Cordis service injection decides activation, the module graph only decides whether synchronous imports
materialize. After the roster settles, a boot audit **rejects startup when a browser-required entry is inactive**
and warns for other inactive entries; `ui-renderer` then hydrates the boot DOM and calls the sole
`renderSlot('root')` (`docs/subsystems/web-client.md:18-22`).

**Ours is a different product shape and stays that way**: SSR-rendered routes, Vite HMR in development, one app
bundle. The only transferable idea is the audit — a required contribution that loads but never activates is a
startup failure, not a warning. We have no such roster, so nothing to audit.

## 3. The wire

**Two responsibilities, split deliberately.** The Connection owns request URL resolution, correlation, the
`/api` carrier, trust checks, exact Fetch routes and connection generations; the Gateway owns Remote dispatch,
cancellation, logical streams and selected Host event forwarding
(`docs/subsystems/web-client.md:26-34`, `docs/api-gateway.md:1-6`).

**The generation is established by an event stream, before any baseline read.** The internal `$events` logical
stream is the Connection's generation source: its opening `ready` frame carries the Host home and **establishes
the generation after Host listeners are attached, before any controller begins a baseline read**. `ctx.remote.$on()`
delivers allowlisted ordinary events to the root Client Context and scoped waterfall events to the resolved
Session Context (`web-client.md:28-32`).

**Every stream generation starts complete, then increments.** Sessions and workspaces both promise
baseline-then-increments:

- `follow()` opens with the current header, tail page, cursor and a **complete projection baseline**. History
  records carry an explicit `event` or `chunks` discriminator, and the journal validates each inclusive logical
  sequence range before the client retains the records as entries without per-record conversion. **Each physical
  generation atomically replaces the retained window from that snapshot**; standard live events then append by
  sequence, and `page()` is reserved for older history **and gap repair**
  (`docs/subsystems/web-client.md:54-60`).
- The workspace model starts every stream generation with a complete baseline followed by `upsert`, `remove`,
  `order`, `archived` and `pinned` increments, and reconnect replaces the model from the new baseline
  (`web-client.md:62-68`).
- The transient control stream starts every generation with a complete baseline and then applies projection
  updates (`web-client.md:60`).

**Typert is the generation machinery.** Business services mark methods with `@Remote`/`@RemoteScope`; the Host
build emits strict descriptors, runtime codecs, declaration merges and source maps; object parameters become wire
ids through a `TypertLookupMap`, and the Gateway resolves them before invocation. A stream method returns
`Iterable`/`AsyncIterable`/`RemoteStream<Out, In>`; each uplink item is validated with the generated `In` codec
before the Host reads it (`docs/api-gateway.md:8-40`).

**Our state:** one Chord socket. Four remotes — `durable-agents.directory`, `.workspaces`, `.settings`,
`.session` (`da:packages/contracts/src/wire/index.ts:44,83,184,200`) — with one method per verb and resource
watches carrying change hints. Chord's cell model already provides the generation contract: `subscribe` starts
with the current value, and `events` delivers `snap` then `ops` or a `reset`
(`da:docs/reference/pi/chord.md:175`). Our recovery backs off 500 ms → 10 s with each wait 50–100% of its tier,
and "ready" is the granted directory, workspace and settings handles
(`da:packages/client-connection/src/recovery.ts:1-8`). Connection recovery landed 2026-10-28.

Three consequences follow:

- The `$events` ready-before-baseline ordering is **already closed on both sides**: a Chord watch delivers the
  current value before any delta, so there is no window in which a baseline read misses an update. Diverge — do
  not build an event stream to reproduce it.
- **Our reading window is the opposite of DSH's** (candidate 1): DSH keeps it in the client and makes backfill a
  pure read with an explicit cursor; we keep one window per Session on the host, shared by every Chord holder.
- **Our frame does not have one cut** (candidate 2).

Already at parity, and therefore not candidates: partial frames (we commit one whole-value `partial` entry where
DSH streams transient chunks), the 50-entry and two-turn page minima, a cold session list that never activates an
agent, and the ready-before-baseline ordering above.

## 4. Client models

`ClientSessions → SessionManager → Session` keeps a React-free, identity-stable mirror with lazy Session
instances, projection stores, subagent catalogs and **conflict ordering between pulls and later updates**; each
`Session` owns one contiguous window, its paging, follow and prompt/control state
(`docs/subsystems/web-client.md:44-54`). Workspaces get the same shape (`ClientWorkspaceModel`,
`WorkspaceController`), and archived rows keep their ordering slots and cannot open until restored
(`web-client.md:62-68`).

**We do not mirror Host state in a client store at all** — a deliberate divergence recorded in
[architecture.md](../../architecture.md): `da:@durable-agents/client-store` holds preferences, disclosure, layout
and drafts, and session state stays Chord data. DSH's mirror exists because its transport is request/response plus
explicit streams, so someone has to reconcile a pull with a later update. Chord's cell *is* that reconciliation.

**The reading window is the one place that reasoning breaks down.** DSH's `Session` owns one contiguous window
*per client*, and backfill is a pure `page(beforeSeq, throughSeq)` read with cursor validation
(`packages/api/session-controller/README.md:42`, `packages/api/session-controller/src/types.ts:479-490`,
`journal-stream.ts:86-89,188-213,305-335`). Ours is host object state: one `windowLoaders` map keyed by session id
(`da:apps/backend/src/view/feed.ts:54-55`), `loadEarlier` moves that one feed's start and re-presents it
(`:160-170`), the gateway reaches that one closure (`:179-183`), and the wire method takes no cursor
(`da:packages/contracts/src/wire/index.ts:273-277`). Two tabs on the same session therefore share a window: one
tab's "Load earlier" moves the other's transcript. Candidate 1.

## 5. Modules, resources and slots

Client modules load an independently versioned plugin graph with cache revisions; `client-resources` scopes
resource ownership per contribution; slots declare extension locations with derived props
(`docs/subsystems/client-modules.md`, `slots.md`). Slot *mechanics* are compared in
[ui-design-system.md](./ui-design-system.md) §3. The module graph itself is rejected here: we have one bundle,
one app, and Vite HMR in development.

## 6. Candidates

1. **Move the transcript window from the shared Session object to per-client cursor pages.** Today the window
   is host object state: `loadEarlier` moves one open feed's window, which is capped at 100 turns
   (`da:packages/host-session-view/src/present.ts:1874,2064,2081`, landed `83b71a09`); each feed owns its own
   `fromEntryId` (`da:apps/backend/src/view/feed.ts:222,387-407`), only the `loadEarlier` route is shared and the
   last-opened feed wins (`:405-407`), and the wire has no cursor
   (`da:packages/contracts/src/wire/index.ts:429`). DSH keeps the window in the client and makes backfill a pure
   read with an explicit cursor, validated against the retained window. *Evidence:*
   `packages/api/session-controller/README.md:42`, `packages/api/session-controller/src/types.ts:479-490`,
   `journal-stream.ts:86-89,188-213,305-335`.
   *Lands:* `da:apps/backend/src/view/feed.ts`, `contracts/src/wire` plus the session page method and a cursor,
   `host-session-view`, `client-connection`, and the client's session-view hook. *Difference:* two tabs on one
   session still share the `loadEarlier` route, so one tab's "Load earlier" moves the other's transcript and its
   `hasMoreEarlier`. M–L / high — the presenter and the wire are the most-tested surface, and turn numbering
   (`omittedTurns`) moves to the page boundary.
2. **One frame, one cut.** Every fact in a presented `SessionView` should be read at the same committed position —
   one `asOfSeq` — so a frame cannot pair a transcript at entry *N* with a document read at *N+1*. *Evidence:*
   DSH's projection snapshot is synchronous with a **shared `asOfSeq`** and its change feed fires only when a raw
   view changes by `Object.is` (`docs/subsystems/session-projection.md:42-155,233-241`; the cache stores
   `(key, ver, seq, val)`, `packages/session/session-projection-cache/README.md:57-67`). *Lands:*
   `da:apps/backend/src/view/feed.ts` — `reloadPresentation` performs fifteen independent `remember*` reads
   before presenting (`:106-126`) and `da:apps/backend/src/view/cache.ts` holds each as its own partition.
   *Difference:* a frame can never show a plan or task list that its own transcript does not contain. M / medium —
   the reads are already cached per conversation, so the work is a cut token plus a presentation rule, but every
   `remember*` must be able to answer "as of" a commit.
3. **A connect state machine: readiness deadlines and terminal outcomes.** (Landed 2026-11-05 as DSR-14.) Today
   the opener warns at 3 s and fails at 15 s over the socket and health grant
   (`da:packages/client-connection/src/connect.ts:19-20,76-105`); a retryable carrier loss keeps the backoff,
   while `contract_mismatch` and `forbidden` latch `failed`, keep the cause and offer only a reload
   (`connect.ts:32-37`; `da:packages/client-connection/src/recovery.ts:19-27,146-155,174-188`;
   `da:apps/web/app/components/layout/connection-status.tsx:18,52-68`). DSH bounds readiness (warn 3 s, hard
   deadline 15 s including physical setup), separates a retryable carrier loss from a terminal protocol or
   business failure, and treats a host release change as terminal with only a reload clearing it. *Evidence:*
   `packages/client/connection/src/recovery-config.ts:8-19,26-31`; `remote-stream.ts:19-29` (`carrierFailed`
   versus terminal `failed`); `journal-stream.ts:118-125` (an end before the opening cursor is a protocol
   violation, not a retry); `docs/subsystems/web-client.md:79`; `packages/client/modules/README.md:49-51`.
   *Lands:* the five runtime grants acquired after health still have no deadline
   (`da:packages/client-connection/src/connect.ts:152-184`). *Difference:* a host that accepts the socket and
   publishes health can still wait on the five grants; the forever wait, the retried terminal failure and the
   discarded cause are gone. S / low — the one judgement is which Chord codes are terminal: the app latches
   `contract_mismatch` and `forbidden` (Chord v2 has no `upgrade_required` or `unknown_type`).
4. **Settings as a pushed document, not a read-per-mount method.** The contract states that settings are
   methods-only and that no other writer exists (`da:packages/contracts/src/wire/index.ts:182`); a second tab that
   saves leaves the first stale until it remounts. DSH forwards `settings/document-updated` and every client
   re-reads (`docs/subsystems/settings.md`, `packages/api/settings-controller/README.md`, allowlist
   `packages/api/remotes/README.md:43-49`). *Lands:* `da:packages/contracts/src/settings.ts` and the wire,
   `da:apps/backend/src/wire/settings.ts` with `host-settings.ts` (publish on write), and the settings provider's
   subscribe path (`da:apps/web/app/features/settings/settings-provider.tsx:95-111`). *Difference:* a save in one
   tab is visible in another without a reload. S / low value — matters only if a second tab is supported.

The per-session availability field discussed in [persistence-and-storage.md](./persistence-and-storage.md) §5.1
has a wire half here, but it is the **same** change, not a fifth candidate: the row needs one `SessionSummary`
field and nothing else on this page.

## 7. Rejected

- **Typert codegen** (decorators, descriptors, runtime codecs, declaration merges, source maps): our schemas are
  already declared once in `da:packages/contracts` and reused by both sides, and Chord validates them at the
  boundary. Codegen exists to keep a plugin world's Host and Client faces in step; we have one first-party face.
  The transferable idea — a wire method declaring the resource identities it touches for access control — has no
  meaning with one local user.
- **The `$events` generation stream**: a Chord watch delivers the current value before any delta, so there is no
  baseline/listener window to close.
- **`WebBootGraph`, the lazy CommonJS module table and the boot audit**: one SSR application bundle, no roster.
- **Client module cache revisions and hot-reloadable plugin graphs**: Vite HMR is the development story and the
  build is the production story.
- **A client-side React-free mirror of Host state** (`SessionManager` and `ClientWorkspaceModel`): Chord cells are
  the mirror; a second cache would be a second source of truth.
- **`client-resources` scoping per contribution**: no contributed resources to scope. If a Files/Preview tab ever
  lands (B15), adopt its contract — an address, one provider per protocol, `pin` for a tab's life, a failure that
  keeps the last value — instead of per-component fetches.
- **The `/api` carrier, Fetch routes, gzip, TLS and index injection**: React Router serves the page and the Chord
  WebSocket is the data plane, by standing rule.
- **`packages/sdk`'s JSON-RPC surface**: no local consumer.

## 8. Open questions

1. **Is a second browser tab a supported surface?** It decides candidate 1's priority and candidate 4's value; if
   not, both sit at parity and only candidates 2 and 3 remain.
2. **Does B13's Load-earlier memory cap also settle window ownership?** It is the same structural question; ask it
   once and let the answer cover candidate 1.
3. **Which Chord primitive carries `SessionView`** — a cell subscription or a resource watch? The answer decides
   whether a gap check is needed at all or a `reset` already covers it (`da:docs/reference/pi/chord.md:175`).
4. **Is a cut token affordable for every frame?** Thirteen reads are already cached, so the cost is the cut
   bookkeeping, not I/O — but every `remember*` must be able to answer "as of", which is a cache-contract change.
