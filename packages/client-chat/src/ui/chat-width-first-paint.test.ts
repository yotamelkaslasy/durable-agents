import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  CHAT_WIDTH_PAINT_COOKIE_NAME,
  CHAT_WIDTH_STORAGE_KEY,
  chatWidthFirstPaintFromCookieHeader,
  clampStoredWidth,
  clearChatWidthPreference,
  parseChatWidthPaint,
  persistChatWidthFirstPaint,
  readChatWidthFirstPaint,
  readChatWidthPreference,
  subscribeChatWidth,
  writeChatWidthPreference,
} from "./chat-width-first-paint.ts";

function clearCookies(): void {
  document.cookie = `${CHAT_WIDTH_PAINT_COOKIE_NAME}=; path=/; max-age=0`;
}

describe("the content width's first-paint mirror", () => {
  it("clamps a stored width into the column's range", () => {
    expect(clampStoredWidth(400)).toBe(640);
    expect(clampStoredWidth(1341)).toBe(1341);
    expect(clampStoredWidth(1341.4)).toBe(1341);
    expect(clampStoredWidth(20_000)).toBe(10_000);
  });

  it("ignores an absent, unreadable or non-positive mirror", () => {
    expect(parseChatWidthPaint(null)).toBeNull();
    expect(parseChatWidthPaint(undefined)).toBeNull();
    expect(parseChatWidthPaint("")).toBeNull();
    expect(parseChatWidthPaint("abc")).toBeNull();
    expect(parseChatWidthPaint("0")).toBeNull();
    expect(parseChatWidthPaint("-5")).toBeNull();
    expect(parseChatWidthPaint("800")).toBe(800);
    expect(parseChatWidthPaint("400")).toBe(640);
  });

  it("reads the mirror out of a server request's cookie header", () => {
    expect(chatWidthFirstPaintFromCookieHeader(null)).toBeNull();
    expect(chatWidthFirstPaintFromCookieHeader("theme_paint=catppuccin-latte")).toBeNull();
    expect(
      chatWidthFirstPaintFromCookieHeader(
        `theme_paint=catppuccin-latte; ${CHAT_WIDTH_PAINT_COOKIE_NAME}=1341; other=1`,
      ),
    ).toBe(1341);
    expect(chatWidthFirstPaintFromCookieHeader(`${CHAT_WIDTH_PAINT_COOKIE_NAME}=oops`)).toBeNull();
  });

  it("round-trips the mirror through the cookie jar and clears it", () => {
    clearCookies();
    expect(readChatWidthFirstPaint()).toBeNull();

    persistChatWidthFirstPaint(1341);
    expect(readChatWidthFirstPaint()).toBe(1341);

    persistChatWidthFirstPaint(null);
    expect(readChatWidthFirstPaint()).toBeNull();
  });
});

describe("the content width preference store", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("is absent until a width is committed", () => {
    expect(readChatWidthPreference()).toBeNull();
  });

  it("round-trips a commit and notifies subscribers", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeChatWidth(listener);
    try {
      writeChatWidthPreference(900.6);
      expect(localStorage.getItem(CHAT_WIDTH_STORAGE_KEY)).toBe("901");
      expect(readChatWidthPreference()).toBe(901);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it("clears the preference and notifies subscribers", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeChatWidth(listener);
    try {
      writeChatWidthPreference(900);
      clearChatWidthPreference();
      expect(localStorage.getItem(CHAT_WIDTH_STORAGE_KEY)).toBeNull();
      expect(readChatWidthPreference()).toBeNull();
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }
  });
});
