import { SettingsProvider } from "../../../../features/settings/settings-provider.tsx";
import { ContextSettingsPage } from "../../../../features/settings/ui/context-settings-page.tsx";

export default function ContextPage() {
  return (
    <SettingsProvider>
      <ContextSettingsPage />
    </SettingsProvider>
  );
}
