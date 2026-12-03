import { SettingsProvider } from "../../../../features/settings/settings-provider.tsx";
import { GeneralSettingsPage } from "../../../../features/settings/ui/general-settings-page.tsx";

export default function GeneralPage() {
  return (
    <SettingsProvider>
      <GeneralSettingsPage />
    </SettingsProvider>
  );
}
