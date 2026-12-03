/**
 * How much of a run's work the transcript shows, when it folds, and which replies a
 * fold keeps. All three are reader preferences, so they are neither host documents
 * nor state frames: the whole feature is this table plus the values it came from.
 *
 * Renderers read single fields and never compare the mode enum, so a fifth mode is
 * one row here and nothing else. The three preferences mirror upstream's Settings >
 * General rows (Work details, Collapse work details, Replies after collapse), with
 * Upstream's own presentation-policy semantics; this host keeps them browser-local.
 */

export const WORK_DETAILS_MODES = ["compact", "standard", "detailed", "verbose"] as const;

export type WorkDetailsMode = (typeof WORK_DETAILS_MODES)[number];

export const WORK_DETAILS_LABELS: Record<WorkDetailsMode, string> = {
  compact: "Compact",
  standard: "Standard",
  detailed: "Detailed",
  verbose: "Verbose",
};

/** What the transcript actually shows for each mode. The settings row uses the staged one. */
export const WORK_DETAILS_DESCRIPTIONS: Record<WorkDetailsMode, string> = {
  compact:
    "Closed one-line summaries only: a running header names the category but not the live command/path/query, and reasoning rows show no preview.",
  standard:
    "Closed one-line summaries, with the running header's live command/path/query and a one-line reasoning preview.",
  detailed: "The latest turn stays open as tool rows. Older turns fold behind summaries.",
  verbose: "Every tool row stays open. Turns never collapse.",
};

export const DEFAULT_WORK_DETAILS_MODE: WorkDetailsMode = "detailed";

/** When a completed Turn returns to its historical presentation (upstream `collapseTiming`). */
export const COLLAPSE_TIMINGS = ["completion", "next-input"] as const;

export type CollapseTiming = (typeof COLLAPSE_TIMINGS)[number];

export const COLLAPSE_TIMING_LABELS: Record<CollapseTiming, string> = {
  completion: "On completion",
  "next-input": "On next message",
};

export const DEFAULT_COLLAPSE_TIMING: CollapseTiming = "completion";

/** Which Assistant replies stay visible while a completed Turn folds (`foldedReplies`). */
export const FOLDED_REPLIES = ["all", "final"] as const;

export type FoldedReplies = (typeof FOLDED_REPLIES)[number];

export const FOLDED_REPLIES_LABELS: Record<FoldedReplies, string> = {
  all: "All replies",
  final: "Final answer only",
};

export const DEFAULT_FOLDED_REPLIES: FoldedReplies = "all";

/** Where a collapsible group header appears: every Turn, historical Turns only, or none. */
type StepGrouping = "collapsed" | "history" | "none";

/** The per-mode capabilities; the two independent preferences are resolved separately. */
type WorkDetailsShape = {
  /** Whether a completed Turn folds its process range behind the whole-Turn header. */
  foldCompletedTurns: boolean;
  /** Collapsible group headers for all Turns, historical Turns only, or none. */
  stepGrouping: StepGrouping;
  /** Whether a running group header carries the live command/path/query. */
  liveProcessDetail: boolean;
  /** Whether a settled reasoning row previews its first line beside the Think title. */
  settledReasoningPreview: boolean;
};

export type ChatPresentationPolicy = WorkDetailsShape & {
  /** Diagnostics only; no renderer branches on it. */
  mode: WorkDetailsMode;
  /** When a completed Turn folds; `next-input` keeps the latest exchange open until the next input. */
  collapseTiming: CollapseTiming;
  /** Assistant replies a fold keeps visible: every reply, or only the final answer. */
  foldedReplies: FoldedReplies;
};

const SHAPES: Readonly<Record<WorkDetailsMode, WorkDetailsShape>> = {
  compact: {
    foldCompletedTurns: true,
    stepGrouping: "collapsed",
    liveProcessDetail: false,
    settledReasoningPreview: false,
  },
  standard: {
    foldCompletedTurns: true,
    stepGrouping: "collapsed",
    liveProcessDetail: true,
    settledReasoningPreview: true,
  },
  detailed: {
    foldCompletedTurns: true,
    stepGrouping: "history",
    liveProcessDetail: true,
    settledReasoningPreview: true,
  },
  verbose: {
    foldCompletedTurns: false,
    stepGrouping: "none",
    liveProcessDetail: false,
    settledReasoningPreview: true,
  },
};

/**
 * One object per mode, timing and reply choice, so a caller that compares policies
 * sees a stable identity: a re-render with the same preferences returns the same
 * policy, and a change of one preference returns a different one.
 */
const POLICIES: Readonly<
  Record<CollapseTiming, Record<FoldedReplies, Record<WorkDetailsMode, ChatPresentationPolicy>>>
> = (() => {
  const table = {} as Record<
    CollapseTiming,
    Record<FoldedReplies, Record<WorkDetailsMode, ChatPresentationPolicy>>
  >;
  for (const collapseTiming of COLLAPSE_TIMINGS) {
    table[collapseTiming] = {} as Record<
      FoldedReplies,
      Record<WorkDetailsMode, ChatPresentationPolicy>
    >;
    for (const foldedReplies of FOLDED_REPLIES) {
      table[collapseTiming][foldedReplies] = {} as Record<WorkDetailsMode, ChatPresentationPolicy>;
      for (const mode of WORK_DETAILS_MODES) {
        table[collapseTiming][foldedReplies][mode] = {
          mode,
          collapseTiming,
          foldedReplies,
          ...SHAPES[mode],
        };
      }
    }
  }
  return table;
})();

/**
 * @param mode - the reader's work-details mode.
 * @param collapseTiming - when a completed Turn folds; defaults to `completion`.
 * @param foldedReplies - which assistant replies a fold keeps; defaults to `all`.
 */
export function presentationPolicyFor(
  mode: WorkDetailsMode,
  collapseTiming: CollapseTiming = DEFAULT_COLLAPSE_TIMING,
  foldedReplies: FoldedReplies = DEFAULT_FOLDED_REPLIES,
): ChatPresentationPolicy {
  return POLICIES[collapseTiming][foldedReplies][mode];
}

/**
 * Fold a stored string onto the mode union, so an unfamiliar value cannot paint
 * nothing. Null and undefined are "no stored value".
 */
export function asWorkDetailsMode(value: string | null | undefined): WorkDetailsMode | null {
  return value != null && (WORK_DETAILS_MODES as readonly string[]).includes(value)
    ? (value as WorkDetailsMode)
    : null;
}

/** Fold a stored string onto the collapse-timing union; `null` means no stored value. */
export function asCollapseTiming(value: string | null | undefined): CollapseTiming | null {
  return value != null && (COLLAPSE_TIMINGS as readonly string[]).includes(value)
    ? (value as CollapseTiming)
    : null;
}

/** Fold a stored string onto the folded-replies union; `null` means no stored value. */
export function asFoldedReplies(value: string | null | undefined): FoldedReplies | null {
  return value != null && (FOLDED_REPLIES as readonly string[]).includes(value)
    ? (value as FoldedReplies)
    : null;
}
