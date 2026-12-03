import {
  JOB_NOTICE_ENTRY_KIND,
  JOB_NOTICE_SOURCE,
  NOTICE_FORM,
  NOTICE_PRODUCER,
  type JobNoticeData,
} from "@durable-agents/contracts";
import type { Jobs, SettledJobSnapshot } from "@durable-agents/host-jobs";
import type { SubagentNoticeDraft } from "@durable-agents/host-subagent";

/**
 * A5: deliver upstream's job-completion notice for a retained background job.
 *
 * Upstream's tool-jobs controller subscribes to job settlements and delivers a sourced
 * user message: a busy owner gets it at its next step, an idle owner is woken with a
 * follow-up turn; the model's own job_kill and teardown settlements are skipped because
 * that tool result or the shutdown is already the delivery (packages/jobs/tool-jobs).
 * A settlement that released a live wait is skipped for the same reason: the
 * waiting `job_output` call's result is the model's delivery. This producer is the local
 * equivalent for commands and background work.
 *
 * A small complete output is inlined so the common case needs no second read; every other
 * settlement stays pointer-only. The read is the registry's non-consuming `readAt`: the
 * model's `job_output` cursor does not move, so the model still sees the output it would
 * have seen without the notice (it may see it twice, which the 2 KiB bound keeps cheap).
 *
 * The subagent capability does NOT use this notice: its manager owns a separate
 * settlement message carrying the child's closing text (the upstream subagent family has no
 * jobs dependency). The two share only the delivery port.
 */

/** The maximum UTF-8 size of one notice, an inlined output included. */
const NOTICE_MAX_BYTES = 4_096;

/** The largest complete output a notice inlines; above it the pointer is cheaper. */
const NOTICE_INLINE_MAX_BYTES = 2_048;

/** Stated under `Output:` when the retained output is empty, so the block is never dropped. */
const NO_OUTPUT = "(no output)";

/** Upstream's pointer body, bounded so a long label cannot dominate the parent's context. */
function pointerNoticeText(job: SettledJobSnapshot): string {
  const action = "Read its output with job_output.";
  const complete = `background job ${job.id} (${job.kind}: ${job.label}) finished ${job.status}. ${action}`;
  if (Buffer.byteLength(complete, "utf8") <= NOTICE_MAX_BYTES) return complete;
  const compact = `background job ${job.id} (${job.kind}) finished ${job.status}. ${action}`;
  if (Buffer.byteLength(compact, "utf8") <= NOTICE_MAX_BYTES) return compact;
  const shortest = `background job ${job.id} finished ${job.status}. ${action}`;
  if (Buffer.byteLength(shortest, "utf8") <= NOTICE_MAX_BYTES) return shortest;
  return "background job ended; use job_list for id.";
}

/** Upstream's inlined body: the head, the terminal detail when one exists, then the output. */
function inlinedNoticeText(job: SettledJobSnapshot, completeOutput: string): string {
  const head = `background job ${job.id} (${job.kind}: ${job.label}) finished ${job.status}.`;
  const result = job.detail === undefined ? "" : `\nResult: ${job.detail}`;
  const body = completeOutput.length === 0 ? NO_OUTPUT : completeOutput;
  return `${head}${result}\nOutput:\n${body}`;
}

/**
 * Upstream's notice body, bounded so a long label cannot dominate the parent's context.
 *
 * `completeOutput` is the job's complete retained output when the producer's small,
 * non-lossy gate admitted it; it replaces the pointer with a `Result:`/`Output:` block.
 * The same 4 KiB bound applies, and a body that does not fit falls back to the pointer.
 */
export function jobNoticeText(job: SettledJobSnapshot, completeOutput?: string): string {
  if (completeOutput !== undefined) {
    const inlined = inlinedNoticeText(job, completeOutput);
    if (Buffer.byteLength(inlined, "utf8") <= NOTICE_MAX_BYTES) return inlined;
  }
  return pointerNoticeText(job);
}

/**
 * The complete retained output when a notice should inline it, else undefined.
 *
 * The gate is the DSHP-5 rule: at most 2 KiB, complete from offset zero, and not lossy.
 * A shifted or lossy read is only a window, so the pointer naming `job_output` (and its
 * full-output file) states the complete stream instead of passing a window off as one.
 */
function inlinableOutput(jobs: Pick<Jobs, "readAt">, job: SettledJobSnapshot): string | undefined {
  try {
    const read = jobs.readAt(job.id, 0, job.sessionId);
    if (read.total > NOTICE_INLINE_MAX_BYTES || read.earliest !== 0 || read.lossy) {
      return undefined;
    }
    return read.chunks.map((chunk) => chunk.text).join("");
  } catch {
    // A read failure degrades to the pointer; the settlement already landed and the
    // notice's delivery must not fail for an observation made only to enrich it.
    return undefined;
  }
}

/** What the producer needs from the host composition. */
export interface JobNoticeProducerOptions {
  /**
   * The one registry. Its settlement subscription is the trigger; the non-consuming
   * `readAt` supplies the small complete output the notice may inline.
   */
  readonly jobs: Pick<Jobs, "watchSettled" | "readAt">;
  /** The public id for the job owner's numeric conversation id. */
  readonly sessionIdOf: (conversationId: string) => string | undefined;
  /** The host's shared notice delivery (busy write / idle wake). */
  readonly deliverNotice: (
    draft: SubagentNoticeDraft,
  ) => Promise<{ readonly submissionId: string }>;
  /** Receives a delivery failure; a notice failure never fails the settled job. */
  readonly onReport?: (error: unknown) => void;
}

/** One producer per host process. */
export interface JobNoticeProducer {
  dispose(): void;
}

/** Subscribe the A5 notice producer to the registry. */
export function createJobNoticeProducer(options: JobNoticeProducerOptions): JobNoticeProducer {
  let closed = false;
  const report = (error: unknown): void => {
    options.onReport?.(error);
  };
  const deliver = async (job: SettledJobSnapshot): Promise<void> => {
    if (closed) return;
    const owner = options.sessionIdOf(job.sessionId);
    if (owner === undefined) {
      report(new Error(`job notice: no public session id for conversation ${job.sessionId}`));
      return;
    }
    // Read during the settlement itself, while retention still holds the bytes the
    // settlement left for the owner's unconsumed read.
    const output = inlinableOutput(options.jobs, job);
    const draft: SubagentNoticeDraft = {
      targetSessionId: owner,
      entryKind: JOB_NOTICE_ENTRY_KIND,
      source: JOB_NOTICE_SOURCE,
      producer: NOTICE_PRODUCER,
      form: NOTICE_FORM,
      text: jobNoticeText(job, output),
      requestId: `job-notice:${job.id}`,
      data: {
        jobId: job.id,
        kind: job.kind,
        label: job.label,
        // Settlement events are terminal; the legacy snapshot type is broader.
        status: job.status as JobNoticeData["status"],
        exitCode: job.exitCode,
        ...(job.detail === undefined ? {} : { detail: job.detail }),
      } satisfies JobNoticeData,
    };
    try {
      await options.deliverNotice(draft);
    } catch (error) {
      report(error);
    }
  };
  const unsubscribe = options.jobs.watchSettled((event) => {
    // A model kill's tool result and a teardown are already the delivery; an awaited
    // settlement is delivered by the waiting tool call's own result.
    if (event.killSource === "model" || event.killSource === "teardown" || event.awaited) return;
    void deliver(event.job);
  });
  return {
    dispose(): void {
      closed = true;
      unsubscribe();
    },
  };
}
