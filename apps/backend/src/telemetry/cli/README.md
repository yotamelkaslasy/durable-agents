# telemetry CLI — `pnpm telemetry`

## Overview
`cli/` is the operator-facing command line over the read-only telemetry reader: it parses argv,
executes one of five inspection commands against `telemetry.sqlite`, and renders human tables or
`--json` output. The process entry is `../telemetry-cli.ts`: it re-exports
`execute.ts:runTelemetryCli` and sets `process.exitCode` when run as a script.

## Interface
- `commands.ts:parseInvocation` parses argv into `{ kind: "help" }` or `CommandInvocation`; commands are `traces`, `trace <id>`, `metrics`, `analytics`, `failures` (`commands.ts:CommandInvocation`).
- Universal flags: `--db`, `--data-dir`, `--json`, `--help/-h`; per-command flags are `--limit`, `--since`, `--name`, `--errors` and are rejected when the command does not support them (`commands.ts:COMMAND_FLAGS`).
- `args.ts:parseLimit` requires a positive safe integer; `args.ts:parseSince` accepts epoch milliseconds, `<n><s|m|h|d>` durations, or an ISO date; `args.ts:TelemetryCliUsageError` is the usage failure type.
- `execute.ts:runTelemetryCli` returns the exit code and writes to an injected `format.ts:CliIo`; `render.ts:renderTraces`/`renderAnalytics`/`renderFailures` render the command output, and `format.ts:renderTable`/`formatUsd`/`distributionText` format tables, money and distributions.
- `help.ts:HELP_TEXT` is the `--help` text; `help.ts:EXIT_OK/EXIT_DATA_ERROR/EXIT_USAGE_ERROR` are `0/1/2`.

## Invariants
- The CLI never writes telemetry: every command reads through `../reader/index.ts:openTelemetryReader` and closes the reader in a `finally` (`execute.ts:execute`).
- Usage errors exit `2` and print `help.ts:HELP_HINT`; data errors exit `1`; success exits `0` (`execute.ts:runTelemetryCli`).
- `--db` and `--data-dir` cannot be combined; `metrics --since` requires `--name`; `trace` requires exactly one positional id (`commands.ts:parseInvocation`).
- A leading `--` delivered by nested `pnpm run` is stripped before parsing (`commands.ts:parseInvocation`).
- Defaults: 20 traces, 100 metric rows, 50 failures per section; retention limits history to the recorder's seven-day window (`help.ts:HELP_TEXT`).

## Side Effects
- Opens the telemetry SQLite file with `readOnly: true` (through `../reader/open.ts:openReadOnlyDatabase`) and never migrates, flushes or writes it (`help.ts:HELP_TEXT`).
- Writes only to stdout/stderr through `format.ts:CliIo`; `--json` emits one JSON document per command (`format.ts:writeJson`).

## Verification
- Run: `pnpm --filter @durable-agents/backend test`
