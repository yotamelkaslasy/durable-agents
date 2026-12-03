# @earendil-works/pi-telemetry

> A vendor-neutral telemetry contract: callback-scoped spans, a no-op context, an in-memory reference adapter, and typed schemas — with no exporter and no ambient current-span state.

- Package: `@earendil-works/pi-telemetry` `1.7.0` (upstream `packages/telemetry/package.json`).
- Source: published 1.7.0 tarball; [immutable upstream](https://github.com/earendil-works/pi/tree/fb0fe823539f6d04850f6e34748c01f01f212e1f). The 1.7.0 section is current; earlier deltas and 1.3.0 line citations are history.
- Status in durable-agents: **direct backend dependency (on-by-default SQLite recorder) and direct host-workspace test dependency** — pinned at `1.7.0`; both schema families record by default and are opted out per family with the schema flags. A read-only operator CLI inspects the recorded file locally (see [Local inspection](#local-inspection-operator-cli)).

## 1.7.0 update

The published 1.6.0→1.7.0 JavaScript and declarations are byte-identical; only package metadata
changes. The release's install-telemetry removal (`enableInstallTelemetry`, `PI_TELEMETRY`,
`/api/report-install`) is Pi CLI surface: this host never used it, and the span/store contract here is
unchanged. Store version stays **2**.

## 1.6.0 update

The published 1.5.2 and 1.6.0 JavaScript and declaration files are byte-identical; package metadata
moves. See the [immutable telemetry source](https://github.com/earendil-works/pi/tree/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/telemetry).
Chord's telemetry store remains version 2: no telemetry migration accompanies this bump. The recorder,
reader, schema opt-outs and microsecond-to-millisecond presentation retain their existing ownership.

## 1.5.1/1.5.2 update (history)

Evidence: `packages/telemetry/CHANGELOG.md` and the `v1.5.2` declarations.

- **`telemetryNow()` is new:** wall-clock milliseconds at microsecond resolution, from a monotonic clock
  anchored to the wall clock, re-anchored when the two drift more than 10 ms. Every adapter in the package
  stamps span starts with it.
- **Span and event times gain microsecond resolution.** `StoredSpan.startedMs`/`endedMs` remain
  milliseconds, now rounded to the microsecond; `event.timeMs` is the same resolution and still relative to
  the span start. `renderTrace()` prints lengths to the microsecond and escapes control characters.
- No export was removed. Since the Chord v2 migration the backend's SQLite adapter is Chord 1.5.2's,
  so `telemetry.sqlite` is **store version 2**: span times are integer microseconds (`started_us`/`ended_us`),
  metrics are unchanged, and retention still prunes seven days. The recorder migrates a version 1 file in
  place on open; the operator reader and CLI read the microsecond columns and present milliseconds.
  `openTelemetryStore` (Chord's `/telemetry-sqlite/node`) is a read-only opener that never migrates; this
  repo's reader opens `node:sqlite` read-only itself. The page's [Chord v2 reference](./chord.md#telemetry-store-v2)
  owns the store format.

## 1.5.0 update (history)

The 1.5.0 changelog has one fix and no API change: the package root and the `./testing` exports gain a
`source` condition, like `./render`, so workspace tests that resolve with `source` work without a build.
This app's tests import the root and `./testing` from source and are unaffected in behavior. The 1.4.0
contract below remains current.

## 1.4.0 update

Evidence: upstream `packages/telemetry/CHANGELOG.md`, `packages/telemetry/README.md`, and
`packages/telemetry/src/` at `v1.4.0`. The API tables below are the 1.3.0 baseline; these changes
extend that contract.

- **Every `TelemetrySpan` must implement `addLink()`.** A link connects a span to another span
  context, optionally with attributes. Links may be supplied at span creation or added later.
  Recorded spans preserve ordered link targets and their context identities.
- **Capabilities must survive derivation.** Adapters that expose optional
  `TelemetryContext.metrics` or `.propagation` must carry the same capabilities on child spans and
  extracted parent contexts. `NOOP_TELEMETRY_CONTEXT` is now typed as a `TelemetrySpan`.
- **Propagation API:** `TelemetryPropagation` injects opaque string-map carriers and extracts them
  back to contexts; absent or unrecognized carriers fall back to a root context. The no-op
  propagation adapter is shared.
- **Metrics API:** counters, up/down counters, and histograms support boundaries and exemplar
  contexts, with shared no-op instruments. Typed metric schemas can define names, kinds, and
  bounded attributes.
- **Stored data/query API:** `StoredSpan`, `StoredTrace`, and `TelemetryStore` define portable
  trace/metric discovery and retrieval. `@earendil-works/pi-telemetry/render` exports
  `renderTrace()` for readable span trees, including cross-trace links.
- **Adapter contract:** adapters trust typed instrumentation inputs; malformed input behavior is
  unspecified. Conformance coverage now includes links, propagation, and metrics.

This package still provides no exporter, backend, sampling policy, or ambient current-span
mechanism. Pi Durable and pi-ai instrumentation are opt-in at the SDK seam (a host must pass a
recording context); this app does so by default through Chord's reference SQLite recorder in the
backend and opts out per family with the schema flags (see "Using it in durable-agents").

## What it is

The package defines the shape of telemetry and nothing else (`packages/telemetry/README.md:5-13`):

- `TelemetryContext.startSpan(options, callback)` starts a span around a callback; the span owns settlement, so there is no `end()` to forget (`packages/telemetry/src/index.ts:14-16`, `packages/telemetry/README.md:103`).
- `TelemetrySpan` is itself a context, so nesting is `span.startSpan(...)` and parentage is an explicit argument, never ambient (`packages/telemetry/src/index.ts:18-22`).
- Attribute values are scalars and arrays only: `string | number | boolean` or readonly arrays of those (`packages/telemetry/src/index.ts:1`).
- `NOOP_TELEMETRY_CONTEXT` is one frozen inert span reused for all nesting (`packages/telemetry/src/noop.ts:11-20`).
- `InMemoryTelemetryContext` records deterministic spans in process memory: numeric ids, `endSequence`, no timestamps (`packages/telemetry/src/memory.ts:16-25`, `:192-219`).
- `defineTelemetrySchema` plus `createTypedSpanStarter` turn a serializable schema object into compile-time-checked span starters (`packages/telemetry/src/index.ts:72-74`, `:349-354`).
- `createTelemetryAdapterConformance` ships the adapter's behavioural contract as executable cases (`packages/telemetry/src/testing/conformance.ts:61-315`).

It has no runtime dependencies at all: `package.json` lists no `dependencies` field, only dev dependencies for the tests and types.

## When to use it / when not

Use it when:

- A library wants to emit spans without choosing a backend for its users; the app supplies the adapter.
- A domain package wants one serializable definition of span names, attributes and events, with types inferred from it.
- You need to test instrumentation: the in-memory adapter is deterministic, and the conformance suite validates any adapter you write.

Do not use it when:

- You expect an exporter, sampling, batching, span ids, timestamps or an OpenTelemetry dependency: none exist here (`packages/telemetry/README.md:154-176`).
- You need timings from the reference adapter: it records ordering, not time.
- You want ambient propagation: there is no `AsyncLocalStorage` and no global current span; every layer must pass the context (`packages/telemetry/README.md:391`).
- You need nested attribute objects: values are scalars and arrays only (`packages/telemetry/src/index.ts:1`).

## Entrypoints

| Subpath | Source | Runs in |
| --- | --- | --- |
| `@earendil-works/pi-telemetry` | `packages/telemetry/src/index.ts` — contract, noop export, in-memory adapter, schema and inference types | Node and browsers |
| `/testing` | `packages/telemetry/src/testing/index.ts` — `createTelemetryAdapterConformance` and fixture types | Node and browsers, but needs `node:assert/strict` and explicit resource management |

Export map: `packages/telemetry/package.json:8-18`. The `./testing` split keeps the root runtime-neutral (`packages/telemetry/README.md:209`, `packages/telemetry/src/testing/conformance.ts:1`).

## API surface

### The contract — `packages/telemetry/src/index.ts`

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `TelemetryContext` | interface | `startSpan<T>(options, callback): Promise<T>` — the whole contract | `packages/telemetry/src/index.ts:14-16` |
| `TelemetrySpan` | interface | `TelemetryContext` plus `addEvent`, `setAttributes`, `setStatus` | `packages/telemetry/src/index.ts:18-22` |
| `SpanOptions` | interface | `{ name: string; attributes?: SpanAttributes }` | `packages/telemetry/src/index.ts:7-10` |
| `SpanAttributes`, `AttributeValue` | types | Open attribute bag; scalar or array values | `packages/telemetry/src/index.ts:1-5` |
| `SpanStatus` | type | `{ status: "ok" }` or `{ status: "error"; error?: { name; message } }` | `packages/telemetry/src/index.ts:12` |
| `NOOP_TELEMETRY_CONTEXT` | const | Shared frozen inert context; also the internal adapter fallback | `packages/telemetry/src/noop.ts:11-20` |
| `InMemoryTelemetryContext` | class | `startSpan` plus `getSpans(): readonly RecordedTelemetrySpan[]` | `packages/telemetry/src/memory.ts:192-219` |
| `RecordedTelemetrySpan` | interface | `id`, `parentId`, `name`, merged `attributes`, ordered `events`, `status`, `@settled`, `@endSequence` | `packages/telemetry/src/memory.ts:16-25` |
| `RecordedTelemetryEvent` | interface | `{ name, attributes }` | `packages/telemetry/src/memory.ts:11-14` |

Rules an adapter must implement, from the README's adapter contract and the reference implementation (`packages/telemetry/README.md:118-132`):

- Invoke the callback synchronously, exactly once; preserve its value and its rejection value.
- Keep the span open until a returned promise settles; normal completion is `ok`, throws and rejections are errors unless an explicit status was set (`packages/telemetry/README.md:125`).
- Merge `setAttributes` (later defined value wins, `undefined` ignored); last `setStatus` wins; `addEvent` keeps event order.
- Recording is passive: never throw, ignore calls after settlement, and ignore a failed recording call atomically.
- Payloads are copied at acceptance; storing a caller's object by reference leaks a payload that may be unreadable or later mutated (`packages/telemetry/src/memory.ts:50-76`).

### Schemas and typed starters — `packages/telemetry/src/index.ts`

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `defineTelemetrySchema(schema)` | fn | Typed identity; returns the same object, validates nothing at runtime | `packages/telemetry/src/index.ts:72-74` |
| `createTypedSpanStarter(context, schemas)` | fn | Binds a context to one or more schema tuples; returns a per-span overload set | `packages/telemetry/src/index.ts:349-354` |
| `TypedSpanStarter<Schemas>` | type | Overload set; the callback receives `(span, startChildSpan)` with the child already bound | `packages/telemetry/src/index.ts:305-322` |
| `SchemaTelemetrySpan<Schema, Name>` | type | Span whose `addEvent`/`setAttributes` are narrowed to one schema span | `packages/telemetry/src/index.ts:222-238` |
| `TelemetrySchemaDefinition`, `TelemetrySpanDefinition`, `TelemetryEventDefinition`, `TelemetryAttributeDefinition`, `TelemetryStartAttributeDefinition`, `TelemetryEventAttributeDefinition`, `TelemetryParentDefinition`, `TelemetryAttributeMetadata`, `TelemetryAttributeType` | types | The serializable schema grammar | `packages/telemetry/src/index.ts:26-69` |
| `InferStartAttributes`, `InferOptionalAttributes`, `InferEventAttributes`, `InferRequiredAndOptionalAttributes`, `ExactTelemetryAttributes` | types | Definition-to-type inference; excess keys become `never` | `packages/telemetry/src/index.ts:112-144` |
| `TelemetrySchemaSpanName`, `TelemetrySchemaSpanStartAttributes`, `TelemetrySchemaSpanEndAttributes`, `TelemetrySchemaSpanEventName`, `TelemetrySchemaSpanEventAttributes`, `TelemetrySchemaSpanUnion` | types | Per-span projections | `packages/telemetry/src/index.ts:146-253` |

Start attributes are passed when the span starts and declare `required`; end attributes are optional enrichment set later through `setAttributes`; both become ordinary attributes on one span (`packages/telemetry/README.md:292-301`). Parent metadata is descriptive only (`packages/telemetry/README.md:357-363`). Schemas are not retained or inspected at runtime; duplicate span names across a schema tuple are a compile-time error (`packages/telemetry/src/index.ts:281-297`, `packages/telemetry/README.md:334-338`).

### Conformance — `packages/telemetry/src/testing/index.ts`

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `createTelemetryAdapterConformance(factory)` | fn | Returns `{ group, name, run() }` cases; each builds a fresh fixture and disposes it | `packages/telemetry/src/testing/conformance.ts:12-26`, `:61-315` |
| `TelemetryAdapterFixture` | interface | `{ context, getSpans(): Promise<readonly RecordedTelemetrySpan[]>, [Symbol.asyncDispose] }` | `packages/telemetry/src/testing/types.ts:5-18` |
| `TelemetryAdapterFixtureFactory`, `TelemetryAdapterConformanceCase` | types | Fixture factory and case shape | `packages/telemetry/src/testing/types.ts:10-18` |

The nine cases: single synchronous admission and result identity; rejection-value identity for five failure shapes; explicit-status precedence; attribute merge and event order; atomic attribute failure; inert calls after settlement; parentage and `endSequence` ordering; unreadable-payload suppression; atomic status failure (`packages/telemetry/src/testing/conformance.ts:65-313`). Every case reads its assertion through `fixture.getSpans()` (`packages/telemetry/src/testing/conformance.ts:28-32`), so the fixture's reader must return the recorded spans.

## Minimal example

A typed span vocabulary over the in-memory reference adapter, then the same adapter through the conformance suite. Complete file, executed as written.

```ts
import {
  createTypedSpanStarter,
  defineTelemetrySchema,
  InMemoryTelemetryContext,
} from "@earendil-works/pi-telemetry";
import { createTelemetryAdapterConformance } from "@earendil-works/pi-telemetry/testing";

const SEARCH_SCHEMA = defineTelemetrySchema({
  version: 1,
  spans: {
    "app.search": {
      description: "One search request",
      parents: { kind: "any" },
      startAttributes: {
        "app.query_length": { type: "number", required: true, description: "Query length" },
        "app.index": { type: "string", required: false, values: ["docs", "code"], description: "Index" },
      },
      endAttributes: { "app.hit_count": { type: "number", description: "Hits returned" } },
      events: {
        "app.cache": {
          description: "Cache lookup",
          attributes: { "app.cache.hit": { type: "boolean", required: true, description: "Hit" } },
        },
      },
      status: { default: "ok", errorWhen: "The search throws" },
    },
  },
});

const telemetry = new InMemoryTelemetryContext();
const startSpan = createTypedSpanStarter(telemetry, [SEARCH_SCHEMA]);

const hits = await startSpan("app.search", { "app.query_length": 11, "app.index": "docs" }, async (span) => {
  span.addEvent("app.cache", { "app.cache.hit": true });
  span.setAttributes({ "app.hit_count": 3 });
  return 3;
});
console.log("result:", hits);
console.log("spans:", JSON.stringify(telemetry.getSpans()));

const conformance = createTelemetryAdapterConformance(async () => {
  const memory = new InMemoryTelemetryContext();
  return { context: memory, getSpans: async () => memory.getSpans(), async [Symbol.asyncDispose]() {} };
});
let pass = 0;
for (const testCase of conformance) {
  try { await testCase.run(); pass++; }
  catch (error) { console.log("FAIL", testCase.group, "/", testCase.name, error.message); }
}
console.log("conformance:", pass + "/" + conformance.length);
```

Run from `pi-ref-audit`; executed as a `.mjs` file with the same imports, exit 0, output verbatim:

```text
node scratch/telemetry-typed.mjs
result: 3
spans: [{"id":1,"parentId":null,"name":"app.search","attributes":{"app.query_length":11,"app.index":"docs","app.hit_count":3},"events":[{"name":"app.cache","attributes":{"app.cache.hit":true}}],"status":{"status":"ok"},"settled":true,"endSequence":1}]
conformance: 9/9
```

What it shows: start and end attributes merge into one bag on one span; a required event attribute is enforced at compile time; the in-memory adapter's `getSpans()` is a detached snapshot in start order; and the suite accepts a fixture whose reader returns the recorded spans.

## Using it in durable-agents

Status today: the package is a direct backend runtime dependency and a direct host-workspace test
dependency. The backend records by default: `telemetrySettingsFromEnvironment` reads
`DURABLE_TELEMETRY_SCHEMA` and `AI_TELEMETRY_SCHEMA`, both on when absent, and any non-literal value
fails startup. With either family on, the backend opens Chord's `createSqliteTelemetry` recorder over
`<data dir>/telemetry.sqlite` (store version 2; opening migrates a version 1 file in place); both flags
literal `false` mean `NOOP_TELEMETRY_CONTEXT` and no file.
The effective matrix:

- both flags absent (or explicit `true`): both families recorded;
- `AI_TELEMETRY_SCHEMA=false`: the Durable family only;
- both flags literal `false`: no recorder and no `telemetry.sqlite` (full opt-out).

The flags layer rather than toggle independently: the AI family keeps its Durable parent family, so
`DURABLE_TELEMETRY_SCHEMA=false` alone does not reduce recording while AI is on. A host-workspace test
still supplies the no-op span that Chord's `Context` requires.

1. **Use an adapter that already exists or validate the one you write.** Chord ships the reference SQLite adapter at `@earendil-works/chord/telemetry-sqlite` (store version 2, migrations at open, one-second flush, seven-day retention); the backend uses it directly. Validate any adapter you write with `createTelemetryAdapterConformance` (`packages/telemetry/README.md:178-209`). The backend's AI filter is a `TelemetryContext` overlay, not an adapter.
2. **Thread the recorder through the harness.** The backend passes `telemetry: <context>` to `Harness.open`. Pi Durable 1.4.0 forwards its phase span into `ProviderRequestOptions.telemetry` for `models.streamSimple`/`fetchDeferred`, so pi-ai emits `pi.ai.request`/`pi.ai.poll` beneath `pi.durable.phase`. No host-side parent span is added: Chord's handler `Ctx` has no `telemetry` member; only the separate `Context` type does.
3. **Instrument at the seams you own.** Static `pi.durable.*` and `pi.ai.*` schemas already describe the SDK spans; the backend adds nothing above them. To add host-owned child work, derive `withTelemetry(span, context)` from a mutable `Context` and pass that context to harness calls. Put ids and sizes on attributes. Attributes are scalars only; keep prompts, completions, tool arguments, file contents and credentials out unless the data policy allows them (`packages/telemetry/README.md:387-389`).

Constraints that follow from the repo:

- **The backend owns telemetry; the browser does not.** The web client has no exporter and does not receive span data. Spans, events, metrics, prompts and model output stay in `telemetry.sqlite`. A `TelemetryCarrier` — opaque identifiers only — may be persisted as durable propagation metadata: with recording on, pi-durable stores the adapter carrier on submission and task records so resumed tasks reconnect to their trace. A `TelemetryContext` or span is never persisted or sent over the Chord link (`packages/telemetry/README.md:387`).
- **No ambient propagation.** Chord's `ctx` and pi-ai's options are explicit arguments; keep it that way rather than introducing `AsyncLocalStorage` (`packages/telemetry/README.md:391`).
- **Do not add a dependency for the adapter's sake.** The package has none (`packages/telemetry/package.json`); an OpenTelemetry adapter would be the repo's own dependency choice, not a transitive requirement.

## Local inspection (operator CLI)

The backend's `telemetry.sqlite` is directly readable, so operators do not need the recorder, an
exporter, a Chord variant, or a second process. `apps/backend/src/telemetry-reader.ts` opens
`<data dir>/telemetry.sqlite` through `node:sqlite`'s `DatabaseSync` with
`{ readOnly: true, timeout: 5000 }`, checks the two adapter tables and the `telemetry_schema` version
(2), maps rows to the portable `StoredSpan`/`StoredMetric` shapes (span times from the integer
microsecond columns), and never calls `createSqliteTelemetry`, runs migrations, flushes or writes.
`apps/backend/src/telemetry-cli.ts` renders one trace with `renderTrace` from
`@earendil-works/pi-telemetry/render` and is wired as `pnpm telemetry` (backend package script
`vpx src/telemetry-cli.ts`). It adds no dependency: `node:sqlite`, `pi-telemetry` and
`host-storage`'s `dataDir()` are already in the backend.

A store of another version is refused rather than read: a version 1 file fails with "store version 1,
not 2: open the backend once with telemetry enabled to migrate it in place to microsecond span times", a
newer file with "newer than this reader's 2 — update durable-agents to read it", and a file without the
metadata table with "has no `telemetry_schema` table — expected store version 2". A read-only reader
cannot migrate; the recorder does it at its next open.

| Command | Reads |
| --- | --- |
| `traces [--limit N] [--since WHEN] [--name ROOT] [--errors]` | Traces newest first: earliest span name, start, total span duration, span count, error-span count. `--name` filters by the earliest span's name. |
| `trace <trace-id>` | One trace as the `renderTrace` span forest, including event offsets, links, attributes and error status. |
| `metrics [--name NAME] [--since WHEN] [--limit N]` | Names with kind, unit, series count, recording count and interval bounds; with `--name`, the stored ten-second interval rows (`count`, `sum`, `min`, `max`, attributes). The `--since` window needs `--name`. |
| `analytics [--since WHEN]` | Per-request TTFT and duration percentiles, token mix and cost, overall and per provider/model. |
| `failures [--limit N] [--since WHEN]` | `pi.durable.report` events, error spans and `pi.durable.reports` metric counts by report type. |

Every command accepts `--json`; `--db <path>` overrides the file and `--data-dir <path>` the
directory. `--since` accepts an ISO date/time, epoch milliseconds, or a duration (`30m`, `24h`,
`7d`). Usage errors exit 2; database errors exit 1 with the path and remedy in the message.

Definition choices:

- **TTFT** is the `time_ms` of the `pi.ai.first_chunk` event on a `pi.ai.request` span; event
  times are relative to span start. The distribution is grouped by the span's start `provider`
  and `model` attributes. `pi.ai.poll` spans are excluded.
- **Request duration** is computed from the store's integer microsecond columns,
  `(ended_us - started_us) / 1000`, on `pi.ai.request` spans; every span start/end the reader presents is
  a millisecond value derived the same way.
- **Token mix and cost** sum the end attributes `usage.input`, `usage.output`,
  `usage.cache_read`, `usage.cache_write` and `cost.total`; a missing attribute counts as zero.
- **Percentiles use nearest rank**: sort ascending and take the value at `ceil(p * n)`, minimum
  rank 1. An empty sample is absent, not zero.
- **Failures** are read from the content-free schema: `pi.durable.report` events (type, reason,
  extension, task id), spans whose status is `error`, and the ten-second `pi.durable.reports`
  counter intervals.

Limitations, stated rather than papered over:

- Only committed rows are visible. The adapter flushes settled spans and completed metric
  intervals once per second, so the CLI can miss the in-flight batch and sees nothing until the
  backend flushes.
- Retention bounds history to the recorder's seven-day window.
- **Dropped-span and dropped-measurement counters are not persisted** — the adapter keeps them in
  process memory only — so the CLI cannot report recording loss.
- **There is no reconciliation mode.** Spans and the ten-second aggregate metrics are read
  independently; their sums can legitimately differ and the tool does not diagnose that.
- Failure inspection prints the recorder's bounded provider error text. That text can contain
  provider diagnostics, so treat the CLI's terminal output as sensitive.
- Read-only means exactly that: the CLI never forces a flush, migrates or repairs the file.

## Gotchas

- **Copy every accepted payload; do not store references.** An adapter that assigns `record.status = status` passes happy-path tests and fails two conformance cases when the payload is an unreadable proxy (`packages/telemetry/src/memory.ts:71-76`, `packages/telemetry/src/testing/conformance.ts:274-313`).
- **Recording must be atomic per call.** A half-unreadable attribute bag records nothing, not the readable half (`packages/telemetry/src/memory.ts:54-61`, `packages/telemetry/src/testing/conformance.ts:206-218`).
- **A settled parent's child still runs but is not recorded.** `startInMemorySpan` delegates to the no-op context; the callback executes and its value is preserved (`packages/telemetry/src/memory.ts:126`, `packages/telemetry/src/testing/conformance.ts:220-244`).
- **Inline schema arrays must stay literal.** `createTypedSpanStarter` discards its schema argument at runtime; inference only survives a hoisted array when it is declared `as const` (`packages/telemetry/src/index.ts:349-354`, `packages/telemetry/README.md:334`).
- **An empty schema set accepts nothing, deliberately.** `InferRequiredAndOptionalAttributes` maps `keyof Definitions extends never` to `Record<string, never>`, so `endAttributes: {}` rejects every key (`packages/telemetry/src/index.ts:122-130`).
- **`getSpans()` must return the recorded spans.** Every conformance case reads through it; a fixture returning `[]` fails all nine with `Expected recorded span <name>` (`packages/telemetry/src/testing/conformance.ts:28-32`).
- **The reference adapter leaks and cannot time.** Storage is an unbounded process-local array with no timestamps; create a fresh instance per scope, and use an adapter when durations matter (`packages/telemetry/README.md:154-176`, `packages/telemetry/src/memory.ts:193-197`).
- **Schema metadata is documentation, not enforcement.** `parents`, `sensitive`, `cardinality` and `examples` are never checked by the runtime (`packages/telemetry/README.md:338-363`).

## What changed in 1.3.0 (baseline)

There was no package source change in 1.3.0. The consumer-side telemetry option change recorded
there belonged to pi-ai's then-current API; in 1.4.0 that provider option is named `telemetry` and
takes a `TelemetrySpan`. The 1.4.0 API changes are summarized above.

## Source map

- `packages/telemetry/src/index.ts:14-22` — the entire contract; read this first.
- `packages/telemetry/src/noop.ts:3-20` — what "disabled" must mean, including the sync-throw-to-rejection rule.
- `packages/telemetry/src/memory.ts:89-99` — settlement and explicit-status precedence.
- `packages/telemetry/src/memory.ts:141-165` — the recording methods and their passivity.
- `packages/telemetry/src/memory.ts:50-76` — `copyAttributes`/`mergeAttributes`/`copyStatus`; the helpers an adapter needs.
- `packages/telemetry/src/index.ts:112-144` — required/optional inference; read before writing a schema.
- `packages/telemetry/src/index.ts:215-238` — `EventArguments` and `SchemaTelemetrySpan`.
- `packages/telemetry/src/testing/conformance.ts:43-58` — the `unreadable` proxy, the suite's key testing device.
- `packages/telemetry/src/testing/conformance.ts:206-313` — atomicity, inertness, parentage, passivity.
- `packages/telemetry/README.md:118-132` — the adapter contract as a checklist.
