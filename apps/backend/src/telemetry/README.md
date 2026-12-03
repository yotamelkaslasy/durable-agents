# telemetry — shared store path and read tools

## Overview
`telemetry/` groups the shared name/path fact for the backend's SQLite telemetry store and the two
read-only tools over it: the `pnpm telemetry` CLI and the query reader they share. The store itself is
written by the recorder in `../telemetry.ts:openBackendTelemetry` (Chord's SQLite recorder under the
data directory); nothing in this directory writes it. `../telemetry-reader.ts` keeps the historical
public import path for the reader.

## Interface
- `database.ts:TELEMETRY_DATABASE_NAME` is `"telemetry.sqlite"`; `database.ts:telemetryDatabasePath` joins it onto one data directory.
- [cli/README.md](./cli/README.md) — the operator command line: argv parsing, five commands, table/JSON rendering and exit codes.
- [reader/README.md](./reader/README.md) — the read-only SQLite query layer: store validation, row coercion, percentiles and analytics/failure reports.

## Invariants
- The recorder owns the database file and it sits directly under the data directory, never inside a session workspace (`database.ts:TELEMETRY_DATABASE_NAME`, `database.ts:telemetryDatabasePath`).
- Both read tools resolve the same path from this one function; an explicit database path or data directory overrides it (`database.ts:telemetryDatabasePath`, `reader/open.ts:resolveDatabasePath`).
- Readers treat the store as read-only: the CLI opens it with `readOnly: true` and never migrates or flushes (`reader/open.ts:openReadOnlyDatabase`, `cli/help.ts:HELP_TEXT`).

## Side Effects
- None

## Verification
- Run: `pnpm --filter @durable-agents/backend test`
