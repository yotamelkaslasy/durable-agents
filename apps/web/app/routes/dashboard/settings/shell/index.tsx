import { SettingsProvider } from "../../../../features/settings/settings-provider.tsx";
import { ShellSettingsPage } from "../../../../features/settings/ui/shell-settings-page.tsx";

export default function ShellPage() {
  return (
    <SettingsProvider>
      <ShellSettingsPage />
    </SettingsProvider>
  );
}
