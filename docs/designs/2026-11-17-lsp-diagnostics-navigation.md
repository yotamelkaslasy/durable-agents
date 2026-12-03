# Per-file LSP diagnostics and the read-only navigation additions

Status: implemented
Date: 2026-11-17
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-17-lsp-diagnostics-navigation/03

## Overview

This record plans roadmap B12 after the operational stage. It turns the host's LSP capability into a
vtsls-only integration — one backend, one `settings.lsp.vtsls` object, one server on the wire and one
server on the Settings page — and adds per-file diagnostics plus two read-only navigation operations.
Diagnostics uses vtsls's own `typescript.tsserverRequest` command, and this record states that command's
arguments, response shape, buffer behaviour and category set as measured facts, not assumptions: a
read-only probe of vtsls 0.3.0 ran before approval (see Stage 1).

The settings, wire and page collapse is the user's 2026-11-17 answer (D4), kept after the second review.
Its reason is the product's own surface: the settings section, the status view and the page must show one
server, because a second server cannot be honoured and a configuration surface that offers one is a
promise the host cannot keep. Its costs are stated in Risks: a document with two or more legacy entries
refuses host open, including for sessions that never call `lsp`; every legacy entry id is dropped; and the
wire, the page, the host contract, the gateway and the client wrapper change with the section name.

The constraint this record reverses is the 2026-10-25 requirement that the seam stay provider-neutral so
the language server could be swapped. That constraint survives only as an Agent Note in git history
(`git show fa02ccc:.agents/notes/proposed/feature/2026-10-25-lsp-next-capabilities.md`); no current design
file owns it, so this record states it in prose and carries no `Supersedes` edge. The 2026-11-05 decisions
round fixed the order "operational stage first, then diagnostics, then the read-only navigation additions;
the write path stays closed" (row B12); the operational stage shipped 2026-11-08.

The operational stage shipped 2026-11-08 and is not one of this record's three stages. Terms: the **seam** is
the query contract (`LspService` and its closed operation union); the **operations
surface** is status, warm, restart and the log ring, an operator surface outside the query contract; the
**backend** is the one stdio vtsls process pool, which serves transient `didOpen`→request→`didClose`
queries; **selection** is the per-query lookup of the file's final extension in
`lsp.vtsls.extensionToLanguage`, which fails `LSP_UNAVAILABLE` when the map has no hit and there is no
second server to try; **settlement** is one query's bounded readiness wait, which reports whether the
instance's progress tokens were quiet when it returned; the **tool** is the single read-only `lsp` tool,
whose cursor is one-based while the seam is zero-based; the **card** is the client's row and result body.

## Decisions

D1–D5 are the user's 2026-11-17 answers; D6–D9 are this record's decisions taken while closing that review. The answers are recorded in `docs/designs/reviews/2026-11-17-lsp-diagnostics-navigation/02/resolution.md`.

| id | Question | Answer | Consequence |
| --- | --- | --- | --- |
| D1 | LSP request shape | A discriminated request union: one arm carries the position operations, one arm the positionless ones. | Stage 1 changes `LspQueryRequest` and the tool's optional coordinates; every `switch` breaks until updated. |
| D2 | Workspace symbols | Defer. | The result union gains three arms (locations, diagnostics, symbols), not four; the reason is in Non-Goals. |
| D3 | Diagnostics mechanism | vtsls's `typescript.tsserverRequest`, pinned by the probe. | Two `executeCommand` requests inside one transient open, no notification surface, no settle window. |
| D4 | Reach of vtsls-only | The seam, the settings, the wire view and the Settings page. | Stage 0 exists, the host refuses a multi-entry document, and the legacy entry id is dropped (D6). The cost is stated in the Overview and Risks. |
| D5 | Answer while the project is indexing | Refuse with a named "not settled" failure telling the model to retry after another step, judged per query. | The instance reports, per query, whether its readiness wait spent the budget with tokens active; `LSP_NOT_SETTLED` fires only then. No notification surface and no result arm. |
| D6 | The legacy entry's id | Drop it. The migration notice names it once and the id survives nowhere. | The notice is historical; the log ring and status name the command, and no wire or page field carries an id. |
| D7 | Diagnostics in canonical `details` | Keep the full normalised array. The tool-result boundary bounds each string inside `details` and does not spill a `details`-only overage; only the rendered text omits at 50 with a marker. | No "details are never capped" exception exists; the array stays complete, and an over-long message is truncated with its own boundary marker. |
| D8 | Navigation scope | `goToTypeDefinition` and `documentSymbol` now; `incomingCallHierarchy` deferred to the roadmap. | Stage 2 is two operations; the call-hierarchy lifecycle, its fan-out and its card arm leave this record. |
| D9 | Diagnostics command set | Call both `semanticDiagnosticsSync` and `syntacticDiagnosticsSync`. | The probe shows the two sets are disjoint (syntax errors appear only in the syntactic answer, type errors only in the semantic one), so one command would miss half a file's errors. |

## The Problem

After an edit, the model has no way to learn a file's type errors and syntax errors without re-reading the
file, running a whole-project `tsc`, or waiting for a later build. The `lsp` tool reports navigation only,
the host drops diagnostics notifications, and a per-file self-check is the step the model needs most after a
write. The subsections below are the obstacles between that need and one bounded answer.

### The seam and settings still support swapping the language server

`packages/host-lsp/src/service.ts` owns a provider registry with per-provider ids, atomic extension
reservation, a disposer per registration and two conflict codes. `packages/contracts/src/settings.ts`
models `lsp.servers` as a map of entries, the wire view carries a per-server `id`, and the Settings page
renders a multi-server table with a selector. All of that exists to make swapping a language server a
configuration change, which the product does not have. Left as is, the code states a swappability the
product does not offer, and every diagnostics design has to launder a vtsls-specific command through a
generic seam. Stage 0 removes the provider registry; the seam stays generic over its closed operation
union by design (D1).

### The request contract cannot express a positionless query

`LspQueryRequest` requires `position` on every operation, and the tool schema declares `line` and
`character` as required integers with a minimum of 1. Diagnostics and a document outline have no cursor.
The seam's own comment ("Symbols and call hierarchy are not operations here; they need different schemas")
anticipated the work, so adding an operation without changing the request and argument shapes produces a
tool that demands a cursor the model does not have.

### Diagnostics has no channel, and push delivery needs state the host does not hold

The host advertises no diagnostics capability and drops every unhandled notification. LSP normally
delivers diagnostics by push (`textDocument/publishDiagnostics`): the server clears, replaces and texts a
set over time, so an empty set is ambiguous and a client waits for a settle window before believing it.
Push would need a notification surface, a settle window and a result field. The chosen mechanism is
vtsls's own `typescript.tsserverRequest` command sent over `workspace/executeCommand`, twice inside one
transient open: one `semanticDiagnosticsSync` and one `syntacticDiagnosticsSync`. The probe fixed the
arguments, the response shape, the categories and the buffer behaviour (Stage 1), so no part of the
transport is assumed.

Every query already awaits the instance's readiness. What survives is one bounded case: a query whose
readiness wait spends its budget with progress tokens still active is answered by a possibly partial
project, so an answer can be thin or, through unresolved modules, spurious. D5 refuses that query by name
rather than letting the model read a thin list as clean. A quiet project that is still indexing — no
announced token — reads settled and is answered; that residual is recorded in Risks and in R-LSP-2, not
claimed closed.

### A single-backend product cannot honour a multi-server document

`settings.json` today accepts `lsp.servers` with any number of entries and the host starts all of them.
After stage 0 a document with two entries has no meaning, and "first one wins" would silently drop a
configured server. The repository rule is that misconfiguration fails loudly at open naming the field at
fault, and this record applies it here: a document the product cannot honour is refused, naming
`settings.lsp.servers` and every id, rather than opened with a hidden loss. The blast radius is every
existing multi-entry document: the host stops opening, including for sessions that never call `lsp`. The
criterion is stated once, in Stage 0: a section whose invalidity changes which server answers refuses the
host, because a silently withheld capability is the outcome the rule exists to prevent.

