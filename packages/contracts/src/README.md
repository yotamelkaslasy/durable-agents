# Contracts source

## Overview
The shared leaf's source tree: the view/state types, TypeBox schemas, closed-union constants and pure validators that the Node host produces and the browser page renders. `index.ts` is the barrel — `package.json` maps the package's `exports["."]` to it — and every module below is re-exported there. Nothing in this tree performs I/O or holds behavior; consumers implement what the schemas describe.

## Interface
- `index.ts`: the barrel plus the data-directory constants `DATA_DIR_NAME` (`".durable-agents"`) and `DATA_DIR_ENV` (`"DURABLE_AGENTS_DATA_DIR"`) (`src/index.ts:DATA_DIR_NAME`).
- `./session/`: the conversation view contract — [`./session/README.md`](./session/README.md).
- `./wire/`: the Chord remotes, host identity and JSON re-export — [`./wire/README.md`](./wire/README.md).
- Process health/recovery: `host-health.ts` owns closed UUID-fenced health, failure and Recover schemas; `storage-recovery.ts` owns checkpoint/draft names and bounded stopped-input reader schemas. The host validates exact Pi InboxItem payloads.
- `schedule.ts`: strict UUID-keyed browser creation/lookup inputs, found/deleted/not-found outcomes, seven timing inputs distinct from committed views, and host-reservation-free target requests. Existing-task edits remain outside the browser API.
- View modules: `attachments.ts`, `goal.ts`, `jobs.ts`, `lsp.ts`, `notices.ts`, `permission.ts`, `plan.ts`, `presented.ts`, `question.ts`, `references.ts`, `sandbox.ts`, `schedule.ts`, `skills.ts`, `todo.ts`, `tools.ts`, `workspace.ts`.
- Settings: `settings.ts` owns `HostSettings`, `hostSettingsDefaults(defaultModel)`, `HostSettingsSchema`, `SettingsPatch`, `SettingsView`, `hostSettingsProblem`, `settingsPatchProblem` and every per-section default and bound (`src/settings.ts:HostSettings`).
- Schema utilities: `jsonSchema`, `objectSchemaParts`, `objectSchema`, `closedArgumentsSchema` (`src/json-schema.ts:jsonSchema`).

## Invariants
- Closed vocabularies are declared as `as const` tuples and mirrored by schemas; a value outside the union fails the schema that mirrors it (`src/sandbox.ts:SANDBOX_MODES`, `:SandboxModeSchema`).
- At a Pi/Chord boundary a schema goes through `jsonSchema()`, which returns a strict-JSON copy and only widens the TypeScript type; the JSON Chord validates is unchanged (`src/json-schema.ts:jsonSchema`).
- Chord method arguments must be closed objects, so `closedArgumentsSchema()` sets `additionalProperties: false` on every reachable object while leaving data keywords such as `const`, `default` and `examples` alone (`src/json-schema.ts:closedArgumentsSchema`).
- An absent optional view field is never rendered as zero; each field's comment states what its absence means (`src/session/index.ts:TurnView`, `src/jobs.ts:JobView`).
- `isLogOnlyEntryKind` is the one predicate for durable entry kinds that no transcript row renders, and it includes the goal verdict (`src/jobs.ts:isLogOnlyEntryKind`).
- `codeModeCallsOf` reads committed Codemode details tolerantly — a missing or malformed element is skipped, never thrown on, repaired or given a default status (`src/tools.ts:codeModeCallsOf`).
- `settingsPatchProblem` validates a sparse patch and names the first bad field path; a provided `lsp.vtsls` object replaces the stored one and a legacy `servers` map is refused by name, and a provided `additionalWritableRoots` list replaces the whole list (`src/settings.ts:settingsPatchProblem`).
- `normalizeLspSection` is the one legacy `settings.lsp` migration owner: absent or an empty `servers` map is no server, one entry becomes `vtsls` with one notice naming its id, two or more entries and both keys are refused naming the field and every id, and the new shape is the only one `hostSettingsProblem` validates (`src/settings.ts:normalizeLspSection`).
- `DEFAULT_FILE_REFERENCE_SETTINGS` is the one owner of the shipped `@` discovery bounds; `@durable-agents/host-file-references` imports it instead of carrying a copy (`src/references.ts:DEFAULT_FILE_REFERENCE_SETTINGS`).
- Shared leaf: this tree's external imports are `typebox` and `@earendil-works/chord` only (the latter under `src/wire/`), and no host, client or `pi-durable` code (`src/wire/json.ts:JsonValue`).

## Side Effects
- None.

## Verification
- Run: `pnpm --filter @durable-agents/contracts test`
