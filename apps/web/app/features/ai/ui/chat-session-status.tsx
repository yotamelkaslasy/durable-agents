import { useEffect, useState, type ReactElement } from "react";
import type { ScheduleTaskView, SessionRunStatus, SessionSummary } from "@durable-agents/contracts";
import { IconArchiveRegular, StateDot } from "@durable-agents/ui-primitives";

import { formatSessionActivity } from "../utils/relative-time.ts";
import styles from "./chat-session-status.module.css";
import { RailHoverCard, RailHoverCardContent, RailHoverCardTrigger } from "./rail-hover-card.tsx";
import { scheduleStateLabel } from "./schedule-list-model.ts";
import { scheduleCardOrder } from "./session-schedule-facts.ts";
import { countLabel, runningLabel, runningSubagentCount } from "./subagent-catalog.ts";

/**
 * The rail's session-state marks and the row's hover card.
 *
 * The marks are the reference's six-state table with its deviations named. Upstream
 * resolves four display states — pending interaction ->
 * `warning`, own run -> `ongoing`, completed-unread -> `done`, else `idle`
 * (`packages/client/ui-workspace/src/client/rows/Rows.tsx:337-410`); its shared
 * `StateDot` paints them (`packages/client/ui-primitives/src/StateDot.tsx:44-77`).
 * This host records six durable run states and one derived activity mark:
 *
 * - `completed` / `interrupted` / `failed` reuse the primitives `StateDot` as
 *   `done` / `warning` / `error` (plan §3 phase 4 item 4: reuse where it fits).
 * - `subagents` is a derived DISPLAY mark, not a seventh durable run status: while a
 *   session's own run rests (absent, idle or completed) a running direct subagent
 *   child keeps the row marked, because the work it started is still going. Its label
 *   is the activity copy itself (`1 subagent running`), never a state word that hides
 *   what is happening. It holds the running ring's geometry but not its motion, so it
 *   reads as "work continues elsewhere" rather than "this turn is live".
 * - `running` keeps the LOCAL 14px ring: the reference's own ring animation —
 *   `dcSpin` 1.5s linear, 12/150 dash — stopped under reduced motion (animations
 *   off, the static arc kept), the token sheet's looping-motion exception.
 *   `StateDot`'s `ongoing` is not the row's mark (it also breathes the arc).
 * - `aborted` keeps the local muted-55% mark: the primitives have no "stopped by the
 *   reader" semantic, and a Stop is not a failure.
 * - `idle` draws the primitives' idle `StateDot` in both seats — the row seat and
 *   the hover card. The reference suppresses idle on the row; this host keeps the dot
 *   so a recorded idle status stays distinguishable from a session with no status
 *   document.
 *
 * The reference's list has no failed/aborted/interrupted display state; keeping
 * them is the named six-state deviation — they are host-produced facts, and dropping
 * them would delete a correct outcome.
 */

/**
 * One mark the rail's leading seat can draw: the session's own durable run status, or
 * live direct-subagent activity while that run rests. The label is the mark's exact
 * accessible name, so a caller never pairs one state's visual with another's words.
 * Neither kind is a new durable status: `subagents` is display-only.
 */
export type SessionRailMark =
  | { readonly kind: "run"; readonly status: SessionRunStatus; readonly label: string }
  | { readonly kind: "subagents"; readonly running: number; readonly label: string };

const STATUS_LABEL: Record<SessionRunStatus, string> = {
  idle: "Idle",
  running: "Running",
  interrupted: "Waiting for approval",
  completed: "Completed",
  failed: "Failed",
  aborted: "Stopped",
};

/** The reference's label table, read as a lookup over the host's own status value. */
export function sessionRunStatusLabel(status: SessionRunStatus): string {
  return STATUS_LABEL[status];
}

/** One durable run mark, with the label pair the row and card both draw. */
function runMark(status: SessionRunStatus): SessionRailMark {
  return { kind: "run", status, label: sessionRunStatusLabel(status) };
}