### Workspace symbols need a query cap and a not-exhaustive marker

A workspace-symbol query has no file, so the extension map cannot select a backend; with one backend the key
would be `workspaceRoot`. The reason it stays out of this record is scope, not selection: an unbounded query
needs its own cap and an explicit "not exhaustive" fact in the result and the card, and the user chose three
operations for this round, then two (D8).

## Goals

1. One backend. vtsls is the only language server; the seam, settings, wire views, page and READMEs carry no
   provider-swap machinery.
2. A settings migration with one owner and one verdict at every boundary: zero entries become absent, one
   entry migrates with one typed notice, two or more fail naming the field and every id, both keys in one
   document fail naming the field, and the merged document is re-checked through the same normaliser.
3. Per-file diagnostics on the one `lsp` tool, answered by two vtsls commands inside the existing 60 s tool
   budget, and refused with `LSP_NOT_SETTLED` only when the query's own readiness wait spent its budget with
   tokens active.
4. One request contract that carries position-based and positionless operations, with the per-operation
   requirement enforced by the discriminated type and by the parser.
5. Two navigation additions in this round: `goToTypeDefinition`, then `documentSymbol`, each landed as one
   whole change across seam types, backend, tool schema, canonical `details`, model text, Web card, prompt
   guidance and tests. `incomingCallHierarchy` is deferred (D8).
6. Read-only throughout: no `workspace/applyEdit`, no `codeAction`, no `rename`, no `formatting`, and an
   allow-list that refuses every `workspace/executeCommand` command except the two pinned tsserver
   diagnostic commands.
7. Every new wait, cap and conversion is a named constant or a pure function with a test, in the operational
   stage's style.
8. The tree tells one truth at every stage: the README invariant, the architecture rows and the roadmap
   rows are edited in the same change as the code they describe.

## Non-Goals

- **Workspace symbols** (`workspace/symbol`). Deferred for the cap and the "not exhaustive" contract it
  needs, not for selection.
- **`incomingCallHierarchy`** (D8). Two protocol steps, a prepared-item fan-out and a card arm; no CUJ in
  this record needs callers. It becomes a roadmap row with a trigger.
- **A second language server**, including Vue, ESLint or Tailwind helper servers. Reopening that is a new
  design, not a settings entry.
- **Push diagnostics, a diagnostics notification surface, a settle window, or a pending result field.** The
  chosen commands and the D5 refusal make all four unnecessary.
- **Pull diagnostics** (`textDocument/diagnostic`) and 3.17 result-id bookkeeping.
- **Project-wide diagnostics** (`workspace/diagnostic`). The round says per-file, and the type check would be
  unbounded.
- **The write path.** Rename, code actions, quick fixes, formatting and `workspace/didRenameFiles` remain the
  proposal's unselected stage, and the Stage 1 allow-list is the mechanism that keeps the new command from
  reaching a write command a server advertises.
- **Vendoring vtsls.** The executable is resolved on PATH at the first query.
- **A durable diagnostics store or a Settings diagnostics panel.** Diagnostics are a model answer inside one
  tool result; the canonical `details` are bounded by the result boundary (D7).

## Open Questions

None open. The 2026-11-17 second review's questions were answered before this revision: D4's reach stays
with its reason and cost; the legacy id is dropped (D6); the diagnostics details are not capped (D7); call
hierarchy is deferred (D8); both diagnostic commands are called (D9); and the probe ran, so the command's
shape is a fact rather than an assumption. The R-LSP-2 residual is recorded, not open.

## Critical User Journeys (CUJs)

**CUJ 1 — the post-edit self-check.** The model edits a TypeScript file, then calls `lsp` with
`operation: "diagnostics"` and the path. It gets the file's type errors and syntax errors together — a type
error from the semantic command, a syntax error from the syntactic one — each with a range, a severity, the
message and the code, re-edits, and calls again to get an empty list. The answer describes the `didOpen`
buffer, which the probe confirmed; it never shells out to `tsc` for one file.

**CUJ 2 — the cold project.** The first diagnostics call on a cold server waits for the handshake and the
announced indexing inside one readiness budget. If that budget expires with tokens still active, the call
fails `LSP_NOT_SETTLED` with a retry instruction and the model does another useful step; it never reads a
thin or spurious answer as clean. A project that indexes without announcing a token reads settled and is
answered; that residual is named in Risks.

**CUJ 3 — no server.** On a host with no `lsp.vtsls` the `lsp` tool is absent (R-LSP-1). On a file outside
the configured extension map the call fails `LSP_UNAVAILABLE` naming the path, which is the same answer
navigation gets. A file outside the workspace root fails the source read, as navigation already does.

**CUJ 4 — navigation that was blocked on a missing schema.** The model asks for the type definition of a
variable and gets locations; it asks for a document outline and gets a flat indented symbol list with ranges
and a depth clamped at 8.

**CUJ 5 — the existing document with two servers.** A user opens the host with
`lsp.servers: { ts: {...}, vue: {...} }`. The host refuses to open, naming `settings.lsp.servers` and both
ids, because one backend cannot honour the second, and a withheld capability would be a silent loss. A user
with one entry gets one notice naming the id, and the next save writes `lsp.vtsls` without it. A document
with both `servers` and `vtsls` refuses to open naming `settings.lsp`. `doctor` reports the same refusal
`settings.json` would.

## Technical Plan (Architecture)

### Stage 0 — one backend, one settings section

```text
settings.json                 settings.lsp.vtsls  (one object, or absent)
                                      |
contracts/settings.ts  ---------------+  LspVtslsSettings; one normaliser owns the legacy map
                                      |
open/tools.ts  --createVtslsServer--> host-lsp/stdio (one backend, one process per workspace)
                                      |
                                   seam (types.ts)  -- one closed operation union, one backend holder
                                      |
wire/{lsp,settings}.ts -> contracts/lsp.ts -> host-contract -> gateway -> client-connection
                                      |
                        settings page (one server, no table, no selector)
```

```ts
/** The one language server. Absent means no backend: no `lsp` tool, no process. */
interface LspSettings {
  readonly vtsls?: LspVtslsSettings;
}

/** Today's per-entry fields, unchanged; the command is resolved on PATH at the first query. */
interface LspVtslsSettings {
  readonly command: string;
  readonly extensionToLanguage: Record<string, string>;
  readonly args?: string[];
  readonly env?: Record<string, string>;
  readonly initializationOptions?: JsonValue;
  readonly configuration?: JsonValue;
  readonly maxMessageBytes?: number;
  readonly maxStderrBytes?: number;
  readonly maxDocumentBytes?: number;
  readonly shutdownTimeoutMs?: number;
  readonly killGraceMs?: number;
}
```

The five caps stay; the command is resolved on PATH at the first query, so a configured-but-missing
executable fails that query instead of host open.

**Seam ownership.** `service.ts` collapses to a single-backend holder: it owns the configured extension map,
derives `languageId` for a query, selects by the file's final extension, dispatches the closed operation
union and disposes the one backend. `LspProvider` disappears; its replacement is `LspBackend`:

```ts
interface LspBackend {
  readonly extensionToLanguage: Readonly<Record<string, string>>;
  query(request: LspProviderQuery, signal?: AbortSignal): Promise<LspQueryResult>;
  status(): LspServerStatus;
  warm(workspaceRoot: string, signal?: AbortSignal): Promise<LspServerStatus>;
  restart(): Promise<LspServerStatus>;
  logs(limit?: number): readonly LspLogEntry[];
  dispose(): Promise<void>;
}
```

`LspProviderQuery` stays as the resolved query (caller request plus derived `languageId`), because the
backend still needs the language id for the transient open. `brand.ts` and the `LspProviderId` export go
with the registry. `createVtslsServer(config: LspVtslsSettings)` returns one `LspBackend`; its `dispose` is
the one disposer the seam owns, and `ConfiguredLsp` no longer exposes a `.stdio` host. `configure.ts` keeps
validate-first, swap-whole, report-after-write and serialised reconfiguration, losing the registry's
all-or-nothing table swap: `swap` publishes the one backend or nothing, `reconfigure(undefined)` closes the
running backend and publishes none, and a first configure on a host that opened with none starts it while
the `lsp` tool stays withheld until the next host open (R-LSP-1). `hasProviders()` becomes `hasBackend()`
and keeps its one consumer in `apps/backend/src/open/tools.ts`.

