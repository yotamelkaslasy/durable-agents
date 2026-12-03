import { SettingsProvider } from "../../../../features/settings/settings-provider.tsx";
import { MemorySettingsPage } from "../../../../features/settings/ui/memory-settings-page.tsx";

export default function MemoryPage() {
  return (
    <SettingsProvider>
      <MemorySettingsPage />
    </SettingsProvider>
  );
}
