import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { NOOP_TELEMETRY_CONTEXT } from "@earendil-works/pi-telemetry";
import {
  acquireDataDirLock,
  dataDir,
  inspectStore,
  planSessionRepair,
  repairSession,
  salvageSession,
  sessionStorageConfig,
  SessionsRepairError,
  type JournalInspection,
  type JournalVerdict,
  type RepairPlan,
  type RepairReport,
  type SalvageReport,
  type SessionStorageContext,
  type StoreInspection,
} from "@durable-agents/host-storage";
import { errorMessage } from "@durable-agents/shared";

export const SESSIONS_EXIT_OK = 0;
export const SESSIONS_EXIT_ERROR = 1;
export const SESSIONS_EXIT_USAGE = 2;

const HELP_HINT = 'run "pnpm sessions --help" for usage.\n';

export const SESSIONS_HELP_TEXT = `Usage: pnpm sessions <command> [options]

Read, salvage and repair the durable session store. The store is one directory per
session under <data-dir>/sessions; a journal the store cannot decode refuses that
session only and keeps serving the rest. These commands are the operator's second
half: inspect reports the damage from the bytes without writing, salvage copies the
complete records into a new session, and repair truncates one torn final frame
after a backup.

Commands:
  help
      Show this help.
  inspect [--json] [--data-dir <path>]
      Report every journal's verdict, record and entry count, last complete frame and
      first failure, plus the store-level failures open rejects on (a flat file, a
      mixed encoding, a duplicate id or conversation, a non-increasing commit
      sequence). Never opens the store and never writes a journal: the store's own
      open repairs a torn tail, which would change the file being described. The
      ordinary claim creates and removes .backend.lock; a reclaimed crash claim stays.
  salvage <session-id> [--to <new-id>] [--data-dir <path>]
      Replay every complete record before the first failure into a new session
      directory, then verify the copy by reopening it through the ordinary store.
      Only a refused (corrupt) journal can be salvaged. The source is never written,
      renamed or deleted. Records after the first bad record are not copied.
  repair <session-id> (--check-only | --yes) [--data-dir <path>]
      Truncate a torn final frame at the last complete frame. --check-only prints
      what would be truncated and writes nothing. --yes writes
      <journal>.bak-<timestamp> first, fsyncs it, then truncates. Records the store's
      own repair would salvage from inside the torn frame are not kept; the backup
      holds them. A malformed interior record is refused (not repairable) and points
      at salvage.

All three claim the same single-writer lock the backend takes at open, so they
refuse while \`pnpm dev\` holds the directory — stop it (Ctrl-C) first. The claim
removes .backend.lock only for a new clean claim; a reclaimed dead owner's marker\nstays so a subsequent backend still quarantines the unclean restart. Inside the data directory the only other writes
are a salvage's new session directory and a repair's backup and truncation; salvage
also makes and removes a temporary verification copy under the OS temp directory.

Options:
  --data-dir <path>   Data directory (default: $DURABLE_AGENTS_DATA_DIR or ~/.durable-agents)
  --json              inspect: machine-readable output
  --to <new-id>       salvage: the new session id (default: a fresh session-<uuid>)
  --check-only        repair: print the plan, write nothing
  --yes               repair: perform the truncation after a backup
  --help, -h          Show this help

Exit codes: 0 ok, 1 damage found / data or lock error, 2 usage error.
For inspect, 1 means at least one journal would be refused (or a store-level error
was found); a torn tail is reported but is not a refusal.

Examples:
  pnpm sessions inspect
  pnpm sessions inspect --json
  pnpm sessions salvage session-3f2a --to session-recovered
  pnpm sessions repair session-3f2a --check-only
  pnpm sessions repair session-3f2a --yes`;

export interface SessionsCliIo {
  write(text: string): void;
  writeError(text: string): void;
}

const processIo: SessionsCliIo = {
  write: (text) => process.stdout.write(text),
  writeError: (text) => process.stderr.write(text),
};

