import type { JobOrigin, JobStatus, JobView } from "@durable-agents/contracts";
import { JOB_SETTLED_KEEP_PER_CONVERSATION } from "./constants.js";
import type { Jobs } from "./definition.js";
import { durableJobFacts, type DurableJobEntry, type DurableJobFact } from "./lifecycle.js";
import { jobViews } from "./view.js";

/**
 * The session header's background-job roster: the live registry's `background`/`promoted`
 * rows overlaid with the durable job facts in the session log.
 *
 * The registry is the only place a live row's output ring exists, so its rows always win
 * over the durable fact for the same job. Everything the live process no longer holds
 * comes from the committed `da.job-registered`/`da.job-settled` pair: that is what lets a
 * restarted host keep painting settled background work. The projection states only
 * recorded facts:
 *
 * - A foreground command is not background work. Its durable account stays in the log
 *   for readers that need the whole history, but neither its live row nor its settled
 *   fact is painted here, so an ordinary shell call never flashes the header control.
 * - A durable row keeps its identity, status, times and detail; its ring died with the
 *   process, so `output` is `0/0` and the page draws no disclosure. The complete-output
 *   spill file is a temp path of the old process, not a browser-readable fact.
 * - An incomplete pair (registration without settlement, e.g. a hard crash) is never
 *   painted: the host does not invent the finish the log never recorded.
 * - A fact older than the kept window is not painted; the log keeps it. The window is
 *   the registry's own settled cap, shared across live and durable rows, so a restart
 *   does not temporarily double the list.
 */

/** What one presented roster needs to read both sides of the truth. */
export interface JobRosterOptions {
  /** The registry's owner key (the internal conversation id). */
  readonly sessionId: string;
  /** The public session id the durable records name as `owner`. */
  readonly owner: string;
  /** The session's committed log, as the presentation already read it. */
  readonly committed: readonly DurableJobEntry[];
  /** Settled rows retained across the live and durable views; defaults to the registry cap. */
  readonly keep?: number;
}

/** The live states the registry retains; every other state is settled. */
function isLiveStatus(status: JobStatus): boolean {
  return status === "running" || status === "stopping";
}

/** Whether an origin is background work the header paints. */
function isBackgroundOrigin(origin: JobOrigin | undefined): origin is "background" | "promoted" {
  return origin === "background" || origin === "promoted";
}

/** The newest-first sort key: a recorded finish, falling back to the recorded start. */
function settledOrder(fact: DurableJobFact): number {
  return fact.finishedAt ?? fact.startedAt ?? 0;
}

/**
 * One durable fact as a row, or undefined when the fact does not carry every field the
 * row needs (a malformed or legacy record states no invented value).
 * @param fact - one paired durable job fact.
 * @returns the row, or undefined when a required recorded field is missing.
 */
function durableView(fact: DurableJobFact): JobView | undefined {
  if (
    fact.kind === undefined ||
    fact.label === undefined ||
    fact.startedAt === undefined ||
    fact.status === undefined ||
    !isBackgroundOrigin(fact.origin)
  ) {
    return undefined;
  }
  return {
    id: fact.jobId,
    kind: fact.kind,
    label: fact.label,
    origin: fact.origin,
    status: fact.status,
    startedAt: fact.startedAt,
    ...(fact.finishedAt === undefined ? {} : { finishedAt: fact.finishedAt }),
    ...(fact.detail === undefined ? {} : { detail: fact.detail }),
    output: { total: 0, earliest: 0 },
  };
}

/**
 * The rows one session's header may paint: the live background/promoted registry rows
 * plus the complete durable background/promoted facts the registry does not hold.
 * @param registry - the host's live job registry.
 * @param options - the session, its public owner id, and its committed log.
 * @returns Live rows in registry order, then durable rows newest-first.
 */
export function jobRoster(registry: Jobs, options: JobRosterOptions): JobView[] {
  const live = jobViews(registry, options.sessionId);
  const liveIds = new Set(live.map((job) => job.id));
  const painted = live.filter((job) => isBackgroundOrigin(job.origin));
  const keep = options.keep ?? JOB_SETTLED_KEEP_PER_CONVERSATION;
  const settledLive = painted.filter((job) => !isLiveStatus(job.status)).length;
  const budget = Math.max(0, keep - settledLive);
  if (budget === 0) return painted;
  const durable = durableJobFacts(options.committed)
    .filter(
      (fact) =>
        fact.complete &&
        fact.owner === options.owner &&
        isBackgroundOrigin(fact.origin) &&
        !liveIds.has(fact.jobId),
    )
    .sort((left, right) => settledOrder(right) - settledOrder(left))
    .slice(0, budget)
    .flatMap((fact) => {
      const view = durableView(fact);
      return view === undefined ? [] : [view];
    });
  return [...painted, ...durable];
}
