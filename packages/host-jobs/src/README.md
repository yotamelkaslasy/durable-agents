# Jobs Source

## Overview
The process-local job registry with its output ring and durable lifecycle projection, plus the
model-facing `job_list`/`job_output`/`job_kill` tools and the command-tracking wrapper. A job is
not durable state; the committed `da.job-registered`/`da.job-settled` entries are its durable
account (`registry.ts`, `lifecycle.ts`).

## Interface
- `JobRegistry` (`registry.ts`) implements `Jobs`; `index.ts` also exports `createJobKill`,
  `createJobList`, `createJobOutput`, `withJobTracking`, `durableJobFacts`, `jobRoster`,
  `jobViews`, `killJob`, `readJobOutput`, `JOB_USER_STEERED`, `JobError`, the `Jobs`/`JobRead`/
  `JobJournal`/`SettledJobEvent`/`SettledJobSnapshot` types, and `JOB_LIST_MAX_ROWS`/
  `JOB_MAX_CONCURRENT_PER_SESSION`.
- `Jobs` (`definition.ts`): `list`, `listRecent`, `get`, `read`, `appendOutput`, `readAt`, `kill`,
  `wait`, `notifyUserInput`, `disposeSession`, `watchSettled`, `close`; `JobRecord`/`JobHandle`
  carry origin, status, progress, exit code, output coordinates and the full-output spill path.
- Constants (`constants.ts`): 256 KiB retained while running, 16 KiB after settlement, 10
  concurrent `running`/`stopping` jobs per session, 50 settled jobs kept per conversation, 30 rows
  per `job_list`.
- `withJobTracking(tool, registry, options)` (`tracking.ts`) wraps a command tool: it adds
  `run_in_background`, promotes a foreground call that outlives its wait, and returns the
  `background`/`promoted`/`foreground` structured-output arms (`tracking.ts:SHELL_OUTPUT_SCHEMA`).
- `durableJobFacts` (`lifecycle.ts`) pairs committed `da.job-registered`/`da.job-settled` entries
  by `jobId`; `jobRoster` (`roster.ts`) overlays live `background`/`promoted` rows on the complete
  durable facts; `jobViews`/`killJob`/`readJobOutput` map registry state for the wire
  (`view.ts`); `textOutput` is the standard text block (`text.ts`).
- Subdirectories: none — every module in this directory is a direct file.

## Invariants
- Stock shell producers remain non-parking. An unexpected Pi `ToolPark` (`kind: "sleep"`/`"wait"`) return is
  typed `JobError` code `JOB_TOOL_PARK_UNSUPPORTED`: tracking cancels its own held local context,
  releases listeners/hooks and settles through the existing failure/kill precedence. It does not
  invoke an arbitrary producer cancel callback through an invocation API that may have expired
  after handoff; suspendable jobs and that broader cancellation contract remain deferred in
  [#215](https://github.com/yotamelkaslasy/durable-agents/issues)
  (`tracking.ts:withJobTracking`).
- The registry is process-local. Ids are `job-<process epoch>-<n>`, so a durable hint committed
  before a restart can never alias a job of the next process (`registry.ts:JobRegistry`).
- At most 10 live jobs per session; admission is a typed `JOB_LIMIT_REACHED` refusal that names the
  retry, never a queue (`registry.ts:register`).
- Output offsets are absolute and never move; the live ring keeps 256 KiB, settlement trims to
  `max(16 KiB, total - cursor)`, and one oversized chunk keeps a UTF-8-safe tail marked
  `gapBefore` (`registry.ts:Job`).
- `read` consumes the model cursor and hands the terminal result out exactly once; `readAt` is
  non-consuming and reports `lossy` for a coordinate below `earliest` (`registry.ts:Job.read`,
  `readAt`).
- The first kill request wins: it moves the status to `stopping`, records the source and invokes the
  cancel hook; a kill request on a terminal job is `already-finished` (`registry.ts:Job.requestKill`).
- `wait` resolves the current state on timeout without cancelling the job, rejects an aborted wait
  with `JOB_WAIT_ABORTED`, and a user-steered release carries `releasedBy: "user steered"`
  (`registry.ts:JobRegistry.wait`, `notifyUserInput`).
- Settlement removes a `foreground` job and keeps `background`/`promoted` rows, evicting the oldest
  past the 50-row cap; every owned job is journaled, foreground included
  (`registry.ts:settle`, `lifecycle.ts`).
- The journal records the origin at settlement too, because a foreground call can be promoted after
  it registers; a journal throw is contained and reported, never fails an admitted job
  (`registry.ts:JobRegistry`, `definition.ts:JobJournal`).
- Tracking runs the command on a host-owned held context: a live call's abort still kills the
  command, a call that outlives its wait is promoted rather than killed, and Pi's timeout throw is
  converted to a typed error result with `timedOut: true` (`tracking.ts:withJobTracking`).
- The roster paints only complete `background`/`promoted` facts the live registry does not hold; it
  paints no foreground command, invents no finish for an incomplete pair, and carries no output
  ring for a durable row (`roster.ts:jobRoster`).

## Side Effects
- Holds in-memory maps, the output ring and wait timers; cancel hooks abort the underlying command
  process tree (`registry.ts:JobRegistry`, `tracking.ts`).
- Calls the attached `JobJournal` to commit `da.job-registered`/`da.job-settled` facts before
  announcing a settlement, and reports recording failures (`registry.ts`).
- Invokes `onJobsChanged` after registration, promotion and settlement so the host re-presents the
  session view; a throwing listener never fails the command (`tracking.ts:JobTrackingOptions`).
- Imports no Chord: the app supplies `copyJson` and the background context (`definition.ts:CopyJson`).

## Verification
- Run: `pnpm --filter @durable-agents/host-jobs test`
