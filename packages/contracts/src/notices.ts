import type { JobStatus } from "./jobs.js";

/**
 * The durable names of the host's sourced notice messages.
 *
 * Three producers write model-visible user-role notices that are not human input: a
 * settled background job (upstream's tool-jobs completion notice), a settled subagent (upstream's
 * subagent manager settlement notice), and an adjacent-agent message (upstream's
 * send_message relay). Each has its own entry kind and source so a transcript can
 * render and attribute it without merging one producer's account into another's.
 */

/** A settled background job's completion notice input (an idle owner's wake). */
export const JOB_NOTICE_ENTRY_KIND = "da.job-notice";

/** A settled subagent's settlement notice input (an idle parent's wake). */
export const SUBAGENT_SETTLED_ENTRY_KIND = "da.subagent-settled";

/** One adjacent-agent message delivered as a sourced user message. */
export const AGENT_MESSAGE_ENTRY_KIND = "da.agent-message";

/** The source discriminator each producer records on its notice. */
export const JOB_NOTICE_SOURCE = "job";
export const SUBAGENT_SETTLED_SOURCE = "subagent";
export const AGENT_MESSAGE_SOURCE = "agent";

/** The host is the producer of every notice it delivers. */
export const NOTICE_PRODUCER = "host";

/** A runtime account shown as a quiet notice row. */
export const NOTICE_FORM = "notice";

/** A message another agent authored, shown as a relay row. */
export const RELAY_FORM = "relay";

/** The recorded run ending, not a verdict on the child's output. */
export const SUBAGENT_STOP_REASONS = [
  "completed",
  "aborted",
  "max-tokens",
  "refusal",
  "error",
] as const;
export type SubagentStopReason = (typeof SUBAGENT_STOP_REASONS)[number];

/** Extra committed payload; the delivery path adds source, producer, form and timestamp. */
export type JobNoticeData = {
  readonly jobId: string;
  readonly kind: string;
  readonly label: string;
  readonly status: Exclude<JobStatus, "running" | "stopping">;
  readonly exitCode: number | null;
  readonly detail?: string;
};

/** Old settlements may predate the typed reason and recorded name. */
export type SubagentSettlementNoticeData = {
  readonly senderSessionId: string;
  readonly senderLabel?: string;
  readonly summary: string;
  readonly stopReason?: SubagentStopReason;
  readonly interruptReason?: string;
};

export type SubagentRelayNoticeData = {
  readonly senderSessionId: string;
  readonly senderLabel?: string;
};

export type HostNoticeData = JobNoticeData | SubagentSettlementNoticeData | SubagentRelayNoticeData;
