import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { dataDir } from "@durable-agents/host-storage";
import { errorMessage } from "@durable-agents/shared";
import {
  planReset,
  resetDataDirectory,
  resolveResetDirectory,
  type ResetPlan,
  type ResetReport,
} from "./reset.js";

export const RESET_EXIT_OK = 0;
export const RESET_EXIT_DATA_ERROR = 1;
export const RESET_EXIT_USAGE_ERROR = 2;

const HELP_HINT = 'run "pnpm reset --help" for usage.\n';

export const RESET_HELP_TEXT = `Usage: pnpm reset [--yes] [--data-dir <path>]

Hard reset of local development state: deletes the durable session store, the tool
artifact store and the backend telemetry database under the data directory. Nothing
outside that directory is touched; settings.json, skills/ and AGENTS.md are kept.

Without --yes it prints the plan and deletes nothing. The reset claims the same
single-writer lock the backend takes at open, so it refuses while a backend holds
the directory — stop \`pnpm dev\` (Ctrl-C) first.

Options:
  --yes               Delete instead of printing the plan
  --data-dir <path>   Data directory (default: $DURABLE_AGENTS_DATA_DIR or ~/.durable-agents)
  --help, -h          Show this help

What it deletes:
  sessions/           every session journal, including the workspace registry
  artifacts/          tool-result spill files
  telemetry.sqlite    recorded spans and metrics, plus its -wal/-shm sidecars

Kept: settings.json, skills/, AGENTS.md and every other file in the data directory.
Workspace directories outside it (including the Documents Default workspace) are never
touched; the next open recreates the Default workspace row over the same directory.
Browser preferences (theme, view options, composer drafts) live in the page and survive.

Examples:
  pnpm reset
  pnpm reset --yes
  pnpm reset --yes --data-dir /tmp/durable-agents-scratch

Exit codes: 0 ok, 1 data or lock error, 2 usage error.`;

export interface ResetCliIo {
  write(text: string): void;
  writeError(text: string): void;
}

const processIo: ResetCliIo = {
  write: (text) => process.stdout.write(text),
  writeError: (text) => process.stderr.write(text),
};

class ResetCliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResetCliUsageError";
  }
}

type Invocation =
  | { readonly kind: "help" }
  | {
      readonly kind: "run";
      readonly yes: boolean;
      readonly dataDirectory?: string;
    };

function parseInvocation(argv: readonly string[]): Invocation {
  // Reaching this script through `pnpm run <script> --` can deliver the separator as its
  // own leading argument (the nested runner keeps it); treat it as the separator it means.
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  const parsed = (() => {
    try {
      return parseArgs({
        args: [...args],
        allowPositionals: false,
        strict: true,
        options: {
          "data-dir": { type: "string" },
          yes: { type: "boolean" },
          help: { type: "boolean", short: "h" },
        },
      });
    } catch (error) {
      throw new ResetCliUsageError(errorMessage(error));
    }
  })();

  if (parsed.values.help === true) return { kind: "help" };

  const dataDirectory = parsed.values["data-dir"];
  if (dataDirectory !== undefined && dataDirectory.length === 0) {
    throw new ResetCliUsageError("--data-dir needs a value");
  }
  return {
    kind: "run",
    yes: parsed.values.yes === true,
    ...(dataDirectory === undefined ? {} : { dataDirectory }),
  };
}

/**
 * Run the dev reset CLI; returns the process exit code. The default CLI operates on the
 * host's resolved data directory; --data-dir exists for scratch directories and tests.
 */
export async function runResetCli(
  argv: readonly string[],
  io: ResetCliIo = processIo,
): Promise<number> {
  let invocation: Invocation;
  try {
    invocation = parseInvocation(argv);
  } catch (error) {
    if (!(error instanceof ResetCliUsageError)) throw error;
    io.writeError(`reset: ${error.message}\n`);
    io.writeError(HELP_HINT);
    return RESET_EXIT_USAGE_ERROR;
  }

  if (invocation.kind === "help") {
    io.write(`${RESET_HELP_TEXT}\n`);
    return RESET_EXIT_OK;
  }

  const requested = invocation.dataDirectory ?? dataDir();
  try {
    const directory = await resolveResetDirectory(requested);
    if (!invocation.yes) {
      renderPlan(io, await planReset(directory));
      return RESET_EXIT_OK;
    }
    // Print the resolved target before deleting, so a wrong --data-dir is visible first.
    io.write(`reset: data directory ${directory}\n`);
    renderReport(io, await resetDataDirectory(directory));
    return RESET_EXIT_OK;
  } catch (error) {
    io.writeError(`reset: ${errorMessage(error)}\n`);
    return RESET_EXIT_DATA_ERROR;
  }
}

function renderPlan(io: ResetCliIo, plan: ResetPlan): void {
  io.write(`reset: data directory ${plan.directory}\n`);
  if (plan.entries.length === 0) {
    io.write("reset: nothing to reset; no session store, artifact store or telemetry database.\n");
    return;
  }
  io.write("reset: would delete (nothing removed yet; pass --yes):\n");
  for (const entry of plan.entries) {
    io.write(`  ${entry.kind === "directory" ? `${entry.name}/` : entry.name}\n`);
  }
  io.write("reset: settings.json, skills/ and AGENTS.md stay untouched.\n");
  io.write("reset: a live backend holds the lock and refuses the reset; stop `pnpm dev` first.\n");
}

function renderReport(io: ResetCliIo, report: ResetReport): void {
  if (report.removed.length === 0) {
    io.write("reset: nothing to reset.\n");
    return;
  }
  io.write(
    `reset: deleted ${report.removed.length} ${report.removed.length === 1 ? "entry" : "entries"}:\n`,
  );
  for (const name of report.removed) io.write(`  ${name}\n`);
  io.write("reset: settings.json, skills/ and AGENTS.md stayed untouched.\n");
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  process.exitCode = await runResetCli(process.argv.slice(2));
}
