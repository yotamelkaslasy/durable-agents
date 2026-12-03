# @durable-agents/contracts

## Overview
The shared leaf both the Node host and the browser page import: shared wire names, Chord contracts, view schemas and the `settings.json` vocabulary. It holds no behavior — the host produces the values and the page renders them; consumers implement what the schemas describe. Its code lives under `src/`, whose per-module contracts are in [`./src/README.md`](./src/README.md).

## Interface
- The package surface is the barrel `src/index.ts`, which `package.json`'s `exports["."]` maps to: view/state types and TypeBox schemas for transcripts and Turns, sessions, permissions, goals, plans, jobs, LSP, sandbox, schedules, skills, todos, file/session references, presented files, workspaces, attachments and questions (`src/index.ts`).
- Chord declarations and live remote names: `Directory`, `Workspaces`, `Schedule`, `Settings`, `Lsp`, `Session`, plus `CHORD_HOST*`, `CHORD_PORT` and `LOCAL_PRINCIPAL` (`src/wire/index.ts:Session`).
- Settings vocabulary and validation: `HostSettings`, `hostSettingsDefaults`, `hostSettingsProblem`, `SettingsPatch`, `settingsPatchProblem`, `SettingsView`, `StoreUsageView` and the per-section bounds (`src/settings.ts:HostSettings`).
- Host health/recovery: closed `HostHealthView`, `HostFailure`, `HostRecoveryRequest` and `HostRecoveryResult` schemas with UUID generation/token identities (`src/host-health.ts`).
- Storage recovery: `da.storage-recovery` checkpoint and log-only `da.storage-recovery-draft` envelope, plus bounded recovered-input page/resubmit wire shapes (`src/storage-recovery.ts`). Exact Pi InboxItem validation belongs to host-session, not this shared leaf.
- Data directory: `DATA_DIR_NAME` (`".durable-agents"`) and `DATA_DIR_ENV` (`"DURABLE_AGENTS_DATA_DIR"`) (`src/index.ts:DATA_DIR_ENV`).
- Extension points: none. The package declares types, schemas, constants and pure helpers; every host and client package composes them.

## Invariants
- Shared leaf: dependencies are `typebox` and `@earendil-works/chord` only (`package.json`), and no module opens a Chord socket, reads a file or reads the environment (`src/wire/index.ts:CHORD_HOST`).
- `settings.json` is owned as a vocabulary and validated with `hostSettingsProblem`/`settingsPatchProblem`, which return the first bad field path; the package reads no file or environment itself (`src/settings.ts:hostSettingsProblem`).
- `Schedule` is host-global task state plus idempotent `create`, `lookupCreation`, `runNow` and `remove`. Strict browser creation inputs require a UUID and exclude host-reserved target fields; results distinguish found/deleted/not-found attempts. Its receipts distinguish placed, queued and already-admitted input; existing-task browser editing remains absent (`src/wire/index.ts:Schedule`, `src/schedule.ts:SCHEDULE_ADMISSIONS`).
- `DATA_DIR_ENV` names the data-directory override and the host-store package reads it; this package only defines the name (`src/index.ts:DATA_DIR_ENV`).
- Chord is imported only through `src/wire/` and no `pi-durable` record type appears here; host-boundary adapters do that (`src/wire/json.ts:JsonValue`).
- The shared-leaf rule and dependency direction are documented at [docs/architecture.md](../../docs/architecture.md#dependency-direction).

## Side Effects
- None.

## Verification
- Run: `pnpm --filter @durable-agents/contracts test`
