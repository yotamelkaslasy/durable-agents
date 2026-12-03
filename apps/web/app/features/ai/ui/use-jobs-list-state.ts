import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { JobOutputView, JobView } from "@durable-agents/contracts";
import { writeClipboard } from "@durable-agents/ui-primitives";

import { errorMessage } from "../../../lib/error-message.ts";
import {
  COPY_FEEDBACK_MS,
  KILL_ARM_MS,
  KILL_FAILED_MS,
  NO_JOBS,
  TICK_MS,
  isLiveJob,
  isObservable,
  ordered,
  type Expansion,
  type KillPhase,
  type OutputRead,
} from "./job-list-model.ts";

/** One expansion's read, keyed by the sequence that requested it. */
type OutputState = { readonly seq: number; readonly read: OutputRead };

/** The popover's props the list state machine reads: the roster and the page's two write paths. */
export type UseJobsListStateOptions = {
  readonly jobs: readonly JobView[] | undefined;
  readonly onStopJob: (jobId: string) => Promise<boolean>;
  /**
   * Reads one job from an absolute byte offset. The caller passes the ring's oldest retained
   * byte (the fresh-anchor coordinate upstream starts a fresh observation at); the read never moves
   * the model-facing cursor.
   */
  readonly onReadJobOutput: (jobId: string, from?: number) => Promise<JobOutputView>;
};

/** The popover's list state, its three timers' effects and the handlers its render calls. */
export type JobsListState = {
  readonly open: boolean;
  readonly now: number;
  readonly settledExpanded: boolean;
  readonly expanded: Expansion | undefined;
  readonly output: OutputState | undefined;
  readonly copiedKey: string | undefined;
  readonly killPhase: KillPhase | undefined;
  readonly liveRows: readonly JobView[];
  readonly settledRows: readonly JobView[];
  readonly visibleCount: number;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly menuRef: RefObject<HTMLDivElement | null>;
  readonly handleOpenChange: (next: boolean) => void;
  readonly toggleSettled: () => void;
  readonly toggleOutput: (job: JobView) => void;
  /** Copies one expansion's retained output and starts its "Copied" window. */
  readonly copyJobOutput: (job: JobView, text: string) => void;
  readonly pressKill: (job: JobView) => void;
  readonly clearSettled: () => void;
};

/**
 * The session header's jobs list state machine: open/fold/clear, the one expansion, the one
 * armed stop, the Copy feedback, the three timers that expire them, and the render-phase
 * adjustments for roster facts that move under the open list.
 * @param options - the session's roster and the page's stop and read paths.
 * @returns the list state, its refs and the handlers the popover's render calls.
 */