/**
 * Resolve the status the rail MARK should draw. The reference's
 * `resolveSidebarRunStatus` merged a client-side live claim over the persisted status
 * because its client also wrote status; this host is the single writer of
 * `da.session-status`, so every status except the completion reminder resolves to
 * the host's value and absence stays absent.
 *
 * The completion reminder is the upstream `completionUnread` rule (decision #13): a
 * `completed` mark is drawn only while `completionUnread === true` — the run the
 * reader has not opened since it settled. Once the session opens and the
 * acknowledgement clears the flag, the row goes back to its empty seat; the next
 * completed run sets it again. Every other status passes through unchanged. The
 * 800ms hover card deliberately reads the RECORDED status instead (see
 * {@link ChatSessionHoverDetails}): the detail surface states the durable outcome
 * even after the reminder cleared, except when the derived subagent-activity mark
 * supersedes a resting status.
 */
export function resolveSessionRunStatus(
  runStatus: SessionRunStatus | undefined,
  completionUnread?: boolean,
): SessionRunStatus | undefined {
  if (runStatus === "completed") return completionUnread === true ? "completed" : undefined;
  return runStatus;
}

/**
 * The mark the rail actually draws: the resolved durable status, overridden by the
 * subagent-activity mark while the session's own run rests and a direct subagent still
 * runs. A live turn, a wait, a failure or a stop stays itself: those are stronger facts
 * than delegated work, and the card still names the subagent line beside them.
 *
 * The activity mark deliberately outranks the completed-unread reminder: the session
 * is not done while the work it started runs, and acknowledging that reminder would
 * clear the only mark on a row that still has work behind it. The recorded outcome is
 * never rewritten — the view and the card's subagent line still carry it.
 *
 * The subagent array is the input, not a pre-counted number, so the mark's label and
 * its count cannot disagree through a caller passing the wrong count.
 */
export function resolveSessionRailMark(
  runStatus: SessionRunStatus | undefined,
  completionUnread: boolean | undefined,
  subagents: readonly SessionSummary[] | undefined,
): SessionRailMark | undefined {
  const resolved = resolveSessionRunStatus(runStatus, completionUnread);
  const running = runningSubagentCount(subagents);
  const resting = resolved === undefined || resolved === "idle" || resolved === "completed";
  if (running > 0 && resting) {
    return { kind: "subagents", running, label: runningLabel(running) };
  }
  return resolved === undefined ? undefined : runMark(resolved);
}

/** Closed-union backstop: a new mark kind must be drawn, never silently dropped. */
function assertNever(value: never): never {
  throw new Error(`unknown session rail mark: ${JSON.stringify(value)}`);
}

/**
 * One status mark, shared by the row's fixed 16×20 seat and the card's status line.
 * Idle is a mark in both: the shared dot keeps its info colour rather than leaving an
 * empty seat, which is the named row deviation from the reference.
 */
function StatusMark({ mark }: { mark: SessionRailMark }) {
  switch (mark.kind) {
    case "subagents":
      // The running ring held still: the geometry says "work", the missing motion
      // says "not this conversation's own turn".
      return (
        <svg viewBox="0 0 14 14" className={styles.ongoingRingSubagents} aria-hidden="true">
          <circle cx="7" cy="7" r="6" className={styles.ongoingTrackSubagents} />
          <circle cx="7" cy="7" r="6" className={styles.subagentsArc} />
        </svg>
      );
    case "run":
      switch (mark.status) {
        case "running":
          return (
            <svg viewBox="0 0 14 14" className={styles.ongoingRing} aria-hidden="true">
              <circle cx="7" cy="7" r="6" className={styles.ongoingTrack} />
              <circle cx="7" cy="7" r="6" className={styles.ongoingArc} />
            </svg>
          );
        case "interrupted":
          return <StateDot state="warning" />;
        case "completed":
          return <StateDot state="done" />;
        case "failed":
          return <StateDot state="error" />;
        case "aborted":
          return <span className={styles.dotAborted} aria-hidden="true" />;
        case "idle":
          return <StateDot state="idle" />;
        default:
          return assertNever(mark.status);
      }
    default:
      return assertNever(mark);
  }
}