/**
 * The context the verification reopen carries. It is the CLI's own: no abort signal, no
 * telemetry span, no carried values. The store's reads ignore it; the shape is what
 * pi-durable's `Storage` contract requires.
 */
const CLI_CONTEXT: SessionStorageContext = {
  abortSignal: undefined,
  telemetry: NOOP_TELEMETRY_CONTEXT,
  value: () => undefined,
  toString: () => "[Context sessions-cli]",
};

class SessionsCliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionsCliUsageError";
  }
}

type Invocation =
  | { readonly kind: "help" }
  | { readonly kind: "inspect"; readonly json: boolean; readonly dataDirectory?: string }
  | {
      readonly kind: "salvage";
      readonly sessionId: string;
      readonly to?: string;
      readonly dataDirectory?: string;
    }
  | {
      readonly kind: "repair";
      readonly sessionId: string;
      readonly apply: boolean;
      readonly dataDirectory?: string;
    };

function parseInvocation(argv: readonly string[]): Invocation {
  // Reaching this script through `pnpm run <script> --` delivers the separator as its own
  // leading argument (the nested runner keeps it, and a user-supplied `--` can make two).
  // Every leading separator is the same separator.
  const args = [...argv];
  while (args[0] === "--") args.shift();
  const [verb, ...rest] = args;
  if (verb === undefined || verb === "help" || verb === "--help" || verb === "-h") {
    return { kind: "help" };
  }
  switch (verb) {
    case "inspect":
      return parseInspect(rest);
    case "salvage":
      return parseSalvage(rest);
    case "repair":
      return parseRepair(rest);
    default:
      throw new SessionsCliUsageError(`unknown command "${verb}"`);
  }
}

function parseInspect(args: readonly string[]): Invocation {
  const parsed = usageOnThrow(() =>
    parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        "data-dir": { type: "string" },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }),
  );
  if (parsed.values.help === true) return { kind: "help" };
  if (parsed.positionals.length > 0) {
    throw new SessionsCliUsageError(
      `inspect takes no arguments; got "${parsed.positionals.join(" ")}"`,
    );
  }
  const dataDirectory = directoryValue(parsed.values["data-dir"]);
  return {
    kind: "inspect",
    json: parsed.values.json === true,
    ...(dataDirectory === undefined ? {} : { dataDirectory }),
  };
}

function parseSalvage(args: readonly string[]): Invocation {
  const parsed = usageOnThrow(() =>
    parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        "data-dir": { type: "string" },
        to: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    }),
  );
  if (parsed.values.help === true) return { kind: "help" };
  const [sessionId, ...extra] = parsed.positionals;
  if (sessionId === undefined || sessionId.length === 0) {
    throw new SessionsCliUsageError("salvage needs one session id");
  }
  if (extra.length > 0) {
    throw new SessionsCliUsageError(`salvage takes one session id; got "${extra.join(" ")}"`);
  }
  const to = parsed.values.to;
  if (to !== undefined && to.length === 0) throw new SessionsCliUsageError("--to needs a value");
  const dataDirectory = directoryValue(parsed.values["data-dir"]);
  return {
    kind: "salvage",
    sessionId,
    ...(to === undefined ? {} : { to }),
    ...(dataDirectory === undefined ? {} : { dataDirectory }),
  };
}

function parseRepair(args: readonly string[]): Invocation {
  const parsed = usageOnThrow(() =>
    parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        "data-dir": { type: "string" },
        "check-only": { type: "boolean" },
        yes: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }),
  );
  if (parsed.values.help === true) return { kind: "help" };
  const [sessionId, ...extra] = parsed.positionals;
  if (sessionId === undefined || sessionId.length === 0) {
    throw new SessionsCliUsageError("repair needs one session id");
  }
  if (extra.length > 0) {
    throw new SessionsCliUsageError(`repair takes one session id; got "${extra.join(" ")}"`);
  }
  const checkOnly = parsed.values["check-only"] === true;
  const yes = parsed.values.yes === true;
  if (checkOnly === yes) {
    throw new SessionsCliUsageError("repair needs exactly one of --check-only or --yes");
  }
  const dataDirectory = directoryValue(parsed.values["data-dir"]);
  return {
    kind: "repair",
    sessionId,
    apply: yes,
    ...(dataDirectory === undefined ? {} : { dataDirectory }),
  };
}

