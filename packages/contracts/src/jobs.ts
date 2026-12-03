import { Type } from "typebox";
import { GOAL_VERDICT_ENTRY_KIND } from "./goal.js";
import { STORAGE_RECOVERY_DRAFT_ENTRY_KIND } from "./storage-recovery.js";

/** A recorded background command's lifecycle, as the host's job registry keeps it. */
export const JOB_STATUSES = ["running", "stopping", "completed", "killed", "failed"] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

/**
 * How a command came to the registry, as upstream's shell producer records it: a
 * foreground call that is removed at settlement, an explicit background call that
 * is retained, or a foreground call promoted when it outlived its wait.
 */
export const JOB_ORIGINS = ["foreground", "background", "promoted"] as const;

export type JobOrigin = (typeof JOB_ORIGINS)[number];

/**
 * One job's output coordinates: the absolute byte offsets of the bounded output
 * ring behind it and the complete-output files a source keeps.
 *
 * Offsets are absolute and never move once assigned: `total` counts every byte
 * ever appended and `earliest` only advances as retention drops the head, so a
 * reader holds a coordinate and resumes from it. They are not an index into any
 * window: re-reading from an earlier coordinate returns the bytes again, and a
 * coordinate below `earliest` reports the gap instead of shifting the numbers.
 */
export interface JobOutputCoordinates {
  /** Absolute offset the next appended chunk starts at; 0 until the first byte lands. */
  readonly total: number;
  /**
   * Absolute offset of the oldest retained byte. Greater than zero exactly when
   * retention dropped the head; equal to `total` when nothing is retained.
   */
  readonly earliest: number;
  /**
   * The complete-output spill files the job's sources keep, in source order and
   * deduplicated; absent while no source keeps one. It outlives any chunk, so a
   * reader below `earliest` can still name where the dropped bytes went.
   */
  readonly spillPaths?: string[];
}

/**
 * One command the host registered as a job. Only facts the registry records: no pid,
 * sandbox provenance or a progress value is invented for a command that did not
 * report one.
 */
export interface JobView {
  readonly id: string;
  /** The tool that started it, e.g. `bash`. */
  readonly kind: string;
  /** The recorded command label. */
  readonly label: string;
  /**
   * The producer's live progress line (a phase, a counter), cleared at settlement.
   * Absent when the producer never reported one: no shell producer does at the pin,
   * so this is a field the reference declares and nothing here fills yet.
   */
  readonly progress?: string;
  /**
   * How the command was started. A `foreground` row is the live command behind an
   * awaited call: the registry drops it at settlement. The session header paints only
   * `background`/`promoted` rows — a foreground command is not background work — and a
   * durable row's origin is the settlement's (a promoted command outlives its call).
   */
  readonly origin: JobOrigin;
  readonly status: JobStatus;
  readonly startedAt: number;
  readonly finishedAt?: number;
  readonly exitCode?: number | null;
  /** The registry's own settle line, when it recorded one. */
  readonly detail?: string;
  /**
   * The output ring's coordinates and the complete-stream files behind it. The
   * page uses `total > 0` as its disclosure gate and `earliest` as the coordinate
   * a fresh read starts from.
   */
  readonly output: JobOutputCoordinates;
}

/**
 * One retained chunk of a job's output ring, read at its absolute offset. A chunk
 * is always a whole append (possibly a UTF-8 tail after retention), never a slice,
 * so concatenating chunks in order never duplicates text.
 */
export interface JobOutputChunk {
  /** Absolute offset of the chunk's first byte; offsets never move once assigned. */
  readonly at: number;
  /** The chunk's text exactly as appended, or its retained UTF-8 tail. */
  readonly text: string;
  /** Bytes immediately before this chunk were dropped by retention. */
  readonly gapBefore?: boolean;
}

/**
 * One non-consuming snapshot of a job's retained output, read from an absolute
 * offset. This is the page's display read, not the model's consuming `job_output`:
 * it never advances the model-facing cursor, so every browser read returns the
 * same bytes and the model's next read still gets everything since its own read.
 */
export interface JobOutputView {
  /** Retained chunks overlapping `[from, total)`, oldest first. */
  readonly chunks: JobOutputChunk[];
  /**
   * Absolute offset to resume from: the ring's `total` when the snapshot was
   * taken. Always a chunk boundary, so a later read from it never re-reads text.
   */
  readonly next: number;
  /** Absolute offset the next appended byte will start at. */
  readonly total: number;
  /** The oldest retained byte at read time; see {@link JobOutputCoordinates}. */
  readonly earliest: number;
  /**
   * The requested offset fell below `earliest`, so bytes before `chunks` are
   * missing. A reader below the retained window gets a lossy read, never an error.
   */
  readonly lossy: boolean;
  /** Complete-output spill files the job keeps, deduplicated; absent when none. */
  readonly spillPaths?: string[];
}

const [jobRunning, jobStopping, jobCompleted, jobKilled, jobFailed] = JOB_STATUSES;
const [jobOriginForeground, jobOriginBackground, jobOriginPromoted] = JOB_ORIGINS;

/** One job's output coordinates. */
const JobOutputCoordinatesSchema = Type.Object({
  total: Type.Integer({
    minimum: 0,
    description: "Absolute offset the next appended chunk starts at; 0 until the first byte lands.",
  }),
  earliest: Type.Integer({
    minimum: 0,
    description:
      "Absolute offset of the oldest retained byte; > 0 only when retention dropped the head.",
  }),
  spillPaths: Type.Optional(
    Type.Array(Type.String(), {
      description: "Complete-output spill files the job keeps, deduplicated; absent when none.",
    }),
  ),
});