/**
 * The row's leading cell: a fixed 16×20 badge that centres the mark (the running
 * ring is 14px; the solid marks are the primitives' 10px), so every title starts on
 * the same x with or without a mark. The badge carries the mark's exact label; the
 * mark itself is decorative.
 */
export function ChatSessionStatusDot({ mark }: { mark: SessionRailMark }) {
  return (
    <span
      data-session-status={mark.kind === "run" ? mark.status : undefined}
      data-session-activity={mark.kind === "subagents" ? "subagents" : undefined}
      className={styles.statusBadge}
      aria-label={mark.label}
    >
      <StatusMark mark={mark} />
    </span>
  );
}

/** The schedule rows the card names before it counts the rest. */
const SCHEDULE_CARD_LIMIT = 4;

/**
 * The card's one subagent line: none running states the total, all running states
 * the reference's running copy, and a partial run states both.
 */
function subagentLine(total: number, running: number): string {
  if (running === 0) return countLabel(total);
  if (running === total) return runningLabel(total);
  return `${countLabel(total)} · ${String(running)} running`;
}

/**
 * The hover card's lines. The reference also renders "Branched from {parent}" when
 * the session has a parent; this host has no fork producer, so that line has no
 * source and is absent. The age is `updatedAt` alone — the rail never derives one.
 *
 * `status` is the RECORDED host status, not the resolved row mark: the card states
 * the durable outcome even after the completion reminder was acknowledged (the row
 * then shows its empty seat). This is the detail/reminder split decision #13 draws.
 * `mark` is the row's derived mark. When it is the subagent-activity mark, the card
 * suppresses the recorded status line and lets the subagent line below state the
 * activity, so `1 subagent running` appears once instead of beside a vague word.
 *
 * On an archived row the reference drops RESTING statuses — idle and completed — and
 * states the "Archived" line instead, because the grayed row already carries the
 * inactive look and the card should not repeat it as a durable outcome
 * (`Rows.tsx:434-463`). Live activity (running, a wait, a failure, a reader stop)
 * still shows above the archived line, so the card never hides work that is happening.
 *
 * Two rail facts follow the status line. `subagents` is the session's direct
 * subagent children, named by the same count/running copy the header catalog uses.
 * `schedules` is every task that targets this session: the card is the full
 * per-task surface (live work first, then ended rows) while the row carries only the
 * aggregate marker. Schedules are host-global and never owned by the session that
 * created them, so these are targeting tasks, not a creator record.
 */
