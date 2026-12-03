# DSH execution services: shell, subprocess, terminal, jobs and LSP

How deepseek-harness (DSH) runs a command, keeps a process range honest, owns a PTY session, accounts for
background jobs and answers a language-server query — and where this repository stands. Citations are
repo-relative to the DSH checkout unless they name `da:`. Read [README](./README.md) first.

DSH splits the subject into four seams and one tool per surface: `ctx.shell` resolves a request into a fully
specified `ShellExecSpec` and returns a handle whose `result()` is the foreground projection and whose kept form
is the background process; `ctx.subprocess` owns spawning, stdio dispositions, output collection and
process-range termination; `ctx.terminals` owns persistent PTY sessions; `ctx.jobs` owns ids, ownership, rings
and notices. The model-facing `bash`, `terminal_*` and `job_*` tools only render and adapt, and a `pty-send` job
and a command job go through the same registry.

## 1. The one contract worth naming

**Foreground is a property of what the caller awaits, not of the spawn**
(`docs/subsystems/shell.md:251`): one process handle, a result projection for a caller that waits, a job for one
that does not. On expiry the executor either kills (`onExpiry: 'kill'`) or arms no deadline (`'none'`), and the
tool may promote instead of kill.

Our equivalent is inverted: every command registers a job with an `origin` (`foreground`/`background`) and a
foreground call is promoted at its timeout (`da:packages/host-jobs/src/tracking.ts:471-560`). Both work; the
difference is where the state machine lives — in the caller's await, or in the registry's row.

## 2. Process facts are independent fields, not one status

`exitCode`, `signal`, `timedOut` and `aborted` are separate, with the timeout and the caller abort fused into
one deadline and classified by first cause (`docs/subsystems/shell.md:111-135`,
`packages/shell/bash-local/src/index.ts:211-226`). A signal death keeps its signal name and the renderer prints
`[killed by signal: X]`; a human stop prints `[stopped: <reason>]` (`packages/shell/tool-bash/src/render.ts:52-62`).
Streams are collected per stream (`stdout`/`stderr`, each a tail plus a spill file), and the renderer emits stdout,
a marked `[stderr]` section, then markers (`render.ts:12-62`). The job ring keeps that split as a `channel` and
adds a `log` channel that observers see but the model's consuming read does not (`docs/subsystems/jobs.md:234`).
The model cursor is consuming; an observer reads absolute offsets with `readAt`; pull sources are pumped by the
registry at its own cadence and drained once more before settlement, so a producer never folds output into `done`
(`packages/jobs/jobs/src/types.ts:150-247`).

**Our ceiling is Pi's `env.exec`.** The wrapper sees `exitCode`, combined text and a timeout throw, so a signal
death arrives as exit `128+n` and a human stop as a plain throw (`da:packages/host-jobs/src/tracking.ts:130-140`).
Our own terminal and LSP paths already do the staged, range-aware teardown
(`da:packages/host-terminal/src/process.ts:352-390`, `da:packages/host-lsp/src/stdio/host.ts:1-27`); the shell
path is the odd one out. Candidate 7 is the honest ceiling; candidates 1 and 5 are the two facts recoverable
without it.

## 3. Termination is a managed range with a staged ladder

POSIX spawns a process group and sends TERM, then KILL after `graceMs`; `waitForExit()` observes the range, not
just the spawned command, so survivors stay visible, and the grace timer is deliberately **not** cleared when the
direct process settles, so forced termination still reaches range survivors
(`packages/subprocess/subprocess-local/src/spawn.ts:243-250,352-368,395-410`,
`packages/subprocess/subprocess-local/src/index.ts:61`). Linux prefers a systemd user scope and says so when it
falls back to weaker containment (`subprocess-local/src/index.ts:275`). Service disposal terminates and joins
every live range (`subprocess-local/src/index.ts:129-138`).

