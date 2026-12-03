# Building agent systems on the Pi 1.7 stack

> **What this is.** The composition guide that the per-package references feed into: how this repository turns seven libraries into one product. Read it top to bottom once; afterwards the package docs are lookup tables. Detailed snippets were smoke-tested against 1.3.0; consult each package's current delta before adapting them.

The one architectural rule to keep in mind: **the model layer only ever sees tool declarations. Where a tool runs — and where state lives — is chosen by code you own.** In this repo that is: the backend owns the harness and the data directory, Chord is the only thing the browser talks to, and the model providers are reached only from the backend.

## 1. The architecture this repo actually runs

```text
  apps/web (React)                    apps/backend (Node)
  ─────────────────                   ─────────────────────────────────────────────
  Chord client host                   Chord host (gateway.ts) at CHORD_HOST_ADDRESS
  createHost({ onError })             createHost({ address, principal, principalKey, compression })
  await host.load([])                  ├─ one defineFacet: serve(Directory)  state: sessions
  host.connect(link, { principal })    │                                    document + followed feed
        │                              └─ serve(Session)      state: view (native open + follow)
        │  webSocketLink (before open)                         method: submit, setModel, …
        ▼
   ws://127.0.0.1:<CHORD_PORT>
        │                                 │  self.state(SessionListState) → self.derive(…)
        │                                 │  self.open(openViewFeed) + self.follow(feed)
        │                                 │  self.on(self.follow(…), write document)
        ▼                                 ▼
  packages/contracts (wire/)       Host runtime (host.ts)
  Directory, Session contracts       Harness (pi-durable)
  SessionViewSchema, …               ├─ storage: host-storage SessionJournalStorage
                                     ├─ registry: createRegistry() + defineExtension(tools)
                                     └─ models: createModels() + openrouterProvider()
```

Anchors: the Chord client in [`packages/client-connection/src/connect.ts openLocalLink`](../../../packages/client-connection/src/connect.ts) (`webSocketLink`, `createHost`, `browser.get`), behind the `LocalClient` `connectLocal` in `packages/client-connection/src/client.ts`; the contracts in [`packages/contracts/src/wire/index.ts Directory`](../../../packages/contracts/src/wire/index.ts) and [`packages/contracts/src/wire/index.ts Session`](../../../packages/contracts/src/wire/index.ts); the gateway host in [`packages/host-gateway/src/gateway.ts serveGateway`](../../../packages/host-gateway/src/gateway.ts) (`createHost`); and the storage/registry/harness wiring in [`apps/backend/src/host.ts openHost`](../../../apps/backend/src/host.ts) (`SessionJournalStorage` from `@durable-agents/host-storage`, the registry install, `Harness.open`).

Two ownership lines make the rest of the design legible:

- **Truth lives in the harness, not in the gateway.** The gateway serves a copied view (`copyView`), never raw harness documents, so a field the page may not see cannot leak by accident ([`packages/host-gateway/src/copy.ts copyView`](../../../packages/host-gateway/src/copy.ts)).
- **A call result is not a state update.** A method return and the state frame it causes are ordered by the host, not by the caller. The page renders the state it receives.

## 2. Five decisions

| Decision | What this repo chose | What it rules out |
| --- | --- | --- |
| Where truth lives | Durable harness state + session journals under `~/.durable-agents/sessions/` | page-local state as authority; raw document exposure |
| Where tools execute | In-process, via `pi-durable/tools` and custom `defineTool`; sandbox available via `pi-codemode` | shelling out from the browser; a second tool protocol |
| How context is assembled | Harness-managed transcript, compaction, provider session identity (`pi.provider`) | hand-rolled message pruning in the gateway |
| Who approves side effects | Single local user; the jail constrains tool execution paths; no login | multi-tenant or remote principals |
| How you observe it | Committed view state for the UI; the on-by-default backend recorder writes `telemetry.sqlite` (`DURABLE_TELEMETRY_SCHEMA` / `AI_TELEMETRY_SCHEMA` = `false` opts out) | log-scraping the transcript |

### 1.7.0 integration constraints

- A Chord remote has one shape for every caller: declare `state`/`methods` at the top level, serve by
  returning the members (no `variant` wrapper), and keep admission explicit if grants are ever needed.
  Protocol 2 refuses an older page or host at hello; replace the matching page and host build together.
