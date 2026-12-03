export const EXIT_OK = 0;
export const EXIT_DATA_ERROR = 1;
export const EXIT_USAGE_ERROR = 2;

export const HELP_HINT = 'run "pnpm telemetry --help" for usage.\n';

export const HELP_TEXT = `Usage: pnpm telemetry <command> [options]

Read-only inspection of the backend telemetry database (<data dir>/telemetry.sqlite).
The tool opens the file through node:sqlite with readOnly: true and never migrates,
flushes or writes, so it can run beside the backend and only sees committed rows.

Commands:
  traces                 List traces, newest first
  trace <trace-id>       Render one trace as a span tree
  metrics [--name NAME]  List metric names, or the stored rows for one metric
  analytics              Request TTFT/duration percentiles, token mix and cost
  failures               Durable report events, error spans and report metric counts

Options:
  --db <path>            Telemetry SQLite file (default: <data-dir>/telemetry.sqlite)
  --data-dir <path>      Directory holding telemetry.sqlite (default: the backend data dir)
  --limit <n>            Maximum rows for list commands (defaults: 20 traces, 100 metric
                         rows, 50 failures per section)
  --since <when>         Only records at or after: ISO date/time, epoch milliseconds, or a
                         duration like 30m, 24h or 7d (metrics needs --name)
  --name <name>          traces: filter by root span name; metrics: show rows for this metric
  --errors               traces: keep only traces containing an error span
  --json                 Machine-readable JSON output
  --help, -h             Show this help

Limitations:
  Only committed rows are visible: the backend flushes settled spans and completed
  ten-second metric intervals every second, so this process can miss the in-flight batch.
  Retention bounds history to the recorder's seven-day window. Recorder dropped-span and
  dropped-measurement counters are in-process only and are not persisted, so this tool
  cannot report them. There is no reconciliation mode: spans and the interval metrics are
  read independently and may legitimately disagree.

Exit codes: 0 ok, 1 database or data error, 2 usage error.

Examples:
  pnpm telemetry traces --limit 10
  pnpm telemetry trace <trace-id>
  pnpm telemetry metrics --name pi.ai.tokens --since 24h
  pnpm telemetry analytics --since 7d --json
  pnpm telemetry failures --limit 20`;
