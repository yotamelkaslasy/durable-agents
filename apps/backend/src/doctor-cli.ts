import { constants, existsSync } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  dataDir as defaultDataDir,
  inspectStore,
  sessionStorageConfig,
} from "@durable-agents/host-storage";
import { errorMessage } from "@durable-agents/shared";
import { checkSettingsDocument, SETTINGS_FILE_NAME } from "./host-settings.js";
import { telemetryDatabasePath } from "./telemetry/database.js";
import { openTelemetryReader } from "./telemetry/reader/index.js";

/**
 * `doctor`: one aggregated health verdict over the facts a host open already reads.
 *
 * The verb runs only pure, read-only checks: the data directory is a writable
 * directory, `settings.json` would open (the same parse and validation the host uses),
 * `host-storage`'s inspector serves every journal, and an existing `telemetry.sqlite`
 * opens read-only. It starts no host, takes no lock and writes nothing, so it is safe
 * beside a running backend. `--fix` and live probes are deliberately absent in v1: a
 * doctor that changes state is a repair tool with different exit semantics.
 *
 * Exit vocabulary: 0 healthy, 1 at least one problem (each named on its own line, with
 * the file or field at fault), 2 a usage error.
 */

export const DOCTOR_EXIT_OK = 0;
export const DOCTOR_EXIT_PROBLEMS = 1;
export const DOCTOR_EXIT_USAGE = 2;

export const DOCTOR_HELP_HINT = 'run "pnpm doctor --help" for usage.\n';

export const DOCTOR_HELP_TEXT = `Usage: pnpm doctor [options]

One read-only health verdict for this data directory: it starts no host, takes no
lock and writes nothing, so it is safe while the backend runs.

Checks:
  data directory   exists (or is created on first open) and is writable
  settings.json    the host's own parse and validation would accept it
  session store    every journal is served; a corrupt or unsupported journal is named
  telemetry.sqlite opens read-only when the file exists

Options:
  --data-dir <path>   Data directory (default: $DURABLE_AGENTS_DATA_DIR or ~/.durable-agents)
  --help, -h          Show this help

Exit codes: 0 healthy, 1 at least one problem, 2 usage error.`;

export interface DoctorCliIo {
  write(text: string): void;
  writeError(text: string): void;
}

const processIo: DoctorCliIo = {
  write: (text) => process.stdout.write(text),
  writeError: (text) => process.stderr.write(text),
};

/** One diagnosis: the facts it read, and the problems that make the install unhealthy. */
export interface DoctorReport {
  readonly lines: readonly string[];
  readonly problems: readonly string[];
}

export interface DoctorOptions {
  readonly dataDirectory?: string;
  readonly env?: NodeJS.ProcessEnv;
}

class DoctorUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DoctorUsageError";
  }
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === code
  );
}

/**
 * Diagnose one data directory. Every check records either a fact for the report or a
 * problem naming its file or field; a check that cannot read at all is a problem, never
 * a silent pass.
 */