- Tagged results are the current SDK vocabulary: `CommitResult`, `ToolPark` (test `kind`, never a
  `sleep`/`wait` property), `Wrap` (`wrapTool`/`wrapSection`) and `beforeCompact` decisions. Entry and
  task versions are unchanged from 1.6.0.
- Pin the five packages together at 1.7.0 and keep the one-copy lockfile; the
  [package-reference index](README.md) records the artifact deltas.

### 1.6.0 integration constraints (history)

- `ToolRegistration.execute()` returns a terminal result or `ToolPark` sleep/wait control. Host wrappers
  preserve parks before terminal-result effects; existing policies still run on execution. No new
  suspendable job, signal, namespace, event or query product capability is adopted.
- Sleeping task deadlines are optional; absent `until` is not an immediately due timestamp. Built-in
  tool v4/generation v3 migrate forward, while the storage contract and physical encoding stay unchanged.
- Use matching Chord page/host builds and close all tabs/clients before replacing the host. Back up
  stopped data before first upgraded open: logical task changes make pin-only rollback unsafe, and
  restoring data does not reverse workspace/remote effects. See the [cutover procedure](../upgrades.md#the-160-cutover-and-rollback-boundary).

### 1.5.0 integration constraints

- **Schemas are JSON Schema checked by `@earendil-works/pi-schema`.** TypeBox stays this repo's builder, and
  every TypeBox schema handed to Chord, Durable or pi-ai is widened once with `jsonSchema()` from
  `@durable-agents/contracts`. Never widen TypeBox's `TSchema` type itself: `Type.Optional` detection is
  `'~optional' extends keyof Type`, so an index signature on a schema type silently makes every optional
  property required. Chord's `format` is annotation-only now and `invalid` details are pi-schema
  `{ path, keyword, message }`.
- **`Storage.commit()` takes commit batches:** `commit(batches, receive, context)` returns
  `{ stored, refused? }`; `receive(index, seq)` is the durability receipt. The custom JSONL store journals
  each batch as one commit record and receipts it after the frame append. Seeding tests use
  `commitWrites()` from `@earendil-works/pi-durable/testing`.
- **Removed read getters:** `documentState()` → `snapshot()`, `viewState()` → `Conversation.watch()`,
  `taskGraph()` → `watchTaskGraph()`, and `subscribeCommits()` → `observeCommits()`. Watches take one
  tagged call and report retirement as a flag, not an end.
- **`ConversationView.entries` is a window** (newest 50, max 100); the active transcript is
  `Conversation.context().entries`. A feed serves live state from the watch and takes the active context
  from `context()`.
- **Tagged lifecycle shapes:** `SessionEnd` is `{ kind: "closed" | "failed", error }`,
  `HarnessOptions.onReport` takes one tagged `Report`, and `HostCallback` gained `"telemetry"`.
- `pi.live` is version 3 (`run.turns`, `compactionFailure.trigger`, `runFailure`).

### 1.4.0 integration constraints

- Every Durable document definition now supplies `checkpointWhen`; the app uses
  `checkpointWhen: () => false` to retain the prior delta-only behavior.
- Task consumers must account for the persisted `sleeping` state and `restart_limit` parking.
  `TaskRuntime.sleep()` is gone; use the durable sleep lifecycle only when intentionally adding
  delayed work.
- The Harness opts out of default provider attribution with `identity: { attribution: null }`.
  This does not alter pi-ai's default User-Agent.
- Chord `Context` carries an explicit telemetry span. The app's custom test Context uses the no-op
  span; production contexts remain Chord-created. The backend passes an on-by-default SQLite
  recorder to `Harness.open`; setting both schema flags to `false` keeps the no-op context.

## 3. One model turn (pi-ai) — no agent loop

`pi-ai` gives you a provider-neutral request/response/stream shape and never runs a tool. Use it directly when you need exactly one model call; use the harness (next section) when you need a conversation.

```ts
import { createModels, type Context, type Tool } from "@earendil-works/pi-ai";
import { Type } from "typebox"; // Pi 1.5.0 no longer re-exports TypeBox; this repo builds with it directly
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";

const models = createModels();
models.setProvider(openrouterProvider());          // reads the provider's key from the environment
const model = models.getModel("openrouter", "…")!; // resolve once; the catalog lists tool-capable chat models

const tools: Tool[] = [{
  name: "get_time",
  description: "Get the current time",
  parameters: Type.Object({ timezone: Type.Optional(Type.String()) }),
}];

const context: Context = {
  systemPrompt: "You are a terse assistant.",
  messages: [{ role: "user", content: "What time is it?", timestamp: Date.now() }],
  tools,
};

const stream = models.stream(model, context);
for await (const event of stream) {
  if (event.type === "text_delta") process.stdout.write(event.delta);
  if (event.type === "toolcall_end") console.log(event.toolCall.name, event.toolCall.arguments);
}
```

Shape facts that matter (full detail in [pi-ai.md](./pi-ai.md)):

- `stream()` returns synchronously and reports **every** failure as a stream event with `stopReason` — unknown provider, missing auth, non-chat model. It does not throw for those.
- Tools are declarations. The model returns `toolCall` content blocks with an `id`; you append an assistant message and a `toolResult` message and call again. Nothing executes for you.
- Usage and cost arrive on the assistant message, which is how the harness accounts spend.
- Keys live in the backend process only. There is no browser provider path in this repo, by design.

## 4. The durable harness (pi-durable) — the loop you get

The harness is the agent loop: it admits input, runs generations and tools as durable tasks, commits state, and publishes a view. You supply storage, a model collection, and a registry of extensions/tools.

```ts
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { AssistantEntry, createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node";

const models = createModels();
models.setProvider(openrouterProvider());

const storage = await openNodeJsonlStorage(dataDir, BACKGROUND_CONTEXT);   // package wiring; the host supplies SessionJournalStorage instead
const registry = createRegistry();                                          // install your extensions/tools here
const harness = await Harness.open(storage, { models, registry }, BACKGROUND_CONTEXT);

const root = await harness.root(BACKGROUND_CONTEXT, {
  agent: { model: { provider: "openrouter", modelId } },
});

const submission = await root.submit({ type: "input", content: "Summarize the open files" }, BACKGROUND_CONTEXT);
const settled = await submission.wait(BACKGROUND_CONTEXT);                  // "done" | "unanswered"
if (settled.status === "done" && settled.type === "input") {
  await root.commit((tx) => tx.entry(AssistantEntry, settled.answer), BACKGROUND_CONTEXT);
}

const watch = await root.watch(BACKGROUND_CONTEXT);                         // what the gateway copies
watch.start(async (call) => {                                               // one tagged call per change
  if (call.kind === "value") render(call.value.docs["pi.live"], call.value.docs["pi.usage"]);
});
const active = await root.context(BACKGROUND_CONTEXT);                      // the context the model sees
render(active.entries);
```

The contracts that shape this repo (detail in [pi-durable.md](./pi-durable.md)):

- **The sample above is the package's wiring; the host supplies its own storage.** `openHost` opens `@durable-agents/host-storage`'s `SessionJournalStorage` — a pi-durable `Storage` over `MemoryStorage` that journals each commit to `sessions/<project-key>/<session-id>/session.v1.jsonl[.zstd]` — not `openNodeJsonlStorage`.
- **One commit line.** Entries, task records, and Chord documents are written atomically; only committed state is observable (`packages/durable/docs/spec.md`). A crash mid-turn loses at most the in-flight progress window, not the transcript.
- **Recovery is scheduling, not replay.** Reopening storage resumes tasks that were left running; a tool that already had an effect can run again — durable is at-least-once with a stable identity. Tool authors should make side effects idempotent or checkpointed.
- **The view is the UI contract.** `Conversation.watch()` returns committed state updated after every commit; `pi.live` carries the streaming partial and tool slots, `pi.inbox` the queue, `pi.usage` spend, `pi.agent` the conversation's agent choices. Its `entries` are a window (newest 50, max 100), so the active transcript the model sees is `Conversation.context().entries`. A slow watch sees folded pending frames (one root replacement past 10,000 pending ops) — a subscriber that falls behind must accept a jump, never assume a gap-free stream.
- **Storage tradeoff.** The custom store keeps the whole history in `MemoryStorage` as well as in its journal; the package README recommends SQLite for long-running agents and `{ fsync: true }` when a commit must survive a power loss (`packages/durable/README.md:656-665`). This repo keeps the JSONL artifact deliberately; the doc notes the cost.
- **Extensions are values, not a plugin bus.** `defineExtension({ name, tools, sections, hooks, … })` is installed into a process-local registry; the conversation stores extension *names* and resolves them at use (`packages/durable/README.md:128-148`).

## 5. Publishing the conversation over Chord

The gateway is the only network surface. It serves six contracts and nothing else:

```ts
// packages/contracts/src/wire/index.ts
export const Session = remote("durable-agents.session", {
  version: 1,
  params: { id: str() },                                  // v2: the flat, required params record
  hostAddress: () => CHORD_HOST_ADDRESS,                  // the one host kind's address
  variants: {
    local: {
      state: { view: jsonSchema(SessionViewSchema) },      // the copied view the page renders
      methods: { submit: method(SubmitInput, SubmitResult), setModel: …, setThinking: … },
    },
  },
});
```

```ts
// packages/host-gateway/src/gateway.ts — one host, one facet, loaded before any socket binds
const chord = createHost({ address: CHORD_HOST_ADDRESS, principal: LOCAL_PRINCIPAL, principalKey, compression: nodeCompression, onError });

const facet = defineFacet((host) => {
  host.serve(Session, ({ id }, principal, self) => {
    assertLocal(principal);
    // An unknown session fails this native's open `broken`, so a get rejects at once.
    const opened = self.open(
      async () => openViewFeed(runtime, id),
      (feed) => feed.stop(),
    );
    const view = self.follow(async (observer, ctx) => {
      const feed = opened.value;                     // natives open before followed sources
      /* subscribe, copy at the seam, advance with diffRevisions(previous, next) */
    });
    return { variant: "local", members: { view, submit: async ({ text, requestId }) => runtime.submitSession(id, text, requestId) } };
  });
  // … five more host.serve calls: Directory, Workspaces, Schedule, Settings, Lsp …
});
await chord.load([{ name: "@durable-agents/host-gateway", facet }], BACKGROUND_CONTEXT);

// Per accepted socket, after the loopback and Origin checks:
chord.accept(webSocketLink(socket), { principal: LOCAL_PRINCIPAL }, BACKGROUND_CONTEXT);
```

And the browser is a Chord client host:

```ts
// packages/client-connection/src/connect.ts openLocalLink
const socket = new WebSocket(`ws://127.0.0.1:${port}`);
const link = webSocketLink(socket);                      // before the socket opens: a late listener loses the hello
const browser = createHost({ onError: … });              // no address, no principal: a client host
await browser.load([]);                                   // a client has nothing to load
browser.connect(link, { principal: LOCAL_PRINCIPAL }, BACKGROUND_CONTEXT);
const directory = await browser.get(Directory, {}, BACKGROUND_CONTEXT);   // live and hydrated
const session = await browser.get(Session, { id }, BACKGROUND_CONTEXT);   // Reference<typeof Session>

// A state member is a watchable: .value is current, watch.start delivers only later changes.
const current = session.view.value;
void session.view.watch(BACKGROUND_CONTEXT).then((watch) => {
  if (watch.value !== current) render(watch.value);
  watch.start(async (call) => { if (call.kind === "value") render(call.value); });
});
await session.submit({ text, requestId }, BACKGROUND_CONTEXT);            // method call
```

Rules that come from the transport note and the Chord v2 API (full detail in [chord.md](./chord.md)):

- **Serve a copied view, never a harness document.** The harness document is not the wire schema; copy explicitly so new fields cannot leak.
- **Reconnect is a fresh snapshot.** Links do not resume; nothing is replayed. Subscribe and render from the state you receive.
- **Do not treat a method result as proof of state.** Ordering is host-side; the frame may arrive after the result.
- **`host.get` is async and readiness-aware.** It resolves once the reference is live and its state members have their first snapshot; `ref.variant` narrows the union. Use `host.hold` only in UI runtimes that need the synchronous, possibly-loading form.
- **Declarations belong in the factory.** `self.state(definition)`, `self.derive`, `self.open`, `self.follow`, `self.on(source, handler)` and `self.job` are the v2 form; the v1 `self.resource` and `self.on(name, source, select, handler)` signatures and the old top-level `cell()`/`listener()` helpers are gone.
- **Build the link before the socket opens, and keep one parent link per host.** Chord sends its hello as soon as the host accepts the link; a link constructed after `open` can lose it. A reconnect is a new host and link, not a second `connect` on the old host ([connect.ts](../../../packages/client-connection/src/connect.ts)).

## 6. Tool surfaces

| Surface | Use in this repo | Where it plugs in |
| --- | --- | --- |
| Durable tools | Filesystem/bash/edit tools for the agent | `createCodingTools()` from `@earendil-works/pi-durable/tools`, installed via `defineExtension` ([`packages/host-tools/src/index.ts createHostTools`](../../../packages/host-tools/src/index.ts)) |
| Custom tools | Product actions (todos, present, workspace) | `defineTool({ name, parameters, execute })` from `pi-durable` |
| Code mode | Model-written scripts that call many tools with one context entry | `createCodemodeExtension` from `@earendil-works/pi-durable/codemode`; sandbox in [pi-codemode.md](./pi-codemode.md) |
| MCP | External tool servers, if adopted | Map `McpClient.listTools()` results to durable tools ([pi-mcp.md](./pi-mcp.md)); not installed today |
| Remote execution | Run tools on another machine, credentials stay local | `RemoteExecutionEnv` as the harness's `ExecutionEnv` ([pi-env.md](./pi-env.md)); not installed today |

The invariant: every one of these becomes a tool declaration with a TypeBox schema plus an `execute`. Swapping the execution location does not change the declaration.

## 7. Production checklist for this stack

- **Data directory:** resolve from `DURABLE_AGENTS_DATA_DIR`, default `~/.durable-agents`; create it before opening storage; never serve it over the gateway.
- **Durability:** decide per deployment between JSONL and SQLite; if a commit must survive power loss, enable `fsync` on JSONL or use SQLite. Back up the directory as a whole.
- **Submission identity:** always pass a `requestId`; retries with the same id dedupe.
- **Cancellation:** carry the Chord `Context` into every harness call; cancelling a wait cancels only the wait, never the work — use the harness's abort path for that.
- **Compaction:** keep the default policy unless you have measurements; watch `pi.usage` and `compactionFailure` rather than silently growing the transcript.
- **Keys:** provider keys only in the backend process; the browser has a Chord link, nothing else.
- **Observability:** the committed view is the UI's source; this app wires telemetry through `Harness.open` and pi-durable's phase span, not through a global or ambient span.
- **Upgrades:** pin the five packages together at 1.7.0. The [package-reference index](README.md)
  records the published SDK deltas; the [upgrade playbook](../upgrades.md) owns current cutover/rollback
  and the historical Chord v1→v2 migration. Compare artifacts, not only CLI release notes.

## 8. Anti-patterns

1. Sending a harness document or an `EntryRecord` over the wire instead of a copied view schema.
2. Treating `submit()` returning as "the answer exists" — wait for `wait()`, or render committed state.
3. Hand-rolling an agent loop on top of `pi-ai` when the harness already provides one (and the durability).
4. Adding `pi-agent-core`/`pi-coding-agent` to get a feature the harness already exposes (`AGENTS.md` forbids it).
5. A second transport (SSE, HTTP RPC) beside the Chord WebSocket.
6. Mutating a reference's state member directly instead of calling a method that writes the owning document.
7. Assuming a subscriber sees every frame; a slow watch folds pending changes and replaces them with one snapshot.
8. Running tools from the browser process, or shipping provider keys into the bundle.

## 9. Where to read

Start with the package you are touching, then the transport note:

- [chord.md](./chord.md) — contracts, hosts, references, links, WebSocket
- [pi-durable.md](./pi-durable.md) — harness, storage, views, tools, extensions
- [pi-ai.md](./pi-ai.md) — models, streaming, tool declarations, auth, faux provider
- [pi-codemode.md](./pi-codemode.md) — sandboxed tool orchestration
- [pi-telemetry.md](./pi-telemetry.md) — spans and typed schemas
- [pi-mcp.md](./pi-mcp.md) / [pi-env.md](./pi-env.md) — integration surfaces not yet adopted

---

*API shapes in §3–§5 were smoke-tested offline against the installed 1.3.0 dists; the type and API
differences since then are listed in the per-package current sections and earlier historical deltas,
and in the upgrade playbook. Repository snippets are read from the
cited files.*
