import type { ReactNode } from "react";
import type { JobView } from "@durable-agents/contracts";
import {
  IconChevronDownRegular,
  IconStopMedium,
  StateDot,
  TerminalBlock,
} from "@durable-agents/ui-primitives";

import { cn } from "../../../lib/cn.ts";
// The chevron's base rule is shared with the trigger, so it stays in the popover's shell sheet;
// the row's own sheet owns the expanded rotation.
import popoverStyles from "./chat-jobs-popover.module.css";
import styles from "./chat-job-row.module.css";
import { formatDuration } from "./duration.ts";
import {
  COPIED_LABEL,
  COPY_LABEL,
  FULL_OUTPUT_LABEL,
  GAP_NOTICE,
  KILL_CONFIRM_ACTION,
  KILL_CONFIRM_LABEL,
  KILL_FAILED_LABEL,
  NO_OUTPUT_RETAINED,
  NO_OUTPUT_YET,
  STATUS_WORDS,
  hasOutputGap,
  dotState,
  isLiveJob,
  isObservable,
  jobFacts,
  killStopLabel,
  outputText,
  rowCollapseLabel,
  rowExpandLabel,
  type KillState,
  type OutputRead,
} from "./job-list-model.ts";

/**
 * One row in the popover's job list: the reference's live two-line card or its settled line, the
 * disclosure that opens the retained-output panel when the ring holds output, and a running
 * row's two-press stop square. Presentational: the popover owns the list state and passes the
 * row its facts and handlers.
 */
export type ChatJobRowProps = {
  readonly job: JobView;
  /** The display clock's current instant; a live row's elapsed time is measured against it. */
  readonly now: number;
  readonly expanded: boolean;
  /** The expansion's read. Only an expanded row draws its panel. */
  readonly output: OutputRead | undefined;
  readonly copied: boolean;
  readonly killState: KillState;
  readonly runtimeAvailable?: boolean;
  readonly onToggle: (job: JobView) => void;
  readonly onPressKill: (job: JobView) => void;
  /** Copies one expansion's retained output; the popover owns the feedback window. */
  readonly onCopy: (job: JobView, text: string) => void;
};

/**
 * One job's row.
 * @param props - the job, the list's display state for it, and the popover's handlers.
 * @returns the row and, while expanded, its retained-output panel.
 */
