import { SettingsProvider } from "../../../../features/settings/settings-provider.tsx";
import { AgentLoopSettingsPage } from "../../../../features/settings/ui/agent-loop-settings-page.tsx";

export default function AgentLoopPage() {
  return (
    <SettingsProvider>
      <AgentLoopSettingsPage />
    </SettingsProvider>
  );
}
