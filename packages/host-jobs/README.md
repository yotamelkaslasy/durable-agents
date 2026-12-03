# @durable-agents/host-jobs

## Overview
The job registry, origin, retention and the model job tools. Jobs are process-local work with a
durable account: the committed `da.job-registered`/`da.job-settled` entries are what a restarted
host projects back into the session header.

## Interface
- Package export map: `types` and `default` point at `./src/index.ts`; there is no build emit
  (`package.json`).
- Exported surface (`./src/index.ts`): `JobRegistry`, `createJobKill`/`createJobList`/
  `createJobOutput`, `withJobTracking`, `durableJobFacts`/`DurableJobEntry`/`DurableJobFact`,
  `jobRoster`/`JobRosterOptions`, `jobViews`/`killJob`/`readJobOutput`, the
  `Jobs`/`JobRead`/`JobJournal`/`SettledJobEvent`/`SettledJobSnapshot` types, and
  `JOB_LIST_MAX_ROWS`/`JOB_MAX_CONCURRENT_PER_SESSION`.
- The registry's journal records `origin` on registration and settlement, because a foreground
  call can be promoted after it registers (`src/registry.ts`, `src/definition.ts:JobJournal`).
- `jobRoster` is the session header's projection: live `background`/`promoted` rows overlaid with
  the complete durable `background`/`promoted` facts the process no longer holds, so a restarted
  host keeps its settled background work. The projection paints no foreground command, invents no
  finish for an incomplete pair, and carries no output ring for a durable row
  (`src/roster.ts`).
- Configuration: `createJobOutput` takes a `JobWaitSettingsReader` option for the bounded wait,
  which the host resolves from `settings.json` `jobs` (`waitTimeoutMs`, `maxWaitTimeoutMs`); it
  falls back to `DEFAULT_JOB_SETTINGS`. The `JobSettings` type and defaults live in `contracts`
  (`src/consumer.ts`, `packages/contracts/src/settings.ts`).
- Extension point: the `Jobs` interface. `JobRegistry` is the one instance `openHost` constructs;
  `host-tools` shares it for command tracking and the model tools (`src/definition.ts`,
  `src/registry.ts`).
- Code home: [src/README.md](./src/README.md).

## Invariants
- Stock shell producers remain non-parking. An unexpected Pi `ToolPark` (`kind: "sleep"`/`"wait"`) return is
  typed `JobError` code `JOB_TOOL_PARK_UNSUPPORTED`: tracking cancels its own held local context,
  releases listeners/hooks and settles through the existing failure/kill precedence. It does not
  invoke an arbitrary producer cancel callback through an invocation API that may have expired
  after handoff; suspendable jobs and that broader cancellation contract remain deferred in
  [#215](https://github.com/yotamelkaslasy/durable-agents/issues)
  (`src/tracking.ts:withJobTracking`).
- Imports no Chord: the app passes `copyJson` and the background context. The presentation reads
  the same registry for live job rows and projects the session's complete durable background facts
  into the same roster; there is no second store and no polling bus (`package.json`,
  `src/definition.ts:CopyJson`).
- A job is not durable state: the registry, its ids and its output rings die with the process, and
  ids carry a per-process epoch so a durable hint from an older process cannot alias a new job
  (`src/registry.ts`).
- At most `JOB_MAX_CONCURRENT_PER_SESSION` (10) `running`/`stopping` jobs per session; admission
  is a typed refusal naming the retry, never a queue (`src/constants.ts`, `src/registry.ts`).
- A foreground job row is removed at settlement; `background`/`promoted` rows are retained under
  `JOB_SETTLED_KEEP_PER_CONVERSATION` (50), and the ring retains 256 KiB live / 16 KiB settled
  (`src/constants.ts`, `src/registry.ts`).
- `read` consumes the model cursor and hands the terminal result out once; `readAt` is
  non-consuming, and an offset below `earliest` reports `lossy` instead of truncating silently
  (`src/definition.ts:Jobs`).
- Tracking runs the command on a host-owned held context: a live call's abort still kills the
  command, a call that outlives its wait is promoted rather than killed, and killing a settled job
  reports `already-finished` idempotently (`src/tracking.ts`, `src/registry.ts`).
- A journal throw is contained and reported, never fails an admitted job or its settlement
  (`src/registry.ts`).

## Side Effects
- Holds process-local maps, output rings and unref'd timers; cancel hooks abort the underlying
  command process tree (`src/registry.ts`, `src/tracking.ts`).
- Writes durable `da.job-registered`/`da.job-settled` entries through the attached journal before
  announcing a settlement, and reports recording failures (`src/registry.ts`).
- Calls `onJobsChanged` after registration, promotion and settlement so the host re-presents the
  session view; a throwing listener never fails the command (`src/tracking.ts`).
- Opens no network connection and writes no file directly (`src/definition.ts`, `src/registry.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/host-jobs test`