Our terminal backend matches the shape for PTYs: readiness tiers (prompt, stdin wait, silence), bounded
scrollback, a foreground signal and one awaited whole-tree close (`da:packages/host-terminal`). Our job registry
instead force-settles a non-compliant producer in `jobs.close()` rather than awaiting it
(`da:packages/host-jobs/src/registry.ts:617-640`); DSH awaits settlement in `disposeAll`
(`packages/jobs/jobs-local/src/index.ts:674-677`). Keep total shutdown and name the orphan window.

## 4. Jobs are a real subsystem

`<kind>-<uuid>` ids, owner-fenced reads, a bounded ring with absolute offsets, first-wins settlement with a
`cause` (`producer`/`kill`/`teardown`), `producerReported`, `awaited`, removal of a foreground record the call
already collected, and pull/observation events (`docs/subsystems/jobs.md:1-140,234-300`). Durable facts are the
records `job/registered` and `job/settled`; the browser reaches the roster and ring through the `job.list` /
`job.follow` streams (`packages/api/job-controller/src/index.ts:76-110`).

Completion notices live in a pending map until the step claims them: a pending notice is withdrawn when
`job_output` collects the job, a steered wait suppresses the notice for the settlement its own read carries, and
`maxConsecutiveWakes` can cap a self-exciting wake chain
(`packages/jobs/tool-jobs/src/index.ts:244-276,514-526`).

**Our state is ahead on durability and behind on liveness.** We journal `job.registered`/`job.settled` and paint
the durable roster after a restart (`da:packages/host-jobs/src/roster.ts:1-40`); DSH's roster is in memory. But
the jobs popover reads `session.jobOutput` once per expansion
(`da:apps/web/app/features/ai/ui/chat-jobs-popover.tsx:33-35,49-58`), so a running command's panel is a frozen
snapshot under a "Show live output" label — candidate 2.

## 5. Terminal and LSP

The PTY backend adds prompt/stdin-wait/silence readiness, bounded scrollback, a foreground signal and one awaited
whole-tree close (`docs/subsystems/terminal.md:17-90`); a zero-scrollback `@xterm/headless` instance answers
terminal-protocol queries (`packages/terminal/terminal-bash/README.md`, "Readiness model"). We are line-oriented
with no emulator and no DA/DSR reply channel (`da:packages/host-terminal/src/types.ts:13-17`); full-screen
programs are out of contract on both sides, and DSH's emulator exists for protocol queries, not for a different
readiness model. Keep.

LSP is exactly the read-only operations with a closed union, a registry keyed by extension, a stdio provider
pooling one server per canonical workspace with transient `didOpen`/`didClose`, and a tool-owned timeout and
result caps (`docs/subsystems/lsp.md:12-40`, `packages/lsp/tool-lsp/src/index.ts:48-68`). Our `host-lsp` is a port
of the closed union, the transient lifecycle and the pooling, but publishes one vtsls backend from the one
`settings.lsp.vtsls` object instead of keeping a provider table; B12's operational stage (status, readiness, logs
and the `settings.lsp` form) landed 2026-11-08, the read-only diagnostics and navigation stages landed 2026-11-17, and the write path remains
closed.

SSH is the same subprocess/fs/sandbox seams with a remote execution world behind them
(`packages/ssh/README.md`) — the architectural reason DSH can move a workspace off-box without changing a tool.
Rejected here: one local user, host owns the data.

## 6. Deliberate differences worth keeping

- **No foreground rows in the header.** DSH lists every foreground command while it runs; we journal every job but
  paint only `background`/`promoted` (`da:apps/backend/src/host.ts:195-205`). The user decided the header must not
  flash for an ordinary shell call. The cost is real and should be stated when it matters: a long foreground
  command cannot be stopped from the page — the tool call is the only handle.
- **Promotion, never a kill deadline.** Our `timeout` is the call's hand-off point; the command runs with no
  deadline and the model always gets a job id (`da:packages/host-tools/src/shell-limits.ts:28-41`). DSH makes it a
  config and otherwise kills. Keep ours: a killed long build is worse than a job id for one user.
- **A durable job account with a roster overlay** (`da:packages/host-jobs/src/roster.ts:1-40`). Ahead of DSH.
- **The shell environment is an allowlist, not a scrub.** DSH removes credential-shaped names and inherits the
  rest plus a managed `DSH_*` namespace; our `safeShellEnv` forwards a fixed allowlist and then a caller's
  non-secret extras (`da:packages/host-workspace/src/jail.ts:183-205`). Stricter; keep.
