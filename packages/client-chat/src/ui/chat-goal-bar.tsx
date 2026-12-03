import { useState } from "react";
import type { GoalCommandResult, GoalView } from "@durable-agents/contracts";
import {
  Button,
  IconCheckRegular,
  IconChecklistRegular,
  IconCloseMedium,
  IconEditRegular,
  IconStopMedium,
  IconTrashMedium,
  IconWarningMedium,
} from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import styles from "./chat-goal-bar.module.css";

/**
 * The GoalBar: the session's persisted goal above the composer, ported from the
 * reference's `ui-goal` strip (`GoalBar.tsx`/`GoalBar.module.css` at the pin) and the
 * reference's dock order (goal 10, queue 20).
 *
 * The strip is a view of host truth (`SessionView.goal`); every verb goes through the
 * host's `/goal` command (`onCommand`), so the bar never holds a second copy of the
 * goal. Loading, no goal, and a complete goal render nothing — the reference's own rule.
 */
export type ChatGoalBarProps = {
  /** `SessionView.goal`; absent means the host never wrote one. */
  goal?: GoalView | undefined;
  /** Runs one `/goal` input (create/edit/pause/resume/clear) on the host. */
  onCommand?: ((input: string) => Promise<GoalCommandResult>) | undefined;
  /** Where a refused verb goes: the page's error line. */
  onError?: ((message: string) => void) | undefined;
};

const PHASE_LABELS: Record<GoalView["phase"], string> = {
  active: "Ongoing Goal",
  paused: "Paused Goal",
  blocked: "Blocked Goal",
  complete: "Complete Goal",
};

/** The active goal's label follows the live process activation, as the reference does. */
function phaseLabelOf(goal: GoalView): string {
  if (goal.phase !== "active") return PHASE_LABELS[goal.phase];
  return goal.activation === "armed" ? PHASE_LABELS.active : "Inactive Goal";
}

export function ChatGoalBar({ goal, onCommand, onError }: ChatGoalBarProps) {
  // Editing is bound to the exact goal identity: a new goal (cleared, completed,
  // replaced) cannot inherit an open draft, and no effect has to reset the state.
  const [editingFor, setEditingFor] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  if (goal === undefined || goal.phase === "complete") return null;
  const editing = editingFor === goal.id;

  const report = (message: string) => {
    if (onError === undefined) setLocalError(message);
    else onError(message);
  };

  const run = async (input: string): Promise<GoalCommandResult | undefined> => {
    if (onCommand === undefined) return undefined;
    setPending(true);
    setLocalError(null);
    try {
      const result = await onCommand(input);
      if (!result.ok) report(result.text);
      return result;
    } finally {
      setPending(false);
    }
  };

  const save = async () => {
    const objective = draft.trim();
    if (objective.length === 0) return;
    const result = await run(`edit ${objective}`);
    // A refused edit keeps the editor and the reader's words: the reference keeps the
    // form open, and closing it would throw the draft away on a stale revision.
    if (result?.ok !== false) setEditingFor(null);
  };

  if (editing) {
    return (
      <div className={cn(styles.bar, styles.editBar)} data-goal-phase={goal.phase}>
        <IconChecklistRegular className={styles.glyph} />
        <input
          className={styles.editInput}
          value={draft}
          autoFocus
          aria-label="Goal objective"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void save();
            } else if (event.key === "Escape") {
              event.preventDefault();
              setEditingFor(null);
            }
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Save goal"
          disabled={pending || draft.trim().length === 0}
          onClick={() => void save()}
        >
          <IconCheckRegular />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Cancel edit"
          disabled={pending}
          onClick={() => setEditingFor(null)}
        >
          <IconCloseMedium />
        </Button>
      </div>
    );
  }

  const showPause = goal.phase === "active" && goal.activation === "armed";
  const showResume =
    goal.phase === "paused" ||
    goal.phase === "blocked" ||
    (goal.phase === "active" && goal.activation === "disarmed");
  const title = goal.phase === "blocked" ? goal.blockedReason?.message : undefined;

  return (
    <div className={styles.wrap}>
      <div className={styles.bar} data-goal-phase={goal.phase} title={title}>
        {goal.phase === "blocked" ? (
          <IconWarningMedium className={styles.glyph} />
        ) : (
          <IconChecklistRegular className={styles.glyph} />
        )}
        <span className={styles.label}>{phaseLabelOf(goal)}</span>
        <span className={styles.objective}>{goal.objective}</span>
        <span className={styles.rounds}>
          {goal.roundsStarted}/{goal.maxGoalRounds}
        </span>
        <span className={styles.actions}>
          {showPause ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Pause goal"
              disabled={pending || onCommand === undefined}
              onClick={() => void run("pause")}
            >
              <IconStopMedium />
            </Button>
          ) : null}
          {showResume ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Resume goal"
              disabled={pending || onCommand === undefined}
              onClick={() => void run("resume")}
            >
              <IconCheckRegular />
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Edit goal"
            disabled={pending || onCommand === undefined}
            onClick={() => {
              setDraft(goal.objective);
              setEditingFor(goal.id);
            }}
          >
            <IconEditRegular />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Clear goal"
            disabled={pending || onCommand === undefined}
            onClick={() => void run("clear")}
          >
            <IconTrashMedium />
          </Button>
        </span>
      </div>
      {localError === null ? null : (
        <p className={styles.error} role="alert">
          {localError}
        </p>
      )}
    </div>
  );
}