/** `parseArgs` throws a plain `TypeError`; the CLI reports it as a usage error instead. */
function usageOnThrow<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    throw new SessionsCliUsageError(errorMessage(error));
  }
}

function directoryValue(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (value.length === 0) throw new SessionsCliUsageError("--data-dir needs a value");
  return value;
}

/**
 * Run the session-store CLI; returns the process exit code. Every verb claims the same
 * single-writer lock the backend takes at open, so a live host refuses the command with
 * its own busy message instead of racing it.
 */
export async function runSessionsCli(
  argv: readonly string[],
  io: SessionsCliIo = processIo,
): Promise<number> {
  let invocation: Invocation;
  try {
    invocation = parseInvocation(argv);
  } catch (error) {
    if (!(error instanceof SessionsCliUsageError)) throw error;
    io.writeError(`sessions: ${error.message}\n`);
    io.writeError(HELP_HINT);
    return SESSIONS_EXIT_USAGE;
  }

  if (invocation.kind === "help") {
    io.write(`${SESSIONS_HELP_TEXT}\n`);
    return SESSIONS_EXIT_OK;
  }

  const directory = resolve(invocation.dataDirectory ?? dataDir());
  let lock;
  try {
    lock = await acquireDataDirLock(directory);
  } catch (error) {
    io.writeError(
      `sessions: ${isErrno(error, "ENOENT") ? `no data directory at "${directory}"` : errorMessage(error)}\n`,
    );
    return SESSIONS_EXIT_ERROR;
  }

  try {
    const config = sessionStorageConfig(directory);
    switch (invocation.kind) {
      case "inspect": {
        const store = await inspectStore(config.root, { compression: config.compression });
        if (invocation.json) io.write(`${JSON.stringify(store, null, 2)}\n`);
        else renderInspection(io, store);
        return store.journals.some((journal) => journal.kind !== undefined) ||
          store.storeErrors.length > 0
          ? SESSIONS_EXIT_ERROR
          : SESSIONS_EXIT_OK;
      }
      case "salvage": {
        const report = await salvageSession({
          root: config.root,
          sessionId: invocation.sessionId,
          compression: config.compression,
          context: CLI_CONTEXT,
          ...(invocation.to === undefined ? {} : { to: invocation.to }),
        });
        renderSalvage(io, report);
        return SESSIONS_EXIT_OK;
      }
      case "repair": {
        if (!invocation.apply) {
          const plan = await planSessionRepair({
            root: config.root,
            sessionId: invocation.sessionId,
            compression: config.compression,
          });
          renderRepairPlan(io, plan);
          return SESSIONS_EXIT_OK;
        }
        const report = await repairSession({
          root: config.root,
          sessionId: invocation.sessionId,
          compression: config.compression,
        });
        renderRepair(io, report);
        return SESSIONS_EXIT_OK;
      }
      default:
        return assertNever(invocation);
    }
  } catch (error) {
    if (error instanceof SessionsRepairError) {
      io.writeError(`sessions: ${error.message}\n`);
      return SESSIONS_EXIT_ERROR;
    }
    io.writeError(`sessions: ${errorMessage(error)}\n`);
    return SESSIONS_EXIT_ERROR;
  } finally {
    await lock.release(lock.reclaimedDeadOwner ? "preserve-unclean" : "clean");
  }
}

const VERDICT_LABEL: Record<JournalVerdict, string> = {
  served: "readable",
  "torn-tail": "torn tail",
  corrupt: "corrupt",
  unsupported: "unsupported",
  tombstoned: "tombstoned",
};

