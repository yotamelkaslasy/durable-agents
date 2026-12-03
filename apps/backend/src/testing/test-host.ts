import { dirname, basename, join } from "node:path";
import type { SettingsPatch } from "@durable-agents/contracts";
import { openHost, type Host, type OpenHostOptions } from "../host.js";
import {
  createMockModels,
  type MockModelsOptions,
  type MockRequestObservation,
} from "./mock-models.js";

/**
 * DEV/TEST-ONLY: `openHost` with the scripted local model collection as its
 * runtime, also used by opt-in performance lanes. Every host here answers from
 * `createMockModels` and never reads a provider key.
 */
export interface TestHostOptions extends Omit<OpenHostOptions, "runtime"> {
  /**
   * The Documents directory the first-use Workspace resolves under. A test that passes
   * neither this nor `workspace` gets a sibling directory beside the data directory, so
   * no test ever writes to the account's own Documents folder.
   */
  readonly documentsDirectory?: string;
  /** Scripted reply. The mock provider calls it once per model request. */
  readonly reply?: MockModelsOptions["reply"];
  /** Wait before each reply. Interrupt tests use this. */
  readonly replyDelayMs?: number;
  /** The mock model declares reasoning. */
  readonly reasoning?: boolean;
  /** Stream the scripted reply instead of emitting it in one turn. */
  readonly tokensPerSecond?: number;
  /** Additional catalog models a settings test can switch the default to. */
  readonly extraModels?: MockModelsOptions["extraModels"];
  /** The mock model's declared context window in tokens; omitted keeps pi-ai's 128000. */
  readonly contextWindow?: MockModelsOptions["contextWindow"];
  /** TEST-ONLY observer of each actual provider request; omitted observes nothing. */
  readonly onRequest?: (observation: MockRequestObservation) => void;
  /**
   * A subagent settings patch applied after open. The environment settings do not take
   * `subagent`, so a test that needs a deeper tree seeds it here instead of in `settingsEnv`.
   */
  readonly subagent?: SettingsPatch["subagent"];
}

export async function openTestHost(options: TestHostOptions): Promise<Host> {
  const {
    reply,
    replyDelayMs,
    reasoning,
    tokensPerSecond,
    extraModels,
    contextWindow,
    onRequest,
    ...hostOptions
  } = options;
  if (hostOptions.workspace === undefined && hostOptions.documentsDirectory === undefined) {
    // A fresh store resolves its first-use Workspace under Documents; tests never touch
    // the real one. The sibling path is deterministic per data dir, so a reopen replays.
    hostOptions.documentsDirectory = join(
      dirname(hostOptions.dataDir),
      `${basename(hostOptions.dataDir)}-documents`,
    );
  }
  const runtime = createMockModels({
    ...(reply === undefined ? {} : { reply }),
    ...(replyDelayMs === undefined ? {} : { replyDelayMs }),
    ...(reasoning === true ? { reasoning: true } : {}),
    ...(tokensPerSecond === undefined ? {} : { tokensPerSecond }),
    ...(extraModels === undefined ? {} : { extraModels }),
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(onRequest === undefined ? {} : { onRequest }),
  });
  // Skill discovery reads the account's ~/.agents by default; a test must never see the
  // machine's own skills. A deterministic sibling of the data directory is the same
  // hermetic override the Documents folder above receives.
  const skillRoots = hostOptions.skillRoots ?? {
    userAgentsHome: join(dirname(hostOptions.dataDir), `${basename(hostOptions.dataDir)}-agents`),
  };
  // Behavior suites exercise the tool surface, not confinement; the production default
  // mode would need an OS runner (bwrap / sandbox-exec) that CI does not carry. Seed
  // full access unless the test names a sandbox mode itself; the B5 suites opt in with
  // a fake provider on OpenHostOptions.sandbox.
  const settingsEnv = {
    DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access",
    ...hostOptions.settingsEnv,
  };
  return openHost({ ...hostOptions, skillRoots, settingsEnv, runtime }).then(async (host) => {
    if (options.subagent !== undefined) await host.updateSettings({ subagent: options.subagent });
    return host;
  });
}

/** The first registered workspace's id, for tests whose fresh store owns one row. */
export async function firstWorkspaceId(host: Host): Promise<string> {
  const [row] = (await host.listWorkspaces()).workspaces;
  if (row === undefined) throw new Error("the host has no registered workspace");
  return row.workspaceId;
}
