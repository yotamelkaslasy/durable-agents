import { parseArgs } from "node:util";
import { errorMessage } from "@durable-agents/shared";
import { parseLimit, parseSince, requireValue, TelemetryCliUsageError } from "./args.js";

type CommandName = "traces" | "trace" | "metrics" | "analytics" | "failures";

const COMMAND_NAMES: readonly CommandName[] = [
  "traces",
  "trace",
  "metrics",
  "analytics",
  "failures",
];

/** Flags each command accepts; the data-source and `--json` flags are universal. */
const COMMAND_FLAGS: Readonly<Record<CommandName, ReadonlySet<string>>> = {
  traces: new Set(["db", "data-dir", "limit", "since", "name", "errors", "json"]),
  trace: new Set(["db", "data-dir", "json"]),
  metrics: new Set(["db", "data-dir", "limit", "since", "name", "json"]),
  analytics: new Set(["db", "data-dir", "since", "json"]),
  failures: new Set(["db", "data-dir", "limit", "since", "json"]),
};

interface CliOptions {
  readonly databasePath?: string;
  readonly dataDirectory?: string;
  readonly limit?: number;
  readonly since?: number;
  readonly name?: string;
  readonly errors: boolean;
  readonly json: boolean;
}

export interface CommandInvocation extends CliOptions {
  readonly kind: "command";
  readonly command: CommandName;
  readonly traceId?: string;
}

export type Invocation = { readonly kind: "help" } | CommandInvocation;

export function parseInvocation(argv: readonly string[]): Invocation {
  // Reaching this script through another `pnpm run <script> --` can deliver the separator as its
  // own leading argument (the nested runner keeps it); treat it as the separator it means.
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  const parsed = (() => {
    try {
      return parseArgs({
        args: [...args],
        allowPositionals: true,
        strict: true,
        options: {
          db: { type: "string" },
          "data-dir": { type: "string" },
          limit: { type: "string" },
          since: { type: "string" },
          name: { type: "string" },
          errors: { type: "boolean" },
          json: { type: "boolean" },
          help: { type: "boolean", short: "h" },
        },
      });
    } catch (error) {
      throw new TelemetryCliUsageError(errorMessage(error));
    }
  })();

  if (parsed.values.help === true) return { kind: "help" };

  const [commandName, ...positionals] = parsed.positionals;
  if (commandName === undefined) {
    throw new TelemetryCliUsageError(
      `missing command: expected one of ${COMMAND_NAMES.join(", ")}`,
    );
  }
  const command = COMMAND_NAMES.find((name) => name === commandName);
  if (command === undefined) {
    throw new TelemetryCliUsageError(
      `unknown command "${commandName}": expected one of ${COMMAND_NAMES.join(", ")}`,
    );
  }

  const presentFlags: readonly (readonly [string, boolean])[] = [
    ["db", parsed.values.db !== undefined],
    ["data-dir", parsed.values["data-dir"] !== undefined],
    ["limit", parsed.values.limit !== undefined],
    ["since", parsed.values.since !== undefined],
    ["name", parsed.values.name !== undefined],
    ["errors", parsed.values.errors === true],
    ["json", parsed.values.json === true],
  ];
  for (const [flag, present] of presentFlags) {
    if (present && !COMMAND_FLAGS[command].has(flag)) {
      throw new TelemetryCliUsageError(`--${flag} is not supported by the "${command}" command`);
    }
  }

  let traceId: string | undefined;
  if (command === "trace") {
    traceId = positionals[0];
    if (traceId === undefined || traceId.length === 0) {
      throw new TelemetryCliUsageError("trace needs a trace id: pnpm telemetry trace <trace-id>");
    }
    const extra = positionals[1];
    if (extra !== undefined) throw new TelemetryCliUsageError(`unexpected argument: ${extra}`);
  } else {
    const extra = positionals[0];
    if (extra !== undefined) throw new TelemetryCliUsageError(`unexpected argument: ${extra}`);
  }

  const databasePath = requireValue("db", parsed.values.db);
  const dataDirectory = requireValue("data-dir", parsed.values["data-dir"]);
  if (databasePath !== undefined && dataDirectory !== undefined) {
    throw new TelemetryCliUsageError("--db and --data-dir cannot be combined");
  }
  const limit = parseLimit(parsed.values.limit);
  const since = parseSince(parsed.values.since);
  const name = requireValue("name", parsed.values.name);
  if (command === "metrics" && since !== undefined && name === undefined) {
    throw new TelemetryCliUsageError("metrics --since needs --name <metric>");
  }

  return {
    kind: "command",
    command,
    ...(traceId === undefined ? {} : { traceId }),
    ...(databasePath === undefined ? {} : { databasePath }),
    ...(dataDirectory === undefined ? {} : { dataDirectory }),
    ...(limit === undefined ? {} : { limit }),
    ...(since === undefined ? {} : { since }),
    ...(name === undefined ? {} : { name }),
    errors: parsed.values.errors === true,
    json: parsed.values.json === true,
  };
}