function renderInspection(io: SessionsCliIo, store: StoreInspection): void {
  io.write(`sessions inspect: ${store.root} (${store.compression})\n`);
  if (store.journals.length === 0) io.write("  no session journals\n");
  for (const journal of store.journals) renderJournal(io, journal);
  for (const error of store.storeErrors) {
    io.writeError(`sessions inspect: store-level error: ${error}\n`);
  }
  const counts = new Map<JournalVerdict, number>();
  for (const journal of store.journals) {
    counts.set(journal.verdict, (counts.get(journal.verdict) ?? 0) + 1);
  }
  const summary = [...counts.entries()]
    .map(([verdict, count]) => `${count} ${VERDICT_LABEL[verdict]}`)
    .join(", ");
  io.write(
    `sessions inspect: ${store.journals.length} ${store.journals.length === 1 ? "journal" : "journals"}${summary.length === 0 ? "" : ` (${summary})`}, ${store.storeErrors.length} store-level ${store.storeErrors.length === 1 ? "error" : "errors"}\n`,
  );
}

function renderJournal(io: SessionsCliIo, journal: JournalInspection): void {
  io.write(`  ${VERDICT_LABEL[journal.verdict]}  ${journal.sessionId}\n`);
  io.write(`    file: ${journal.file}\n`);
  io.write(
    `    records: ${journal.records}, entries: ${journal.entries}; last complete frame at byte ${journal.lastGoodOffset} of ${journal.fileSize}\n`,
  );
  if (journal.header?.conversation !== undefined) {
    io.write(`    conversation: ${journal.header.conversation}\n`);
  }
  if (journal.tornTail !== undefined) {
    io.write(
      `    torn tail: ${journal.tornTail.bytes} bytes at byte ${journal.tornTail.offset}; the store repairs it on open — "pnpm sessions repair ${journal.sessionId} --check-only"\n`,
    );
  }
  if (journal.failure !== undefined) {
    io.write(
      `    first failure: record ${journal.failure.record} at byte ${journal.failure.offset}: ${journal.failure.message}\n`,
    );
  }
}

function renderSalvage(io: SessionsCliIo, report: SalvageReport): void {
  io.write(`sessions salvage: ${report.source}\n`);
  io.write(`  new session: ${report.targetId}\n`);
  io.write(`  file: ${report.file}\n`);
  io.write(
    `  copied: ${plural(report.copiedEntries, "entry", "entries")} in ${plural(report.copiedRecords, "record")}\n`,
  );
  if (report.firstDropped === undefined) {
    io.write("  dropped: none\n");
    return;
  }
  io.write(
    `  dropped: ${plural(report.droppedRecords, "record")} from record ${report.firstDropped.record}: ${report.firstDropped.message}\n`,
  );
}

function renderRepairPlan(io: SessionsCliIo, plan: RepairPlan): void {
  io.write(`sessions repair: ${plan.file}\n`);
  io.write(`  would write the backup: ${plan.backupFile}\n`);
  io.write(
    `  would truncate: ${plan.from} -> ${plan.to} bytes (${plan.from - plan.to} bytes of torn tail; ${plural(plan.records, "complete record")} kept)\n`,
  );
  io.write("  nothing was written; pass --yes to repair.\n");
}

function renderRepair(io: SessionsCliIo, report: RepairReport): void {
  io.write(`sessions repair: ${report.file}\n`);
  io.write(`  backup: ${report.backupFile}\n`);
  io.write(`  truncated: ${report.from} -> ${report.to} bytes\n`);
  io.write(
    `  the journal now reads as a served session with ${plural(report.recordsAfter, "complete record")}.\n`,
  );
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === code
  );
}

/** A closed union must be exhausted, not silently defaulted. */
function assertNever(value: never): never {
  throw new Error(`unhandled sessions command: ${String(value)}`);
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  process.exitCode = await runSessionsCli(process.argv.slice(2));
}
