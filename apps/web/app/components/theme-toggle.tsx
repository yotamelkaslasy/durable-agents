import {
  IconDarkMedium,
  IconLightMedium,
  IconMonitorMedium,
  Toggle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@durable-agents/ui-primitives";
import { readThemePreference, subscribeTheme, writeThemePreference } from "../theme.ts";
import styles from "./theme-toggle.module.css";
import { useSyncExternalStore } from "react";

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribeTheme, readThemePreference, () => "system" as const);

  return (
    <div className={styles.toggleGroup} role="toolbar" aria-label="Theme">
      <ThemeMode
        pressed={theme === "catppuccin-latte"}
        label="Latte"
        tip="Latte"
        onPick={() => writeThemePreference("catppuccin-latte")}
      >
        <IconLightMedium className={styles.themeIcon} />
      </ThemeMode>
      <ThemeMode
        pressed={theme === "catppuccin-frappe"}
        label="Frappé"
        tip="Frappé"
        onPick={() => writeThemePreference("catppuccin-frappe")}
      >
        <IconDarkMedium className={styles.themeIcon} />
      </ThemeMode>
      <ThemeMode
        pressed={theme === "system"}
        label="System theme"
        tip="System"
        onPick={() => writeThemePreference("system")}
      >
        <IconMonitorMedium className={styles.themeIcon} />
      </ThemeMode>
    </div>
  );
}

function ThemeMode({
  pressed,
  label,
  tip,
  onPick,
  children,
}: {
  pressed: boolean;
  label: string;
  tip: string;
  onPick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        delay={0}
        render={
          <Toggle
            variant="outline"
            size="sm"
            pressed={pressed}
            onPressedChange={onPick}
            aria-label={label}
            className={styles.modeToggle}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}
