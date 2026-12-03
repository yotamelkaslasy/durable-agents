import type { JobOutputView, JobView } from "@durable-agents/contracts";
import type { JobOutcome, Jobs } from "./definition.js";

/**
 * The roster as the wire's `JobView[]`. Only recorded facts: `exitCode` is carried
 * once the job settled (null is "settled without a reported code"), so a live job
 * never claims one, and every row carries its output ring coordinates (`total`,
 * `earliest`, `spillPaths`) because those are the page's disclosure gate and read
 * anchor. This maps registry state. It does not copy a Chord frame.
 */
export function jobViews(registry: Jobs, sessionId: string): JobView[] {
  return registry.list(sessionId).map((job) => ({
    id: job.id,
    kind: job.kind,
    label: job.label,
    origin: job.origin,
    status: job.status,
    startedAt: job.startedAt,
    ...(job.finishedAt === undefined ? {} : { finishedAt: job.finishedAt }),
    ...(job.progress === undefined ? {} : { progress: job.progress }),
    ...(job.finishedAt === undefined ? {} : { exitCode: job.exitCode }),
    ...(job.detail === undefined ? {} : { detail: job.detail }),
    output: job.output,
  }));
}

/** Stops one job through the registry's own owner-fenced path. */
export function killJob(registry: Jobs, sessionId: string, jobId: string): JobOutcome {
  return registry.kill(jobId, sessionId, undefined, "reader");
}

/**
 * One job's retained output for the page's disclosure, read from an absolute byte
 * offset. This is the non-consuming coordinate read: it never moves the cursor the
 * model's `job_output` advances, and two reads from the same offset return the same
 * chunks. `from` defaults to the oldest retained byte (the reference's fresh-anchor
 * rule), so a fresh panel never reports a false gap; a `from` below `earliest` is a
 * lossy read that names the spill file rather than an error.
 */
export function readJobOutput(
  registry: Jobs,
  sessionId: string,
  jobId: string,
  from?: number,
): JobOutputView {
  const job = registry.get(jobId, sessionId);
  return registry.readAt(jobId, from ?? job.output.earliest, sessionId);
}
