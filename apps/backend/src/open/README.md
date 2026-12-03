# open — host composition and shutdown

## Overview
`open/` is the backend's composition root: it opens the host's long-lived subsystems over the one
pi-durable harness, in dependency order, and tears them down again in one load-bearing sequence.
`runtime.ts:openHostRuntime` owns the view pipeline (cache, presentation, feeds), the run supervisor,
goal-round driving and the one runtime-context owner; the remaining modules open configuration,
harness, tool stack and surface, session lifecycle, scheduler, subagents, terminals, the root session
and the Workspace registry.

## Interface
- `runtime.ts:openHostRuntime` → `HostRuntime` (view, presentation, feed, conversationContext, narratePermission, scheduleGoalDrive, close hooks).
- `harness.ts:openHarness` opens Pi over caller-owned storage; `model-catalog.ts:createSessionModelCatalog` is the one session model catalog.
- `settings.ts:openHostConfiguration` opens `HostSettingsStore`, the sandbox provider and app info; `settings.ts:ARTIFACT_DIR_NAME` is `"artifacts"`.
- `sessions.ts:openSessionLifecycle` installs the request-preparation extensions and resumes only for normal opens; `root.ts:openRootSession` mints the root session; `workspace.ts:openWorkspaceRegistry` owns rows and membership.
- `host.ts:openAdmittedStorage` admits read-only storage trust/checkpoint before initializer mutations; `recovery.ts:runPausedRecovery` archives queued inputs, crosses the preservation flush, withdraws/marks/drains public Pi tasks, verifies passive notices, flushes notice membership before clearing the checkpoint, and flushes clearing before ready. `close.ts:closeHostGeneration` reports every acquired resource and never releases a borrowed claim.
- `tool-surface.ts:openToolSurface` builds `HostTools`; `tools.ts:openToolStack` composes skills, agent definitions, LSP and the prompt registry; `terminals.ts:openTerminals` builds the PTY service.
- `schedule.ts:prepareSchedule`/`openSchedule`/`createScheduleDelivery` own timer work; `subagents.ts:createSubagentDelegation` is a two-phase proxy; `session-creation.ts:createWorkspaceSessionFactory` creates workspace sessions; `creation-queue.ts:CreationQueue` hands creation cwds to the harness hook.
- `session-checkout.ts:createSessionCheckout` builds the host's one pre-submit checkout admission from its runtime, identity, permission, approval and sandbox owners; `SessionCheckoutDeps` is the composition boundary, not a second service container.
- `first-use.ts:resolveFirstUse` and `close.ts:createHostClose` bracket every open.

## Invariants
- Host open is fail-loud: malformed settings, an unbuildable `settings.lsp.servers` map and a pre-registry store with sessions all throw (`settings.ts:openHostConfiguration`, `tools.ts:openToolStack`, `workspace.ts:openWorkspaceRegistry`).
- One instance each: model catalog, view cache/presentation, runtime-context owner, sandbox provider and terminal service are constructed once per host (`runtime.ts:openHostRuntime`, `model-catalog.ts:createSessionModelCatalog`, `settings.ts:openHostConfiguration`, `terminals.ts:openTerminals`).
- `HostRuntimeDeps.feedMeasurements` only passes the optional caller-owned collector into the feed. Runtime open constructs no collector, transfers no ownership and adds no close step; failed open has no measurement resource to clean up (`runtime.ts:openHostRuntime`, [view contract](../view/README.md)).
- The harness creation hook binds each new conversation to its session facts; the root's creation context is queued before `runtime.root` and withdrawn if unconsumed (`harness.ts:openHarness`, `root.ts:openRootSession`).
- `prepareSchedule` validates and prunes targets before normal `runtime.resume()`; recovery leaves scheduling paused and goal/notice/schedule producers sealed until the three storage barriers complete. No timeout is proof that a task or teardown stopped (`schedule.ts`, `sessions.ts`, `recovery.ts`).
- Close order is load-bearing: goal driver/watch, job notices and roster refreshes, title waits, scheduler, subagent trees, terminals, tools, job journal, LSP, presentation, view cache, runtime, temp paths, telemetry; every step is attempted and a generation returns a per-resource teardown report. Only a public convenience Host releases its claim after its own close; the process controller retains the borrowed claim across generations (`close.ts`).
- A chained write refused after close is not reported: `markClosing` gates the supervisor, goal driver and drive paths (`runtime.ts:openHostRuntime`).
- Every submit checks the same checkout in-flight guard; an ordinary submit otherwise returns without reads or writes. A requested checkout checks the durable child identity, permission, committed transcript, fixed root and recorded effective directory before creating from `HEAD`, ahead of the submission record and journal. After approval it rechecks permission, first-turn state and recorded directory. A recorded own directory continues; a different directory refuses, and an unrecorded checkout is never adopted (`session-checkout.ts:createSessionCheckout`).
- An `ask` checkout registers one call-bound approval with no run-status write; every exit forgets its card and re-presents, and the call's cancellation reaches both the wait and git. `SessionCheckoutError` keeps the primitive payload and supplies the reader sentence; a directory-commit failure retains the checkout for manual removal (`session-checkout.ts`).

## Side Effects
- First use creates the default workspace directory with `mkdir` and warns once about a Documents-resolution warning (`first-use.ts:resolveFirstUse`).
- Open sweeps expired artifacts under `<dataDir>/artifacts` and reports an unusable sandbox runner through the failure channel (`settings.ts:openHostConfiguration`).
- The skill curator pass writes skill sidecars and archive moves before open returns; the configured LSP stack owns language-server child processes and their teardown (`tools.ts:openToolStack`).
- The harness confines every file path to the session root, denies the real data directory, and records temp paths created outside the workspace for removal at close (`harness.ts:openHarness`, `close.ts:createHostClose`).
- Terminal sessions spawn PTY child processes under the sandbox; dispose closes every owned terminal and clears the registry (`terminals.ts:openTerminals`).

## Verification
- Run: `pnpm --filter @durable-agents/backend test`
