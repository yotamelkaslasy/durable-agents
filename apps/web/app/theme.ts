import {
  DA_GLASS_STORAGE_KEY,
  DA_THEME_STORAGE_KEY,
  isDaThemeId,
  migrateThemePreference,
  type DaThemeId,
  type DaThemePreference,
} from "@durable-agents/ui-theme";

/**
 * The stored theme preferences, as a store the document shell subscribes to.
 *
 * This module never touches `document.documentElement`: React is the single writer of
 * the `<html>` theme attributes. It does read and write first-paint cookies, because
 * the palette layer only paints under `html[data-da-theme]`: without a server-readable
 * mirror the first frame would have no tokens at all (FLOUC). The root loader reads
 * the mirror and React renders the same attributes on the server and during hydration.
 */

export function readThemePreference(): DaThemePreference {
  try {
    return migrateThemePreference(localStorage.getItem(DA_THEME_STORAGE_KEY)) ?? "system";
  } catch {
    return "system";
  }
}

export function readGlassPreference(): boolean {
  try {
    return localStorage.getItem(DA_GLASS_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

/** `matchMedia` is absent under jsdom and before a browser has a window at all. */
function systemDarkQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia("(prefers-color-scheme: dark)");
}

/** The OS preference, or light wherever the browser cannot answer (including SSR). */
export function readSystemDark(): boolean {
  return systemDarkQuery()?.matches ?? false;
}

const themeListeners = new Set<() => void>();
const glassListeners = new Set<() => void>();
const systemDarkListeners = new Set<() => void>();

export function subscribeTheme(listener: () => void): () => void {
  themeListeners.add(listener);
  return () => themeListeners.delete(listener);
}

export function subscribeGlass(listener: () => void): () => void {
  glassListeners.add(listener);
  return () => glassListeners.delete(listener);
}

/**
 * One `matchMedia` listener, attached while the shell is mounted. It only notifies;
 * the resolved attributes still come from React's render.
 */
let stopWatchingSystemDark: (() => void) | null = null;

export function subscribeSystemDark(listener: () => void): () => void {
  systemDarkListeners.add(listener);
  if (stopWatchingSystemDark === null) {
    const media = systemDarkQuery();
    if (media !== null) {
      const onChange = (): void => {
        for (const notify of systemDarkListeners) notify();
      };
      media.addEventListener("change", onChange);
      stopWatchingSystemDark = () => media.removeEventListener("change", onChange);
    }
  }
  return () => {
    systemDarkListeners.delete(listener);
    if (systemDarkListeners.size === 0 && stopWatchingSystemDark !== null) {
      stopWatchingSystemDark();
      stopWatchingSystemDark = null;
    }
  };
}

/**
 * The device-pixel ratio the shell paints as `--da-dpr` on <html>, so the
 * `--da-hairline` token resolves to one physical pixel. `1` covers SSR and any
 * browser that cannot answer.
 */
export function readDevicePixelRatio(): number {
  if (typeof window === "undefined") return 1;
  const ratio = window.devicePixelRatio;
  return typeof ratio === "number" && ratio > 0 ? ratio : 1;
}

const devicePixelRatioListeners = new Set<() => void>();

/**
 * One `matchMedia` resolution listener, re-armed at the new ratio on each
 * change (monitor move or browser zoom). It only notifies; React renders the
 * resolved `--da-dpr`.
 */
let stopWatchingDevicePixelRatio: (() => void) | null = null;

function watchDevicePixelRatio(): void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
  const query = window.matchMedia(`(resolution: ${readDevicePixelRatio()}dppx)`);
  const onChange = (): void => {
    for (const notify of devicePixelRatioListeners) notify();
    query.removeEventListener("change", onChange);
    stopWatchingDevicePixelRatio = null;
    watchDevicePixelRatio();
  };
  query.addEventListener("change", onChange);
  stopWatchingDevicePixelRatio = () => query.removeEventListener("change", onChange);
}

export function subscribeDevicePixelRatio(listener: () => void): () => void {
  devicePixelRatioListeners.add(listener);
  if (stopWatchingDevicePixelRatio === null) watchDevicePixelRatio();
  return () => {
    devicePixelRatioListeners.delete(listener);
    if (devicePixelRatioListeners.size === 0 && stopWatchingDevicePixelRatio !== null) {
      stopWatchingDevicePixelRatio();
      stopWatchingDevicePixelRatio = null;
    }
  };
}

function emitTheme(): void {
  for (const listener of themeListeners) listener();
}

function emitGlass(): void {
  for (const listener of glassListeners) listener();
}

/** The resolved flavour the `<html>` attributes paint on a reload. */
export const THEME_PAINT_COOKIE_NAME = "theme_paint";

/** The glass first-paint hint; `0` turns it off. */
export const GLASS_PAINT_COOKIE_NAME = "glass_paint";

/** The same 7-day lifetime the frame's first-paint cookies use. */
const PAINT_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

/** What the document shell must know before the client can read storage. */
export interface ThemeFirstPaint {
  readonly theme: DaThemeId;
  readonly glass: boolean;
}

/** The source default, and the first-paint fallback when no cookie exists yet. */
const DEFAULT_THEME_FIRST_PAINT: ThemeFirstPaint = { theme: "catppuccin-latte", glass: true };

/** One named cookie out of a request's `Cookie` header. Server-side only. */
function cookieFromHeader(header: string | null | undefined, name: string): string | null {
  if (header === null || header === undefined) return null;
  for (const part of header.split(";")) {
    const entry = part.trim();
    const at = entry.indexOf("=");
    if (at <= 0) continue;
    if (entry.slice(0, at) === name) return entry.slice(at + 1);
  }
  return null;
}

function parseThemePaint(value: string | null | undefined): DaThemeId {
  return isDaThemeId(value) ? value : DEFAULT_THEME_FIRST_PAINT.theme;
}

/** Absent or unreadable paints the source default: glass on. */
function parseGlassPaint(value: string | null | undefined): boolean {
  return value !== "0";
}

function firstPaintFromCookieJar(jar: string): ThemeFirstPaint {
  return {
    theme: parseThemePaint(cookieFromHeader(jar, THEME_PAINT_COOKIE_NAME)),
    glass: parseGlassPaint(cookieFromHeader(jar, GLASS_PAINT_COOKIE_NAME)),
  };
}

/**
 * The root loader's server branch: the request header is the only cookie jar an SSR
 * render has. An absent or unreadable mirror paints Latte with glass, which keeps the
 * first frame styled before the client can read the stored preference.
 */
export function themeFirstPaintFromCookieHeader(
  header: string | null | undefined,
): ThemeFirstPaint {
  return firstPaintFromCookieJar(header ?? "");
}

/** The root loader's client-navigation branch: the document's own cookie jar. */
export function readThemeFirstPaint(): ThemeFirstPaint {
  try {
    if (typeof document === "undefined") return DEFAULT_THEME_FIRST_PAINT;
    return firstPaintFromCookieJar(document.cookie);
  } catch {
    return DEFAULT_THEME_FIRST_PAINT;
  }
}

/**
 * Mirror the resolved first paint as the next reload's hint. A no-op on the server and
 * where cookies are blocked; the localStorage record stays the preference's authority.
 */
export function persistThemeFirstPaint(paint: ThemeFirstPaint): void {
  try {
    if (typeof document === "undefined") return;
    document.cookie = `${THEME_PAINT_COOKIE_NAME}=${paint.theme}; path=/; max-age=${PAINT_COOKIE_MAX_AGE}`;
    document.cookie = `${GLASS_PAINT_COOKIE_NAME}=${paint.glass ? "1" : "0"}; path=/; max-age=${PAINT_COOKIE_MAX_AGE}`;
  } catch {
    // Cookies refused: the next reload falls back to the default first paint.
  }
}

/** Persist the preference and let React repaint the `<html>` attributes. */
export function writeThemePreference(preference: DaThemePreference): void {
  try {
    localStorage.setItem(DA_THEME_STORAGE_KEY, preference);
  } catch {
    // Paint this visit even when storage refuses the write.
  }
  emitTheme();
}

/** Persist the glass preference and let React repaint the `<html>` attribute. */
export function writeGlassPreference(glass: boolean): void {
  try {
    localStorage.setItem(DA_GLASS_STORAGE_KEY, glass ? "1" : "0");
  } catch {
    // Paint this visit even when storage refuses the write.
  }
  emitGlass();
}