export function ChatJobRow({
  job,
  now,
  expanded,
  output,
  copied,
  killState,
  runtimeAvailable = true,
  onToggle,
  onPressKill,
  onCopy,
}: ChatJobRowProps) {
  const live = isLiveJob(job);
  const observable = isObservable(job);
  const statusWord = STATUS_WORDS[job.status];
  const detail = job.detail;

  const renderDuration = (target: JobView, isLive: boolean): ReactNode => {
    // A settled row's duration is the recorded finish minus the recorded start. No finish means
    // no duration claim: upstream's startedAt fallback would state a fabricated 0s.
    const elapsed = isLive ? now - target.startedAt : undefined;
    const doneElapsed =
      !isLive && target.finishedAt !== undefined ? target.finishedAt - target.startedAt : undefined;
    const shown = isLive ? elapsed : doneElapsed;
    if (shown === undefined) return null;
    const duration = formatDuration(shown);
    return (
      <span
        className={styles.duration}
        data-chat-jobs-duration=""
        title={isLive ? `Running for ${duration}` : `Took ${duration}`}
      >
        {duration}
      </span>
    );
  };

  // The disclosure affordance exists only when the ring holds something to read (upstream gates the
  // settled row's chevron the same way); a live row always has one because its output may still
  // arrive.
  const chevron =
    observable && runtimeAvailable ? (
      <span className={styles.chevronBox}>
        <IconChevronDownRegular
          size={12}
          className={cn(popoverStyles.chevron, expanded && styles.chevronOpen)}
        />
      </span>
    ) : null;
  const body = live ? (
    <>
      <StateDot state={dotState(job.status)} className={styles.rowDot} />
      <span className={styles.main}>
        <span className={styles.primary}>
          <span className={styles.label} title={job.label}>
            {job.label}
          </span>
        </span>
        <span className={styles.secondary} title={detail ?? statusWord}>
          <span className={styles.kind}>{job.kind}</span>
          {detail !== undefined ? <span className={styles.status}>{detail}</span> : null}
          {renderDuration(job, true)}
        </span>
      </span>
      {chevron}
    </>
  ) : (
    <>
      <StateDot state={dotState(job.status)} className={styles.rowDot} />
      <span className={styles.kind}>{job.kind}</span>
      <span className={styles.label} title={job.label}>
        {job.label}
      </span>
      <span className={styles.status} title={detail ?? statusWord}>
        {detail ?? statusWord}
      </span>
      {renderDuration(job, false)}
      {chevron}
    </>
  );
  const killTitle =
    killState === "armed"
      ? KILL_CONFIRM_LABEL
      : killState === "failed"
        ? KILL_FAILED_LABEL
        : killStopLabel(job.label);
  // The expansion's read, joined once per render that draws the panel; a collapsed row does no work.
  const readText = expanded && output?.status === "ready" ? outputText(output.value) : "";
  const spillPaths = expanded ? job.output.spillPaths : undefined;
  return (
    <li className={styles.item} data-chat-jobs-row={job.status} data-chat-jobs-id={job.id}>
      <div className={live ? `${styles.rowLine} ${styles.rowLineLive}` : styles.rowLine}>
        {observable && runtimeAvailable ? (
          <button
            type="button"
            className={live ? styles.row : `${styles.row} ${styles.rowSettled}`}
            aria-expanded={expanded}
            aria-label={expanded ? rowCollapseLabel(job.label) : rowExpandLabel(job.label)}
            onClick={() => {
              onToggle(job);
            }}
          >
            {body}
          </button>
        ) : (
          // A settled row whose ring is empty has nothing to disclose: it renders as the same
          // line without a button, never as a control that opens an empty panel.
          <span className={`${styles.row} ${styles.rowSettled} ${styles.rowStatic}`}>{body}</span>
        )}
        {job.status === "running" ? (
          <button
            type="button"
            className={cn(
              styles.stop,
              killState === "armed" && styles.stopArmed,
              killState === "failed" && styles.stopFailed,
            )}
            data-kill-state={killState}
            disabled={!runtimeAvailable || killState === "pending"}
            aria-label={killTitle}
            title={killTitle}
            onClick={() => {
              onPressKill(job);
            }}
          >
            <IconStopMedium size={10} />
            {/* The armed press must be legible without hover: the button widens into a
                labelled confirm pill instead of a tint only. */}
            {killState === "armed" ? (
              <span className={styles.stopLabel}>{KILL_CONFIRM_ACTION}</span>
            ) : null}
          </button>
        ) : null}
      </div>
      {runtimeAvailable && expanded && observable ? (
        <div className={styles.panel} data-chat-jobs-output="">
          {/* Upstream's panel draws the job label as a terminal command head and copies that text
              (JobListAction.tsx:306-316). This host labels a job with the model-written
              description, not the command (upstream labels it with the command), so that head
              would only repeat the row above. The panel states the roster's own facts instead,
              and its Copy control copies the retained output. */}
          <div className={styles.details} data-chat-jobs-details="">
            <span className={styles.facts}>
              {jobFacts(job).map((fact) => (
                <span
                  key={fact.key}
                  className={styles.fact}
                  title={fact.title}
                  data-chat-jobs-fact={fact.key}
                >
                  {fact.text}
                </span>
              ))}
            </span>
            {readText.trim().length > 0 ? (
              <button
                type="button"
                className={styles.copy}
                onClick={() => {
                  onCopy(job, readText);
                }}
              >
                {copied ? COPIED_LABEL : COPY_LABEL}
              </button>
            ) : null}
          </div>
          {spillPaths !== undefined && spillPaths.length > 0 ? (
            <p className={styles.spill} data-chat-jobs-spill="">
              <span className={styles.spillLabel}>{FULL_OUTPUT_LABEL}</span>
              {spillPaths.map((path) => (
                <span key={path} className={styles.spillPath} title={path}>
                  {path}
                </span>
              ))}
            </p>
          ) : null}
          {output === undefined || output.status === "loading" ? (
            <p className={styles.notice} data-chat-jobs-output-state="loading">
              Reading output…
            </p>
          ) : output.status === "failed" ? (
            <p
              className={`${styles.notice} ${styles.noticeError}`}
              data-chat-jobs-output-state="failed"
            >
              {output.message}
            </p>
          ) : (
            <>
              {/* Upstream's gap notice (JobListAction.tsx:302, locales.ts:76): a fresh read anchors
                  at the oldest retained byte, so the panel states the lost prefix itself
                  instead of presenting a trimmed tail as the whole stream. */}
              {hasOutputGap(output.value) ? (
                <p className={styles.notice} data-chat-jobs-gap="">
                  {GAP_NOTICE}
                </p>
              ) : null}
              {readText.trim().length === 0 ? (
                <p className={styles.notice} data-chat-jobs-output-state="empty">
                  {live ? NO_OUTPUT_YET : NO_OUTPUT_RETAINED}
                </p>
              ) : (
                <TerminalBlock
                  running={live}
                  output={readText}
                  // The panel scrolls at a fixed height instead of folding its middle, as upstream's
                  // file does; the read's coordinates are what state a missing head, above.
                  maxLines={Number.POSITIVE_INFINITY}
                />
              )}
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}
