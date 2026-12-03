import { SettingsProvider } from "../../../../features/settings/settings-provider.tsx";
import { TerminalJobsSettingsPage } from "../../../../features/settings/ui/terminal-jobs-settings-page.tsx";

export default function TerminalJobsPage() {
  return (
    <SettingsProvider>
      <TerminalJobsSettingsPage />
    </SettingsProvider>
  );
}
