# @durable-agents/backend

## Overview
`apps/backend` is the Node host package: it owns the data directory, opens the durable session
store and the pi-durable harness, and serves the browser over the localhost Chord WebSocket. It is a
private ESM workspace package with no build emit — sources run directly through `vpx` — and its one
production entry is `src/main.ts`. The package's code contract lives in [src/README.md](./src/README.md).

## Interface
- Package manifest: name `@durable-agents/backend`, `"private": true`, `"type": "module"`, no `exports` map; workspace consumers run its scripts rather than importing it (`package.json`).
- `start`: `vpx --env-file-if-exists=.env src/main.ts`; `dev`: the same with `DURABLE_AGENTS_DEV=1` and `--watch`; `selfdev`: `src/selfdev.ts` under the reload supervisor (`package.json`).
- `test`: `vpx --test "src/**/*.test.ts"`; `typecheck`: `tsc --noEmit`; `check`: `vp check`.
- Operator scripts over the same package: `telemetry`, `reset`, `sessions`, `doctor`, `logs`, `skills` (each a `src/*-cli.ts` entry).
- Exported code surface: `src/host.ts:openHost` plus the `Host`/`OpenHostOptions` types re-exported from `src/host-contract.ts`; the selfdev entry `src/selfdev.ts`.
- Code home: [src/README.md](./src/README.md) (composition root, open/close, view, wire, telemetry and selfdev subdirectories).
- Configuration: provider key `OPENROUTER_API_KEY` (`src/openrouter.ts:OPENROUTER_API_KEY_NAME`) and the optional `.env` loaded by the start scripts (`package.json`).

## Invariants
- The entry opens the operator log first, then refuses to start without `OPENROUTER_API_KEY` (`src/main.ts`, `src/openrouter.ts:OPENROUTER_API_KEY_NAME`).
- One process claim per data directory: `main.ts` retains it across failed/recovered host generations and keeps the same Chord gateway reachable; a second backend exits instead of sharing the store. `openHost` is the healthy convenience path; a reclaimed owner or active recovery checkpoint refuses auto-resume (`src/main.ts`, `src/host.ts`).
- The package serves the browser only through the Chord gateway on the loopback `CHORD_PORT`; it starts no HTTP or SSE listener (`src/main.ts`).
- Shutdown is idempotent and joins gateway and process controller closes, preserving the owner marker if recovery or teardown is unproved. A failed `--prompt` exits 1 after explicit stop, even if a later recovery succeeds or selfdev reload was requested; that prompt is never replayed (`src/main.ts:shutdown`).
- Child model admission: `createSubagentPorts` resolves a definition's optional opaque model id against the host's one session model catalog (`createSessionModelCatalog`) that `openHost` builds once and threads through the delegation binder and the ports — never a second catalog (`src/subagents.ts:childModel`, `src/open/model-catalog.ts:createSessionModelCatalog`, `src/open/subagents.ts:createSubagentDelegation`). A declaration keeps the parent's stored provider and must be an id in that provider's catalog; an id absent from the catalog throws `CHILD_UNAVAILABLE` naming the definition, model and provider before a child session exists, while an absent declaration inherits the parent provider and model. The provider is never parsed from a definition, and a catalog-known model whose request fails surfaces the provider failure in the child result with no parent-model fallback (`src/subagents.ts:createSubagentPorts`, `src/tools/subagent-definitions.test.ts`).
- The effective child model and opted-in definition persona are durable through pi-durable's existing `pi.agent` document, written before the child prompt is submitted: a reopen recovers the original model and stored `instructions` without rereading the edited definition file. Unflagged definitions still prefix the first task; the optional omission field is forwarded but not enforced until the instruction-policy phase (`src/subagents.ts:createChild`, `src/tools/subagent-definitions.test.ts`).
- TypeScript runs from source: `tsconfig.json` inherits the workspace base with `noEmit` and includes only `src`; tests sit beside units as `*.test.ts`.

## Side Effects
- Binds `ws://127.0.0.1:<CHORD_PORT>` and writes the operator log under `<dataDir>/logs/host.log` before any host work (`src/main.ts`, `src/host-log.ts:openHostLog`).
- Creates and locks the data directory, writes `settings.json`, and opens `telemetry.sqlite` (`src/host.ts:openHost`, `src/host-settings.ts:openHostSettings`, `src/telemetry.ts:openBackendTelemetry`).
- The operator scripts may read, repair or delete data-directory state; `reset` and `sessions` claim the same lock and refuse while a backend runs (`src/reset.ts:resetDataDirectory`, `src/sessions-cli.ts:runSessionsCli`).

## Verification
- Run: `pnpm --filter @durable-agents/backend test`
