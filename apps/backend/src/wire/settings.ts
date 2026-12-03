import {
  settingsPatchProblem,
  type SettingsPatch,
  type SettingsView,
} from "@durable-agents/contracts";
import { conversationId, readStoreUsage } from "@durable-agents/host-session";
import { permissionViewOf, readPermission } from "@durable-agents/host-tools";
import { SettingsError } from "../host-settings.js";
import type { Host } from "../host-contract.js";
import type { HostServices } from "./services.js";

/**
 * The Settings page's wire surface. The document is persisted then applied; a changed
 * default permission re-reads every open session's effective permission so the composer
 * chip follows the new default, and a session that never chose one hears the narration.
 */
export function bindSettingsWire(
  services: Pick<
    HostServices,
    | "runtime"
    | "context"
    | "hostSettings"
    | "lspStack"
    | "app"
    | "view"
    | "presentation"
    | "narratePermission"
    | "report"
    | "terminals"
  >,
): Pick<Host, "readSettings" | "updateSettings"> {
  const {
    runtime,
    context,
    hostSettings,
    lspStack,
    app,
    view,
    presentation,
    narratePermission,
    report,
    terminals,
  } = services;

  /**
   * The Settings page's one view: the live document, the host's catalog, and the
   * store-wide usage total over every session's ledger rows. The total is read per
   * open, not per frame; the page reads settings once on mount.
   */
  const settingsView = async (): Promise<SettingsView> => ({
    settings: hostSettings.current(),
    // The permission catalog comes from the same host copy the session picker uses.
    permissionPresets: permissionViewOf(undefined, hostSettings.current().general.defaultPermission)
      .presets,
    app,
    usage: await readStoreUsage(runtime, context),
    path: hostSettings.path,
  });

  return {
    readSettings: async (): Promise<SettingsView> => settingsView(),
    updateSettings: async (patch: SettingsPatch): Promise<SettingsView> => {
      const previousPermission = hostSettings.current().general.defaultPermission;
      const requestedLsp = patch.lsp;
      // Validate the section through the same normaliser the open path uses, before it is
      // persisted: a refused save leaves the document and the running backend unchanged,
      // names settings.lsp and carries the one code the gateway maps to page input.
      if (requestedLsp !== undefined) {
        const problem = settingsPatchProblem({ lsp: requestedLsp });
        if (problem !== null) {
          throw new SettingsError(problem, { code: "settings_invalid" });
        }
      }
      // A sandbox-mode write is the one settings write a live terminal fences: the
      // spawn-time mode is the PTY's process boundary for its whole life, so the write
      // and every spawn are serialized. The no-change test is evaluated *inside* the
      // fence from the live setting: a queued settings write can carry a snapshot that
      // an earlier write already replaced, and deciding it here is what keeps a spawn
      // from interleaving with the disk write.
      const requestedMode = patch.sandbox?.defaultMode;
      if (requestedMode !== undefined) {
        await terminals.applyModeChange(() => hostSettings.update(patch), {
          isNoChange: () => requestedMode === hostSettings.current().sandbox.defaultMode,
        });
      } else {
        await hostSettings.update(patch);
      }
      // The document is the one config owner; apply the accepted section to the live seam.
      // A teardown failure after the write is reported, never turned into a failed save:
      // the file already owns the new section and the next open composes it again.
      if (requestedLsp !== undefined) {
        try {
          await lspStack.reconfigure(hostSettings.current().lsp.vtsls);
        } catch (error) {
          report(error);
        }
      }
      const nextPermission = hostSettings.current().general.defaultPermission;
      if (nextPermission !== previousPermission) {
        for (const key of view.permissionKeys()) {
          try {
            const id = conversationId(key);
            const stored = await readPermission(runtime, id, context);
            await presentation.rememberPermission(id);
            presentation.refreshSession(id);
            if (stored === undefined) {
              await narratePermission(key, previousPermission, nextPermission);
            }
          } catch (error) {
            // The document is already saved; one stale presentation must not turn the
            // accepted write into a page error.
            report(error);
          }
        }
      }
      return await settingsView();
    },
  };
}
