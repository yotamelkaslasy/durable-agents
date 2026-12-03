/**
 * Elapsed time in at most two adjacent units (upstream's job-row ladder: `{s}s`,
 * `{m}m {s}s`, `{h}h {m}m`). Hours is the widest unit: no producer here reaches days and
 * the figure stays in hours rather than growing a vocabulary these rows never need.
 *
 * Owned here rather than by a feature sheet: the background-job rows and the subagent
 * catalog both report a wall-clock span and must read alike.
 */
export function formatDuration(elapsedMs: number): string {
  const total = Math.max(0, Math.floor(elapsedMs / 1_000));
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3_600);
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}