export async function diagnose(options: DoctorOptions = {}): Promise<DoctorReport> {
  const directory = resolve(options.dataDirectory ?? defaultDataDir());
  const env = options.env ?? process.env;
  const lines: string[] = [];
  const problems: string[] = [];

  // 1. The data directory. A missing one is the first-boot state, not a problem: the
  // host creates it (and its lock) before anything else. An existing one must be a
  // writable directory, or the host cannot open.
  try {
    const info = await stat(directory);
    if (!info.isDirectory()) {
      problems.push(`${directory}: not a directory`);
    } else {
      try {
        await access(directory, constants.W_OK);
        lines.push(`data dir: ${directory}`);
      } catch {
        problems.push(`${directory}: not writable`);
      }
    }
  } catch (error: unknown) {
    if (isErrno(error, "ENOENT")) {
      lines.push(`data dir: ${directory} (not created yet)`);
    } else {
      problems.push(`${directory}: ${errorMessage(error)}`);
    }
  }

  // 2. The settings document: reuse the host's own parse and validation. A missing file
  // is the first-boot state (settingsFromEnvironment seeds it); anything present but
  // refused names the field, exactly as host open would.
  const settingsPath = resolve(directory, SETTINGS_FILE_NAME);
  try {
    const raw = await readFile(settingsPath, "utf8");
    const problem = checkSettingsDocument(raw, settingsPath);
    if (problem === null) lines.push(`settings: ${settingsPath} (valid)`);
    else problems.push(problem);
  } catch (error: unknown) {
    if (isErrno(error, "ENOENT")) lines.push(`settings: ${settingsPath} (not created yet)`);
    else problems.push(`${settingsPath}: ${errorMessage(error)}`);
  }

  // 3. The session store, through the read-only inspector: it never opens the store, so
  // it cannot repair the torn tail it reports.
  try {
    const config = sessionStorageConfig(directory, env);
    const inspected = await inspectStore(config.root, { compression: config.compression });
    for (const problem of inspected.storeErrors) problems.push(`${config.root}: ${problem}`);
    let refused = 0;
    let torn = 0;
    for (const journal of inspected.journals) {
      if (journal.verdict === "served" || journal.verdict === "tombstoned") continue;
      if (journal.verdict === "torn-tail") {
        torn += 1;
        continue;
      }
      refused += 1;
      const detail =
        journal.failure === undefined
          ? journal.verdict
          : `${journal.verdict}: ${journal.failure.message}`;
      problems.push(`${journal.file}: ${detail}`);
    }
    lines.push(
      `sessions: ${inspected.journals.length - refused} served, ${refused} refused, ${torn} torn-tail (${config.root})`,
    );
  } catch (error: unknown) {
    problems.push(`${directory}: session store could not be inspected (${errorMessage(error)})`);
  }

  // 4. The telemetry database, read-only and only when it exists: a host with telemetry
  // disabled keeps no file, and that is healthy.
  const telemetryPath = telemetryDatabasePath(directory);
  if (existsSync(telemetryPath)) {
    let reader: ReturnType<typeof openTelemetryReader> | undefined;
    try {
      reader = openTelemetryReader({ databasePath: telemetryPath });
      reader.listMetricNames();
      lines.push(`telemetry: ${telemetryPath} (readable)`);
    } catch (error: unknown) {
      problems.push(`${telemetryPath}: ${errorMessage(error)}`);
    } finally {
      reader?.close();
    }
  } else {
    lines.push(`telemetry: ${telemetryPath} (not created yet)`);
  }

  return { lines, problems };
}

type Invocation =
  | { readonly kind: "help" }
  | { readonly kind: "run"; readonly dataDirectory?: string };

function parseInvocation(argv: readonly string[]): Invocation {
  let dataDirectory: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help" || argument === "-h") return { kind: "help" };
    if (argument === "--data-dir") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("-")) {
        throw new DoctorUsageError("--data-dir needs a path");
      }
      dataDirectory = value;
      index += 1;
      continue;
    }
    throw new DoctorUsageError(`unknown option ${JSON.stringify(argument)}`);
  }
  return { kind: "run", ...(dataDirectory === undefined ? {} : { dataDirectory }) };
}

/** Run the doctor verb; returns the process exit code. */
export async function runDoctorCli(
  argv: readonly string[],
  io: DoctorCliIo = processIo,
  options: DoctorOptions = {},
): Promise<number> {
  let invocation: Invocation;
  try {
    invocation = parseInvocation(argv);
  } catch (error: unknown) {
    io.writeError(`doctor: ${errorMessage(error)}\n${DOCTOR_HELP_HINT}`);
    return DOCTOR_EXIT_USAGE;
  }
  if (invocation.kind === "help") {
    io.write(`${DOCTOR_HELP_TEXT}\n`);
    return DOCTOR_EXIT_OK;
  }
  let report: DoctorReport;
  try {
    report = await diagnose({
      ...options,
      ...(invocation.dataDirectory === undefined
        ? {}
        : { dataDirectory: invocation.dataDirectory }),
    });
  } catch (error: unknown) {
    io.writeError(`doctor: the diagnosis failed: ${errorMessage(error)}\n`);
    return DOCTOR_EXIT_PROBLEMS;
  }
  for (const line of report.lines) io.write(`doctor: ${line}\n`);
  if (report.problems.length === 0) {
    io.write("doctor: healthy\n");
    return DOCTOR_EXIT_OK;
  }
  for (const problem of report.problems) io.write(`doctor: problem: ${problem}\n`);
  io.write(
    `doctor: ${report.problems.length} problem${report.problems.length === 1 ? "" : "s"} found\n`,
  );
  return DOCTOR_EXIT_PROBLEMS;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  process.exitCode = await runDoctorCli(process.argv.slice(2));
}
