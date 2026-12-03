import { useSyncExternalStore, useState } from "react";
import {
  IconDarkMedium,
  IconLightMedium,
  IconMonitorMedium,
  SegmentedControl,
  Switch,
} from "@durable-agents/ui-primitives";
import type { DaThemePreference } from "@durable-agents/ui-theme";

import {
  readGlassPreference,
  readThemePreference,
  subscribeGlass,
  subscribeTheme,
  writeGlassPreference,
  writeThemePreference,
} from "../../../theme.ts";
import { SettingsPageHeader } from "./settings-page-header.tsx";
import { SettingsRow } from "./settings-row.tsx";
import { SettingsSave } from "./settings-save.tsx";
import page from "./settings-page.module.css";

const THEME_OPTIONS = [
  { value: "catppuccin-latte", label: "Latte", icon: <IconLightMedium /> },
  { value: "catppuccin-frappe", label: "Frappé", icon: <IconDarkMedium /> },
  { value: "system", label: "System", icon: <IconMonitorMedium /> },
] as const;

/**
 * Appearance: the browser's theme and window finish, staged until Save.
 *
 * The two preferences are browser-local, so Save is the only writer; leaving
 * through the header's back link writes nothing and therefore discards the
 * draft. A null draft follows the theme store, which keeps the page correct
 * after hydration without copying the stored value into state during render.
 */
export function AppearanceSettingsPage() {
  const savedTheme = useSyncExternalStore(
    subscribeTheme,
    readThemePreference,
    () => "system" as const,
  );
  const savedGlass = useSyncExternalStore(subscribeGlass, readGlassPreference, () => true);
  const [themeDraft, setThemeDraft] = useState<DaThemePreference | null>(null);
  const [glassDraft, setGlassDraft] = useState<boolean | null>(null);

  const theme = themeDraft ?? savedTheme;
  const glass = glassDraft ?? savedGlass;

  function onSave() {
    writeThemePreference(theme);
    writeGlassPreference(glass);
    setThemeDraft(null);
    setGlassDraft(null);
  }

  return (
    <div className={page.page}>
      <SettingsPageHeader
        title="Appearance"
        description="Choose the app's palette and window finish."
      />
      <div className={page.form}>
        <div className={page.rows}>
          <SettingsRow
            label="Theme"
            description="Frappé paints dark and Latte paints light; System follows your OS."
          >
            <SegmentedControl
              aria-label="Theme"
              options={THEME_OPTIONS}
              value={theme}
              onValueChange={(value: DaThemePreference) => setThemeDraft(value)}
            />
          </SettingsRow>
          <SettingsRow
            label="Glass"
            description="Frosts menus, dialogs and the composer. Systems that ask for reduced transparency always render opaque."
          >
            <Switch checked={glass} onCheckedChange={setGlassDraft} aria-label="Glass effects" />
          </SettingsRow>
        </div>
        <SettingsSave onSave={onSave} />
      </div>
    </div>
  );
}