export function ChatSessionHoverDetails({
  title,
  status,
  mark,
  updatedAt,
  archived = false,
  schedules,
  subagents,
}: {
  title: string;
  status?: SessionRunStatus | undefined;
  /** The row's derived mark; its subagent kind suppresses the recorded status line. */
  mark?: SessionRailMark | undefined;
  updatedAt?: number | undefined;
  archived?: boolean;
  /** The tasks that target this session; ended tasks still keep their row here. */
  schedules?: readonly ScheduleTaskView[] | undefined;
  /** The session's direct subagent children, when it has any. */
  subagents?: readonly SessionSummary[] | undefined;
}) {
  const subagentActivity = mark?.kind === "subagents";
  const resting = status === "idle" || status === "completed";
  const subagentTotal = subagents?.length ?? 0;
  const runningSubagents = runningSubagentCount(subagents);
  const orderedSchedules = schedules === undefined ? [] : scheduleCardOrder(schedules);
  const shownSchedules = orderedSchedules.slice(0, SCHEDULE_CARD_LIMIT);
  const hiddenSchedules = orderedSchedules.length - shownSchedules.length;
  return (
    <>
      <p className={styles.title}>{title}</p>
      {updatedAt === undefined ? null : (
        <p className={styles.meta}>{formatSessionActivity(updatedAt)}</p>
      )}
      {status === undefined || subagentActivity || (archived && resting) ? null : (
        <div className={styles.statusRow}>
          <StatusMark mark={runMark(status)} />
          <span>{sessionRunStatusLabel(status)}</span>
        </div>
      )}
      {subagentTotal === 0 ? null : (
        <div className={styles.statusRow} data-session-subagents="">
          <StateDot state={runningSubagents > 0 ? "ongoing" : "idle"} />
          <span>{subagentLine(subagentTotal, runningSubagents)}</span>
        </div>
      )}
      {shownSchedules.length === 0 ? null : (
        <div className={styles.factSection} data-session-schedules="">
          <p className={styles.factHeading}>Schedules</p>
          <ul className={styles.factList}>
            {shownSchedules.map((task) => (
              <li key={task.id} className={styles.factItem} data-session-schedule={task.status}>
                <span className={styles.factName}>{task.title}</span>
                <span className={styles.factState}>{scheduleStateLabel(task)}</span>
              </li>
            ))}
            {hiddenSchedules === 0 ? null : (
              <li className={styles.factMore}>+{hiddenSchedules} more</li>
            )}
          </ul>
        </div>
      )}
      {archived ? (
        <div className={styles.statusRow} data-session-archived="">
          <IconArchiveRegular size={14} />
          <span>Archived</span>
        </div>
      ) : null}
    </>
  );
}

type ChatSessionHoverCardProps = {
  title: string;
  status?: SessionRunStatus | undefined;
  /** The row's derived mark; its subagent kind suppresses the recorded status line. */
  mark?: SessionRailMark | undefined;
  updatedAt?: number | undefined;
  /** The row is archived: resting statuses drop and the card states "Archived". */
  archived?: boolean;
  /** The tasks that target this session; ended tasks still keep their row here. */
  schedules?: readonly ScheduleTaskView[] | undefined;
  /** The session's direct subagent children, when it has any. */
  subagents?: readonly SessionSummary[] | undefined;
  /**
   * Suppress the card: the row's menu is open or the row is a drag target. Upstream passes
   * `disabled={menuOpen || drag.active}` to its HoverCard; base-ui's controlled root
   * does not call `onOpenChange` when it is forced closed, so the effect also resets the
   * open state — otherwise the card would pop back open the moment the row re-enables.
   */
  disabled?: boolean;
  row: (render: ReactElement) => ReactElement;
  link: ReactElement;
};

/**
 * The row's hover/focus preview, ported from the reference's `ChatSessionHoverCard`
 * (`chat-session-status.tsx:87-107`): the row link is the trigger, the card opens to
 * the right after an 800ms dwell, and it holds no link of its own — the trigger is
 * the affordance. The surface comes from the shared {@link RailHoverCard}: this card
 * supplies its lines and the reference's 14rem width class.
 */
export function ChatSessionHoverCard({
  title,
  status,
  mark,
  updatedAt,
  archived = false,
  schedules,
  subagents,
  disabled = false,
  row,
  link,
}: ChatSessionHoverCardProps) {
  /* oxlint-disable react-hooks/set-state-in-effect -- base-ui's controlled root does
     not call `onOpenChange` when it is forced closed, so this effect is the sync point
     that drops the stale open state while the row's menu is open or it is a drag target. */
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  return (
    <RailHoverCard open={disabled ? false : open} onOpenChange={setOpen}>
      {row(<RailHoverCardTrigger delay={800} closeDelay={100} render={link} />)}
      <RailHoverCardContent side="right" align="start" sideOffset={8}>
        <ChatSessionHoverDetails
          title={title}
          {...(status === undefined ? {} : { status })}
          {...(mark === undefined ? {} : { mark })}
          {...(updatedAt === undefined ? {} : { updatedAt })}
          {...(archived ? { archived } : {})}
          {...(schedules === undefined ? {} : { schedules })}
          {...(subagents === undefined ? {} : { subagents })}
        />
      </RailHoverCardContent>
    </RailHoverCard>
  );
}
