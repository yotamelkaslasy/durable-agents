# `@earendil-works/pi-durable`

> A storage-backed agent runtime where every transcript entry, task checkpoint, and UI-visible document is committed before anything is shown.

- Package: `@earendil-works/pi-durable` `1.7.0` (upstream `packages/durable/package.json`).
- Source: published 1.7.0 tarball; [immutable upstream](https://github.com/earendil-works/pi/tree/fb0fe823539f6d04850f6e34748c01f01f212e1f). The 1.7.0 section is current; earlier deltas and 1.3.0 line citations are history.
- Status in durable-agents: **pinned dependency at 1.7.0**. The backend opens one Harness over `@durable-agents/host-storage`'s custom JSONL-backed `Storage` (the batch `commit()` contract); it explicitly opts out of default Pi attribution with `identity: { attribution: null }`.

## 1.7.0 update

The 1.7.0 package carries the tagged shapes published in 1.6.1 and the release's own fixes. Four of
those tags meet an owner here; the rest are unused:

- **`CommitResult`** is `{ kind: "stored", stored }` or `{ kind: "refused", stored, refused }`. The
  journal's `Storage.commit()` returns the tagged form, keeping the partial-batch rule: batches before a
  refusal stay stored, the refusing batch and later ones do not. `scripts/perf-seed.ts` reads the tag
  before `refused`.
- **`ToolPark`** is `{ kind: "sleep" | "wait", ... }`, flat, and a terminal `ToolExecutionResult` has
  `kind?: never`. The park predicate in `host-tools` and `host-jobs` tests the tag; wrappers still pass a
  park through by identity before any terminal effect.
- **`Wrap`** is `{ kind: "tool" | "section", ... }`. Production builds wraps through `wrapTool`/`wrapSection`;
  only the backend admission probe spells one literally.
- **`beforeCompact`** returns `{ kind: "decline" }`, `{ kind: "summary", summary }` or `undefined`. The
  deterministic fallback returns the tagged summary; a non-blocking compaction still returns `undefined`.
- Unused tags: `onYield` decisions and `SignalState`; no hook or signal seam here reads them.
- No entry or task version changes in this release: the logical formats stay `pi.tool` v4 and
  `pi.generation` v3. New records still are not safely downgradable; follow the
  [backup/cutover procedure](../upgrades.md#the-160-cutover-and-rollback-boundary).

## 1.6.0 update

Evidence: the published 1.5.2→1.6.0 JavaScript/declaration comparison and
[upstream harness types](https://github.com/earendil-works/pi/blob/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/durable/src/harness/types.ts).

- **Tool control:** `ToolRegistration.execute()` may return `ToolPark` (`sleep` or `wait`) instead
  of a terminal result. Host wrappers preserve that object before terminal result processing; a park
  is not a successful read, spill, nested-call completion or completed repeat. Existing permission and
  sandbox policy still runs on execution. This upgrade does not adopt suspendable tool producers.
- **Task state:** sleeping `until` is optional; signal/wake APIs and `JoinPolicy.any` are available.
  A sleep without a deadline is not an immediately due timer. The host does not adopt signal-driven
  jobs, approvals or scheduling as new features.
- **Renames:** root `runEndTask`/`RunEndTask` becomes `hookTask`/`HookTask`;
  `Extension.namespace` replaces prefix-based Code Mode grouping. Neither replaced seam was used by
  production here, and namespace adoption remains outside this upgrade.
- **Logical migration:** built-in `pi.tool` is v4 and `pi.generation` is v3, with forward migration.
  The physical storage JavaScript, `Storage` and `MemoryStorage.prepareCommit` contract are unchanged.
  New task records are not safely downgradable; follow the [backup/cutover procedure](../upgrades.md#the-160-cutover-and-rollback-boundary).
- **Image reads:** `read` retains image content and reports `details.imageUnsupportedByModel`, not a
  permanent current-model vision warning. Stock `bash`, `write` and `edit` are unchanged.

## 1.5.1/1.5.2 update (history)

Evidence: `packages/durable/CHANGELOG.md` and the `v1.5.2` declarations. The package depends on
`chord`, `pi-ai`, `pi-codemode`, `pi-schema` and `pi-telemetry` at `1.5.2` exactly, and this repository
pins the same versions, so the lockfile carries one copy of each. (Wave 1 of the same change held Chord at
`1.5.0`; the retired notes corpus (git history)
records how that split ended.)

- **`Tx.submission(id)`** reads a committed submission record without scanning the transcript, for a tool
  that needs its run's input entries.
- **Per-conversation compaction:** `configure({ compaction })` stores `CompactionSettings` (including
  `modelOverrides`) in `pi.agent`; children and forks inherit it. A conversation's `enabled: false` beats
  the harness's model overrides.
- **Read-only JSONL:** `JsonlStorage.open()` / `openNodeJsonlStorage()` take `{ readOnly: true }`; the
  open creates and writes nothing, reports torn or unconfirmed records in memory as absent, and
  `commit()` rejects with `JsonlStorageReadOnlyError`. A writable open still repairs on recovery.
- **Cheaper SQLite commits:** `SqliteStorage.commit()` reads all check state first, checks in memory, and
  writes accepted batches per table in multi-row statements — a few statements per batch instead of about
  eight per batch. A stored document record that cannot parse is a storage failure.
- **Fixes:** `tool_search` / `searchTools()` find deferred tools by property names and descriptions behind
  a local `$ref` in `$defs`; a task whose last awaited task ended during a scheduler pass no longer stays
  `waiting` (or `completing`) — the parallel-tool-call shape; code-mode no longer fails every run with
  `URI malformed` when any tool has a malformed `%`-escape in a `$ref`.
- **No import removed.** Every name the app imports from the root, `./env`, `./env/node`, `./testing`,
  `./tools` and `./codemode` still resolves; the full backend suite passes.
- **1.4.0 candidate list closed (PI-28), re-checked against the 1.5.2 tarball.** The U1 draft still
  reproduces: the `pi.compaction` summarization budget is unchanged — `maxTokens = Math.min(Math.floor(0.8 ×
  reserveTokens), model.maxTokens)` — and a `length` stop still reads "Summarization hit the token limit; the
  summary is incomplete" (`packages/durable/src/harness/compaction.ts`, compiled at
  `dist/harness/compaction.js:97,321`). The U2 draft is obsolete at the package level: the tarball's
  `CHANGELOG.md` ships a `### Breaking Changes` section per version (1.5.0 and 1.4.0 both carry one). The
  capability candidates it named — `settings.compaction.modelOverrides`, durable sleeps and `onWake`, Chord
  `/sqlite` and `/telemetry-sqlite`, `IndexedDbStorage`, the AI/durable telemetry schemas, and the classifier
  image path — are all still present in 1.5.2 and stay unadopted, each recorded in its own package page.

## 1.5.0 update (history)

Evidence: upstream `packages/durable/CHANGELOG.md`, `packages/durable/dist/types.d.ts`,
`dist/harness/types.d.ts`, `dist/storage/jsonl/storage.d.ts` at `v1.5.0`. The 1.3.0 API tables remain a
baseline. This app keeps its own JSONL `Storage`, so the bundled SQLite/IndexedDB/StoreStorage changes and
the SQLite schema v2 notes are not applicable. What reaches this repository:

### Schemas and tools

- **Tool schemas are JSON Schema typed through pi-schema.** `defineTool()` and `ToolRegistration` take any
  JSON Schema object as `parameters`/`structuredOutputSchema`, and type `args` as pi-schema's
  `Static<TParameters>` (`ToolArgs`): TypeBox's static type for the common kinds, otherwise `unknown`.
  `typebox` is no longer a dependency. The built-in tools and model tools are built with pi-schema, and
  `structuredOutput` failures use pi-schema's wording. In this repo TypeBox remains the builder: a tool
  whose parameter schema uses a TypeBox kind pi-schema cannot type (for example `Type.Enum`) declares the
  narrowed type with `Type.Unsafe<T>` so `Static` stays exact, and nothing is cast at the use site.
- **`afterTool` runs on every result a tool task writes,** including harness-written errors
  (`tool_unavailable`, `invalid_arguments`, `blocked`, `interrupted`, `restart_limit`, `aborted`,
  `abandoned`). Hooks that assumed execution read `result.diagnostics` first.
- **A call to a tool the request did not offer becomes a `pi.tool` task** flagged `unoffered`, with a
  pending slot, instead of a result written by the generation; `pi.tool` is version 3 and
  `pi.generation` version 2.

### Storage and commits

- **`Storage.commit()` stores a group of commits in one call:**
  `commit(batches, receive, context): Promise<CommitResult>`, replacing `commit(writes, adopt, context)`.
  Each batch is one atomic commit with its own seq, checked against what the earlier batches wrote; the first
  batch Durable's own checks refuse is not stored and neither is anything after it, the earlier batches are,
  and the result is `{ stored, refused? }`. Any other failure rejects the call as an unknown outcome.
  `receive(index, seq)` is a durability receipt called once per stored batch, in order, before the next
  commit starts. The optional `publishing(publish, context)` runs a commit's publication inside the storage's
  own scope. Tests that seed storage use `commitWrites(storage, writes, context)` from
  `@earendil-works/pi-durable/testing`.
- **`mintId()` is narrowed** to IDs greater than every ID minted since open and every ID stored, across
  reopen; the custom JSONL storage already satisfies it.
- **Group commit:** a Session no longer holds its line while a commit is stored; commits that arrive during a
  storage call go out together, each with its own seq and outcome, and a job waits only when it touches a key
  an in-flight commit wrote. Publication happens after the storage call settled, in line order. This changes
  timing, not the committed result.
- **A stored commit is published after `Storage.commit()` settled,** and Durable's own observers, watches and
  waits run after the read caches adopt it. `observeCommits()` observers run one microtask later, before waits
  and abort signals, and have no order relative to watch listeners.
- **New: deferred commits** (`{ persistence: { kind: "deferred", withinMs? } }`) hold streamed progress in
  memory and store it with the next commit that reads it, before the document leaves memory, at close, or
  within `settings.progress.persistWithinMs` (default 1,000 ms). A crash loses up to that window of streamed
  content. Set `persistWithinMs: 0` to store progress immediately.

### Removed state getters and the watch API

- **Removed `Session.documentState()`, `Conversation.viewState()`, and `Harness.taskGraph()`**, plus the
  `DocumentState` type and Chord's `replicatedState()` use. One-shot document reads use `Session.snapshot()`
  (the value itself, `Readonly<T> | undefined`); structural views use `Conversation.watch(context, window?)`;
  synchronous adapters use `observeDoc()`, `Harness.observeConversation()`, `observeTaskGraph()` and
  `Session.observeCommits()` (was `subscribeCommits`).
- **Watches use Chord's `WatchHandle` and `WatchEnd`** (Durable re-exports them with `WatchCall` and
  `NativeWatchCall`). Listeners take one tagged call before the context; end reasons are `stopped`,
  `cancelled`, `ended`, `listener_error`, `failed` — `retired` is gone and a retirement arrives as
  `retired: true` on the next call, with the watch following the document's address. A synchronous
  `Observer<T>` gets `advance(call, context)` and `end(end)`.
- **Document, view and task-graph watches fold concurrent commits into one callback:** newest value, folded
  ops, newest commit's Context; past 10,000 pending ops one root replacement. A watch is also what a view
  feed should use instead of polling.

### Views, live state and lifecycle

- **`ConversationView.entries` is a window over the transcript, not the active transcript.** It starts with
  the newest 50 entries, appends new ones and drops the oldest past 100, exposing `ConversationView.before`
  (the entry before the window). `Conversation.watch(context, window?)` / `Harness.observeConversation(...)`
  take a `ConversationWindow` (`min` 50 default, `max` 100 default, `from`). The active transcript the model
  sees is `Conversation.context()` (`ContextView.entries`), and `ConversationTranscript` pages a longer
  transcript client-side. This app reads the page rows from its own committed transcript and takes the active
  context from `context()`; the view window serves live state only.
- **`pi.live` is version 3:** `run.turns` is required, `compactionFailure.reason` is renamed `trigger`,
  `pi.live.runFailure` records why a run ended without an answer, and `RunFailureReason` gained
  `nothing_to_answer`, `turn_limit`, `interrupted` and `restart_limit`. A run that ends unanswered keeps its
  failure until the next run starts.
- **`SessionEnd` is tagged:** `{ kind: "closed" } | { kind: "failed", error }` (was `reason`).
- **`HarnessOptions.onReport` takes one tagged `Report`** with `kind` (was `type`) and `error`;
  `session_failed` is `storage_failed`, `task_outdated` reasons are `task_too_old`/`migration_failed`,
  and `task_interrupted` is reported when crashes end a built-in task. `HostCallback` gains
  `"telemetry"` (a telemetry adapter threw during publication), and exhaustive switches need it.
- **Restart-limited tasks no longer park:** a task cut off `settings.restartLimit` times ends visibly —
  a tool error result with diagnostic `restart_limit`, `compactionFailure`, or `runFailure`; `retryTask()`,
  the `restart_limit` blocked reason and the `task_parked` report are removed.
- **`TaskInspection.state.kind` is `pending`** (was `ready`); `SubmissionRecord` gains a `continue`
  variant, so a record narrowed by `status` alone no longer guarantees an entry; `RunFailureReason` is part of
  `pi.live`.
- **A Session's close ends synchronous observers `failed`** with "session closed" instead of `ended`, so a
  Chord adapter follows the next Session.

### Added surfaces this app may adopt later

`StoreStorage` (`/storage/store`), deferred commits, synchronous observers, `ConversationTranscript`,
`HarnessOptions.readOnly`, `AgentState.maxTurns`, `whenIdle: "reject"`, `Conversation.submit(tx, draft)`
in-commit admission, `entry()`/`entries()` readers on hooks and task runtimes, run-end tasks
(`afterRun`), `registryReader()`, and `GenerationHooks.beforeProviderRequest`. None is used by the
product yet.
`pi.live.runFailure` is no longer in this list: the host presents its `reason`/`detail` as
`SessionView.runFailure`, and Chat plus the trajectory state a run that ended without an answer from it.
Continue submissions (`{ type: "continue" }`) are no longer in it either: Chat's run-end marker
resumes an unanswered run through `session.continueRun`, which admits the harness's continue
submission and leaves the run's status writes to the run supervisor. A continue places no entry, so
the submit path's title, submission-time and Turn-bracket writes do not apply to it.

## 1.4.0 update

Evidence: upstream `packages/durable/CHANGELOG.md` and `packages/durable/README.md` at `v1.4.0`,
plus `packages/durable/src/types.ts`, `packages/durable/src/documents.ts`, and the Harness/task
implementation. The 1.3.0 API tables below are a baseline, not a substitute for these changes.

### Breaking or behavior-changing surfaces

- **Document definitions must provide `checkpointWhen`.** Both `defineDoc()` and
  `defineDocFamily()` require a predicate. Use `checkpointWhen: () => false` to preserve the 1.3
  behavior in which ordinary document changes stay deltas; a missing predicate is a type error and
  also throws when the first affected transaction is assembled.
- **Task sleeping is a new persisted state.** `TaskRuntime.sleep()` is removed. End a phase with
  `sleepUntil(until, checkpoint, context)` or return
  `{ status: "sleeping", until, checkpoint }` from a commit, then continue from the next phase's
  checkpoint. `TaskRuntime.setTimer()` is for pacing work within a phase, not for durable waiting.
  Consumers of task states and inspection/task-graph results must account for `sleeping`.
- **Retry backoffs can now sleep.** Generation, deferred-poll, and compaction retry delays are
  checkpointed sleeps instead of held-running invocations. A host may stop or hibernate during a
  delay. This app's `/compact` row reconciliation treats any nonterminal task as live, so a
  sleeping compaction continues to show as running until it wakes and settles.
- **Crash-loop guard:** `settings.restartLimit` defaults to five. A repeatedly interrupted task is
  parked with blocked reason `restart_limit`; `Harness.retryTask(id)` can retry it. The task graph
  and `onReport` expose this state. Set `Infinity` only when deliberately restoring the old
  unbounded-retry behavior.
- **New clock and timer surfaces:** `ToolExecutionApi.now()`, `HarnessOptions.setTimer`,
  `Harness.wake()`, and `HarnessOptions.onWake` support consistent clocks and host-managed wake
  scheduling. Hand-built APIs/fakes must implement newly required members; wrappers that spread the
  original tool API preserve `now`.
- **Identity applies through the Harness.** `DEFAULT_HARNESS_IDENTITY` adds Pi attribution by
  default to model requests, including tools and hooks. `HarnessOptions.identity` overrides it;
  this app passes `{ attribution: null }` to avoid sending attribution headers. This disables
  attribution only; it does not claim to replace pi-ai's User-Agent.

### Additions and related changes

- `HarnessOptions.telemetry` accepts a host-owned `TelemetryContext`; `DURABLE_TELEMETRY_SCHEMA`
  describes content-free task/submission instrumentation, optional propagation, and metrics.
  Generation and compaction forward their phase span into pi-ai. Recording is on by default; this
  app passes Chord's SQLite recorder unless both schema flags are set to `false` (setting
  `AI_TELEMETRY_SCHEMA=false` opts out of the AI family only).
- `onReport(error, info)` now identifies report types and their task/extension context. Faulted
  task phases are reported; diagnostics are bounded. Existing one-argument callbacks remain valid.
- `settings.compaction.modelOverrides` permits thresholds keyed by exact `provider/modelId`.
- `HarnessOptions.models` and `settings` may be functions to read current configuration; plain
  objects continue to work.
- `settings.afterFailedRun` controls queued input after a `model_error`/`no_model` run:
  `keep` (default), `continue`, or `withdraw`.
- `ToolControl.terminate` is typed as `boolean`, not literal `true`.
- SQLite interfaces/drivers and the generic migration runner moved to Chord's `/sqlite` exports.
  Durable retains/re-exports its existing SQLite API and schema migrations. `IndexedDbStorage` is
  new. This app uses a custom JSONL journal, so the automatic SQLite schema-v2 migration does not
  apply. A 1.3 binary still cannot resume a 1.4 sleeping task cleanly.

## What it is

Two layers over one storage:

- **`Session`** — the durable kernel: one serialized commit line, immutable entries, typed documents, task records, submissions (packages/durable/src/types.ts:950). It has no model and no scheduler.
- **`Harness`** — `Session` plus the agent runtime: task scheduler, conversation handles, submissions, views (packages/durable/src/harness/types.ts:700). `Harness.open(storage, options, context)` (packages/durable/src/harness/harness.ts:447) is the only entry point a host uses.

Four record families are written by one atomic commit:

- **Entry** — immutable transcript record: `pi.user`, `pi.assistant`, `pi.tool-result`, `pi.system`, `pi.reset`, `pi.compaction`, or an application kind; the tokens are `defineEntry()` plus the six built-ins (packages/durable/src/entries.ts:6-34).
- **Document** — mutable typed JSON stored beside the transcript: `pi.agent` (packages/durable/src/harness/agent.ts:43), `pi.provider` (provider.ts:12), `pi.live` (live.ts:111), `pi.inbox` (inbox.ts:21), `pi.usage` (usage.ts:14).
- **Task** — a durable state machine with a checkpoint per phase. Three built-ins: `pi.generation` (generation.ts:118), `pi.tool` (tool.ts:119), `pi.compaction` (compaction.ts:110); a host adds its own with `defineTask` (packages/durable/src/tasks.ts:4).
- **Submission** — the handle for admitted input or a passive write (harness/types.ts:61, 86).

The durability contract, precisely:

- **Writes are atomic per commit** and nothing is observable before its commit is stored (README.md:82, 85).
- **Intents are committed before effects.** A tool call commits `{ phase: "execute", arguments, replay }` before `execute()` runs, so a crash leaves a record saying what was about to happen (README.md:181).
- **Recovery is at-least-once.** A `replay: "safe"` tool reruns after a crash; anything else gets an `interrupted` error result carrying the output committed so far (README.md:181).
- **Progress is throttled.** Streaming partials and tool output commit at most every 100 ms by default, so a crash loses at most that window (README.md:406, agent.ts:33-36).
- **A storage error ends the Harness.** `SessionFailed` replaces every later call and pending wait; reopen from storage to recover (README.md:715, packages/durable/src/errors.ts:41).
- **`Harness.close()` seals admission, settles admitted commits, closes storage, and settles `harness.closed`** (packages/durable/src/types.ts:950; README.md:719).

## When to use it / when not

Use it when a Node host needs an agent that survives restarts, that a browser can observe as committed state, that owns nested durable work (tools, nested tool calls, codemode scripts, subagents), and that keeps a spend ledger.

Do not use it when:

- You need several processes on one store: one process owns a storage at a time, there is no cross-process locking (README.md:682).
- Your store is JSONL and sessions grow without bound: JSONL keeps the whole history in memory, so memory grows with it; use SQLite for long-running agents (README.md:662).
- You need auth, tenancy, or an HTTP API: the package ships none; durable-agents supplies its own single-user boundary.
- You want a stateless one-shot completion: `Harness.open` + root + generation is more machinery than a bare pi-ai call.

## Entrypoints

| Subpath | Source | Runs in |
| --- | --- | --- |
| `.` | src/index.ts | Node and browser: exports types, Harness, registry, docs, tasks |
| `./tools` | src/tools/index.ts | Either; built-ins act through the call's `ExecutionEnv` |
| `./codemode` | src/codemode/index.ts | Either; needs a `CodemodeSandboxBase` (QuickJS or remote) |
| `./tool-search` | src/tool-search/index.ts | Either; BM25 over deferred tools |
| `./images` | src/images/index.ts | Either; caller supplies the Photon WASM module |
| `./images/node` | src/images/node.ts | Node: Photon in a worker thread |
| `./images/cloudflare` | src/images/cloudflare.ts | Cloudflare Workers (Wrangler WASM import) |
| `./env` | src/env/index.ts | Either: `ExecutionEnv` and portable FS/shell types |
| `./env/node` | src/env/node.ts | Node: `NodeExecutionEnv` |
| `./storage/memory` | src/storage/memory.ts | Either; nothing persisted |
| `./storage/jsonl`, `./storage/jsonl/node` | src/storage/jsonl/* | Core: any `FileSystem`; node: local FS |
| `./storage/sqlite`, `./storage/sqlite/node` | src/storage/sqlite/* | Core: any `SqliteDatabase`; node: `node:sqlite` |
| `./storage/sqlite/cloudflare` | src/storage/sqlite/cloudflare.ts | SQLite-backed Durable Object |
| `./testing` | src/testing/index.ts | Test runners: storage and env conformance suites |

The package root loads TypeBox for tool-argument validation: ~23 MB peak RSS unbundled, ~4 MB tree-shaken (README.md:709).

## API surface

### Harness

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `Harness.open(storage, options, context)` | static | Open a Session over a storage; checks the registry holds the three built-in tasks | packages/durable/src/harness/harness.ts:447 |
| `resume()` | method | Enable scheduling. Idempotent; submitting or waiting also enables it | packages/durable/src/harness/types.ts:706 |
| `root(context, { agent, init })` | method | Reserved root conversation, created on first use in one commit | packages/durable/src/harness/types.ts:709 |
| `conversation(id, context)` / `createConversation(options, context)` | method | Handle for an existing conversation / a new ownerless one | packages/durable/src/harness/types.ts:713-714 |
| `submit` / `submission(id)` / `abortSubmission` | via conversation / method | Admission and reacquisition of submissions after reopen | packages/durable/src/harness/types.ts:720 |
| `getTask` / `waitForTask` / `abortTask` | method | Task receipt, terminal receipt, durable abort mark | packages/durable/src/harness/types.ts:716,733,731 |
| `waitForIdle(context)` | method | Resolve when no ownerless conversation has live non-background work | packages/durable/src/harness/types.ts:735 |
| `usage(context)` | method | Session total of every conversation's `pi.usage` | packages/durable/src/harness/types.ts:737 |
| `inspect(context)` | method | Live tasks and unsettled submissions, without running task code | packages/durable/src/harness/types.ts:718 |
| `taskGraph` / `watchTaskGraph` | method | Every live task with its owner edge, as a Chord state/watch | packages/durable/src/harness/types.ts:739-741 |
| `closed` / `close(context)` | inherited from Session | `closed` settles with `{ reason: "closed" }` or `{ reason: "failed", error }` | packages/durable/src/types.ts:950 |

### Conversation

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `submit(draft, context)` | method | Durable admission of `{ type: "input", content, whenBusy?, entry?, requestId? }` or `{ type: "write", entry }` | packages/durable/src/harness/types.ts:61-77, 654 |
| `commit(change, context)` | method | One atomic transaction: append entries, edit documents, create tasks | packages/durable/src/harness/types.ts:667 |
| `agent` / `configure(change)` | method | Resolved agent (model, tools, sections, cwd) / change it in one commit | packages/durable/src/harness/types.ts:644-646 |
| `context(context, { at })` | method | Committed model context, optionally as of an earlier entry | packages/durable/src/harness/types.ts:672 |
| `entries(query, limit, cursor)` | method | Fork-aware transcript history; `order` selects direction | packages/durable/src/harness/types.ts:674 |
| `fork(at, options)` | method | New conversation from a visible entry | packages/durable/src/harness/types.ts:680 |
| `reset(handoff)` / `compact(instructions)` | method | New context / manual compaction task | packages/durable/src/harness/types.ts:659-664 |
| `abort(context, { background })` / `waitForIdle` | method | Abort the ownership scope / wait for it | packages/durable/src/harness/types.ts:685-690 |
| `viewState` / `watch` | method | Structural view as a Chord state / exact-frame watch | packages/durable/src/harness/types.ts:692-694 |

### Documents and tasks

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `defineDoc` / `defineDocFamily` | function | Typed document: kind, version, scope, history, fork, initial, migrate, checkpointWhen | packages/durable/src/documents.ts:39 |
| `defineTask` | function | Durable state machine: name, version, initial, phases, abort, migrate, hooks | packages/durable/src/tasks.ts:4 |
| `snapshot` / `documentState` / `watchDoc` / `snapshotAsOf` | Session methods | Read your own documents; `documentState` is a Chord state | packages/durable/src/types.ts:950 |
| `GenerationTask` / `ToolTask` / `CompactionTask` | task tokens | Hook targets and migration anchors for the built-ins | packages/durable/src/index.ts:19-61 |
| `hook(task, handlers)` | function | `beforeRequest/afterResponse/onYield/afterTools` or `beforeTool/afterTool` | packages/durable/src/harness/define.ts:29 |

### Extensions, tools, and shipped extensions

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `createRegistry()` | function | Application-owned registry preloaded with the three built-in tasks | packages/durable/src/harness/registry.ts:112 |
| `defineExtension({ name, tools, sections, hooks, wraps, tasks })` | function | One installable unit; conversations store its name | packages/durable/src/harness/define.ts:6 |
| `defineTool(...)` | function | Typed tool; `replay`, `executionMode`, `structuredOutputSchema`, `callers`, `deferred`, `outputLimits` | packages/durable/src/harness/define.ts:13, harness/types.ts:293-333 |
| `section` / `wrapSection` / `wrapTool` | function | Prompt section and decorators resolved by name | packages/durable/src/harness/define.ts:20,39,34 |
| `createCodingTools` / `CodingTools` | function / const | `read`, `write`, `edit`, `bash` (and `createPowerShellTool`) | packages/durable/src/tools/index.ts:31,39 |
| `createCodemodeExtension({ sandbox, namespaces?, inlineBudget?, models? })` | function | `codemode` tool + prompt section; scripts call tools as nested calls | packages/durable/src/codemode/codemode.ts:248 |
| `createToolSearchExtension()` | function | `tool_search` tool that loads deferred tools with `control.addTools` | packages/durable/src/tool-search/tool-search.ts:90 |
| `executeTool(name, args, ctx, { key?, progress? })` | ToolExecApi method | Nested call owned by the caller; result returns to the caller, not the transcript | packages/durable/src/harness/types.ts:281-286 |

### Storage and testing

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `Storage` (interface) | type | 16 methods: `commit`, `mintId`, scans and point reads, `close`; queries carry `order` | packages/durable/src/types.ts:1059 |
| `MemoryStorage` | class | Reference backend; copies retained writes and all reads | packages/durable/src/storage/memory.ts:237 |
| `openNodeJsonlStorage(directory, context, { fsync? })` | function | Append-only directory; `fsync` defaults false | packages/durable/src/storage/jsonl/node.ts:6 |
| `openNodeSqliteStorage(path, options)` | function | One file, WAL + `synchronous = NORMAL`; `{ prefix }` namespaces tables | packages/durable/src/storage/sqlite/node.ts |
| `registerStorageConformance` / `registerEnvConformance` | function | Shared suites for a custom backend or environment | packages/durable/src/testing/index.ts:3 |
| `SessionFailed` / `StorageRequestError` / `ConversationBusy` / `ReadAfterWrite` | errors | Fatal storage failure / one-call rejection / busy reject / read-after-write | packages/durable/src/index.ts:11 |

Internal: the scheduler, transaction, document tracker, live/view plumbing, and the `Tx` implementation are not exported as classes; hosts reach them only through `Harness`, `Conversation`, and `ToolExecutionApi`.

## Minimal example

Verified against `1.3.0` with the faux provider, in-memory storage, one extension, one tool, and the structural view:

```ts
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels, Type } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { AssistantEntry, createRegistry, defineExtension, defineTool, Harness, MemoryStorage } from "@earendil-works/pi-durable";

const context = BACKGROUND_CONTEXT;

const wordCount = defineTool({
  name: "word_count",
  description: "Count the words in a text.",
  parameters: Type.Object({ text: Type.String() }),
  structuredOutputSchema: Type.Object({ words: Type.Number() }),
  replay: "safe",
  execute: async (args) => {
    const words = args.text.trim().split(/\s+/).filter(Boolean).length;
    return { output: [{ type: "text", text: args.text + " -> " + words + " words" }], structuredOutput: { words } };
  },
});

const registry = createRegistry();
registry.install(defineExtension({ name: "counting", tools: [wordCount] }));

const faux = fauxProvider();
const models = createModels();
models.setProvider(faux.provider);
faux.setResponses([
  fauxAssistantMessage([fauxToolCall("word_count", { text: "one two three" }, { id: "call-1" })], { stopReason: "toolUse" }),
  fauxAssistantMessage("Three words."),
]);

const harness = await Harness.open(new MemoryStorage(), { models, registry }, context);
const root = await harness.root(context, { agent: { model: { provider: "faux", modelId: "faux-1" } } });

const submission = await root.submit({ type: "input", content: "How many words?", requestId: "q-1" }, context);
const settled = await submission.wait(context);
console.log("submission:", settled.status);
if (settled.status === "done" && settled.type === "input") {
  const entry = await root.commit((tx) => tx.entry(AssistantEntry, settled.answer), context);
  const message = entry?.model?.[0];
  console.log("answer:", message && "content" in message ? JSON.stringify(message.content) : message);
}

const view = await root.viewState(context);
console.log("entries:", view.value.entries.map((entry) => entry.kind).join(" "));
console.log("docs:", Object.keys(view.value.docs).join(" "));
console.log("live tools:", JSON.stringify((view.value.docs["pi.live"] as { tools?: unknown }).tools));
view.dispose();

const usage = await harness.usage(context);
console.log("usage models:", JSON.stringify(Object.keys(usage.models)), "input tokens:", usage.models["faux/faux-1"]?.input);
await harness.close(context);
console.log("closed:", (await harness.closed).reason);
```

Command, from a directory whose `node_modules` resolves the packages:

```bash
cd pi-ref-audit && node scratch/durable-ref-example.ts
```

Observed output (exact):

```text
submission: done
answer: [{"type":"text","text":"Three words."}]
entries: pi.user pi.system pi.assistant pi.tool-result pi.assistant
docs: pi.agent pi.live pi.inbox pi.provider pi.usage
live tools: undefined
usage models: ["faux/faux-1"] input tokens: 72
closed: closed
```

The same repository also ran a two-process crash test on `openNodeJsonlStorage(dir, context, { fsync: true })`: the first process exited `9` inside the tool after its intent commit, leaving `main.jsonl`, `doc-2.jsonl`…`doc-6.jsonl`, `task-9.jsonl` (generation) and `task-12.jsonl` (tool); the second reopened, called `harness.resume()`, and the tool reran under `replay: "safe"`. Result: `submission: done`, transcript `pi.user pi.system pi.assistant pi.tool-result pi.assistant`, and exactly one line in `notes.txt`.

## Using it in durable-agents

- **One Harness per process, opened on the host's session store.** `openHost` claims the data-dir lock and opens `@durable-agents/host-storage`'s `SessionJournalStorage` — a pi-durable `Storage` over the package's `MemoryStorage` that journals to `sessions/<project-key>/<session-id>/session.v1.jsonl[.zstd]` — then `Harness.open(storage, { models, registry, env }, context)` and `harness.resume()`. The journal appends without a flush, so commits survive process crashes but not host or power failure (README.md:661-662).
- **The data directory is the product boundary.** `~/.durable-agents` (or `DURABLE_AGENTS_DATA_DIR`) is opened only by the backend; the page never touches it. `Harness.close()` is the shutdown path; the package's restart hook is `harness.closed`, which settles after `close()` or after a storage failure closes the Session itself (README.md:719-727).
- **The UI is the committed view, republished as gateway state.** The backend opens `Conversation.watch(context)`, reads its acquisition revision and starts the watch for later committed frames (`apps/backend/src/view/feed.ts watchSession`), and presents each frame as a `SessionView`. The gateway copies that view at the seam and publishes it as a Chord v2 state document followed over the localhost WebSocket ([packages/host-gateway/src/gateway.ts](../../../packages/host-gateway/src/gateway.ts) Session serve). `root.watch(context)` is the alternative that carries Durable's exact per-commit operations instead of a re-derived value; it is not used here.
- **Only the five `pi.*` documents are mounted in that view.** `ConversationView.docs` holds `pi.agent`, `pi.live`, `pi.inbox`, `pi.provider`, `pi.usage` (packages/durable/src/harness/view.ts:26-55). The backend's own `da.*` documents (plan, presented files, title, workspace label) are read with `documentState()`/`snapshot()`, and a `da.*` write publishes no frame of its own — the following tool-result commit is the frame observers see.
- **Keys stay in the backend.** `models` and `HarnessOptions.env` live only in the Node process: `env` is built per conversation from its `cwd` (README.md:331-345), so a shell or filesystem tool acts on the host, never in the page.
- **Tool surface.** The backend installs `createCodingTools()` from `./tools` and its own extensions; a tool that matters to the UI returns `details` for the view and `structuredOutput` for programmatic callers, with `output` reserved for the model (README.md:183).
- **Display-only writes.** A write submission of only `kind` and `data` is appended at once, even mid-run, and is never queued: use it for chat notes that must appear immediately (README.md:421). It can therefore appear ahead of earlier queued inputs.
- **Compaction defaults fit a local product**: enable automatic compaction, budget 16,384 reserve tokens and 20,000 verbatim recent tokens, and start background compaction 32,768 tokens below that (agent.ts:27-32). A blocking compaction failure now fails the generation instead of sending an over-long request (CHANGELOG.md:49).

## Gotchas

- **A storage error ends the Harness; it does not fail one call.** Everything later rejects with `SessionFailed`, watches end with `session_failed`, and the Session closes itself. Reopen and resubmit with the same `requestId`; nothing is retried (README.md:715, packages/durable/src/errors.ts:41).
- **`StorageRequestError` is the only per-call storage failure**, and only because a storage chooses to throw it for an invalid request (packages/durable/src/errors.ts:29).
- **`replay: "safe"` is a promise you make.** A crash between the effect and its result commit reruns `execute()`; make the effect idempotent under `api.callId`/`api.taskId` or accept duplicates.
- **Read tables before the first table write in a commit**, or `Tx` throws `ReadAfterWrite` (packages/durable/src/errors.ts:17-25).
- **`whenBusy: "reject"` throws `ConversationBusy` and writes nothing**; the default queues into `pi.inbox` (packages/durable/src/harness/types.ts:61-77).
- **The 100 ms progress throttle is the crash window.** Raise it for remote storage with `settings.progress`; a crash loses at most the last interval (README.md:406).
- **JSONL keeps the full history in memory and `fsync` defaults to `false`** (README.md:662, packages/durable/src/storage/jsonl/storage.ts:77-80). Long-lived sessions or power-loss guarantees need SQLite.
- **One process per storage, no cross-process lock** (README.md:682). A second backend must not open the same directory.
- **`callers`, `deferred`, and `modelTools` compose silently.** `modelTools` narrows what the model is offered but cannot add tools; `callers: ["tools"]` hides a tool from the model entirely; a `deferred` tool is invisible to the model until loaded (README.md:239-253).
- **Nested-call usage is counted under the nested tool.** Passing it on in the caller's result double-counts it (README.md:233).
- **Custom input kinds must not start with `pi.`** (packages/durable/src/harness/types.ts:68).
- **`Harness.close()` waits for running task code to return.** Code that ignores its abort signal delays `closed` indefinitely (README.md:727).

## What changed in 1.3.0 (baseline)

- 1.3.0 proper: SQLite takes `{ prefix }` to namespace its tables and indexes in a shared database (CHANGELOG.md:7); Cloudflare Durable Object adapters created for one storage object now share an operation queue (CHANGELOG.md:11); the system baseline after compaction leads the context instead of following the new input (CHANGELOG.md:15); `toBase64` no longer needs ~140 MB of heap for a 3 MiB image (CHANGELOG.md:16).
- Corrections to 1.0.3-era notes and code — these break old snippets:
  - `ToolExecutionResult.content` is gone: the model-facing field is `output`, plus `structuredOutput` for programmatic callers (CHANGELOG.md:23).
  - `StorageRejected` is gone. Any storage error now fails the Session; a storage throws `StorageRequestError` to fail only one call (CHANGELOG.md:25).
  - `bash` answers a nonzero exit with an error result carrying an `exit_code` diagnostic instead of throwing (CHANGELOG.md:24).
  - `pi.tool` is version 2: `ToolTaskInput`/`ToolTaskResult` are tagged unions for `{ kind: "model" }` and `{ kind: "nested" }` calls (CHANGELOG.md:22).
  - `runtime.context(conversationId, context, { at })` takes an options object (CHANGELOG.md:63, 1.1.0).
  - Conversation, entry, task, and submission scans take `order: "ascending" | "descending"`, and a custom storage must honor it (CHANGELOG.md:62, 1.1.0).
  - A display-only write submission is appended immediately instead of queueing (CHANGELOG.md:27).
- New surfaces since 1.0.3 that this repo may want: `executeTool()` nested calls with `NestedCallDoc` and `pi.live.nestedTools`, `callers`/`deferred`/`modelTools`, structured tool output, `./codemode`, `./tool-search`, `./images`, `settings.contextRetentionMs`/`documentRetentionMs`, `HarnessOptions.abandonOnRestart`, and `@earendil-works/pi-durable/storage/sqlite/cloudflare` (CHANGELOG.md:29-43).

## Source map

- packages/durable/src/harness/harness.ts:447 — `Harness.open`: the only construction path, and where opening reconciles unfinished work.
- packages/durable/src/harness/types.ts:576 — `HarnessOptions`: models, registry, settings, env, conversationCreated, now, onReport.
- packages/durable/src/harness/types.ts:640 — `Conversation`: every method the host calls, with the exact draft and ordering rules.
- packages/durable/src/harness/types.ts:205 — `ToolExecutionApi` and `executeTool`: what a tool may do, including nested calls.
- packages/durable/src/types.ts:950 — `Session`: the kernel surface and `closed`/`close` semantics.
- packages/durable/src/types.ts:1059 — `Storage`: implement this to bring a backend; `order` is part of the contract.
- packages/durable/src/harness/view.ts:26 — `ConversationView` and the five mounted documents.
- packages/durable/src/harness/live.ts:111 — `LiveDoc`: the shape the UI reads while a run is in flight.
- packages/durable/src/errors.ts:29 — `StorageRequestError` vs `SessionFailed`: the two error policies in one small file.
- packages/durable/README.md:711 — the Errors section: read it before wiring `harness.closed`.