export function useJobsListState({
  jobs,
  onStopJob,
  onReadJobOutput,
}: UseJobsListStateOptions): JobsListState {
  const entries = jobs ?? NO_JOBS;
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // Settled-section fold: an explicit user toggle wins; before one, the tail folds only while
  // live work exists, so a settled-only list opens expanded (upstream `:343-345,361`).
  const [settledOpen, setSettledOpen] = useState<boolean | undefined>(undefined);
  // Rows the user cleared from the settled tail: a client-side hide only. The registry keeps its
  // records, and a later settlement is a new id that appears normally (upstream `:346-348,456-465`).
  const [clearedKeys, setClearedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [expanded, setExpanded] = useState<Expansion | undefined>(undefined);
  const [output, setOutput] = useState<OutputState>();
  // One stop affordance advances at a time: arming a row disarms any other (upstream `:349-350`).
  const [killPhase, setKillPhase] = useState<KillPhase | undefined>(undefined);
  // The expanded output panel's Copy feedback: one row at a time, cleared on its own timer.
  const [copiedKey, setCopiedKey] = useState<string | undefined>(undefined);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const nextExpansion = useRef(0);

  const rows = useMemo(() => ordered(entries), [entries]);
  const liveRows = rows.filter(isLiveJob);
  const settledRows = rows.filter((job) => !isLiveJob(job) && !clearedKeys.has(job.id));
  const settledExpanded = settledOpen ?? liveRows.length === 0;
  const visibleCount = liveRows.length + settledRows.length;

  // The clock only runs while an open list is showing something that moves (upstream `:376-382`).
  // A closed popover and a settled-only list run no timer at all; the opening handler samples
  // the clock in the commit that opens the list, so this effect only starts the interval.
  useEffect(() => {
    if (!open || liveRows.length === 0) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [open, liveRows.length]);

  // An armed stop disarms on a timer and a failed one clears its hint; the pending phase waits
  // for the call (or for the row's own status flip). The cleanup clears the timer on every phase
  // change, so a firing timer always describes the current phase (upstream `:408-419`).
  useEffect(() => {
    if (killPhase === undefined || killPhase.state === "pending") return;
    const timer = setTimeout(
      () => {
        setKillPhase(undefined);
      },
      killPhase.state === "armed" ? KILL_ARM_MS : KILL_FAILED_MS,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [killPhase]);

  // The output panel's Copy feedback returns to "Copy" after its window; a row id keys it so a
  // second row's copy starts its own window.
  useEffect(() => {
    if (copiedKey === undefined) return;
    const timer = setTimeout(() => {
      setCopiedKey(undefined);
    }, COPY_FEEDBACK_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [copiedKey]);

  // Facts that move under the component adjust its local view state during render, guarded by
  // the condition (React's documented "adjusting state when a prop changes" pattern, the same one
  // the chat route uses): a row that stopped being killable clears its phase (upstream `:421-428`), an
  // expanded row that left the list folds its panel, and the last visible row closes the list
  // before the trigger disappears (upstream `:395-406`). Render-phase updates skip the extra pass an
  // effect would spend painting a popover against a row that no longer exists.
  if (
    killPhase !== undefined &&
    !rows.some((job) => job.id === killPhase.key && job.status === "running")
  ) {
    setKillPhase(undefined);
  }
  if (expanded !== undefined && !rows.some((job) => job.id === expanded.key)) {
    setExpanded(undefined);
    setOutput(undefined);
  }
  if (visibleCount === 0 && open) setOpen(false);

  const handleOpenChange = (next: boolean): void => {
    if (next) {
      // Sample the clock in the same commit that opens the list: the mount-time value predates
      // every job, so the first painted frame would clamp a long-running row (upstream `:526-533`).
      setNow(Date.now());
    } else {
      // Closing removes the panel and forgets the expansion, so the next open reads only what
      // the reader expands again (a deliberate tightening of upstream's expanded-key retention).
      setExpanded(undefined);
      setOutput(undefined);
    }
    setOpen(next);
  };

  // The settled section's fold toggle writes the explicit preference, so the default stops
  // deciding for the user (upstream `:343-345`).
  const toggleSettled = (): void => {
    setSettledOpen(!settledExpanded);
  };

  const toggleOutput = (job: JobView): void => {
    if (expanded?.key === job.id) {
      setExpanded(undefined);
      setOutput(undefined);
      return;
    }
    // Only a row with a disclosure can get here (the row gates its own control); the guard
    // keeps a stale handler from reading a ring that states nothing.
    if (!isObservable(job)) return;
    nextExpansion.current += 1;
    const seq = nextExpansion.current;
    setExpanded({ key: job.id, seq });
    setOutput({ seq, read: { status: "loading" } });
    // One read per expansion, and its result applies only to this expansion: a late answer from
    // a collapsed or superseded expansion is discarded. There is no live feed to subscribe to.
    // The coordinate is the ring's oldest retained byte (upstream's fresh-anchor rule), so a panel
    // shows the whole retained window and the host reports the lost head through `earliest`.
    void onReadJobOutput(job.id, job.output.earliest).then(
      (value) => {
        setOutput((current) =>
          current?.seq === seq ? { seq, read: { status: "ready", value } } : current,
        );
      },
      (error: unknown) => {
        setOutput((current) =>
          current?.seq === seq
            ? {
                seq,
                read: {
                  status: "failed",
                  message: errorMessage(error, "Could not read the job output"),
                },
              }
            : current,
        );
      },
    );
  };

  // The expanded panel copies what it reads, not the roster's description: upstream's Copy payload is
  // the job label because upstream's label is the command (`JobListAction.tsx:306-316`), while this
  // host labels a job with the model-written description. A refused write never claims "Copied".
  const copyJobOutput = (job: JobView, text: string): void => {
    void writeClipboard(text).then((ok) => {
      if (ok) setCopiedKey(job.id);
    });
  };

  const pressKill = (job: JobView): void => {
    const key = job.id;
    if (killPhase?.key !== key || killPhase.state !== "armed") {
      // Arming one row disarms any other: the phase is a single slot.
      setKillPhase({ key, state: "armed" });
      return;
    }
    setKillPhase({ key, state: "pending" });
    void onStopJob(key).then(
      (admitted) => {
        // An admitted stop stays pending: the unary answer and the jobs watch frames have no
        // cross-carrier ordering, so re-enabling here could offer a duplicate stop while the row
        // still reads `running`. The authoritative frame flips the row, removes the button and
        // clears the phase through the killable-set effect (upstream `:437-446`).
        setKillPhase((current) =>
          current?.key === key && !admitted ? { key, state: "failed" } : current,
        );
      },
      () => {
        // This page's stop path can reject (a stale handle, a transport failure). The row stays
        // the roster's fact, so the call's rejection reads as the same unadmitted answer.
        setKillPhase((current) => (current?.key === key ? { key, state: "failed" } : current));
      },
    );
  };

  const clearSettled = (): void => {
    setClearedKeys((current) => {
      const next = new Set(current);
      for (const job of settledRows) next.add(job.id);
      return next;
    });
    if (expanded !== undefined && settledRows.some((job) => job.id === expanded.key)) {
      setExpanded(undefined);
      setOutput(undefined);
    }
  };

  return {
    open,
    now,
    settledExpanded,
    expanded,
    output,
    copiedKey,
    killPhase,
    liveRows,
    settledRows,
    visibleCount,
    triggerRef,
    menuRef,
    handleOpenChange,
    toggleSettled,
    toggleOutput,
    copyJobOutput,
    pressKill,
    clearSettled,
  };
}