**The migration has one owner.** `packages/contracts/src/settings.ts` gains one normaliser,
`normalizeLspSection(raw)` (module-private; `knip` must not see it as an unused export). Its contract:

```text
normalizeLspSection(raw) ->
  { settings: LspSettings, notice?: { field: "lsp.servers", honouredId } }
  | { problem: string }        // names the field and every id it could not honour
```

Cases: absent or `{ servers: {} }` → `settings: {}` and no notice (today's inert behaviour); one entry → that
entry as `vtsls` plus one notice naming the id; two or more entries → a problem naming
`settings.lsp.servers` and every id; `servers` and `vtsls` both present → a problem naming
`settings.lsp`; a present but malformed `vtsls` → the existing per-field problem, now at
`settings.lsp.vtsls.<field>`.

The call sites are fixed, so no boundary produces a second verdict:

| function | receives | returns |
| --- | --- | --- |
| `parseDocument(raw, path)` (app) | the raw document | `{ settings, unknown, text, notice? }` after `normalizeLspSection` → `hostSettingsProblem` on the normalised section, with `${path}: ` prefixed to the message |
| `hostSettingsProblem(value)` (contracts) | the **normalised** section | the new-shape problem only, never a legacy verdict |
| `settingsPatchProblem(patch)` (contracts) | a patch | the new-shape patch problem; accepts only `vtsls`, refuses `servers` naming `settings.lsp.servers` |
| `update(patch)` (app) | a patch | merges, normalises the merged section, then `hostSettingsProblem`; drops any notice (the notice is an open-time event) |
| `checkSettingsDocument(raw, path)` (app) | the raw document | the `parseDocument` problem only; the notice is dropped because `doctor` reports validity |

The new schema makes `vtsls` optional, so `lsp: {}` and an absent section are valid and a document the page
saves with no server re-opens; a round-trip test pins that. `openHostSettings` passes the notice to a new
`onLspMigrated(notice)` option, in the shape of its existing `onModelMigrated` precedent and wired by
`apps/backend/src/open/settings.ts` (not `host.ts`) to the startup warning path, so the notice appears once
per open and never on the create-new-document path. The persisted values are: `lsp: {}` or `lsp: { servers: {}
}` → `{}`; `lsp: { servers: { a } }` → `{ vtsls: <a> }` and one notice; `lsp: { servers: { a, b } }` → a
refusal naming `settings.lsp.servers` and both ids; `lsp: { servers: { a }, vtsls }` → a refusal naming
`settings.lsp`; `lsp: { vtsls }` → `{ vtsls }`; `lsp: { vtsls: undefined }` → `{}`. The document is normalised
in memory only; the next settings update writes `lsp.vtsls` and drops `servers`, which the notice says.
Nothing rewrites the file at open, and the serialiser writes the normalised section, so the
persisted-unknown-field map cannot resurrect `servers`.

**The wire and the page lose provider identity.** `LspStatusView` becomes `{ server: LspServerStatusView |
null }`, and `warm(workspaceRoot)`, `restart()` and `logs(limit?)` lose their optional `id`.
`LspServerStatusView` drops `id` and keeps `command`, `state`, `workspaces` and `error`; the remote keeps its
name, version and four method names, the parameters change, and every caller changes in the same commit.
The client wrapper (`client-connection`) and the host contract (`host-contract.ts`'s
`lspStatus`/`lspWarm`/`lspRestart`/`lspLog`) follow. The page keeps its status card, warm, restart and log
panel, edits one object, and loses the table, the id field, the selector and the add/remove verbs; the plural
page title and description become singular. The line-oriented parser stays, renamed for one server; the JSON
keyword fields (`initializationOptions`/`configuration`, where vtsls users set `typescript.tsdk`) stay.

**Errors.** `LSP_CONFLICT`, `LSP_INVALID_PROVIDER` and `LSP_UNKNOWN_PROVIDER` retire with the registry; a
dead code in a closed union is a false claim. `LSP_UNAVAILABLE` now means "the file's extension is outside
the configured map", or "no backend is live" after a save removed it while the tool survives until the next
open (R-LSP-1); the message names the path, the extension and `settings.lsp.vtsls.extensionToLanguage`. The
settings wire's non-`LspError` refusal becomes a typed `SettingsError` (it already exists in
`apps/backend/src/host-settings.ts`) carrying the stable code `settings_invalid`; the gateway cannot import
the app class, so `packages/host-gateway/src/errors.ts` drops the retired codes and maps an error whose
`details.code` is `settings_invalid`, plus `LSP_INVALID_WORKSPACE`, to page input (`refusal("input")`),
keeping every other LSP code a host fault. The wire's pre-persistence `lspStack.validate(requestedServers)`
call and the seam's `validate` method go; the two-entry refusal is the normaliser's, not the seam's. `LspOperations`
and `LspServerStatus` also drop their `id` and optional-id parameters in stage 0, or `createVtslsServer`
cannot return the `LspBackend` above.

### Stage 1 — per-file diagnostics through two vtsls commands

```ts
type LspRequest =
  | { readonly operation: "goToDefinition" | "findReferences" | "goToImplementation"
                   | "hover" | "goToTypeDefinition";
      readonly filePath: string; readonly position: LspPosition;
      readonly workspaceRoot: string }
  | { readonly operation: "diagnostics";
      readonly filePath: string; readonly workspaceRoot: string };   // stage 2 adds "documentSymbol" here

type LspQueryResult =
  | { kind: "locations"; locations: readonly LspLocation[]; resolvedWorkspaceUri: string }
  | { kind: "hover"; hover: LspHover | null }
  | { kind: "diagnostics"; diagnostics: readonly LspDiagnostic[] }
  | { kind: "symbols"; symbols: readonly LspSymbol[] };
```

`resolvedWorkspaceUri` is carried iff the arm holds `file:` URIs: locations carries it; hover, diagnostics
and symbols do not. `LSP_OPERATIONS` stays the one runtime tuple the schema enum, the parser and every
`switch` derive from, `POSITION_OPERATIONS` and `POSITIONLESS_OPERATIONS` are exported beside it, and the
card derives the family from a local copy of the positionless tuple it keeps equal by test (client packages
may not import host packages).

**The probe pinned the command.** A read-only probe of vtsls 0.3.0 (the executable on PATH: `vtsls
0.3.0`, Node 24) ran before this revision, against a scratch project with a `tsconfig.json`; its facts are
the contract:

- The command is `workspace/executeCommand` with `command: "typescript.tsserverRequest"` and
  `arguments: [<tsserver command>, { file: <absolute path> }]`. A string file path is accepted; any other
  shape is refused or returns `null`, never an empty list.
- vtsls advertises `typescript.tsserverRequest` among its `executeCommandProvider.commands`, together with
  mutating commands (`typescript.sortImports`, `_typescript.applyCodeActionCommand`,
  `_typescript.applyFixAllCodeAction`, …). The capability list is why Stage 1 needs an allow-list.
- `semanticDiagnosticsSync` returns type errors; `syntacticDiagnosticsSync` returns syntax errors; the two
  sets are disjoint (a syntax error appears only in the syntactic answer, a type error only in the semantic
  one). Both are called (D9), each inside the same transient open.
- The response is `{ body: readonly WireTsserverDiagnostic[], success: boolean, … }`; each entry carries
  `start: { line, offset }`, `end: { line, offset }`, `text`, `code` and `category`. Lines and offsets are
  one-based; `category` is a string, one of `"error"`, `"warning"`, `"suggestion"` (vtsls's
  `DiagnosticCategory` constants). Extra fields (`reportsUnnecessary`, `reportsDeprecated`,
  `relatedInformation`) are ignored.
