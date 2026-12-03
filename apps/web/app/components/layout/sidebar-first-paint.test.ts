import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  SIDEBAR_OPEN_COOKIE_NAME,
  SIDEBAR_WIDTH_COOKIE_NAME,
  persistSidebarOpen,
  persistSidebarWidth,
  readSidebarOpenHint,
  readSidebarWidthHint,
  sidebarFirstPaintFromCookieHeader,
} from "./sidebar-first-paint.ts";

/** Every cookie this module writes; a test starts from the browser's default, unset state. */
function clearSidebarCookies(): void {
  for (const name of [SIDEBAR_OPEN_COOKIE_NAME, SIDEBAR_WIDTH_COOKIE_NAME]) {
    document.cookie = `${name}=; path=/; max-age=0`;
  }
}

beforeEach(() => {
  clearSidebarCookies();
});

describe("the sidebar's first-paint cookies", () => {
  it("names its cookies in the repo's snake_case style", () => {
    expect(SIDEBAR_OPEN_COOKIE_NAME).toBe("sidebar_open");
    expect(SIDEBAR_WIDTH_COOKIE_NAME).toBe("sidebar_width");
  });

  it("reads no hint before the reader has toggled or dragged", () => {
    expect(readSidebarOpenHint()).toBe(true);
    expect(readSidebarWidthHint()).toBeNull();
  });

  it("round-trips the open state", () => {
    persistSidebarOpen(false);

    expect(readSidebarOpenHint()).toBe(false);
    expect(document.cookie).toContain(`${SIDEBAR_OPEN_COOKIE_NAME}=false`);

    persistSidebarOpen(true);

    expect(readSidebarOpenHint()).toBe(true);
    expect(document.cookie).toContain(`${SIDEBAR_OPEN_COOKIE_NAME}=true`);
  });

  it("round-trips the dragged width as whole px", () => {
    persistSidebarWidth(418.6);

    expect(readSidebarWidthHint()).toBe(419);
    expect(document.cookie).toContain(`${SIDEBAR_WIDTH_COOKIE_NAME}=419`);
  });

  it("does not write an unusable width", () => {
    persistSidebarWidth(Number.NaN);
    persistSidebarWidth(-20);

    expect(readSidebarWidthHint()).toBeNull();
  });

  it("keeps the two preferences on their own cookies", () => {
    persistSidebarOpen(false);
    persistSidebarWidth(360);

    expect(readSidebarOpenHint()).toBe(false);
    expect(readSidebarWidthHint()).toBe(360);
  });

  it("reads both first-paint cookies from a request's Cookie header", () => {
    expect(
      sidebarFirstPaintFromCookieHeader(
        `theme=latte; ${SIDEBAR_OPEN_COOKIE_NAME}=false; ${SIDEBAR_WIDTH_COOKIE_NAME}=418; glass=1`,
      ),
    ).toEqual({ open: false, width: 418 });
    expect(
      sidebarFirstPaintFromCookieHeader(
        `${SIDEBAR_WIDTH_COOKIE_NAME}=264; ${SIDEBAR_OPEN_COOKIE_NAME}=true`,
      ),
    ).toEqual({ open: true, width: 264 });
  });

  it("agrees with the header parser when reading the writer's own document cookies", () => {
    persistSidebarOpen(false);
    persistSidebarWidth(360);

    expect(sidebarFirstPaintFromCookieHeader(document.cookie)).toEqual({
      open: false,
      width: 360,
    });
  });

  it("treats an absent or empty Cookie header as no first-paint preference", () => {
    expect(sidebarFirstPaintFromCookieHeader(null)).toEqual({ open: true, width: null });
    expect(sidebarFirstPaintFromCookieHeader(undefined)).toEqual({ open: true, width: null });
    expect(sidebarFirstPaintFromCookieHeader("")).toEqual({ open: true, width: null });
    expect(sidebarFirstPaintFromCookieHeader("theme=latte; glass=1")).toEqual({
      open: true,
      width: null,
    });
  });

  it("refuses a malformed first-paint value instead of guessing", () => {
    expect(
      sidebarFirstPaintFromCookieHeader(
        `${SIDEBAR_OPEN_COOKIE_NAME}=maybe; ${SIDEBAR_WIDTH_COOKIE_NAME}=wide`,
      ),
    ).toEqual({ open: true, width: null });
    // Only the two words the writer emits are an open state, and only whole px is a width.
    expect(
      sidebarFirstPaintFromCookieHeader(
        `${SIDEBAR_OPEN_COOKIE_NAME}=1; ${SIDEBAR_WIDTH_COOKIE_NAME}=418.6`,
      ),
    ).toEqual({ open: true, width: null });
    expect(
      sidebarFirstPaintFromCookieHeader(
        `${SIDEBAR_OPEN_COOKIE_NAME}=false; ${SIDEBAR_WIDTH_COOKIE_NAME}=0`,
      ),
    ).toEqual({ open: false, width: null });
  });

  it("ignores a similarly named cookie", () => {
    expect(
      sidebarFirstPaintFromCookieHeader(`theme_sidebar_open=false; my_sidebar_width=418`),
    ).toEqual({ open: true, width: null });
  });

  it("falls back to the defaults when the document cookies are garbage", () => {
    document.cookie = `${SIDEBAR_OPEN_COOKIE_NAME}=maybe; path=/`;
    document.cookie = `${SIDEBAR_WIDTH_COOKIE_NAME}=wide; path=/`;

    expect(readSidebarOpenHint()).toBe(true);
    expect(readSidebarWidthHint()).toBeNull();
  });
});
