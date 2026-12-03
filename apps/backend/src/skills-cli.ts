import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { dataDir } from "@durable-agents/host-storage";
import {
  SKILL_ARCHIVE_AFTER_DAYS,
  SKILL_STALE_AFTER_DAYS,
  readSkillLibrary,
  restoreArchivedSkill,
  runSkillCurator,
  setSkillUsageFlag,
  usageRows,
  type SkillCuratorReport,
  type SkillUsageEntry,
} from "@durable-agents/host-skills";
import { errorMessage } from "@durable-agents/shared";

export const SKILLS_EXIT_OK = 0;
export const SKILLS_EXIT_ERROR = 1;
export const SKILLS_EXIT_USAGE = 2;

const HELP_HINT = 'run "pnpm skills --help" for usage.\n';

export const SKILLS_HELP_TEXT = `Usage: pnpm skills <command> [options]

Inspect and maintain the skill library: the usage sidecar the deterministic curator
keeps under <data-dir>/skills, and the states it derives from it. Nothing here calls a
model and nothing is deleted: a host-owned skill unused for ${SKILL_ARCHIVE_AFTER_DAYS} days is
moved to <data-dir>/skills/.archive/<name>, and restore moves it back.

Commands:
  help
      Show this help.
  list [--json] [--data-dir <path>]
      Print every recorded skill with its state, use count, last use and flags.
  curator [--dry-run] [--data-dir <path>]
      Run one deterministic pass: active -> stale after ${SKILL_STALE_AFTER_DAYS} days unused,
      stale -> archived after ${SKILL_ARCHIVE_AFTER_DAYS}. Pinned skills never move. A skill in
      the user or project root only changes state in the sidecar; only a skill in
      <data-dir>/skills moves into .archive. --dry-run reports and writes nothing.
  restore <name> [--data-dir <path>]
      Move an archived host-owned skill back and mark it active with a fresh use time.
  pin <name> | unpin <name> | lock <name> | unlock <name> [--data-dir <path>]
      Set the curator flags. A pinned skill skips every transition; a locked skill
      refuses patch and delete from the model's skill_manage tool.

Options:
  --data-dir <path>   Data directory (default: $DURABLE_AGENTS_DATA_DIR or ~/.durable-agents)
  --json              list: machine-readable output
  --dry-run           curator: report without writing
  --help, -h          Show this help

Exit codes: 0 ok, 1 error, 2 usage error.

Examples:
  pnpm skills list
  pnpm skills curator --dry-run
  pnpm skills curator
  pnpm skills pin release-notes
  pnpm skills restore release-notes`;

export interface SkillsCliIo {
  write(text: string): void;
  writeError(text: string): void;
}

const processIo: SkillsCliIo = {
  write: (text) => process.stdout.write(text),
  writeError: (text) => process.stderr.write(text),
};

class SkillsCliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillsCliUsageError";
  }
}

type Invocation =
  | { readonly kind: "help" }
  | { readonly kind: "list"; readonly json: boolean; readonly dataDirectory?: string }
  | { readonly kind: "curator"; readonly dryRun: boolean; readonly dataDirectory?: string }
  | { readonly kind: "restore"; readonly name: string; readonly dataDirectory?: string }
  | {
      readonly kind: "flag";
      readonly flag: "pinned" | "locked";
      readonly value: boolean;
      readonly name: string;
      readonly dataDirectory?: string;
    };

function parseInvocation(argv: readonly string[]): Invocation {
  // Reaching this script through `pnpm run <script> --` delivers the separator as its
  // own leading argument; every leading separator is the same separator.
  const args = [...argv];
  while (args[0] === "--") args.shift();
  const [verb, ...rest] = args;
  if (verb === undefined || verb === "help" || verb === "--help" || verb === "-h") {
    return { kind: "help" };
  }
  switch (verb) {
    case "list":
      return parseList(rest);
    case "curator":
      return parseCurator(rest);
    case "restore":
      return parseRestore(rest);
    case "pin":
      return parseFlag("pinned", true, "pin", rest);
    case "unpin":
      return parseFlag("pinned", false, "unpin", rest);
    case "lock":
      return parseFlag("locked", true, "lock", rest);
    case "unlock":
      return parseFlag("locked", false, "unlock", rest);
    default:
      throw new SkillsCliUsageError(`unknown command "${verb}"`);
  }
}

function usageOnThrow<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    throw new SkillsCliUsageError(errorMessage(error));
  }
}

function directoryValue(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (value.length === 0) throw new SkillsCliUsageError("--data-dir needs a value");
  return value;
}

function parseList(args: readonly string[]): Invocation {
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
    throw new SkillsCliUsageError(`list takes no arguments; got "${parsed.positionals.join(" ")}"`);
  }
  const dataDirectory = directoryValue(parsed.values["data-dir"]);
  return {
    kind: "list",
    json: parsed.values.json === true,
    ...(dataDirectory === undefined ? {} : { dataDirectory }),
  };
}

function parseCurator(args: readonly string[]): Invocation {
  const parsed = usageOnThrow(() =>
    parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        "data-dir": { type: "string" },
        "dry-run": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }),
  );
  if (parsed.values.help === true) return { kind: "help" };
  if (parsed.positionals.length > 0) {
    throw new SkillsCliUsageError(
      `curator takes no arguments; got "${parsed.positionals.join(" ")}"`,
    );
  }
  const dataDirectory = directoryValue(parsed.values["data-dir"]);
  return {
    kind: "curator",
    dryRun: parsed.values["dry-run"] === true,
    ...(dataDirectory === undefined ? {} : { dataDirectory }),
  };
}

