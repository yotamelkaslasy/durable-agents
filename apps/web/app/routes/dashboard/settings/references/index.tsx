import { SettingsProvider } from "../../../../features/settings/settings-provider.tsx";
import { ReferencesSettingsPage } from "../../../../features/settings/ui/references-settings-page.tsx";

export default function ReferencesPage() {
  return (
    <SettingsProvider>
      <ReferencesSettingsPage />
    </SettingsProvider>
  );
}
