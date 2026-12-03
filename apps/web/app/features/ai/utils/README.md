# AI Time Helpers

## Overview
Two pure browser-bundle helpers: the reader's time zone for submitted turns, and the session rail's two relative-age readings. Neither imports React or the host client; consumers are `ui/chat-session-row.tsx` (`formatSessionAge`), `ui/chat-session-status.tsx` (`formatSessionActivity`) and `hooks/use-session-submit.ts` (`clientTimeZone`). Both formatters take an explicit `now` so a test states the clock instead of racing it.

## Interface
- `clientTimeZone()` returns `Intl.DateTimeFormat().resolvedOptions().timeZone` when the platform reports a non-empty string, otherwise `undefined` (`client-time-zone.ts:clientTimeZone`).
- `formatSessionAge(updatedAt, now = Date.now())` returns the rail row's compact cell: `now`, `5min`, `2h`, `3d`, `4mo`, `1y` (`relative-time.ts:formatSessionAge`).
- `formatSessionActivity(updatedAt, now = Date.now())` returns the hover card's sentence: the same bucket plus ` ago`, with the now bucket staying bare `now` (`relative-time.ts:formatSessionActivity`).
- No child directories; the module holds two leaf files.

## Invariants
- Buckets are fixed: under a minute `now`; under an hour minutes; under a day hours; under 30 days days; under 365 days months (30-day months); else years (365-day years) (`relative-time.ts:relativeTime`).
- A future `updatedAt` clamps to the `now` bucket instead of reading negative elapsed time (`relative-time.ts:relativeTime`).
- Production callers leave `now` at its `Date.now()` default; only tests pass a clock (`relative-time.ts:formatSessionAge`).
- An age is drawn only from `SessionSummary.updatedAt`: no timestamp means no age, and the row omits its age cell rather than inventing one (`ui/chat-session-row.tsx:ChatSessionRow`).
- `clientTimeZone` never throws: an unavailable `Intl` or an empty zone yields `undefined` (`client-time-zone.ts:clientTimeZone`).

## Side Effects
- None: `client-time-zone.ts` reads only `Intl`, and `relative-time.ts` does only arithmetic on passed values.

## Verification
- Run: `pnpm --filter @durable-agents/web test`
