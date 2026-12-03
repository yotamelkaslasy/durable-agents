/** UTF-8 bytes a still-running job keeps before the oldest are dropped. */
export const JOB_OUTPUT_RETAIN_BYTES = 256 * 1024;

/** UTF-8 bytes a settled job keeps: the id is process-scoped; the transcript is not. */
export const JOB_SETTLED_RETAIN_BYTES = 16 * 1024;

/**
 * Most `running` + `stopping` jobs one session admits. The reference's own default: a
 * refusal, never a queue, with the retry named in the message.
 */
export const JOB_MAX_CONCURRENT_PER_SESSION = 10;

/** Most settled jobs one conversation keeps; older settled entries are evicted on settle. */
export const JOB_SETTLED_KEEP_PER_CONVERSATION = 50;

/** Most rows one `job_list` result shows; older rows are summarized as omitted. */
export const JOB_LIST_MAX_ROWS = 30;
