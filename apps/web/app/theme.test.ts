import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  GLASS_PAINT_COOKIE_NAME,
  persistThemeFirstPaint,
  readDevicePixelRatio,
  readGlassPreference,
  readSystemDark,
  readThemeFirstPaint,
  readThemePreference,
  subscribeDevicePixelRatio,
  subscribeGlass,
  subscribeSystemDark,
  subscribeTheme,
  THEME_PAINT_COOKIE_NAME,
  themeFirstPaintFromCookieHeader,
  writeGlassPreference,
  writeThemePreference,
} from "./theme.ts";

afterEach(() => {
  localStorage.clear();
  document.cookie = `${THEME_PAINT_COOKIE_NAME}=; path=/; max-age=0`;
  document.cookie = `${GLASS_PAINT_COOKIE_NAME}=; path=/; max-age=0`;
  document.documentElement.removeAttribute("data-da-theme");
  document.documentElement.removeAttribute("data-da-dark-theme");
  document.documentElement.removeAttribute("data-da-glass");
  document.documentElement.style.colorScheme = "";
  vi.unstubAllGlobals();
});

describe("the theme store", () => {
  it("persists preferences without mutating the document", () => {
    writeThemePreference("catppuccin-frappe");
    writeGlassPreference(false);

    expect(localStorage.getItem("da-theme")).toBe("catppuccin-frappe");
    expect(localStorage.getItem("da-glass")).toBe("0");
    expect(document.documentElement.getAttribute("data-da-theme")).toBeNull();
    expect(document.documentElement.getAttribute("data-da-dark-theme")).toBeNull();
    expect(document.documentElement.getAttribute("data-da-glass")).toBeNull();
    expect(document.documentElement.style.colorScheme).toBe("");
  });

  it("notifies its subscribers on a write and stops when they unsubscribe", () => {
    const theme = vi.fn();
    const glass = vi.fn();
    const unsubscribeTheme = subscribeTheme(theme);
    const unsubscribeGlass = subscribeGlass(glass);

    writeThemePreference("catppuccin-latte");
    writeGlassPreference(false);
    expect(theme).toHaveBeenCalledTimes(1);
    expect(glass).toHaveBeenCalledTimes(1);

    unsubscribeTheme();
    unsubscribeGlass();
    writeThemePreference("system");
    writeGlassPreference(true);
    expect(theme).toHaveBeenCalledTimes(1);
    expect(glass).toHaveBeenCalledTimes(1);
  });

  it("follows the OS preference through matchMedia without mutating the document", () => {
    const listeners = new Set<() => void>();
    const media = {
      matches: true,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    } as unknown as MediaQueryList;
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => media),
    );

    const onChange = vi.fn();
    const unsubscribe = subscribeSystemDark(onChange);

    expect(readSystemDark()).toBe(true);
    for (const notify of listeners) notify();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(document.documentElement.getAttribute("data-da-dark-theme")).toBeNull();

    unsubscribe();
    expect(listeners.size).toBe(0);
  });

  it("reads the device-pixel ratio and follows it through one re-armed matchMedia listener", () => {
    const listeners = new Set<() => void>();
    let removed = 0;
    const media = {
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => {
        listeners.delete(listener);
        removed += 1;
      },
    } as unknown as MediaQueryList;
    const matchMedia = vi.fn(() => media);
    vi.stubGlobal("matchMedia", matchMedia);
    vi.stubGlobal("devicePixelRatio", 2);

    expect(readDevicePixelRatio()).toBe(2);

    const onChange = vi.fn();
    const unsubscribe = subscribeDevicePixelRatio(onChange);
    expect(matchMedia).toHaveBeenCalledWith("(resolution: 2dppx)");

    for (const notify of [...listeners]) notify();
    expect(onChange).toHaveBeenCalledTimes(1);
    // Re-armed at the new ratio: the old listener is dropped and a new one added.
    expect(removed).toBe(1);
    expect(matchMedia).toHaveBeenCalledTimes(2);

    unsubscribe();
    expect(listeners.size).toBe(0);
  });

  it("reads the stored values, folding the legacy preference and defaulting to system", () => {
    expect(readThemePreference()).toBe("system");
    expect(readGlassPreference()).toBe(true);

    localStorage.setItem("da-theme", "classic");
    expect(readThemePreference()).toBe("system");
    localStorage.setItem("da-theme", "catppuccin-latte");
    expect(readThemePreference()).toBe("catppuccin-latte");
    localStorage.setItem("da-glass", "0");
    expect(readGlassPreference()).toBe(false);
  });
});

describe("the first-paint mirror", () => {
  it("reads the request cookie header, defaulting to Latte with glass on", () => {
    expect(themeFirstPaintFromCookieHeader(null)).toEqual({
      theme: "catppuccin-latte",
      glass: true,
    });
    expect(
      themeFirstPaintFromCookieHeader(
        `${THEME_PAINT_COOKIE_NAME}=catppuccin-frappe; ${GLASS_PAINT_COOKIE_NAME}=0`,
      ),
    ).toEqual({ theme: "catppuccin-frappe", glass: false });
    expect(themeFirstPaintFromCookieHeader(`${THEME_PAINT_COOKIE_NAME}=not-a-flavour`)).toEqual({
      theme: "catppuccin-latte",
      glass: true,
    });
  });

  it("mirrors the resolved paint into the jar the loader reads", () => {
    persistThemeFirstPaint({ theme: "catppuccin-frappe", glass: false });

    expect(document.cookie).toContain(`${THEME_PAINT_COOKIE_NAME}=catppuccin-frappe`);
    expect(document.cookie).toContain(`${GLASS_PAINT_COOKIE_NAME}=0`);
    expect(readThemeFirstPaint()).toEqual({ theme: "catppuccin-frappe", glass: false });
  });
});
