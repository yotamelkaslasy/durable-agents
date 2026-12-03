import type { JobStatus, SessionActivity, SessionSummary } from "@durable-agents/contracts";
import { sessionDescendants } from "@durable-agents/host-session";

/**
 * The archive-admission activity of one session: what still runs that would keep it
 * from being archived. This is the host's own composition of the reference's
 * `workspace/session-activity` providers (upstream `packages/core/agent/src/archive-admission.ts`,
 * `packages/jobs/jobs/src/archive-admission.ts`,
 * `packages/subagent/subagent/src/archive-admission.ts`), read from facts this host
 * already serves: the session summaries' recorded run status and lineage, and the job
 * registry's roster.
 *
 * Families and their rules:
 * - `turn`: the session's own conversation holds a live run (`pi.live.run`, present
 *   exactly while busy — a turn waiting for an approval or an answer is included).
 * - `subagent`: subagent-origin descendants at any depth whose conversation holds a
 *   live run. A fork shares the lineage field without the origin, so it is never a
 *   descendant here.
 * - `job`: the session's roster jobs that have not settled.
 *
 * Liveness comes from the live-run set, never from the persisted `da.session-status`
 * document: a crash can leave that document saying `running` until a view load repairs
 * it, and the reference's `turn` provider reads the live agent status too.
 *
 * No `schedule` family: this host ships no scheduled reminders, so nothing can report it.
 */
export function deriveSessionActivity(
  sessionId: string,
  summaries: readonly SessionSummary[],
  jobs: readonly JobActivityFact[],
  liveSessionIds: ReadonlySet<string>,
): readonly SessionActivity[] {
  const activity: SessionActivity[] = [];
  if (liveSessionIds.has(sessionId)) activity.push({ kind: "turn" });

  const runningSubagents = subagentDescendants(summaries, sessionId).filter((summary) =>
    liveSessionIds.has(summary.id),
  );
  if (runningSubagents.length > 0) {
    activity.push({
      kind: "subagent",
      items: runningSubagents.map((summary) => ({
        id: summary.id,
        ...(summary.title === undefined || summary.title.trim().length === 0
          ? {}
          : { label: summary.title }),
      })),
    });
  }

  const runningJobs = jobs.filter((job) => job.status === "running" || job.status === "stopping");
  if (runningJobs.length > 0) {
    activity.push({
      kind: "job",
      items: runningJobs.map((job) => ({ id: job.id, label: job.label })),
    });
  }
  return activity;
}

/** The job facts the composition reads: identity, label and recorded status only. */
export interface JobActivityFact {
  readonly id: string;
  readonly label: string;
  readonly status: JobStatus;
}

/**
 * Every subagent-origin descendant of one session, at any depth, in list order. Exported
 * for the host's live-run read: the target and its descendants are the sessions an archive
 * admission reads. The walk itself belongs to `@durable-agents/host-session`, which also
 * orders a hard delete; `include` is the only thing this family adds.
 */
export function subagentDescendants(
  summaries: readonly SessionSummary[],
  rootId: string,
): readonly SessionSummary[] {
  return sessionDescendants(summaries, rootId, (summary) => summary.origin === "subagent");
}

/**
 * Every descendant of one session at any depth, whatever created it: a fork and a subagent
 * both name their creator in `parentId`, and a hard delete must reach both because a fork
 * inherits its parent's entries as lineage.
 */
export function lineageDescendants(
  summaries: readonly SessionSummary[],
  rootId: string,
): readonly SessionSummary[] {
  return sessionDescendants(summaries, rootId);
}
