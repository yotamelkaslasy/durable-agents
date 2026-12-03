import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_INSTRUCTIONS_CONFIG } from "./config.js";
import type {
  AgentInstructionsConfig,
  InstructionLoadInput,
  InstructionMessage,
  UserGlobalRoot,
  VisibleInstructionEntry,
} from "./types.js";

/** Test-only helpers: temp fixture trees, config/input builders, and durable-entry encoders. */

/** Create one temp directory and register it for cleanup. */
export async function tempDir(dirs: string[], prefix = "da-agent-instructions-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** Remove every registered temp directory. */
export async function cleanupDirs(dirs: readonly string[]): Promise<void> {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
}

/** Write a fixture tree: relative path to exact content, creating parent directories. */
export async function writeFiles(
  root: string,
  files: Readonly<Record<string, string>>,
): Promise<void> {
  for (const [relativePath, content] of Object.entries(files)) {
    const path = join(root, relativePath);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
}

/** A complete instruction configuration, optionally overriding defaults. */
export function testConfig(
  overrides: Partial<AgentInstructionsConfig> = {},
): AgentInstructionsConfig {
  return { ...DEFAULT_INSTRUCTIONS_CONFIG, ...overrides };
}

/** One user-global root definition. */
export function userGlobalRoot(directory: string, displayPath: string): UserGlobalRoot {
  return { directory, displayPath };
}

/** Build a complete load input for one fixture. */
export function instructionInput(options: {
  readonly cwd: string;
  readonly workspaceRoot?: string;
  readonly userGlobalRoots?: readonly UserGlobalRoot[];
  readonly config?: AgentInstructionsConfig;
  readonly signal?: AbortSignal;
}): InstructionLoadInput {
  return {
    cwd: options.cwd,
    workspaceRoot: options.workspaceRoot ?? options.cwd,
    config: options.config ?? testConfig(),
    userGlobalRoots: options.userGlobalRoots ?? [],
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  };
}

/** Encode one composed message as a durable \`da.context\` entry for visible-state tests. */
export function durableEntry(message: InstructionMessage, timestamp = 1): VisibleInstructionEntry {
  return {
    kind: "da.context",
    data: {
      source: "agent-instructions",
      producer: "workspace",
      form: "instructions",
      ...(message.source.baseline === undefined ? {} : { baseline: message.source.baseline }),
      ...(message.source.baselineIdentity === undefined
        ? {}
        : { baselineIdentity: message.source.baselineIdentity }),
      changes: message.source.changes,
      timestamp,
    },
  };
}

/** Encode a sequence of composed messages in order. */
export function durableEntries(messages: readonly InstructionMessage[]): VisibleInstructionEntry[] {
  return messages.map((message, index) => durableEntry(message, index + 1));
}

/** One fixture tree: a workspace (with a \`.git\` marker) plus optional user-global roots. */
export interface WorkspaceFixtureOptions {
  readonly project: Readonly<Record<string, string>>;
  readonly dataGlobal?: string;
  readonly agentsGlobal?: string;
  readonly cwd?: string;
  readonly config?: AgentInstructionsConfig;
  readonly dataLabel?: string;
  readonly agentsLabel?: string;
}

/** Create a workspace fixture and return its complete load input. */
export async function workspaceFixture(
  dirs: string[],
  options: WorkspaceFixtureOptions,
): Promise<InstructionLoadInput> {
  const workspace = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(workspace, options.project);
  const roots: UserGlobalRoot[] = [];
  if (options.dataGlobal !== undefined) {
    const dataRoot = await tempDir(dirs);
    await writeFiles(dataRoot, { "AGENTS.md": options.dataGlobal });
    roots.push(userGlobalRoot(dataRoot, options.dataLabel ?? "~/.durable-agents"));
  }
  if (options.agentsGlobal !== undefined) {
    const agentsRoot = await tempDir(dirs);
    await writeFiles(agentsRoot, { "AGENTS.md": options.agentsGlobal });
    roots.push(userGlobalRoot(agentsRoot, options.agentsLabel ?? "~/.agents"));
  }
  return instructionInput({
    cwd: options.cwd === undefined ? workspace : join(workspace, options.cwd),
    workspaceRoot: workspace,
    userGlobalRoots: roots,
    ...(options.config === undefined ? {} : { config: options.config }),
  });
}
