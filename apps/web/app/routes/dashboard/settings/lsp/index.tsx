import { useMemo } from "react";

import { useClient } from "../../../../client.tsx";
import { SettingsProvider } from "../../../../features/settings/settings-provider.tsx";
import { LspSettingsPage } from "../../../../features/settings/ui/lsp-settings-page.tsx";

/**
 * `/dashboard/settings/lsp`: the one read is the settings document; the operational
 * status, warm-up, restart and logs come from the LSP wire surface. The route is the only
 * place that knows both, so the page itself stays transport-free and testable.
 */
export default function LspPage() {
  const { lspStatus, lspWarm, lspRestart, lspLog, workspaces } = useClient();
  const client = useMemo(
    () => ({ status: lspStatus, warm: lspWarm, restart: lspRestart, log: lspLog }),
    [lspStatus, lspWarm, lspRestart, lspLog],
  );
  return (
    <SettingsProvider>
      <LspSettingsPage client={client} workspaces={workspaces} />
    </SettingsProvider>
  );
}
