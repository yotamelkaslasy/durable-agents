import { errorMessage } from "@durable-agents/shared";
import { openTelemetryReader } from "../reader/index.js";
import { TelemetryCliUsageError } from "./args.js";
import { parseInvocation } from "./commands.js";
import type { CommandInvocation, Invocation } from "./commands.js";
import { writeJson } from "./format.js";
import type { CliIo } from "./format.js";
import { EXIT_DATA_ERROR, EXIT_OK, EXIT_USAGE_ERROR, HELP_HINT, HELP_TEXT } from "./help.js";
import {
  renderAnalytics,
  renderFailures,
  renderMetricNames,
  renderMetricRows,
  renderStoredTrace,
  renderTraces,
} from "./render.js";

const processIo: CliIo = {
  write: (text) => process.stdout.write(text),
  writeError: (text) => process.stderr.write(text),
};

function execute(invocation: CommandInvocation, io: CliIo): void {
  const reader = openTelemetryReader({
    ...(invocation.databasePath === undefined ? {} : { databasePath: invocation.databasePath }),
    ...(invocation.dataDirectory === undefined ? {} : { dataDirectory: invocation.dataDirectory }),
  });
  const databasePath = reader.databasePath;
  try {
    switch (invocation.command) {
      case "traces": {
        const limit = invocation.limit ?? 20;
        const traces = reader.listTraces({
          limit,
          ...(invocation.since === undefined ? {} : { since: invocation.since }),
          ...(invocation.name === undefined ? {} : { name: invocation.name }),
          ...(invocation.errors ? { errors: true } : {}),
        });
        if (invocation.json) {
          writeJson(io, { databasePath, traces });
        } else {
          renderTraces(io, databasePath, traces, limit);
        }
        return;
      }
      case "trace": {
        const traceId = invocation.traceId;
        if (traceId === undefined) {
          throw new TelemetryCliUsageError("trace needs a trace id");
        }
        const trace = reader.getTrace(traceId);
        if (trace === undefined) {
          throw new Error(
            `no trace "${traceId}" in ${databasePath} — it may have aged out of the recorder's seven-day retention window`,
          );
        }
        if (invocation.json) {
          writeJson(io, { databasePath, trace });
        } else {
          renderStoredTrace(io, databasePath, trace);
        }
        return;
      }
      case "metrics": {
        if (invocation.name === undefined) {
          const metrics = reader.listMetricNames();
          if (invocation.json) {
            writeJson(io, { databasePath, metrics });
          } else {
            renderMetricNames(io, databasePath, metrics);
          }
          return;
        }
        const rows = reader.findMetrics({
          name: invocation.name,
          ...(invocation.since === undefined ? {} : { since: invocation.since }),
          ...(invocation.limit === undefined ? {} : { limit: invocation.limit }),
        });
        if (invocation.json) {
          writeJson(io, { databasePath, name: invocation.name, rows });
        } else {
          renderMetricRows(io, databasePath, invocation.name, rows);
        }
        return;
      }
      case "analytics": {
        const analytics = reader.analytics(
          invocation.since === undefined ? {} : { since: invocation.since },
        );
        if (invocation.json) {
          writeJson(io, { databasePath, analytics });
        } else {
          renderAnalytics(io, databasePath, analytics);
        }
        return;
      }
      case "failures": {
        const failures = reader.failures({
          ...(invocation.since === undefined ? {} : { since: invocation.since }),
          ...(invocation.limit === undefined ? {} : { limit: invocation.limit }),
        });
        if (invocation.json) {
          writeJson(io, { databasePath, failures });
        } else {
          renderFailures(io, databasePath, failures);
        }
        return;
      }
    }
  } finally {
    reader.close();
  }
}

/** Run the operator telemetry CLI; returns the process exit code. */
export function runTelemetryCli(argv: readonly string[], io: CliIo = processIo): number {
  let invocation: Invocation;
  try {
    invocation = parseInvocation(argv);
  } catch (error) {
    if (!(error instanceof TelemetryCliUsageError)) throw error;
    io.writeError(`telemetry: ${error.message}\n`);
    io.writeError(HELP_HINT);
    return EXIT_USAGE_ERROR;
  }

  if (invocation.kind === "help") {
    io.write(`${HELP_TEXT}\n`);
    return EXIT_OK;
  }

  try {
    execute(invocation, io);
    return EXIT_OK;
  } catch (error) {
    io.writeError(`telemetry: ${errorMessage(error)}\n`);
    if (error instanceof TelemetryCliUsageError) {
      io.writeError(HELP_HINT);
      return EXIT_USAGE_ERROR;
    }
    return EXIT_DATA_ERROR;
  }
}
