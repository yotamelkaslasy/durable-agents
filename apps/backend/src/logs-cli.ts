import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { dataDir as defaultDataDir } from "@durable-agents/host-storage";
import { errorMessage } from "@durable-agents/shared";
import { HOST_LOG_FILE_NAME, HOST_LOG_LEVELS, readHostLog, type HostLogLevel } from "./host-log.js";

/** `logs`: the tail of the host's log file, with a level filter. Read-only. */

export const LOGS_EXIT_OK = 0;
export const LOGS_EXIT_USAGE = 2;

export const LOGS_HELP_HINT = 'run "pnpm logs --help" for usage.\n';

export const LOGS_HELP_TEXT = `Usage: pnpm logs [options]

Read the tail of <data-dir>/logs/${HOST_LOG_FILE_NAME}, including its rotations. The
command only reads; it takes no lock and is safe while the backend runs.

Options:
  --level <level>     debug, info, warn or error; keep that level and above
  --lines <count>     How many entries to show (default 50)
  --data-dir <path>   Data directory (default: $DURABLE_AGENTS_DATA_DIR or ~/.durable-agents)
  --help, -h          Show this help

Exit codes: 0 ok, 2 usage error. An empty log prints "logs: no entries".`;

export interface LogsCliIo {
  write(text: string): void;
  writeError(text: string): void;
}

const processIo: LogsCliIo = {
  write: (text) => process.stdout.write(text),
  writeError: (text) => process.stderr.write(text),
};

export interface LogsCliOptions {
  readonly dataDirectory?: string;
}

class LogsUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LogsUsageError";
  }
}

function parseLevel(raw: string): HostLogLevel {
  if ((HOST_LOG_LEVELS as readonly string[]).includes(raw)) return raw as HostLogLevel;
  throw new LogsUsageError(`--level must be one of ${HOST_LOG_LEVELS.join(", ")}`);
}

function parseLines(raw: string): number {
  if (!/^[1-9]\d*$/u.test(raw)) throw new LogsUsageError("--lines must be a positive integer");
  return Number(raw);
}

interface Invocation {
  readonly kind: "help" | "run";
  readonly level?: HostLogLevel;
  readonly lines?: number;
  readonly dataDirectory?: string;
}

function parseInvocation(argv: readonly string[]): Invocation {
  let level: HostLogLevel | undefined;
  let lines: number | undefined;
  let dataDirectory: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help" || argument === "-h") return { kind: "help" };
    if (argument === "--level" || argument === "--lines" || argument === "--data-dir") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("-")) {
        throw new LogsUsageError(`${argument} needs a value`);
      }
      if (argument === "--level") level = parseLevel(value);
      else if (argument === "--lines") lines = parseLines(value);
      else dataDirectory = value;
      index += 1;
      continue;
    }
    throw new LogsUsageError(`unknown option ${JSON.stringify(argument)}`);
  }
  return {
    kind: "run",
    ...(level === undefined ? {} : { level }),
    ...(lines === undefined ? {} : { lines }),
    ...(dataDirectory === undefined ? {} : { dataDirectory }),
  };
}

/** Run the logs verb; returns the process exit code. */
export function runLogsCli(
  argv: readonly string[],
  io: LogsCliIo = processIo,
  options: LogsCliOptions = {},
): number {
  let invocation: Invocation;
  try {
    invocation = parseInvocation(argv);
  } catch (error: unknown) {
    io.writeError(`logs: ${errorMessage(error)}\n${LOGS_HELP_HINT}`);
    return LOGS_EXIT_USAGE;
  }
  if (invocation.kind === "help") {
    io.write(`${LOGS_HELP_TEXT}\n`);
    return LOGS_EXIT_OK;
  }
  const directory = invocation.dataDirectory ?? options.dataDirectory ?? defaultDataDir();
  const entries = readHostLog({
    directory,
    ...(invocation.level === undefined ? {} : { level: invocation.level }),
    ...(invocation.lines === undefined ? {} : { lines: invocation.lines }),
  });
  if (entries.length === 0) {
    io.write("logs: no entries\n");
    return LOGS_EXIT_OK;
  }
  io.write(`${entries.join("\n")}\n`);
  return LOGS_EXIT_OK;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  process.exitCode = runLogsCli(process.argv.slice(2));
}