- **PTY ownership is the Session id, not an exact agent**, and a child session's teardown disposes its terminals
  (`da:apps/backend/src/subagents.ts:354-362`). Keep.
- **Our `job_output` frame is head-first** (`[job <id> <status> exit=… lossy=… bytes=…]`), so a result boundary
  cannot cut the status away; DSH appends `[status: …]` at the tail. Keep.
- **Spill paths never reach the model.** DSHP-3/4 replaced them with an opaque artifact id, paging and search
  (`da:packages/host-tools/src/retention.ts`); at parity on wording, intentionally different mechanism.

## 7. Four cheap contract fields

These are small, named facts DSH records that we either lack or hold only internally. None is scheduled work.

1. **`JobToolCall { callId, rootCallId }` on registration and settlement**, "including a PTC sub-call"
   (`docs/subsystems/jobs.md:47`, `packages/jobs/jobs/src/types.ts:36`) → `da:packages/contracts/src/jobs.ts` and
   `da:apps/backend/src/job-lifecycle.ts`. This **closes R-J6-A**, the residual that says a job record cannot name
   its Code Mode sub-call.
2. **`producerReported`**: true only when the producer fulfilled `done`, false for a forced teardown or rejection,
   and explicitly *not* a certification of resource release (`jobs.md:78`) — the "ended" versus "ended well"
   distinction a restart-time reader needs.
3. **`awaited` on the settlement event**: whether the settlement released a live wait, so a completion reporter
   reports only the unawaited ones (`jobs.md:355`). We implement the rule; the field is worth exposing before a
   second notice producer needs it.
4. **`lossy` semantics below the retained window**: return the whole retained tail plus the spill pointer, never an
   error (`docs/subsystems/subprocess.md:47`). Ours matches; say so in `da:packages/host-jobs/README.md` so a later
   reader does not "improve" it into a failure.