- With the file open through `didOpen`, the answer describes the open buffer; without an open, the server
  reads the file from disk. The lifecycle therefore always opens the buffer, and CUJ 1 depends on it.
- A response with `success !== true`, a missing `body`, or a body that is not an array is
  `LSP_MALFORMED_RESPONSE`, never an empty list. An entry with a non-integer or non-positive coordinate, an
  unknown `category`, or a missing `text` is malformed too; nothing is clamped or guessed.

The probe's transcript and the fixture are committed together at stage 1
(`packages/host-lsp/src/stdio/fixtures/tsserver-diagnostics.json`, the recorded transcript, and
`fixtures/tsserver-diagnostics-probe.json`, the fixture the normaliser test reads), so the facts above are
checkable, not restated.

**The command route is new and has one owner.** `instance.ts` gains the client→server command path, and it is
the only sender: it checks that the server advertises `executeCommandProvider.commands` containing
`typescript.tsserverRequest` (`supportsServerCommand`, a new predicate beside `supportsOperation`), then
checks the requested tsserver command against `TSSERVER_DIAGNOSTICS_COMMANDS`, and only then sends. An
absent or unlisted command fails `LSP_UNSUPPORTED_OPERATION`; a command outside the allow-list fails the
same code. The request envelope is validated in `instance.ts` by `readCommandBody(response)`: `success !==
true`, a missing `body`, or a non-array body fails `LSP_MALFORMED_RESPONSE` naming the file and the command.
`requestMethod` and `capabilityValue` return `undefined` for the command family in stage 1, and
`supportsOperation` treats `undefined` as "not capability-gated" while `supportsServerCommand` carries the
real check; the `assertNever` in both switches stays exhaustive because the `undefined` arm is explicit. If
the syntactic command succeeds and the semantic command fails, the whole call fails with the semantic error
and the syntactic list is discarded; after a malformed answer the second command is not sent. An unknown
`category` fails the whole call as `LSP_MALFORMED_RESPONSE` (a single unreadable entry must not pass as a
clean list); the choice is pinned in `translate.test.ts`.

**The lifecycle:**

```text
diagnostics(request)
  -> readHostSource(filePath, workspace, maxDocumentBytes, signal)   canonical, byte-capped, containment-checked
  -> await settle(signal)                        per-query readiness wait, returns { expired }
  -> refuse LSP_NOT_SETTLED if expired with tokens still active, before didOpen
  -> didOpen { text, version: 1 }                transient, as a navigation query does
  -> executeCommand(typescript.tsserverRequest, [syntacticDiagnosticsSync, { file }])
  -> executeCommand(typescript.tsserverRequest, [semanticDiagnosticsSync, { file }])
  -> normalizeDiagnostics(syntactic.body) ++ normalizeDiagnostics(semantic.body)   syntax first, then type
  -> didClose (always, in a finally)
```

Three details are decisions, and each gets its own test:

- **The command names and response shape are pinned by the committed probe fixture**, not assumed. A
  payload the normaliser cannot read is `LSP_MALFORMED_RESPONSE`, never an empty list, because an empty list
  would read as clean.
- **Coordinates are converted once, in one pure function.** tsserver reports one-based line and offset while
  the seam is zero-based UTF-16; the conversion lives in `translate.ts` beside the other normalisers. A
  non-integer or non-positive coordinate is `LSP_MALFORMED_RESPONSE`; nothing is clamped.
- **Both the commands and the settlement wait are the instance's.** Each command goes through the existing
  per-instance query queue and the connection's `sendRequest` (so `$/cancelRequest` and teardown apply), and
  both fit inside the tool's 60 s budget. A command that never answers is cancelled by the tool's signal,
  which tears the request down rather than pinning the queue.

`LspDiagnostic` carries a zero-based range, a severity from the closed `LSP_DIAGNOSTIC_SEVERITIES` tuple, the
message, and optional `code` (the number stringified). The severity table is the probe's three categories;
`information` has no producer in this backend and is not in the tuple:

| tsserver `category` | seam severity |
| --- | --- |
| `error` | error |
| `warning` | warning |
| `suggestion` | hint |

The server's order is kept per command; the host concatenates syntactic before semantic and does not
re-sort within a command.

**The settlement refusal is one per-query fact.** `LspInstance` gains
`settle(signal): Promise<{ expired: boolean }>`. It replaces the construction-time memoization for queries:
when the instance's readiness promise already resolved quietly, it returns `{ expired: false }` without a
wait; otherwise it waits on the progress set with the same quiet window and a **per-query** deadline of
`READINESS_BUDGET_MS` measured from the query's start (the same constant, not a second window), and returns
`{ expired: true }` only when that deadline passes with tokens active. It is awaited inside the per-workspace
queue, after admission and after `supportsOperation`/`supportsTransientOpen`, and before `didOpen`. Every
query awaits it, so a later indexing batch is waited for; navigation proceeds on `expired: true` and only
logs, because the refusal is diagnostics-only. For diagnostics, `expired: true` fails `LSP_NOT_SETTLED`
before `didOpen`, naming the file and telling the model to retry after another step and, if it keeps failing,
to call `lsp.restart`; a token that never ends therefore refuses diagnostics until a restart, and that limit
is stated in Risks. The request stays inside the tool budget because the readiness wait and the two sends
share the tool's signal: `DEFAULT_LSP_TOOL_TIMEOUT_MS` (60 s) exceeds `READINESS_BUDGET_MS` (30 s) plus two
bounded sends, and a wait that hits either bound ends in `TOOL_TIMEOUT`, not an unbounded hang.

### Stage 2 — the navigation additions

Stage 2 extends `LspRequest`'s positionless arm with `documentSymbol` and adds the `symbols` result arm; the
stage-1 build has no `documentSymbol` operation and no `symbols` arm.

- **`goToTypeDefinition`**: `typeDefinitionProvider` and `textDocument/typeDefinition`, normalized to the
  existing locations arm. It is the one stage-2 operation whose result shape already exists.
- **`documentSymbol`**: `documentSymbolProvider` and `textDocument/documentSymbol`. Both wire shapes (the
  hierarchical `DocumentSymbol[]` with `children`, and flat `SymbolInformation[]`) normalize into one flat
  outline carrying `kind` (the LSP `SymbolKind` name, `unknown` for an unmapped number), `depth` and `range`.
  `MAX_SYMBOL_DEPTH` (8) clamps in the normaliser: a deeper symbol is dropped and the result carries
  `truncated: { depth: true, count }`; the flat `SymbolInformation` shape has depth 0. The renderer's
  `DEFAULT_MAX_SYMBOLS` (200) omission is named in the text and counted, so the presentation never decides
  model-visible data.

`translate.ts` gains `requestMethod` rows only for the single-request protocol operations and returns
`undefined` for the command family; `capabilityValue` returns the advertised capability for the protocol
operations and `undefined` for a server command, so the `assertNever` in both switches stays exhaustive.
`supportsOperation` treats an undefined capability as "not capability-gated", while `supportsTransientOpen`
continues to gate every operation, because every operation needs the transient open. `protocol.ts` gains the
wire types.

### Tool, renderer and card

The tool keeps one name and one schema. `line` and `character` become optional and keep `minimum: 1`, so a
non-positive coordinate is a schema rejection rather than an uncaught throw; `parseLspArgs` returns
`LspToolInput`, the tool's own type (`operation`, `filePath`, optional `position`), and `lsp-tool.ts` maps it
to the seam's `LspRequest` by adding `workspaceRoot` and passing `position` only for a position operation;
`host-tools` never becomes the producer of a host-lsp type. The parser is called inside the tool's `try` so
its refusals become structured results. The family rule: both coordinates required for a position operation,
both refused with a named message for a positionless one; `line` without `character` is a refusal naming the
missing field. A positionless call that still carries coordinates is refused naming the field, and the
negative test covers it. The parser and its messages stay in `lsp-render.ts`; `lsp-tool.ts` calls the parser
and owns the schema. The three refusal strings are named in the item and pinned by test.

