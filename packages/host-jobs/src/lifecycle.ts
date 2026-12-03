import {
  JOB_ORIGINS,
  JOB_REGISTERED_ENTRY_KIND,
  JOB_SETTLED_ENTRY_KIND,
  JOB_SETTLE_CAUSES,
  JOB_STATUSES,
  type JobOrigin,
  type JobSettleCause,
  type JobStatus,
} from "@durable-agents/contracts";

/**
 * Reader projection over a session's committed job lifecycle entries.
 *
 * The job registry is process-local — the roster, its ids and its output rings die
 * with the process. These records are the durable account instead: every owned job
 * writes `da.job-registered` at admission and `da.job-settled` at its single
 * settlement, and a reader pairs them by `jobId`. The restart policy follows from
 * that: a registration without a settlement entry is **incomplete** — the host never
 * invents a finish time — and a settlement whose registration is missing from the
 * read window is a partial-history fact, not a complete one. Copied history does not
 * transfer execution ownership, so `owner` is the session that registered the job.
 *
 * The session header's roster is one consumer (`jobRoster`): it paints only complete
 * `background`/`promoted` facts the live registry does not already hold. The origin is
 * what makes that possible — a foreground command is journaled for the account but is
 * not background work, and a foreground call promoted after registration records
 * `promoted` on its settlement.
 */

/** One committed entry this projection reads: its kind and its `data` payload. */
export interface DurableJobEntry {
  readonly kind: string;
  readonly data?: unknown;
}

/**
 * One job as the durable records describe it, once paired.
 */
export interface DurableJobFact {
  readonly jobId: string;
  /** The public session id that owned the job, when the record carried one. */
  readonly owner?: string;
  readonly kind?: string;
  readonly label?: string;
  /** Epoch milliseconds the registration committed; absent in partial history. */
  readonly startedAt?: number;
  /** Epoch milliseconds the settlement committed; absent when incomplete. */
  readonly finishedAt?: number;
  readonly status?: Exclude<JobStatus, "running" | "stopping">;
  /**
   * How the command was started, from the settlement record when it carries one (a
   * foreground call promoted after registration settles as `promoted`) and otherwise
   * from the registration. Absent for records written before the field existed: a
   * reader treats that as unknown, never as background.
   */
  readonly origin?: JobOrigin;
  readonly cause?: JobSettleCause;
  readonly producerReported?: boolean;
  readonly detail?: string;
  /** True only when both the registration and the settlement record were read. */
  readonly complete: boolean;
}

interface Draft {
  readonly jobId: string;
  registered: boolean;
  settled: boolean;
  owner?: string;
  kind?: string;
  label?: string;
  startedAt?: number;
  finishedAt?: number;
  status?: Exclude<JobStatus, "running" | "stopping">;
  origin?: JobOrigin;
  cause?: JobSettleCause;
  producerReported?: boolean;
  detail?: string;
}

function recordOf(data: unknown): Record<string, unknown> | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  return data as Record<string, unknown>;
}