/** One recorded background command. Only the registry's own facts. */
export const JobViewSchema = Type.Object({
  id: Type.String(),
  kind: Type.String(),
  label: Type.String(),
  /** Foreground rows live only while their call awaits; background/promoted rows are retained. */
  origin: Type.Union([
    Type.Literal(jobOriginForeground),
    Type.Literal(jobOriginBackground),
    Type.Literal(jobOriginPromoted),
  ]),
  status: Type.Union([
    Type.Literal(jobRunning),
    Type.Literal(jobStopping),
    Type.Literal(jobCompleted),
    Type.Literal(jobKilled),
    Type.Literal(jobFailed),
  ]),
  startedAt: Type.Number(),
  finishedAt: Type.Optional(Type.Number()),
  /** The producer's live progress line; cleared at settlement. */
  progress: Type.Optional(Type.String()),
  /** `null` is "settled without a reported code"; absent is "not settled". */
  exitCode: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  detail: Type.Optional(Type.String()),
  output: JobOutputCoordinatesSchema,
});

/** One retained chunk of a job's output ring at its absolute offset. */
const JobOutputChunkSchema = Type.Object({
  at: Type.Integer({ minimum: 0 }),
  text: Type.String(),
  gapBefore: Type.Optional(Type.Boolean()),
});

/** One job's retained output for the page's coordinate read. */
export const JobOutputViewSchema = Type.Object({
  chunks: Type.Array(JobOutputChunkSchema),
  /** Absolute offset to resume from; a chunk boundary, so a later read never re-reads text. */
  next: Type.Integer({ minimum: 0 }),
  total: Type.Integer({ minimum: 0 }),
  earliest: Type.Integer({ minimum: 0 }),
  /** The requested offset fell below `earliest`; the cap line says so. */
  lossy: Type.Boolean(),
  spillPaths: Type.Optional(Type.Array(Type.String())),
});

/**
 * The committed entry kind one owned job's registration is recorded as. The job
 * registry stays process-local (live rows and output rings are not durable state);
 * these two entries are the durable account of what a session started and how it
 * ended, paired by the registry's unique `jobId`. They carry no model message: like
 * the reference's `job/registered` and `job/settled`, they are log-only facts a reader
 * projects. The header roster is one such reader: it paints complete
 * `background`/`promoted` pairs whose live row this process no longer holds.
 */
export const JOB_REGISTERED_ENTRY_KIND = "da.job-registered";

/** The committed entry kind one owned job's terminal settlement is recorded as. */
export const JOB_SETTLED_ENTRY_KIND = "da.job-settled";

/**
 * Whether one committed entry kind is a declared log-only fact: a durable record that
 * no transcript row renders. Log-only entries carry no model message (the job journal's
 * two kinds and the goal verdict carry only their `data`), so a presenter must not
 * project them into a `TranscriptEntry` and a transcript layout must not report them
 * through its unknown fallback; their readers are host projections (the job roster,
 * `durableJobFacts` and the goal capability), not the page. One predicate keeps the
 * writers and the readers on the same set.
 */
export function isLogOnlyEntryKind(kind: string): boolean {
  return (
    kind === JOB_REGISTERED_ENTRY_KIND ||
    kind === JOB_SETTLED_ENTRY_KIND ||
    kind === GOAL_VERDICT_ENTRY_KIND ||
    kind === STORAGE_RECOVERY_DRAFT_ENTRY_KIND
  );
}

/**
 * Why a job ended, independent of the terminal status: the producer reported its own
 * outcome, a kill request stopped it, or the host's teardown stopped it.
 */
export const JOB_SETTLE_CAUSES = ["producer", "kill", "teardown"] as const;

export type JobSettleCause = (typeof JOB_SETTLE_CAUSES)[number];

/**
 * The durable facts one `da.job-registered` entry carries. `owner` is the owning
 * Session's public id (the reference copies it so a copied history does not transfer
 * execution ownership); `startedAt` is the registry commit instant, not CPU time.
 * `origin` is what lets a reader tell background work from a foreground command the
 * registry discarded at settlement; the settlement record repeats it because a
 * foreground call can be promoted after registration.
 */
export interface DurableJobRegistered {
  /** The registry-issued id every job control and every later read names. */
  readonly jobId: string;
  /** The owning Session's public id at registration. */
  readonly owner: string;
  /** The producer kind (`bash`, `powershell`, `pty-send`). */
  readonly kind: string;
  /** The producer-supplied label. */
  readonly label: string;
  /** Epoch milliseconds when registration committed. */
  readonly startedAt: number;
  /**
   * How the command was started. A record written before this field existed carries
   * none; a reader treats that as unknown, never as background.
   */
  readonly origin: JobOrigin;
}

/**
 * The durable facts one `da.job-settled` entry carries: the registration facts plus
 * the terminal record. A registration without a settlement entry is incomplete — the
 * host never invents a `finishedAt` for it.
 */
export interface DurableJobSettled extends DurableJobRegistered {
  /** Epoch milliseconds when the terminal record committed. */
  readonly finishedAt: number;
  /** The recorded terminal outcome. */
  readonly status: Exclude<JobStatus, "running" | "stopping">;
  /** What ended the job. */
  readonly cause: JobSettleCause;
  /**
   * True when the producer fulfilled its own completion with a terminal outcome; false
   * for a forced teardown or a rejected producer. It does not certify resource release.
   */
  readonly producerReported: boolean;
  /** The terminal reason, including a recorded kill reason when one applied. */
  readonly detail?: string;
}
