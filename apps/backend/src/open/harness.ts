import type { Context } from "@earendil-works/chord/context";
import { Harness, type createRegistry } from "@earendil-works/pi-durable";
import type { Models } from "@earendil-works/pi-ai";
import type { SandboxMode } from "@durable-agents/contracts";
import type { SandboxProvider } from "@durable-agents/host-sandbox";
import type { SessionJournalStorage } from "@durable-agents/host-storage";
import { confinedEnv } from "@durable-agents/host-workspace";
import type { BackendTelemetry } from "../telemetry.js";
import { settingsHarnessOptions, type HostSettingsStore } from "../host-settings.js";
import type { CreationQueue } from "./creation-queue.js";

export interface HarnessOpenDeps {
  readonly storage: SessionJournalStorage;
  readonly models: Models;
  readonly registry: ReturnType<typeof createRegistry>;
  readonly telemetry: BackendTelemetry;
  readonly hostSettings: HostSettingsStore;
  readonly dataDirReal: string;
  readonly sandboxProvider: SandboxProvider;
  readonly sandboxDefaultMode: () => SandboxMode;
  /** Paths the confined environment created outside the workspace; removed at close. */
  readonly tempPaths: Set<string>;
  readonly creations: CreationQueue;
  /** The creation fallback, read at each ownerless top-level creation. */
  readonly defaultCwd: () => string;
  readonly context: Context;
  readonly report: (error: unknown) => void;
}

/**
 * Opens the one pi-durable harness: the model collection, the installed registry,
 * the settings reader Pi re-reads at each use, the confinement decorator, and the
 * conversation-creation hook that binds every new conversation to its session facts.
 * The caller owns the storage and the data-directory lock; this function only opens.
 */
export function openHarness(
  deps: HarnessOpenDeps,
): Promise<Awaited<ReturnType<typeof Harness.open>>> {
  const {
    storage,
    models,
    registry,
    telemetry,
    hostSettings,
    dataDirReal,
    sandboxProvider,
    sandboxDefaultMode,
    tempPaths,
    creations,
    defaultCwd,
    context,
    report,
  } = deps;
  return Harness.open(
    storage,
    {
      models,
      registry,
      identity: { attribution: null },
      telemetry: telemetry.context,
      // Pi reads this at each use: a Settings save reaches the next step/run, and the
      // compaction policy is scaled from each catalog model's window.
      settings: () => settingsHarnessOptions(hostSettings, models),
      // The confinement decorator refuses every path
      // that resolves or canonicalizes outside the conversation's own root. An
      // unbound conversation is rooted at the process directory. The host's own
      // data directory is refused even when that root contains it, and every path
      // the environment creates outside the workspace is recorded for shutdown.
      env: (target) =>
        confinedEnv(target.cwd ?? process.cwd(), {
          deny: [dataDirReal],
          onTempPath: (path) => tempPaths.add(path),
          // The environment's standing policy is the deployment default; a per-call
          // escalation is applied by the shell wrapper's scoped view.
          sandbox: {
            provider: sandboxProvider,
            policy: {
              mode: sandboxDefaultMode(),
              workspaceRoot: target.cwd ?? process.cwd(),
              additionalWritableRoots: hostSettings.current().sandbox.additionalWritableRoots,
            },
          },
        }),
      // Every conversation is a session. A task-owned conversation is a subagent
      // session under its owner; a fork registers its parent, which storage keeps
      // top-level with the inherited cwd; an ownerless, parentless conversation is a
      // top-level session created into the queued workspace.
      conversationCreated: (_tx, record) => {
        if (record.owner !== undefined) {
          storage.registerConversation(record.id, {
            origin: "subagent",
            parentConversationId: String(record.owner.conversationId),
          });
          return;
        }
        if (record.parent !== undefined) {
          storage.registerConversation(record.id, {
            parentConversationId: String(record.parent.conversationId),
          });
          return;
        }
        const pending = creations.take();
        storage.registerConversation(record.id, { cwd: pending?.cwd ?? defaultCwd() });
        if (pending !== undefined) pending.consumed = true;
      },
      // The host's one failure channel takes the error; the report's `kind` is Pi's
      // classification of it, which no host consumer reads.
      onReport: (failure) => report(failure.error),
    },
    context,
  );
}