function stringOf(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function epochOf(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function statusOf(
  record: Record<string, unknown>,
): Exclude<JobStatus, "running" | "stopping"> | undefined {
  const value = record["status"];
  if (typeof value !== "string") return undefined;
  if (value === "running" || value === "stopping") return undefined;
  return (JOB_STATUSES as readonly string[]).includes(value)
    ? (value as Exclude<JobStatus, "running" | "stopping">)
    : undefined;
}

function causeOf(record: Record<string, unknown>): JobSettleCause | undefined {
  const value = record["cause"];
  return typeof value === "string" && (JOB_SETTLE_CAUSES as readonly string[]).includes(value)
    ? (value as JobSettleCause)
    : undefined;
}

/**
 * One record's origin, when it carries a declared value. A record written before the
 * field existed yields undefined, which a roster reads as unknown: it cannot tell
 * background work from a foreground command, so it paints neither.
 */
function originOf(record: Record<string, unknown>): JobOrigin | undefined {
  const value = record["origin"];
  return typeof value === "string" && (JOB_ORIGINS as readonly string[]).includes(value)
    ? (value as JobOrigin)
    : undefined;
}

/** Apply one draft's optional field only when the record carries it. */
function setOptional(
  draft: Draft,
  key:
    | "owner"
    | "kind"
    | "label"
    | "startedAt"
    | "finishedAt"
    | "status"
    | "origin"
    | "cause"
    | "detail",
  value: string | number | undefined,
): void {
  if (value !== undefined) draft[key] = value as never;
}

/**
 * Pair one session's committed lifecycle entries into job facts, in registration order.
 * A malformed or foreign entry is skipped: the projection states only recorded facts.
 * @param entries - the session's committed entries, oldest first.
 * @returns One fact per `jobId` seen; `complete` is false when a half is missing.
 */
export function durableJobFacts(entries: readonly DurableJobEntry[]): DurableJobFact[] {
  const facts = new Map<string, Draft>();
  for (const entry of entries) {
    if (entry.kind !== JOB_REGISTERED_ENTRY_KIND && entry.kind !== JOB_SETTLED_ENTRY_KIND) continue;
    const record = recordOf(entry.data);
    if (record === undefined) continue;
    const jobId = stringOf(record, "jobId");
    if (jobId === undefined || jobId.length === 0) continue;
    let draft = facts.get(jobId);
    draft ??= { jobId, registered: false, settled: false };
    facts.set(jobId, draft);
    if (entry.kind === JOB_REGISTERED_ENTRY_KIND) {
      // An id registers once: a repeated registration record adds nothing.
      if (draft.registered) continue;
      draft.registered = true;
      setOptional(draft, "owner", stringOf(record, "owner"));
      setOptional(draft, "kind", stringOf(record, "kind"));
      setOptional(draft, "label", stringOf(record, "label"));
      setOptional(draft, "startedAt", epochOf(record, "startedAt"));
      // A settlement read before its registration already stated the post-promotion
      // origin; the registration must not clobber it.
      if (draft.origin === undefined) setOptional(draft, "origin", originOf(record));
      continue;
    }
    draft.settled = true;
    setOptional(draft, "finishedAt", epochOf(record, "finishedAt"));
    setOptional(draft, "status", statusOf(record));
    // The settlement carries the origin at settlement: a foreground command promoted
    // after registration is background work by the time it ends.
    setOptional(draft, "origin", originOf(record));
    setOptional(draft, "cause", causeOf(record));
    // A recorded boolean is a fact either way: `false` says the producer did not fulfill
    // its own completion (a forced teardown, a rejected producer), which is not the same
    // as an older record that never carried the field.
    const producerReported = record["producerReported"];
    if (typeof producerReported === "boolean") draft.producerReported = producerReported;
    setOptional(draft, "detail", stringOf(record, "detail"));
    // A partial history may name the owner/kind/label only on the settlement record.
    setOptional(draft, "owner", stringOf(record, "owner"));
    setOptional(draft, "kind", stringOf(record, "kind"));
    setOptional(draft, "label", stringOf(record, "label"));
    setOptional(draft, "startedAt", epochOf(record, "startedAt"));
  }
  const out: DurableJobFact[] = [];
  for (const draft of facts.values()) {
    out.push({
      jobId: draft.jobId,
      ...(draft.owner === undefined ? {} : { owner: draft.owner }),
      ...(draft.kind === undefined ? {} : { kind: draft.kind }),
      ...(draft.label === undefined ? {} : { label: draft.label }),
      ...(draft.startedAt === undefined ? {} : { startedAt: draft.startedAt }),
      ...(draft.finishedAt === undefined ? {} : { finishedAt: draft.finishedAt }),
      ...(draft.status === undefined ? {} : { status: draft.status }),
      ...(draft.origin === undefined ? {} : { origin: draft.origin }),
      ...(draft.cause === undefined ? {} : { cause: draft.cause }),
      ...(draft.producerReported === undefined ? {} : { producerReported: draft.producerReported }),
      ...(draft.detail === undefined ? {} : { detail: draft.detail }),
      complete: draft.registered && draft.settled,
    });
  }
  return out;
}
