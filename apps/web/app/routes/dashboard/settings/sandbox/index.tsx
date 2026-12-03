import { SettingsProvider } from "../../../../features/settings/settings-provider.tsx";
import { SandboxSettingsPage } from "../../../../features/settings/ui/sandbox-settings-page.tsx";

export default function SandboxPage() {
  return (
    <SettingsProvider>
      <SandboxSettingsPage />
    </SettingsProvider>
  );
}
