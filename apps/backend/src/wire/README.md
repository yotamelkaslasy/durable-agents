# wire — public `Host` binders

## Overview
`wire/` adapts the opened host services to the public `Host` contract (`../host-contract.ts:Host`) the
Chord gateway calls. `services.ts:HostServices` lists everything the binders may read; each binder
receives a `Pick` of exactly the services it uses and returns a `Pick<Host, ...>`, and
`surface.ts:createHostSurface` spreads the eight binders into the one composition-root return value and forwards the classified generation end when available.

## Interface
- `surface.ts:createHostSurface`: root facts (`dataDir`, `rootSessionId`, `closed`), `snapshot`, `settled`, the binders, `listModels` and `close`.
- `session.ts:bindSessionWire`: submit/queue, the first-submit checkout admission, recovered-input paging and explicit resubmission, model and thinking, rename, abort, acknowledge, compact and command rows.
- `project.ts:bindProjectWire`: workspace tree, `@` file/session references, git changes, skills, browse and the session feed.
- `policy.ts:bindPolicyWire`: permission and plan-mode reads/writes, `/goal`, and the approval/plan/question decisions; `policy.ts:createPermissionNarration` admits the permission-switch notice.
- `settings.ts:bindSettingsWire`: `readSettings`/`updateSettings`; `workspace.ts:bindWorkspaceWire`: Workspace rows and ordering, session create/fork/page/search/delete/archive/pin and activity.
- `schedule.ts:bindScheduleWire`: existing model creation plus idempotent browser creation and request-id lookup, through the same scheduler; `jobs.ts:bindJobsWire` (`cancelJob`, `jobOutput`) and `lsp.ts:bindLspWire` (`lspStatus/Warm/Restart/Log`) bind their capabilities.
- `services.ts:HostServices` is the shared dependency list every binder declares.

## Invariants
- Session-scoped binders resolve the public UUID to the internal conversation id through `resolveSession`/`resolveSessionUuid`, keep no state of their own, and delegate to the services (`session.ts:bindSessionWire`, `workspace.ts:bindWorkspaceWire`).
- Every submit awaits `sessionCheckout` before `sessions.submit` can admit or journal the input: `checkout: false` checks only the in-flight guard, while `true` also requests creation. An ordinary send during creation is refused `CHECKOUT_IN_PROGRESS`. Root `submit` uses `root.id`; `submitSession` resolves the public id once and gives both services the same conversation. The submit call's Chord `Context` already satisfies `ToolContext` structurally: it is passed unchanged, preserving its abort signal for the approval and git step. A refusal never reaches the submission journal (`session.ts:bindSessionWire`).
- After a successful `checkout: true` admission, the binder requests `presentation.refreshSession` before `sessions.submit`; the retained checkout can therefore reach a live watcher even if attachment validation refuses the following submission (`session.ts:bindSessionWire`).
- Recovered-input methods validate the public UUID, then pass that unchanged UUID and request object to `HostSession`; the provider owns its identity lookup and reads exact archived input. No preview or attachment is reconstructed by the binder, and typed provider refusals pass through (`session.ts:bindSessionWire`).
- A `da.*` document write publishes no frame of its own, so the binders that mutate session documents re-read them through `presentation.remember*` and ask the open feed to present (`policy.ts:bindPolicyWire`, `settings.ts:bindSettingsWire`).
- Every Workspace registry mutation runs inside the single `enqueueMutation` lane; session creation is created unqueued because the caller already holds that lane (`workspace.ts:bindWorkspaceWire`, `services.ts:HostServices`).
- `abort` disarms the session's durable goal, so a stopped run is not continued until `/goal resume` (`session.ts:bindSessionWire`).
- Archive writes the registry first and then stops turn, subagent, job and PTY activity; a stop failure is reported and never un-archives (`workspace.ts:stopSessionActivity`).
- A delete of a session whose journal carries `da.schedule` refuses while any scheduled task or retained browser creation identity exists, before stop/delete side effects, and an active lineage is refused unless `stopActivity` is set (`workspace.ts:bindWorkspaceWire`).
- A changed default permission re-reads every cached session's effective permission and narrates only for sessions that never chose one (`settings.ts:bindSettingsWire`).

## Side Effects
- Checkout-enabled submits delegate repository creation and the effective-directory commit to the call-bound admission service before entering the normal submission path (`session.ts:bindSessionWire`, `../open/session-checkout.ts:createSessionCheckout`).
- Mutating methods persist durable documents, abort runs, stop jobs and PTYs, and dispose session records (`policy.ts:bindPolicyWire`, `workspace.ts:bindWorkspaceWire`, `session.ts:bindSessionWire`).
- `updateSettings` persists `settings.json`, serializes a sandbox-mode write against terminal spawns, validates and reconfigures LSP servers, and reports a post-write teardown failure without failing the save (`settings.ts:bindSettingsWire`).
- `lspWarm`/`lspRestart` start or stop language-server child processes; `watch*` methods only register hint listeners and return unsubscribe disposers (`lsp.ts:bindLspWire`, `session.ts:bindSessionWire`).

## Verification
- Run: `pnpm --filter @durable-agents/backend test`
