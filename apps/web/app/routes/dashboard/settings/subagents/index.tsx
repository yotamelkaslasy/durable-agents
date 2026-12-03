import { SettingsProvider } from "../../../../features/settings/settings-provider.tsx";
import { SubagentSettingsPage } from "../../../../features/settings/ui/subagent-settings-page.tsx";

export default function SubagentsPage() {
  return (
    <SettingsProvider>
      <SubagentSettingsPage />
    </SettingsProvider>
  );
}
