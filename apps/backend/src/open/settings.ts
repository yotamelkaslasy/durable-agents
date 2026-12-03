import { resolve } from "node:path";
import type { AppInfo, SandboxMode } from "@durable-agents/contracts";
import { sweepArtifactStore } from "@durable-agents/host-tools";
import { createLocalSandboxProvider, type SandboxProvider } from "@durable-agents/host-sandbox";
import { readAppInfo } from "../app-info.js";
import type { OpenHostOptions } from "../host-contract.js";
import { openHostSettings, type HostSettingsStore } from "../host-settings.js";

/** Artifacts live under the data directory, never inside a session workspace. */
export const ARTIFACT_DIR_NAME = "artifacts";

/** The configuration facts one open reads once, before any provider or the harness. */
export interface HostConfiguration {
  readonly hostSettings: HostSettingsStore;
  readonly sandboxProvider: SandboxProvider;
  readonly sandboxDefaultMode: () => SandboxMode;
  readonly app: AppInfo;
}

export interface HostConfigurationDeps {
  readonly options: OpenHostOptions;
  readonly dataDirReal: string;
  readonly report: (error: unknown) => void;
}

/**
 * Opens the settings document and the release facts, constructs the one sandbox
 * provider, records the confinement verdict once, and sweeps expired artifacts. A
 * malformed settings document or an unknown default model fails here, naming the
 * file and field; a missing OS runner only warns, because confined commands fail
 * closed at their own call.
 */
export async function openHostConfiguration(
  deps: HostConfigurationDeps,
): Promise<HostConfiguration> {
  const { options, dataDirReal, report } = deps;
  const hostSettings = await openHostSettings({
    dataDir: dataDirReal,
    env: options.settingsEnv ?? {},
    fallbackModelId: options.runtime.modelId,
    isKnownModel: (modelId) =>
      options.runtime.models.getModel(options.runtime.providerId, modelId) !== undefined,
    onModelMigrated: (from, to) =>
      console.warn(
        `[durable-agents] settings default model "${from}" is not in this catalog; using "${to}"`,
      ),
    onLspMigrated: (notice) =>
      console.warn(
        `[durable-agents] settings ${notice.field} entry "${notice.honouredId}" was migrated to settings.lsp.vtsls; the legacy map is dropped on the next save`,
      ),
  });
  // The one sandbox provider per host process. Confined command execution goes through
  // the local OS-runner chain; the provider fails closed (never runs a command
  // unconfined) when its runner is unusable. Tests inject a fake through the option.
  const sandboxProvider: SandboxProvider = options.sandbox ?? createLocalSandboxProvider();
  const sandboxDefaultMode = (): SandboxMode => hostSettings.current().sandbox.defaultMode;
  // Record the chain verdict once for the operator: a host whose standing mode confines
  // but whose runner cannot start will refuse every command until the mode is changed or
  // a command escalates; the report names that before the first failure. A full-access
  // default needs no runner, so the probe is skipped.
  if (sandboxDefaultMode() !== "danger-full-access") {
    const probe = sandboxProvider.probe();
    if (!probe.usable) {
      report(
        new Error(
          `[durable-agents] shell confinement is unavailable on this host: ${probe.reason}. Confined commands fail closed (SANDBOX_UNAVAILABLE).`,
        ),
      );
    }
  }
  // Release facts are read once per open; a failure degrades to unknown/null.
  const app = await readAppInfo(options.settingsEnv ?? {});
  await sweepArtifactStore({
    root: resolve(options.dataDir, ARTIFACT_DIR_NAME),
    retentionDays: hostSettings.current().retention.artifactDays,
    onError: report,
  });
  return { hostSettings, sandboxProvider, sandboxDefaultMode, app };
}
