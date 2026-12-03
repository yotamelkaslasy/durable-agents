export const DA_STATIC_TOKEN_PREFIX = "--da-static-";

/** The only tokens a feature may read. */
export const DA_TOKEN_PREFIX = "--da-";

export const DA_DARK_THEME_ATTRIBUTE = "data-da-dark-theme";

/** The generated sheet and the document shell name the same attribute. */
export const DA_THEME_ATTRIBUTE = "data-da-theme";

export const DA_THEME_STORAGE_KEY = "da-theme";

export const DA_THEME_MODES = {
  "catppuccin-frappe": "dark",
  "catppuccin-latte": "light",
} as const;

export type DaThemeId = keyof typeof DA_THEME_MODES;

export const DA_THEME_IDS = Object.keys(DA_THEME_MODES) as readonly DaThemeId[];

export type DaThemePreference = "system" | DaThemeId;

/**
 * A stored name this product never wrote, folded so an unknown-looking value
 * cannot resolve to no palette. Unknown values return null, which readers treat
 * as `system`.
 */
export const LEGACY_THEME_PREFERENCES: Record<string, DaThemePreference> = { classic: "system" };

export function isDaThemeId(value: string | null | undefined): value is DaThemeId {
  return value != null && Object.hasOwn(DA_THEME_MODES, value);
}

export function migrateThemePreference(value: string | null | undefined): DaThemePreference | null {
  if (value == null) return null;
  const folded: string = LEGACY_THEME_PREFERENCES[value] ?? value;
  if (isDaThemeId(folded)) return folded;
  return folded === "system" ? "system" : null;
}

export function themeMode(
  preference: DaThemePreference,
  systemPrefersDark: boolean,
): "light" | "dark" {
  if (isDaThemeId(preference)) return DA_THEME_MODES[preference];
  return systemPrefersDark ? "dark" : "light";
}

/** Every preference paints a flavor. `system` is Frappé in dark and Latte in light. */
export function resolveThemeId(
  preference: DaThemePreference,
  systemPrefersDark: boolean,
): DaThemeId {
  if (isDaThemeId(preference)) return preference;
  return systemPrefersDark ? "catppuccin-frappe" : "catppuccin-latte";
}

export const DA_GLASS_ATTRIBUTE = "data-da-glass";

/** Absent or any value other than `0` paints glass. The preference store reads the same key. */
export const DA_GLASS_STORAGE_KEY = "da-glass";

export const LITERAL_COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\((?!\s*from\b)/;

export interface ThemeAttributeHost {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

export function applyThemeAttribute(element: ThemeAttributeHost, mode: "light" | "dark"): void {
  if (mode === "dark") element.setAttribute(DA_DARK_THEME_ATTRIBUTE, "");
  else element.removeAttribute(DA_DARK_THEME_ATTRIBUTE);
}

export interface ThemeSelection {
  mode: "light" | "dark";
  theme?: DaThemeId | null;
}

export function applyThemeAttributes(element: ThemeAttributeHost, selection: ThemeSelection): void {
  applyThemeAttribute(element, selection.mode);
  if (selection.theme) element.setAttribute(DA_THEME_ATTRIBUTE, selection.theme);
  else element.removeAttribute(DA_THEME_ATTRIBUTE);
}

/** Source default is on. `false` removes the attribute so the layer stays inert. */
export function applyGlassAttribute(element: ThemeAttributeHost, glass: boolean): void {
  if (glass) element.setAttribute(DA_GLASS_ATTRIBUTE, "");
  else element.removeAttribute(DA_GLASS_ATTRIBUTE);
}