`lsp-render.ts` gains `formatDiagnostics(diagnostics, filePath, maxDiagnostics, maxResultChars)` and
`formatSymbols(symbols, filePath, maxSymbols, maxResultChars)`, each complete-result bounded. Caps:
`DEFAULT_MAX_DIAGNOSTICS` (50) covers a file's ordinary error set while keeping one committed entry small;
`DEFAULT_MAX_SYMBOLS` (200) matches the existing location cap's order; the existing `DEFAULT_MAX_LOCATIONS`
(100) and `DEFAULT_MAX_RESULT_CHARS` (16 000) stay. They are constants, not settings, because the
complete-result cap already bounds the text and a settings entry per cap would be a second configuration
owner.

The canonical `details` for diagnostics are the full normalised array (D7); `LspToolResultDetails` gains a
`diagnostics` arm carrying it and an `assertNever` over the kind. The rendered text omits at `maxDiagnostics`
with a marker. The `details` array is not capped and does **not** spill whole: the result boundary bounds each
string inside `details` and does not spill a `details`-only overage, so the array stays complete and an
over-long message is truncated with its own marker. The tool's doc comment loses the "canonical details are
never capped" exception because there is none. `structuredOutputSchema` gains the matching arms, and the
description names the new operations, so the "upstream verbatim" claim is dropped.

`prompt-guidance.ts` gains two sentences and no section: the diagnostics self-check after an edit, and what
`LSP_NOT_SETTLED` (or a `TOOL_TIMEOUT`) on a diagnostics call means. The `lsp` description carries the same
caveat, because prompt guidance is session-static while the description reaches the model on every call.

The card's row model gains a positionless form: `LspRowModel` carries `operation`, `path`, and an optional
`location` (`line`, `character`) that is present only for position operations; the title is
`LSP <operation> <path>:<line>:<character>` or `LSP <operation> <path>`. `lsp-row.ts` extends its own `LSP_OPERATIONS`
tuple with `diagnostics` (stage 2 adds `documentSymbol`) and keeps its local positionless tuple; a script,
`scripts/check-lsp-tuples.ts`, compares the two literals with the host tuples and runs in `pnpm verify`,
because `client-tools` may not import `host-lsp` and a co-located test cannot see the host copy. `decodeResult`
returns the closed `LspResultView` union (`locations | hover | diagnostics | symbols`) and falls back to
`null` for an unrecognised or malformed payload, as the module documents; the card's body switch is exhaustive
over the union through a new `assertNeverResult` in `lsp-row.ts`, so a new arm is a compile error rather than
a silent hover body. `chat-lsp-card.tsx` draws a diagnostics list with severity tone and `path:line:character` and an
indented outline for symbols.

### What does not change

The read-only posture: no `workspace/applyEdit`, no `codeAction`, `rename` or `formatting` capability, and
no `executeCommand` command outside the Stage 1 allow-list. The log ring, readiness budget, pooling and
restart path. The wire's `Lsp` remote identity. The resolved-on-PATH command rule. The tool's 60 s budget.
No new third-party dependency.

## Alternatives Considered

- **Keep the provider registry and take the vtsls command inside a provider.** The smallest diff, but it
  leaves the seam claiming a swappability the product does not want — exactly the mismatch this record
  exists to remove, and D4 rejected it on 2026-11-17.
- **Delete the registry and keep `settings.lsp.servers` with at most one honoured entry.** It removes the
  seam machinery without a settings-format break or a host-open refusal, and it was the smallest shape
  available. The user kept the wider reach (D4) after the second review: the configuration surface itself
  must not suggest a second server, because a withheld capability is the silent loss the fail-loud rule
  exists to prevent. Its costs are in Risks; a later maintainer who wants it back is reversing D4.
- **Keep the section name but refuse a two-entry document at open.** No format break and the refusal
  survives, but the page would still render a table for one server and the wire would still carry an id.
  Rejected for the same reason as the previous option: the surface states a swappability the product does
  not offer.
- **Degrade the section instead of refusing host open.** The host would open, withhold the `lsp` tool and
  report a typed problem. It keeps sessions that never call `lsp` alive but creates a second "section
  invalid, host open" state every future section must reason about, and it makes a silently withheld
  capability the normal outcome. Rejected; the criterion for refusing is in Stage 0.
- **Route navigation through vtsls commands too.** Discards the four shipped navigation operations and their
  suites, and the user asked for faster diagnostics, not a different navigation implementation.
- **Push diagnostics with a settle window.** It can say "the server has not settled"; it needs a client
  capability, a notification surface, a new instance wait and a new result field. Rejected in favour of the
  command plus the D5 per-query fact.
- **Pull diagnostics.** One request and no notification state, but it needs 3.17 support unverified for vtsls
  and `previousResultId` bookkeeping the command avoids.
- **A `completeness` result fact instead of a refusal.** It keeps a mid-index answer usable but adds a
  settlement fact to the result contract and asks the model to judge a marked list; D5 chose the refusal.
- **A separate `lsp_diagnostics` tool.** Two tools, two prompt sections and two copies of the same caps for one
  capability.
- **`bash` plus `tsc --noEmit -p <root>`.** The model can already do this, and it needs no new contract. It is
  rejected because it re-typechecks the whole project on every call, answers no structured per-diagnostic
  range or severity, and its output is unbounded text the model must parse; the server has already indexed the
  project, and two synchronous per-file commands answer in the loaded steady state inside the tool budget.
- **One diagnostic command only.** The probe shows the two sets are disjoint, so one command would miss
  either syntax errors or type errors. Rejected; D9 calls both.
- **Project-wide diagnostics first.** Unbounded cost; the per-file path is the one a model needs after every
  edit.
- **A `servers` map restricted to one entry.** Half a migration: it keeps the multi-server vocabulary and the
  selector while forbidding the second entry.
- **"First entry wins" for a two-server document.** Silent loss of a configured server; the repository rule is
  that misconfiguration fails at open naming the field.
- **Keep the legacy id on `lsp.vtsls`.** The single server has nothing to distinguish it from; the id would
  survive only as a label the page and wire must not show. Dropped (D6).
- **Cap the diagnostics `details`.** The result boundary already bounds the entry; a second cap would make
  the committed array a truncated copy of the model text. Rejected (D7).
- **`incomingCallHierarchy` in this round.** It was never blocked by the request shape, and no CUJ needs
  callers; it becomes a roadmap row with a trigger (D8).
- **Widening the operation union without changing the request or result unions.** A diagnostics answer would
  masquerade as locations or hover, so the card and the model text would guess.

## Detailed Implementation Plan

Three stages; each is one whole change with its own verification, and a stage does not start before the
previous one lands. Each stage's file list is complete **for that stage**: a later stage may extend a file it
lists, and no stage depends on an edit that a later stage owns. The numbered items are the edit order inside
one commit, not independent deliverables. A stage is done when its focused suites and `pnpm verify` pass and
its documentation edits are in the same commit.

### Stage 0 — vtsls-only seam, settings, wire and page

1. **`packages/host-lsp/src/types.ts`.** Drop `LspProviderId`/`LspProvider.id` and the provider brand; add
   `LspBackend`; drop `id` from `LspServerStatus` and the optional-`id` parameters from `LspOperations`
   (`warm`/`restart`/`logs`); keep `LspProviderQuery` and the operation tuple and result union until stage 1
   extends them (stage 1 owns the distributive `LspProviderQuery` over the new union).
2. **`packages/host-lsp/src/brand.ts` and `src/index.ts`.** Delete the brand module and its export; export
   `LspBackend`.
3. **`packages/host-lsp/src/service.ts`.** Single-backend holder: extension admission, `languageId`
   derivation, closed dispatch, `LSP_UNAVAILABLE` for an unmapped extension or no backend, one disposer.
   `registerProvider` and the per-provider disposer go; the registry's conflict paths go with them.
4. **`packages/host-lsp/src/errors.ts`.** Retire `LSP_CONFLICT`, `LSP_INVALID_PROVIDER`,
   `LSP_UNKNOWN_PROVIDER`; keep the rest.
