import {
  defineTool,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { DEFAULT_JOB_SETTINGS, JOB_STATUSES, type JobSettings } from "@durable-agents/contracts";
import { Type } from "typebox";
import { JOB_LIST_MAX_ROWS } from "./constants.js";
import { JobError, type CopyJson, type JobRecord, type Jobs } from "./definition.js";
import { textOutput } from "./text.js";

type ToolDetails = NonNullable<ToolExecutionResult["details"]>;

/** The call context pi-durable hands `execute`; its abort signal ends a wait early. */
type ToolContext = Parameters<ToolRegistration["execute"]>[2];

function copied(
  copyJson: CopyJson,
  value: unknown,
  options?: { readonly omitUndefinedProperties?: boolean },
): ToolDetails {
  // SAFETY: the app passes Chord's copyJson, which returns JsonValue. This package
  // does not import Chord, so the callback is typed as unknown. The call is the
  // same one the tools made before the move.
  return copyJson(value, options) as ToolDetails;
}

interface JobRow {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly status: JobRecord["status"];
  /** The producer's live progress line; absent once none is reported. */
  readonly progress?: string;
  readonly detail?: string;
  readonly fullOutputPath?: string;
  readonly startedAt: number;
  readonly durationMs: number;
}

function jobRow(job: JobRecord, now: number): JobRow {
  return {
    id: job.id,
    kind: job.kind,
    label: job.label,
    status: job.status,
    ...(job.progress === undefined ? {} : { progress: job.progress }),
    ...(job.detail === undefined ? {} : { detail: job.detail }),
    ...(job.fullOutputPath === undefined ? {} : { fullOutputPath: job.fullOutputPath }),
    startedAt: job.startedAt,
    durationMs: job.durationMs(now),
  };
}

/** The exit code as the model-facing frame prints it: `-` until the command settled. */
function exitText(job: JobRecord): string {
  return job.exitCode === null ? "-" : String(job.exitCode);
}

/**
 * One roster line: the id first, then the state a caller decides on. The qualifier is
 * the reference's `jobDetail` (`packages/jobs/tool-jobs/src/render.ts:29-31` at the
 * pin): live progress while the command runs, the terminal reason once it settled.
 */
function jobLine(job: JobRecord, now: number): string {
  const qualifier = job.progress ?? job.detail;
  const detail = qualifier === undefined ? "" : ` — ${qualifier}`;
  return `[job ${job.id}] ${job.status} exit=${exitText(job)} ${job.durationMs(now)}ms ${job.label}${detail}`;
}

/**
 * The one-line frame every `job_output` result starts with. The boundary keeps the
 * head of a large result, so status, exit code, lossiness and byte count live in
 * that first line rather than in a JSON envelope the boundary may cut.
 */
function jobFrame(
  job: JobRecord,
  read: { readonly lossy: boolean; readonly offset: number; readonly result?: string },
  /** A live job's detail the read must state, such as why a released wait ended early. */
  detail?: string,
): string {
  // The terminal result wins; else the read's own live detail; else the producer's live
  // progress line, so a running job's phase rides beside its unchanged status.
  const tail = read.result ?? detail ?? job.progress;
  const result = tail === undefined ? "" : ` ${tail}`;
  return `[job ${job.id} ${job.status} exit=${exitText(job)} lossy=${read.lossy} bytes=${read.offset}]${result}`;
}

/**
 * Upstream's dropped-output notice, ported word for word from its job read
 * (`packages/jobs/tool-jobs/src/render.ts:75-82`). A lossy read ends with it. A read
 * taken before Pi reported the spill file says so with the reference's own word:
 * the coordinate is advertised from settlement, not while the command runs.
 */
function droppedOutputNotice(fullOutputPath: string | undefined): string {
  return `[some output was dropped from memory; full output: ${fullOutputPath ?? "(unavailable)"}]`;
}

/** End a read with the notice, using upstream's newline rule: a separator only when needed. */
function withDroppedOutputNotice(text: string, fullOutputPath: string | undefined): string {
  const separator = text.length > 0 && !text.endsWith("\n") ? "\n" : "";
  return `${text}${separator}${droppedOutputNotice(fullOutputPath)}`;
}

function jobError(id: string, message: string, code: string = "JOB_NOT_FOUND") {
  return {
    output: textOutput(message),
    isError: true as const,
    details: {
      id,
      kind: "",
      label: "",
      status: "failed",
      text: "",
      lossy: false,
      offset: 0,
      startedAt: 0,
      durationMs: 0,
      code,
      error: message,
    },
  };
}

/** The contract's status union as a schema, so a new status cannot drift here. */
const jobStatusSchema = Type.Union(JOB_STATUSES.map((status) => Type.Literal(status)));

/** One roster row's canonical value: exactly the `details` row shape. */
const jobRowSchema = Type.Object({
  id: Type.String(),
  kind: Type.String(),
  label: Type.String(),
  status: jobStatusSchema,
  progress: Type.Optional(Type.String()),
  detail: Type.Optional(Type.String()),
  fullOutputPath: Type.Optional(Type.String()),
  startedAt: Type.Number(),
  durationMs: Type.Number(),
});

const jobListOutputSchema = Type.Object({
  jobs: Type.Array(jobRowSchema),
  total: Type.Integer(),
  omitted: Type.Integer(),
});

const jobOutputOutputSchema = Type.Object({
  id: Type.String(),
  kind: Type.String(),
  label: Type.String(),
  status: jobStatusSchema,
  text: Type.String(),
  lossy: Type.Boolean(),
  offset: Type.Integer(),
  result: Type.Optional(Type.String()),
  progress: Type.Optional(Type.String()),
  detail: Type.Optional(Type.String()),
  fullOutputPath: Type.Optional(Type.String()),
  startedAt: Type.Number(),
  durationMs: Type.Number(),
});

const jobKillOutputSchema = Type.Object({
  id: Type.String(),
  outcome: Type.Union([Type.Literal("requested"), Type.Literal("already-finished")]),
  status: jobStatusSchema,
  text: Type.String(),
  detail: Type.Optional(Type.String()),
});

const jobListSchema = Type.Object({});

const jobOutputSchema = Type.Object({
  id: Type.String({
    minLength: 1,
    description: "The job id from job_list, for example job-1f3a2b4c-3 (the epoch is part of it).",
  }),
  wait: Type.Optional(
    Type.Boolean({
      description:
        "Block until the job finishes or the timeout expires; a timed-out wait leaves the job running. Defaults to false.",
    }),
  ),
  timeout_ms: Type.Optional(
    Type.Number({
      description:
        "Max wait in milliseconds with wait: true. Defaults to and is capped by configuration.",
    }),
  ),
});

/** The live reader for the bounded wait; the host resolves `settings.jobs` per call. */
export type JobWaitSettingsReader = () => JobSettings;

const jobKillSchema = Type.Object({
  id: Type.String({
    minLength: 1,
    description: "The job id to stop, from job_list or job_output.",
  }),
  reason: Type.Optional(
    Type.String({
      maxLength: 200,
      description: "Short reason forwarded to the command's terminal detail.",
    }),
  ),
});

/**
 * Consumer. Model-facing `job_list`. The app still wraps the registration with the
 * result boundary, last, so this factory does not bound the text itself.
 */
export function createJobList(registry: Jobs, copyJson: CopyJson): ToolRegistration {
  return defineTool({
    name: "job_list",
    description:
      "List this session's background jobs, oldest first: one line per job with its id first, then its status (running, stopping, completed, killed, failed), exit code, duration and label. The host notifies you when a job finishes; read its output with job_output and stop a running one with job_kill. The roster is capped and its last line says how many older jobs were left out. The structured rows ride in details.",
    parameters: jobListSchema,
    structuredOutputSchema: jobListOutputSchema,
    async execute(_args, api) {
      const now = Date.now();
      const { jobs, omitted } = registry.listRecent(String(api.conversationId), JOB_LIST_MAX_ROWS);
      const rows = jobs.map((job) => jobRow(job, now));
      const details = copied(copyJson, { jobs: rows, total: rows.length + omitted, omitted });
      const lines = jobs.map((job) => jobLine(job, now));
      if (lines.length === 0) lines.push("No jobs yet.");
      else if (omitted > 0) lines.push(`… ${omitted} older job${omitted === 1 ? "" : "s"} omitted`);
      return { output: textOutput(lines.join("\n")), structuredOutput: details, details };
    },
  });
}

/**
 * Consumer. Model-facing consuming `job_output`. The result boundary stays outside:
 * the host wraps this registration last, so the bounded wait's text is still kept.
 */
export function createJobOutput(
  registry: Jobs,
  copyJson: CopyJson,
  waitSettings?: JobWaitSettingsReader,
): ToolRegistration {
  return defineTool({
    name: "job_output",
    description:
      "Read a background job's output. The read consumes: each call returns the output produced since the previous read, and the job's terminal result is handed out once. The first line is the frame `[job <id> <status> exit=<code> lossy=<bool> bytes=<n>]`, followed by the new output; lossy=true means the oldest bytes were dropped from memory before this read, and the read then ends with `[some output was dropped from memory; full output: <path>]` naming the file that holds the complete output (or `(unavailable)` before the command has reported one, which a still-running command has not). A still-running job returns the output so far. Set `wait: true` to block until the job settles or `timeout_ms` expires: the wait defaults to the configured wait (30 seconds unless `settings.jobs` changes it) and every supplied timeout is capped by the configured maximum, a timed-out wait leaves the job running and returns its current state, and steering a message into the live run ends the wait early with `user steered` appended to the detail. The structured frame rides in details and carries `fullOutputPath` when one was recorded.",
    parameters: jobOutputSchema,
    structuredOutputSchema: jobOutputOutputSchema,
    async execute(args, api, context: ToolContext) {
      try {
        // A timed-out wait returns job state rather than a timeout error, so this tool
        // owns its deadline: the bare wait uses the configured default and every
        // supplied timeout is clamped to the configured cap. An invalid timeout is the
        // registry's typed refusal below.
        let releasedBy: "user steered" | undefined;
        if (args.wait === true) {
          const limits = waitSettings?.() ?? DEFAULT_JOB_SETTINGS;
          const timeoutMs = Math.min(
            args.timeout_ms ?? limits.waitTimeoutMs,
            limits.maxWaitTimeoutMs,
          );
          const waited = await registry.wait(
            args.id,
            String(api.conversationId),
            timeoutMs,
            context?.abortSignal,
          );
          releasedBy = waited.releasedBy;
        }
        const read = registry.read(args.id, String(api.conversationId));
        // A wait ended by user input states why beside the unchanged status: upstream's
        // `user steered` detail, appended to whatever detail the job already had.
        const releasedDetail =
          releasedBy !== undefined &&
          (read.job.status === "running" || read.job.status === "stopping")
            ? read.job.detail === undefined
              ? releasedBy
              : `${read.job.detail}; ${releasedBy}`
            : undefined;
        const detail = releasedDetail ?? read.job.detail;
        const details = copied(
          copyJson,
          {
            id: read.job.id,
            kind: read.job.kind,
            label: read.job.label,
            status: read.job.status,
            text: read.text,
            lossy: read.lossy,
            offset: read.offset,
            ...(read.result === undefined ? {} : { result: read.result }),
            ...(read.job.progress === undefined ? {} : { progress: read.job.progress }),
            ...(detail === undefined ? {} : { detail }),
            ...(read.job.fullOutputPath === undefined
              ? {}
              : { fullOutputPath: read.job.fullOutputPath }),
            startedAt: read.job.startedAt,
            durationMs: read.job.durationMs(Date.now()),
          },
          { omitUndefinedProperties: true },
        );
        // Plain text, frame first: the boundary can then bound it head+tail without
        // breaking a JSON envelope the model has to parse.
        const frame = jobFrame(read.job, read, releasedDetail);
        const body = read.text.length === 0 ? frame : `${frame}\n${read.text}`;
        // A lossy read ends with where the dropped bytes still live, as the reference's
        // read does; a lossless read's text is byte-identical to before the port.
        const output = read.lossy ? withDroppedOutputNotice(body, read.job.fullOutputPath) : body;
        // The read above consumed the cursor before the result can commit. Push the same
        // text to this run's progress slot first: an interruption between execute()
        // returning and the terminal commit then settles from the slot and still delivers
        // the window, instead of an empty aborted result. The normal path is unchanged —
        // the returned result supplies its own output, which wins over retained output —
        // and delivery stays at-most-once: the cursor has advanced, and the registry/ring
        // is process-local and epoch-scoped, so a restart loses the window regardless.
        api.output(output);
        return { output: textOutput(output), structuredOutput: details, details };
      } catch (error) {
        if (error instanceof JobError) return jobError(args.id, error.message, error.code);
        throw error;
      }
    },
  });
}

/** Consumer. Model-facing idempotent `job_kill`. The result boundary stays outside. */
export function createJobKill(registry: Jobs, copyJson: CopyJson): ToolRegistration {
  return defineTool({
    name: "job_kill",
    description:
      "Stop a job that is still running. Pass the id and an optional short reason. `already-finished` means the job settled: the call reports what happened instead of failing. An id this session never owned is its own refusal. Killing is idempotent, so a repeated kill is safe.",
    parameters: jobKillSchema,
    structuredOutputSchema: jobKillOutputSchema,
    executionMode: "sequential",
    async execute(args, api) {
      try {
        const outcome = registry.kill(args.id, String(api.conversationId), args.reason, "model");
        const job = registry.get(args.id, String(api.conversationId));
        const text =
          outcome === "requested"
            ? `Cancellation requested for ${job.id}.`
            : `${job.id} already finished (${job.status})${job.detail === undefined ? "" : `: ${job.detail}`}.`;
        const details = copied(copyJson, {
          id: job.id,
          outcome,
          status: job.status,
          text,
          ...(job.detail === undefined ? {} : { detail: job.detail }),
        });
        return { output: textOutput(text), structuredOutput: details, details };
      } catch (error) {
        if (error instanceof JobError) {
          // `already-finished` means the job settled. An unknown id is not that: it is
          // its own refusal, with its own word, so a caller can tell the two apart.
          return {
            output: textOutput(error.message),
            isError: true as const,
            details: {
              id: args.id,
              outcome: "unknown",
              status: "failed",
              text: "",
              code: "JOB_NOT_FOUND",
              error: error.message,
            },
          };
        }
        throw error;
      }
    },
  });
}
