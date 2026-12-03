import type { LspLogEntryView, LspLogView, LspStatusView } from "@durable-agents/contracts";
import type { LspServerStatus } from "@durable-agents/host-lsp";
import type { Host } from "../host-contract.js";
import type { HostServices } from "./services.js";

/**
 * The LSP Settings surface's wire binder. It copies the host's operational status and
 * bounded log ring at the seam; the navigation seam itself stays out of the wire. Warm and
 * restart are read-only with respect to files and model behavior: they start or stop the
 * one language-server process, never apply an edit.
 */
export function bindLspWire(
  services: Pick<HostServices, "lspStack">,
): Pick<Host, "lspStatus" | "lspWarm" | "lspRestart" | "lspLog"> {
  const { lspStack } = services;

  const serverView = (server: LspServerStatus): LspStatusView["server"] => ({
    command: server.command,
    state: server.state,
    workspaces: server.workspaces.map((workspace) => ({
      root: workspace.root,
      state: workspace.state,
      ...(workspace.pid === undefined ? {} : { pid: workspace.pid }),
      ...(workspace.error === undefined ? {} : { error: workspace.error }),
    })),
    ...(server.error === undefined ? {} : { error: server.error }),
  });

  const statusView = (status: LspServerStatus | null): LspStatusView => ({
    server: status === null ? null : serverView(status),
  });

  const logView = (limit?: number): LspLogView => ({
    entries: lspStack.logs(limit).map((entry): LspLogEntryView => ({
      at: entry.at,
      level: entry.level,
      message: entry.message,
    })),
  });

  return {
    lspStatus: async (): Promise<LspStatusView> => statusView(lspStack.status()),
    lspWarm: async (workspaceRoot: string): Promise<LspStatusView> => {
      const status = await lspStack.warm(workspaceRoot);
      return statusView(status);
    },
    lspRestart: async (): Promise<LspStatusView> => statusView(await lspStack.restart()),
    lspLog: async (limit?: number): Promise<LspLogView> => logView(limit),
  };
}