5. **`packages/host-lsp/src/configure.ts`.** `validateVtslsSettings` replaces `validateLspServers` and the
   `validate` method; `createConfiguredLsp(settings.vtsls)` takes `LspVtslsSettings | undefined`; `swap`
   replaces `register`/`release`; `reconfigure(undefined)` closes and publishes none; `hasBackend()`
   replaces `hasProviders()`; the one backend's disposer comes from `createVtslsServer`; `ConfiguredLsp`
   drops `.stdio`.
6. **`packages/host-lsp/src/stdio/index.ts`, `host.ts`, `instance.ts`, `translate.ts`, `protocol.ts`.**
   Add `createVtslsServer(config: LspVtslsConfig): LspBackend`, where `LspVtslsConfig` is host-lsp's own
   structural copy of the settings fields (no `@durable-agents/contracts` dependency, so `package.json` does
   not change); `apps/backend` passes `current.lsp.vtsls` and a contract test in `apps/backend` pins the two
   shapes' structural compatibility. Keep pooling, readiness, restart and the log ring; remove the
   per-provider table plumbing and the `providers` array from the host's return shape.
7. **`packages/contracts/src/settings.ts`.** `LspSettings.vtsls?` and `LspVtslsSettings` replace
   `LspSettings.servers`/`LspServerSettings`; `normalizeLspSection` is the one normaliser; `parseDocument`
   returns the notice; `hostSettingsProblem`, `update`'s merged re-check and `settingsPatchProblem` all go
   through it; the patch schema accepts only `vtsls` and refuses `servers`; defaults, schema, timer bound and
   the per-field path `settings.lsp.vtsls.<field>` follow.
8. **`apps/backend/src/host-settings.ts`.** Keep the normaliser in `parseDocument`; expose the one notice as
   data and through the `onLspMigrated` option; keep the in-memory normalisation and the next-save
   persistence; `checkSettingsDocument` reports the same problem and drops the notice.
9. **`apps/backend/src/open/settings.ts`.** Wire `onLspMigrated` to the startup warning path, in the same
   file and shape as `onModelMigrated`; `apps/backend/src/host.ts` needs no new wiring.
10. **`apps/backend/src/open/tools.ts`.** Compose `createConfiguredLsp(current.lsp.vtsls)`; `hasBackend()`
    drives the advertisement rule (no backend, no tool); keep the typed `SettingsError` fail-loud path.
11. **`packages/contracts/src/lsp.ts` and `packages/contracts/src/wire/index.ts`.** One server in the status
    view, no `id`; `warm(workspaceRoot)`, `restart()`, `logs(limit?)`; the method argument schemas follow;
    remote identity and method names unchanged.
12. **`apps/backend/src/wire/lsp.ts` and `apps/backend/src/wire/settings.ts`.** Copy the new status shape;
    validate a save through `settingsPatchProblem` (the same normaliser); remove the pre-persistence
    `lspStack.validate` call and the retired `LSP_INVALID_PROVIDER` throw; replace it with a typed
    `SettingsError` carrying `details.code = "settings_invalid"` and naming `settings.lsp`; keep reconfigure
    after write.
13. **`apps/backend/src/host-contract.ts`.** `lspStatus`, `lspWarm(workspaceRoot)`, `lspRestart()`,
    `lspLog(limit?)`.
14. **`packages/host-gateway/src/port.ts`, `src/gateway.ts`, `src/errors.ts` and `apps/backend/src/wire/services.ts`.**
    Adapt the four methods; drop the retired codes from the error mapping and map an error whose
    `details.code` is `settings_invalid`, plus `LSP_INVALID_WORKSPACE`, to page input (`refusal("input")`);
    `wire/services.ts`'s `HostServices.lspStack` type follows the `ConfiguredLsp` change.
15. **`packages/client-connection/src/client.ts`.** The four wrappers without `id`.
16. **`apps/web/app/features/settings/ui/lsp-settings-page.tsx`, `lsp-settings-draft.ts`,
    `apps/web/app/features/settings/sections.ts`, `apps/web/app/client.tsx` and
    `apps/web/app/routes/dashboard/settings/lsp/index.tsx`.** One server: no table, id field, selector or
    add/remove; the client's four wrappers drop `id` and the route passes them through; keep the status card,
    warm, restart, the log panel, the keyword fields and a single-object draft with `parseLspDraft`; singular
    title and description.
17. **READMEs and architecture.** `README.md` (root content matrix), `packages/contracts/src/README.md`,
    `packages/contracts/src/wire/README.md`, `packages/host-lsp/README.md`,
    `packages/host-lsp/src/README.md`, `packages/host-lsp/src/stdio/README.md`,
    `packages/host-tools/README.md`, `apps/web/app/features/settings/ui/README.md`,
    `apps/web/app/routes/dashboard/settings/lsp/README.md`, `docs/reference/dsh/execution-services.md` and
    `docs/architecture.md`'s LSP, settings and tool rows: one backend, one section, no provider table. Stage 0
    replaces the host-lsp invariant sentence with "The operational surface never widens the query contract:
    it starts, stops and observes the one backend's processes." and removes the current "never answers
    diagnostics or adds a navigation operation" clause; stage 1 adds the sentence "The query contract admits
    two server commands and nothing else."; stage 2 extends the operation list in the same file.
18. **`docs/roadmap.md` (at landing).** B12 is the tracker for this programme: at stage 0 its text and status
    move to "stage 0 landed; diagnostics and navigation remain". R-LSP-1, R-LSP-4, R-LSP-5 and R-LSP-6 are
    reworded to name one backend and `settings.lsp.vtsls`. R-LSP-2 is rewritten in stage 1, where the
    behaviour it describes changes.
