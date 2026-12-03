/**
 * The user-message clock's formatting, ported from upstream
 * `packages/client/ui-chat/src/client/chat/message-chrome.ts:76-100`.
 *
 * Upstream cuts the absolute local clock in three shapes and lets the active locale supply
 * the two date templates. This host has no i18n, so the English pair is inlined:
 * `clock.md` = `{m}/{d}` and `clock.ymd` = `{y}-{m}-{d}`
 * (`packages/client/ui-chat/src/client/locale.ts:395-396`). The templates interpolate
 * every param with `String(value)` (`packages/client/locale/src/client/index.ts:462-473`),
 * so month and day are **not** zero-padded in either date shape; only the 24-hour clock
 * is (`pad2`, `message-chrome.ts:14-16`).
 *
 * The cut is the browser's own local calendar day: every field is read through the
 * local `Date` getters and no timezone is passed, exactly as the reference does.
 */

/** One two-digit clock segment: the only zero-padded part of the label. */
function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Milliseconds until the next local midnight after `at`, at least 1ms so an instant
 * already sitting on the boundary arms a timer instead of looping on zero.
 *
 * Ported from upstream `message-chrome.ts:22-34`: `setHours(24, 0, 0, 0)` lets the browser's
 * own calendar arithmetic cross a DST change instead of adding a fixed 24 hours.
 *
 * @param at - Unix epoch ms to measure from.
 * @returns Milliseconds until the following local midnight.
 */
export function msUntilNextLocalMidnight(at: number): number {
  const next = new Date(at);
  next.setHours(24, 0, 0, 0);
  return Math.max(next.getTime() - at, 1);
}

/**
 * The compact absolute clock a user message's action row shows:
 * same local calendar day → `HH:mm`; earlier this local year → `M/D HH:mm`;
 * another local year → `Y-M-D HH:mm`. The time is 24-hour and zero-padded; the
 * month and day are not, because both date templates interpolate raw numbers.
 *
 * `now` is required instead of defaulting to `Date.now()` as the reference's does: a
 * render-time wall-clock read is the hydration hazard this repo bans, so every call
 * site passes the `useCalendarDay` seat instead.
 *
 * @param at - Unix epoch ms of the message's own recorded submission time.
 * @param now - Unix epoch ms of the reference instant that picks the day/year cut.
 * @returns The date-aware local clock string.
 */
export function formatMessageClock(at: number, now: number): string {
  const date = new Date(at);
  const reference = new Date(now);
  const clock = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  if (
    date.getFullYear() === reference.getFullYear() &&
    date.getMonth() === reference.getMonth() &&
    date.getDate() === reference.getDate()
  ) {
    return clock;
  }
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (date.getFullYear() === reference.getFullYear()) return `${month}/${day} ${clock}`;
  return `${date.getFullYear()}-${month}-${day} ${clock}`;
}
