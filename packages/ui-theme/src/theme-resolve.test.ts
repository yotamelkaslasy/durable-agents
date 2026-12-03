import { describe, expect, it } from "vite-plus/test";

import {
  DA_THEME_STORAGE_KEY,
  migrateThemePreference,
  resolveThemeId,
  themeMode,
} from "./index.ts";

describe("system theme resolution", () => {
  it("paints Frappé in dark and Latte in light", () => {
    expect(resolveThemeId("system", true)).toBe("catppuccin-frappe");
    expect(resolveThemeId("system", false)).toBe("catppuccin-latte");
    expect(themeMode("system", true)).toBe("dark");
    expect(themeMode("system", false)).toBe("light");
  });

  it("lets a flavor id override the OS", () => {
    expect(resolveThemeId("catppuccin-latte", true)).toBe("catppuccin-latte");
    expect(themeMode("catppuccin-frappe", false)).toBe("dark");
  });

  it("folds a retired classic value onto system and drops unknown names", () => {
    expect(migrateThemePreference("classic")).toBe("system");
    expect(migrateThemePreference("light")).toBeNull();
    expect(migrateThemePreference(null)).toBeNull();
  });

  it("names the localStorage key the anti-flash script reads", () => {
    expect(DA_THEME_STORAGE_KEY).toBe("da-theme");
  });
});