Two more belong beside their owner rather than here: `FS_SANDBOX_DENIED` versus `FS_PERMISSION_DENIED`
(`docs/subsystems/filesystem.md:378`, candidate 1's vocabulary) and `LspQueryResult.locations.resolvedWorkspaceUri`
(`docs/subsystems/lsp.md:76`, already mirrored at `da:packages/host-lsp/src/types.ts:98` — add the reason as a
comment).

## 8. Candidates

1. **Sandbox denial and runner facts on a promoted or background command.** After a sandboxed command is handed
   off, its settled facts are dropped from the job detail, which says only `Command exited with code 1`, with no
   `[sandbox: file access denied under <mode> mode]` marker and no escalation hint. The completion notice is
   richer: a small non-lossy job inlines `Result:` plus up to 2 KiB of output
   (`da:apps/backend/src/job-notices.ts:54-59,83-90`), so a denial's stderr reaches it, while a lossy job's
   pointer notice carries no detail (`:42-51`); `job_output` returns the ring. DSH stamps `ShellProcess.sandbox`
   before `done` and appends the denial/runner note to the job's terminal detail. *Evidence:*
   `docs/subsystems/shell.md:149,169,173`,
   `packages/shell/tool-bash/src/background.ts:21-32,44-57`; ours
   `da:packages/host-tools/src/sandbox-shell.ts:225-226,369,374` and `da:packages/host-jobs/src/tracking.ts:50-84`.
   *Lands:* `da:packages/host-workspace/src/jail.ts` (expose the scope view's facts beside `sandboxScope`, `:253-310`),
   `da:packages/host-jobs/src/tracking.ts` (append the marker and hint to the settlement detail); no wire field —
   the detail already reaches `job_list` and the first `job_output` read, and a small non-lossy notice inlines
   it. *Difference:* a background denial stops looking like an ordinary failure. M / medium — the facts cell is
   per view and the job wrapper holds the view for the command's life; a spawn that never starts has no facts and
   stays silent.
2. **Live job-output observation in the page.** The offset read is committed (`jobOutput`,
   `da:packages/contracts/src/wire/index.ts:509-521`; binder `da:apps/backend/src/wire/jobs.ts:17-23`), but the
   popover reads once per expansion and the result is a snapshot, never a live feed
   (`da:apps/web/app/features/ai/ui/chat-jobs-popover.tsx:33-39,55-58,107`;
   `use-jobs-list-state.ts:179-189`). DSH mounts a `job.follow` stream per expanded row and streams
   coalesced frames from the caller's absolute offset. *Evidence:* `packages/api/job-controller/src/index.ts:91`,
   `docs/subsystems/jobs.md:234`; our own named deviation
   `da:apps/web/app/features/ai/ui/chat-jobs-popover.tsx:33-35,49-58` and the one-shot wire
   `da:apps/backend/src/wire/jobs.ts:19-23`. *Lands:* a Chord stream method on `Session` in
   `da:packages/contracts/src/wire/`, the binder in `da:apps/backend/src/wire/jobs.ts`, `client-connection`'s
   reader and the popover; no new socket. *Difference:* a running command's output is readable while it runs.
   L (M for a host-published tick that re-runs the existing read) / medium — a stream is a new wire shape and the
   popover's once-per-expansion state and "live" copy must change together. A wire capability, so it needs the
   user's approval.
3. **A destructive-path safety sentence in the bash guidance.** (Landed — `da:packages/host-tools/src/prompt-guidance.ts:44-52`.) DSH's bash description tells the model to verify
   the resolved absolute target before any delete or move and to guard variables in such paths with `${VAR:?}`.
   *Evidence:* `packages/shell/tool-bash/src/index.ts:96-97`; ours
   `da:packages/host-tools/src/prompt-guidance.ts:37-40` and the appended sentences in
   `da:packages/host-tools/src/sandbox-shell.ts:48-52`. *Lands:* one sentence in `BASH_GUIDANCE`; the tool
   description stays stable, so no schema change. *Difference:* a destructive command is checked before it runs.
   S / low.
4. **A per-call `workdir` for the shell tools.** DSH's `bash` takes `workdir` (resolved against the session cwd)
   and names it in the result and the job `cwd`. Ours has no per-call override, but the schema is not only
   `command`/`timeout` — it adds `description` and `run_in_background`
   (`da:packages/host-jobs/src/tracking.ts:263-311,314-341`) — and the model need not `cd`: every command starts
   in the session's effective directory, set per call
   (`da:packages/host-tools/src/working-directory.ts:224-238`). The surviving gap is the argument: a one-off
   directory costs a session move or a `cd … &&`, and the job's `cwd` then names the session directory, not where
   the command ran. *Evidence:* `packages/shell/tool-bash/src/index.ts:386,489`;
   ours `da:packages/host-jobs/src/tracking.ts:299-341` (the schema) and
   `da:packages/host-tools/src/working-directory.ts:194-204,224-238` (the per-call `env.cwd` mutation this would
   reuse).
   *Lands:* the schema plus a wrap in `working-directory.ts` that resolves and contains the path, then sets the
   call's `env.cwd`; the directory-follow wrap must not overwrite it. *Difference:* the card and the job name the
   directory the command actually ran in. M / medium — the directory must exist and stay inside the jail and the
   sandbox root, and the session's stored cwd must not move.
5. **A stop is journaled as `killed` with its reason, and the call waits for settlement.** A call abort (a user
   Stop) only aborts the held context; the throw path settles with `killRequested === false`, so the durable record
   says `failed` with cause `producer` and the model sees a bare `Command aborted`. DSH calls
   `registry.kill(…, 'tool call aborted')` and waits for settlement before the call returns. *Evidence:*
   `packages/shell/tool-bash/src/index.ts:296-319`; ours `da:packages/host-jobs/src/tracking.ts:565-572,660-675`
   and `da:packages/host-jobs/src/registry.ts:456-461`. *Lands:* `tracking.ts` (kill through the registry with a
   source and await `job.settled` in the abort catch), plus `definition.ts` if a `call` kill source is worth
   naming. *Difference:* the job account says killed with the user's reason, not failed. S / low — one new source
   value; the throw still rethrows.
6. **A consecutive-wake budget for completion notices.** Every idle settlement opens a turn; a woken turn that
   starts another job that settles wakes the session again, with no cap. DSH has `maxConsecutiveWakes` (unset by
   default, so its default equals ours), reset by any user-authored input, after which notices degrade to next-step
   injection. *Evidence:* `packages/jobs/tool-jobs/src/index.ts:50-59,244-257,267-276`; ours
   `da:apps/backend/src/subagents.ts:207-275` and `da:apps/backend/src/job-notices.ts:157-163`. *Lands:*
   `da:settings.jobs` (`da:packages/contracts/src/settings.ts:130-135`) and the delivery in
   `da:apps/backend/src/subagents.ts`; no new notice path. S–M / low, but a new settings field needs an answer,
   and parity is the default — adopt only if a runaway wake chain is reported.
7. **Own the shell's process facts (structural).** Our shell is Pi's `env.exec`, and its `onOutput` streams
   stdout and stderr separately with `info.stream` (`pi-durable@1.6.0 dist/env/index.d.ts:248,284`; identical in
   1.5.2), which the host already uses to split stderr (`da:packages/host-workspace/src/jail.ts:552`;
   `git.ts:475`); the `bash` tool's retained value still merges them (`dist/tools/bash.js:57,79-88`). We cannot
   produce `signal` or `stopped` as result facts, TERM-before-KILL grace, or a settlement that waits for the
   process range (`dist/env/node.js:231,235`; `da:packages/host-jobs/src/tracking.ts:144-148`). *Evidence:*
   `docs/subsystems/shell.md:111-135,251`,
   `packages/subprocess/subprocess-local/src/index.ts:61`, `spawn.ts:243-250,352-368`; our named deviations at
   `da:packages/host-jobs/src/tracking.ts:144-148`. *Lands:* a host-owned executor behind the same `bash`
   tool, or a Pi environment hook that exposes the child handle — either is a capability decision and a real
   rewrite of the settlement path. L / high — Pi is pinned and not forkable; the host would own spawning, output
   collection and termination the way `da:packages/host-lsp` already does for language servers. If skipped,
   candidates 1 and 5 recover the two facts we can, and the rest stays a ratified limit.

## 9. Rejected

- **SSH / remote execution worlds** (`packages/ssh/README.md`): one local user, host owns data; a remote world
  needs a credentials model and a product decision.
- **systemd user scopes for containment** (`packages/subprocess/subprocess-local/src/linux-scope.ts:1-30`):
  requires a user systemd manager; our `/proc` snapshot plus process-group kill is portable and verified.
- **The `@xterm/headless` emulator and DA/DSR replies**: full-screen programs are outside both contracts; our
  line-oriented deviation is named and shipped.
- **The managed `DSH_*` environment namespace**: serves plugin contributors; we have no plugin system.
- **New `subprocess`/`shell` service packages for symmetry**: would violate the one-owner rule and the pinned-SDK
  boundary.
- **A PowerShell dialect or Windows job objects**: the PTY and sandbox story is POSIX; no Windows product claim.
- **Replacing Pi's `bash` tool wholesale**: candidate 7 is the ceiling and it is a capability change, not a port.

## 10. Open questions

- **Remote execution**: is an SSH workspace ever in scope? If yes it is a capability decision, and candidate 7's
  executor seam is its prerequisite.
- **Shell executor**: accept the pinned Pi `env.exec` ceiling, or schedule a host-owned executor? This is the only
  question that turns candidates 1 and 5 from patches into a design.
- **Notice/read duplication**: DSHP-5 knowingly accepts that a model calling `job_output` after an inlined notice
  sees the same bytes twice. DSH withdraws a pending notice and suppresses a steered settlement
  (`packages/jobs/tool-jobs/src/index.ts:258-300,514-526`). Decide only if duplicate output is reported.
- **`jobs.close()`**: keep total shutdown (current) or bound-await producers as DSH does? Recommendation: keep
  total, with the orphan window named.