19. **Tests.** `host-lsp` `service.test.ts`/`configure.test.ts`/`stdio` suites, including the single-backend
    swap, `reconfigure` with no settings, the `LspServerStatus`/`LspOperations` id removal, and the notice;
    `packages/contracts/src/settings.test.ts` for the four migration cases (absent, empty map, one entry, two
    entries), both keys, the merged-save cases, the `lsp: {}` round trip, the legacy patch refusal and
    `checkSettingsDocument`'s same verdict; `apps/backend/src/open/settings` notice and ordering tests;
    `apps/backend/src/open/tools` advertisement; `apps/backend/src/wire/lsp.test.ts` and
    `apps/backend/src/wire/settings.test.ts` covering the new status shape, the removed `validate` call and a
    legacy save; `apps/backend/src/gateway.test.ts` and its LSP cases (including the retired code's message);
    host-gateway and client-connection suites; `settings-hub.test.tsx`, `lsp-settings-page.test.tsx`,
    `lsp-settings-draft.test.ts` and the route test, whose fixtures carry the singular copy and the id-free
    client stub.

### Stage 1 — diagnostics

20. **`packages/host-lsp/src/errors.ts`.** Add `LSP_NOT_SETTLED` (a query error, never thrown on the
    operator surface, so no gateway mapping).
21. **`packages/host-lsp/src/types.ts`.** The request discriminated union, the `diagnostics` result arm,
    `LspDiagnostic`, `LSP_DIAGNOSTIC_SEVERITIES` (`error | warning | hint`), `POSITION_OPERATIONS`,
    `POSITIONLESS_OPERATIONS`; `LSP_OPERATIONS` extended.
22. **`packages/host-lsp/src/stdio/protocol.ts`.** `WireTsserverDiagnostic` (one-based `start`/`end`, string
    `category`, numeric `code`) kept apart from the LSP wire types, so the conversion boundary is visible in
    the names.
23. **`packages/host-lsp/src/stdio/translate.ts`.** `normalizeDiagnostics` (the one conversion), the
    three-row severity table, `requestMethod`/`capabilityValue`'s `undefined` arm for the command family, the
    `supportsServerCommand(capabilities, command)` predicate, and `supportsOperation`'s treatment of an
    `undefined` capability as "not capability-gated" while the command predicate carries the real check.
24. **`packages/host-lsp/src/stdio/instance.ts` and `stdio/index.ts` (one commit, consumer first).**
    `index.ts` dispatches the positionless arm to the diagnostics path (`supportsTransientOpen` stays,
    `supportsOperation` is skipped) and passes the canonical source; `instance.ts` adds the client→server
    command route, `supportsServerCommand`, the allow-list (`TSSERVER_DIAGNOSTICS_COMMANDS` and the argument
    builder), `readCommandBody`'s envelope checks, the mixed-success rule, `settle(signal): Promise<{ expired
    }>`, the `LSP_NOT_SETTLED` refusal after `settle` and before `didOpen`, the two commands inside the
    existing lifecycle and queue, and `didClose` in a `finally`. Consumer first, then the producer, in one
    commit.
26. **`packages/host-tools/src/lsp-render.ts`.** Optional coordinates in `LspToolArgs`, `parseLspArgs`
    returning `LspToolInput`, the family rule with its named messages, `formatDiagnostics`,
    `DEFAULT_MAX_DIAGNOSTICS`.
27. **`packages/host-tools/src/lsp-tool.ts`.** The operation enum, optional position, the full diagnostics
    `details` and their `structuredOutput` arm, the description, `maxDiagnostics` in `LspToolOptions` (a
    renderer-only bound), the parser call inside the `try`.
28. **`packages/host-tools/src/prompt-guidance.ts` and `packages/host-tools/src/index.ts`.** The two
    sentences and the export ordering; `prompt-guidance.test.ts` and `index.test.ts`'s section-order row
    follow.
29. **`packages/client-tools/src/lsp-row.ts`, `chat-lsp-card.tsx` and `chat-tool-call-body.tsx`.** The
    optional location, the diagnostics view arm, the body switch, the `assertNever` exhaustiveness over the
    result union, the positionless title.
30. **`packages/host-lsp/src/stdio/fixtures/tsserver-diagnostics.json`, `fixtures/tsserver-diagnostics-probe.test.ts`
    and `packages/host-lsp/src/stdio/fixtures/lsp-server.mjs`.** The committed probe transcript, the fixture
    the normaliser test reads, and the fixture server's new behaviour: an `executeCommandProvider` listing
    `typescript.tsserverRequest`, command and argument capture, a `didOpen`/`didClose` ordering marker, the
    malformed-envelope cases, and an `LSP_FAKE_PROGRESS_NEVER_END` switch that holds a progress token open so
    the `LSP_NOT_SETTLED` path can be exercised.
31. **Tests and roadmap.** `translate.test.ts` (1:1 becomes 0:0, multi-line range, an unknown category is
    malformed, a non-integer coordinate is malformed, `requestMethod("diagnostics")` is `undefined` and
    `supportsServerCommand` refuses a server without the command), `instance.test.ts` (the two commands and
    their order inside one open; `didClose` on success, failure and abort; `settle` per query and the
    ready-state fast path; `LSP_NOT_SETTLED` with an active token and no `didOpen`; the allow-list refusal;
    the mixed-success rule; the envelope checks), `diagnostics-probe.test.ts`, `lsp-tool.test.ts` (family
    rule, the three refusal strings, full `details`, `TOOL_TIMEOUT`, schema rejection of a non-positive
    coordinate, the existing description/coordinate pins updated), `lsp-render.test.ts`, the card and row
    suites, a synthetic 200-diagnostic case asserting the boundary rule (the array stays complete, an
    over-long message is truncated with its marker), and one real-server lane in
    `apps/backend/src/tools/lsp.test.ts` asserting a known type error's range, a known syntax error's range
    and the second-call-after-an-edit ordering. That lane is opt-in (`LSP_REAL_SERVER=1`), fails rather than
    skips when enabled without vtsls on PATH, is excluded from the default gate, and is run by
    `pnpm test:real-lsp`, a root script added in this stage and **not** part of `pnpm verify`. The same commit
    rewrites R-LSP-2 in `docs/roadmap.md` to describe the per-query settle and `LSP_NOT_SETTLED`, including
    the quiet-partial residual.

### Stage 2 — navigation additions

32. **`packages/host-lsp/src/types.ts`.** `documentSymbol` added to the positionless arm, the `symbols` arm
    (`symbols`, `truncated?: { depth: boolean, count: number }`), `LspSymbol` (`name`, `kind` — the LSP
    `SymbolKind` name, `unknown` for an unmapped number — `depth`, `range`), `MAX_SYMBOL_DEPTH`; and
    `goToTypeDefinition` in the position arm.
33. **`packages/host-lsp/src/stdio/protocol.ts`.** `WireDocumentSymbol`, `WireSymbolInformation`.
34. **`packages/host-lsp/src/stdio/translate.ts`.** `requestMethod`/`capabilityValue` rows for the two
    protocol operations (the command family's `undefined` arm ships in stage 1); `normalizeSymbols` (both wire
    shapes flattened, kind mapped, depth clamped with the truncated count).
35. **`packages/host-lsp/src/stdio/instance.ts`.** The document-symbol request inside the existing lifecycle.
36. **`packages/host-tools/src/lsp-render.ts` and `lsp-tool.ts`.** `formatSymbols(symbols, filePath,
    maxSymbols, maxResultChars)`, `DEFAULT_MAX_SYMBOLS`, the symbols details and structured-output arm, the
    description, the option and its `assertPositiveInteger` call.
37. **`packages/client-tools/src/lsp-row.ts` and `chat-lsp-card.tsx`.** The symbols view arm and the local
    positionless tuple.
38. **`docs/roadmap.md` (at landing).** Remove B12. Add the deferred `incomingCallHierarchy` row with its
    trigger ("a request whose shape needs callers") and its status and size (`ready`, M). R-LSP-2 was
    rewritten in stage 1.
39. **Tests.** `packages/host-lsp/src/stdio/fixtures/lsp-server.mjs` advertises `typeDefinitionProvider` and
    `documentSymbolProvider`, answers `textDocument/typeDefinition`, and grows a symbol tree (depth greater
    than one) plus the flat `SymbolInformation` fallback; translate, tool, row, card and instance suites cover
    the arm, the kind mapping, the depth clamp, the truncated count and the caps.

### Documentation (all stages)

Every documentation edit lands in the stage whose behavior makes it true; no doc is edited ahead of the
code. The complete list is items 17 and 38; `docs/architecture.md`'s LSP rows are replaced whole in stage 0
and its tool row's `lsp` sentence is updated in stage 1.

## Verification Plan

Each stage runs its focused suites and then the repository's authoritative gate `pnpm verify` (the composite
at `package.json`: `vp check`, `knip`, the docs gates, `check-workspace-constraints`, `vp run test`,
`test:sandbox`, `vp run build`), so every landing is gate-clean; `pnpm run update-design-sitemap` follows any
design-header edit. The focused commands are the package suites, named:
`pnpm --filter @durable-agents/host-lsp test`, `--filter @durable-agents/contracts test`,
`--filter @durable-agents/host-tools test`, `--filter @durable-agents/client-tools test`,
`--filter @durable-agents/host-gateway test`, `--filter @durable-agents/client-connection test`, and the
app suites `apps/backend` and `apps/web` through `vp run test`. The real-server lane is `pnpm test:real-lsp`
(`LSP_REAL_SERVER=1`), is **not** part of `pnpm verify`, and is run by hand when vtsls is on PATH.

- **Stage 0.** The four migration cases and the both-keys case at open and through `checkSettingsDocument`;
  the merged-save cases, the `lsp: {}` round trip and the legacy patch refusal; the notice fires once and
  names the honoured id; a legacy one-entry document opens and the next save writes `lsp.vtsls` without an
  id; a two-entry document fails host open naming `settings.lsp.servers` and both ids; no `lsp.vtsls` means
  no `lsp` tool; `reconfigure(undefined)` closes the process and publishes no backend; the page renders one
  server with no table, keeps the keyword fields and the log panel, and its fixtures carry the singular
  copy and the id-free client stub; the route and `client.tsx` suites pass; the host contract, gateway (an
  error with `details.code = "settings_invalid"` is page input), client wrapper, wire and page suites pass.
- **Stage 1.** The probe fixture reproduces the command, arguments, body and categories; the severity
  table's three rows; an unreadable payload is `LSP_MALFORMED_RESPONSE` and never an empty list; a
  `success: false` body and a non-array body are malformed; the coordinate conversion (1:1 becomes 0:0, a
  multi-line range keeps both ends, a non-positive coordinate is malformed); both commands run inside one
  `didOpen` and `didClose` runs on success, failure and abort; `settle` is per query and `LSP_NOT_SETTLED`
  fires with an active token and no `didOpen`; `settle` returns immediately on a quiet instance; the
  allow-list refuses every command but the two pinned ones; a server without `executeCommandProvider` fails
  `LSP_UNSUPPORTED_OPERATION`; the family rule's positive and negative cases, including `line` without
  `character`; the full diagnostics array rides in `details` (each message string individually bounded, the
  array complete) and the text carries the omission marker above 50; a synthetic 200-diagnostic case asserts
  the boundary rule; the card draws the diagnostics arm and a positionless title; the opt-in real-server
  lane passes with vtsls on PATH, including the second call after an edit.
- **Stage 2.** The fixture's symbol tree and flat fallback exercise both shapes and the depth clamp; the
  tool, row, card and instance suites cover the arm and the caps.
- **Read-only invariant.** One test proves `workspace/applyEdit` is still rejected, the initialize request
  advertises no `codeAction`, `rename` or `formatting` capability, the diagnostics path refuses every
  `executeCommand` name outside the two pinned commands, and a server that does not list
  `typescript.tsserverRequest` fails `LSP_UNSUPPORTED_OPERATION`; the fixture server and the instance's
  command branch carry the assertions.
- **Documentation truth.** One command with the exact tokens and files: `rg -n
  'settings\.lsp\.servers|registerProvider|LspProviderId|hasProviders|four-operation' README.md
  docs/architecture.md docs/reference/dsh/execution-services.md packages/contracts/src/README.md
  packages/contracts/src/wire/README.md packages/host-lsp/README.md packages/host-lsp/src/README.md
  packages/host-lsp/src/stdio/README.md packages/host-tools/README.md
  apps/web/app/features/settings/ui/README.md apps/web/app/routes/dashboard/settings/lsp/README.md`
  returns nothing. The same command runs in `pnpm verify` through a new `scripts/check-lsp-docs.ts`.
- **Gate.** `pnpm verify` at the end of every stage; `pnpm test:real-lsp` by hand with vtsls on PATH.

## Risks and Mitigations

- **The reach refuses a previously valid document.** Two or more entries fail host open naming the field and
  every id; the migration notice names the honoured id and says the next save drops `servers`. The recovery
  is hand-editing `settings.json`, because the Settings page needs the host that refuses to open. The
  criterion is narrow: a section whose invalidity changes **which configured** server answers refuses the
  host; a capability absent because the section is empty is R-LSP-1's existing state and is not this rule's
  case.
- **The reach also costs a `doctor` verdict, the legacy id, six packages and eight READMEs.** `doctor`
  reports the same refusal through the one parser; the id is dropped (D6); the wire, gateway, client wrapper,
  route and page change only because the section name and the status shape change. All four costs are listed
  in the Overview, not discovered at implementation.
- **The notice repeats on every open until the next save.** A legacy document that is never saved warns on
  every start; the notice is an open-time event by design.
- **A wrong extension map is a configuration error at query time.** The map stays (it is the admission
  table, not a provider swap); a missing extension fails `LSP_UNAVAILABLE` naming the path, the extension and
  the settings field.
- **The migration can be implemented in the wrong layer.** Mitigated by one normaliser inside `parseDocument`,
  the stated order at open, save and `doctor`, the committed case tests and the one notice datum.
- **The tsserver command's shape is version-specific.** Pinned by the committed probe transcript and
  fixture; the record states only what vtsls 0.3.0 answered. A future vtsls that changes the shape fails the
  `diagnostics-probe.test.ts` (a run, not a skip), and the fixture is the place to update. A vtsls that stops
  advertising `typescript.tsserverRequest` fails `LSP_UNSUPPORTED_OPERATION` at the first diagnostics call.
- **The answer describes the open buffer, not the disk file.** The probe confirmed the buffer; the fixture
  proves it with a disk-clean, buffer-dirty file. If a later vtsls changes that, CUJ 1 is restated before
  any implementation proceeds.
- **Both commands may report the same span.** The probe shows disjoint sets, so a duplicate is a server
  change; the normaliser does not deduplicate (one owner, no guessing).
- **An off-by-one in the coordinate conversion shifts every diagnostic.** One pure function, one fixture, one
  real-server assertion; a conversion that cannot be trusted is worse than no diagnostics.
- **A partially indexed project still answers when the budget expires quietly.** The per-query settle refuses
  only the token-active case; a project that is quiet while still indexing reads settled and is answered.
  That residual is R-LSP-2's, is restated at stage 2, and is not claimed closed.
- **A quiet-then-busy server refuses a query that would have answered.** The per-query settle waits the
  readiness budget and then refuses; the model retries after another step. The cost is one extra step on a
  call that was going to be thin.
- **A token that never ends refuses diagnostics until a restart.** The message names `lsp.restart` as the
  remedy; navigation is unaffected because the refusal is diagnostics-only. This is R-LSP-2's residual in
  its diagnostics form.
- **The two-command steady-state latency is unmeasured.** The call is bounded by the tool's signal and the
  60 s budget; the real-server lane records the observed cost, and a cold project near the readiness budget
  ends in `TOOL_TIMEOUT` rather than an unbounded wait.
- **A server can advertise mutating commands.** The allow-list accepts only the two pinned tsserver commands
  and refuses everything else with `LSP_UNSUPPORTED_OPERATION`; a test proves the refusal.
- **The union change reaches every switch.** Mitigated by `assertNever` exhaustiveness, by changing seam,
  backend, tool, renderer and card in one commit, and by grepping the seam and running the owning suite
  before the commit, per the repository's standing rule. The card's body switch is exhaustive and its decode
  falls back to `null` for an unrecognised payload.
- **A large answer.** Per-file caps (50 diagnostics, 200 symbols), the complete-result cap and the omission
  marker keep the rendered text bounded; `details` carries the complete array, and the result boundary
  bounds each string inside it (an over-long message is truncated with its own marker) without spilling a
  `details`-only overage.
- **The diagnostics details ride in the committed log.** They are a model-visible fact; the array is
  complete, the message strings are individually bounded, and the rendered text names the omission at
  `maxDiagnostics`. An artifact store is optional: when none is configured, a spilled string's marker is the
  only record of the truncation, and the entry still names it.
- **The migration notice is easy to miss.** It uses the settings document's existing migration precedent and
  the host's startup warning path, and names the honoured id.

## Non-Functional Requirements

- **Bounded latency.** One diagnostics call costs the transient open plus two server commands, bounded by
  the tool's 60 s signal, after a per-query readiness wait bounded by the same readiness budget; the
  steady-state two-command cost is not measured, and the real-server lane is its only exercise. No separate
  settle window or notification wait exists.
- **Bounded memory.** No notification map, no diagnostics cache and no durable record; the result caps and
  the result boundary bound one answer and the committed entry.
- **No new package dependency and no vendored binary.** No npm or vendored addition. The record does add a
  runtime dependence on an optional command of one third-party server: vtsls's `typescript.tsserverRequest`
  and two tsserver commands, pinned by the committed transcript and fixture, and checked by the real-server
  lane rather than the default gate.
- **Read-only by construction.** The client advertises no edit or refactor capability, the backend keeps
  rejecting `workspace/applyEdit`, the instance's only command sender checks the server's advertised
  `typescript.tsserverRequest` and allows exactly the two pinned tsserver commands, every other command is
  refused, and no operation mutates a file.
- **Documentation budget.** The edits replace the provider-table prose rather than extending it; the design
  tier stays inside its 200-file and 60 000-line budget.