function parseRestore(args: readonly string[]): Invocation {
  const parsed = usageOnThrow(() =>
    parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        "data-dir": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    }),
  );
  if (parsed.values.help === true) return { kind: "help" };
  const [name, ...extra] = parsed.positionals;
  if (name === undefined || name.length === 0) {
    throw new SkillsCliUsageError("restore needs one skill name");
  }
  if (extra.length > 0) {
    throw new SkillsCliUsageError(`restore takes one skill name; got "${extra.join(" ")}"`);
  }
  const dataDirectory = directoryValue(parsed.values["data-dir"]);
  return {
    kind: "restore",
    name,
    ...(dataDirectory === undefined ? {} : { dataDirectory }),
  };
}

function parseFlag(
  flag: "pinned" | "locked",
  value: boolean,
  verb: string,
  args: readonly string[],
): Invocation {
  const parsed = usageOnThrow(() =>
    parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        "data-dir": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    }),
  );
  if (parsed.values.help === true) return { kind: "help" };
  const [name, ...extra] = parsed.positionals;
  if (name === undefined || name.length === 0) {
    throw new SkillsCliUsageError(`${verb} needs one skill name`);
  }
  if (extra.length > 0) {
    throw new SkillsCliUsageError(`${verb} takes one skill name; got "${extra.join(" ")}"`);
  }
  const dataDirectory = directoryValue(parsed.values["data-dir"]);
  return {
    kind: "flag",
    flag,
    value,
    name,
    ...(dataDirectory === undefined ? {} : { dataDirectory }),
  };
}

function stateLine(name: string, entry: SkillUsageEntry): string {
  const flags = [entry.pinned ? "pinned" : "", entry.locked ? "locked" : ""].filter(
    (flag) => flag.length > 0,
  );
  const lastUsed = entry.lastUsedAt ?? "never";
  return (
    `  ${entry.state.padEnd(8)} ${name}` +
    `  uses=${entry.useCount}  last=${lastUsed}` +
    (flags.length === 0 ? "" : "  [" + flags.join(", ") + "]")
  );
}

function renderCurator(io: SkillsCliIo, report: SkillCuratorReport): void {
  io.write(`skills curator${report.dryRun ? " (dry run)" : ""}: ${report.root} at ${report.at}\n`);
  for (const entry of report.entries) {
    if (entry.previous === entry.state && entry.note === undefined) continue;
    const transition =
      entry.previous === entry.state ? `  ${entry.state}` : `  ${entry.previous} -> ${entry.state}`;
    const moved = entry.moved ? " (moved to .archive)" : "";
    io.write(
      `  ${entry.name}${transition}${moved}${entry.note === undefined ? "" : `  ${entry.note}`}\n`,
    );
  }
  io.write(
    `skills curator: ${report.entries.length} ${report.entries.length === 1 ? "skill" : "skills"}, ` +
      `${report.stale} stale, ${report.archived} archived${report.dryRun ? "; nothing was written" : ""}\n`,
  );
}

export async function runSkillsCli(
  argv: readonly string[],
  io: SkillsCliIo = processIo,
): Promise<number> {
  let invocation: Invocation;
  try {
    invocation = parseInvocation(argv);
  } catch (error) {
    if (!(error instanceof SkillsCliUsageError)) throw error;
    io.writeError(`skills: ${error.message}\n`);
    io.writeError(HELP_HINT);
    return SKILLS_EXIT_USAGE;
  }
  if (invocation.kind === "help") {
    io.write(`${SKILLS_HELP_TEXT}\n`);
    return SKILLS_EXIT_OK;
  }
  const directory = resolve(invocation.dataDirectory ?? dataDir());
  const policy = { dataDir: directory };
  try {
    switch (invocation.kind) {
      case "list": {
        const library = await readSkillLibrary(policy);
        const rows = usageRows(library.document);
        if (invocation.json) {
          io.write(`${JSON.stringify({ root: library.root, ...library.document }, null, 2)}\n`);
          return SKILLS_EXIT_OK;
        }
        io.write(`skills list: ${library.root}\n`);
        if (rows.length === 0) {
          io.write(
            '  no recorded skills; run "pnpm skills curator" after the host has loaded one\n',
          );
          return SKILLS_EXIT_OK;
        }
        for (const row of rows) io.write(`${stateLine(row.name, row)}\n`);
        return SKILLS_EXIT_OK;
      }
      case "curator": {
        const report = await runSkillCurator({
          policy,
          ...(invocation.dryRun ? { dryRun: true } : {}),
          onWarning: (message) => {
            io.writeError(`skills: ${message}\n`);
          },
        });
        renderCurator(io, report);
        return SKILLS_EXIT_OK;
      }
      case "restore": {
        const report = await restoreArchivedSkill(policy, invocation.name);
        io.write(
          `skills restore: ${report.name} -> ${report.path}${report.moved ? "" : " (sidecar only)"}\n`,
        );
        return SKILLS_EXIT_OK;
      }
      case "flag": {
        const report = await setSkillUsageFlag(
          policy,
          invocation.name,
          invocation.flag,
          invocation.value,
        );
        io.write(
          `skills ${invocation.flag === "pinned" ? "pin" : "lock"}: ${report.name} ` +
            `${report.entry[invocation.flag] ? "on" : "off"}\n`,
        );
        return SKILLS_EXIT_OK;
      }
      default:
        return assertNever(invocation);
    }
  } catch (error) {
    io.writeError(`skills: ${errorMessage(error)}\n`);
    return SKILLS_EXIT_ERROR;
  }
}

/** A closed union must be exhausted, not silently defaulted. */
function assertNever(value: never): never {
  throw new Error(`unhandled skills command: ${String(value)}`);
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  process.exitCode = await runSkillsCli(process.argv.slice(2));
}
