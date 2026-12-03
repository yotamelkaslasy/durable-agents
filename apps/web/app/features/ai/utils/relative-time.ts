/**
 * The session rail's two relative-age readings, bucketed and worded as upstream
 * does: `relativeTime` in
 * `packages/client/ui-primitives/src/relative-time.ts:25-36` and the English row /
 * hover copy in `packages/client/ui-workspace/src/client/locales.ts:247-253`.
 *
 * `formatSessionAge` is the row's compact cell ("now", "5min", "2h", "3d", "4mo",
 * "1y"); the row's pointer handlers hide it while the row owns the pointer so the
 * actions trigger can take the same cell. `formatSessionActivity` is the hover
 * card's sentence: the same bucket plus " ago" ("5min ago"); the now bucket stays
 * bare ("now", never "now ago").
 *
 * Buckets: under a minute reads "now"; under an hour, minutes; under a day, hours;
 * under 30 days, days; under 365 days, months (30-day months); else years (365-day
 * years). Both readings take `now` so a test states the clock instead of racing it;
 * callers leave it at `Date.now()`. An age is only ever drawn from
 * `SessionSummary.updatedAt`, never from a scan or a local claim: no timestamp, no
 * age.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const MONTH_MS = 30 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;

/** The reference's structured bucket: the unit plus its magnitude (0 for "now"). */
type RelativeTimeBucket = {
  readonly unit: "now" | "minutes" | "hours" | "days" | "months" | "years";
  readonly n: number;
};

function relativeTime(updatedAt: number, now: number): RelativeTimeBucket {
  // A future timestamp is a bucketless "now", exactly as the reference clamps it.
  const elapsed = Math.max(0, now - updatedAt);
  if (elapsed < MINUTE_MS) return { unit: "now", n: 0 };
  if (elapsed < HOUR_MS) return { unit: "minutes", n: Math.floor(elapsed / MINUTE_MS) };
  if (elapsed < DAY_MS) return { unit: "hours", n: Math.floor(elapsed / HOUR_MS) };
  if (elapsed < MONTH_MS) return { unit: "days", n: Math.floor(elapsed / DAY_MS) };
  if (elapsed < YEAR_MS) return { unit: "months", n: Math.floor(elapsed / MONTH_MS) };
  return { unit: "years", n: Math.floor(elapsed / YEAR_MS) };
}

/** The reference's compact wording: "now", "5min", "3h", "2d", "4mo", "1y". */
function compact(bucket: RelativeTimeBucket): string {
  switch (bucket.unit) {
    case "now":
      return "now";
    case "minutes":
      return `${bucket.n}min`;
    case "hours":
      return `${bucket.n}h`;
    case "days":
      return `${bucket.n}d`;
    case "months":
      return `${bucket.n}mo`;
    case "years":
      return `${bucket.n}y`;
  }
}

/** The row's compact age: "now", "5min", "2h", "3d", "4mo", "1y". */
export function formatSessionAge(updatedAt: number, now: number = Date.now()): string {
  return compact(relativeTime(updatedAt, now));
}

/** The hover card's age: the same bucket plus " ago"; "now" stays bare. */
export function formatSessionActivity(updatedAt: number, now: number = Date.now()): string {
  const bucket = relativeTime(updatedAt, now);
  return bucket.unit === "now" ? "now" : `${compact(bucket)} ago`;
}
